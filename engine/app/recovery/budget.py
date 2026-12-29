"""Execution limits and the cost ledger for one document's recovery run."""

import io
import math
import os
import re
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, field


@dataclass(frozen=True)
class RunLimits:
    max_seconds: float = 900.0  # whole run; stages that would start later are skipped
    max_docling_pages: int = 40
    max_text_calls: int = 12  # Nemotron
    max_text_pages_per_call: int = 2
    max_visual_calls: int = 6  # Claude
    max_visual_pages_per_call: int = 2  # target page(s); one context page may be added
    max_page_chars: int = 12_000  # independent page text sent per page
    text_max_tokens: int = 16_000
    visual_max_tokens: int = 16_000
    # P0-02 coverage as a routing signal: also send pages where printed amounts were
    # proposed by nobody to the text model. Opt-in: it is a cost decision.
    route_missed_amounts: bool = False
    # Text batches holding a page with a table also carry that page's rendered image
    # (owner 2026-12-07; ENGINE_TEXT_PAGE_IMAGES). Long side in pixels: 1400 px of a
    # US Letter page measured 1,953 input tokens on Claude Haiku 5.5 (about w*h/750).
    text_page_images: bool = False
    text_image_long_side: int = 1400
    # "Open the tap" (owner 2026-12-09, ENGINE_READ_ALL_PAGES): every page with a text
    # layer goes to the readers, not only pages with a gap; table pages go to the table
    # reader (Engines.table_text_model) with their image, plain pages to the text model.
    read_all_pages: bool = False
    # grid reading (app.recovery.grid_cells): every ruled value cell proposed from the
    # page's own geometry, verified like any reader's proposal (open the tap)
    grid_cells: bool = False
    max_judge_calls: int = 12  # semantic judge (key 2), facts batched per call
    # owner 2026-12-10 (D-101): a confirmation counts only when at least a majority of
    # this many independent judge calls confirm (2 of 3); every vote is a fresh call (the
    # judge cache is bypassed) and the call limit scales with it. 1: one call, cached
    # per fact (D-047; evaluation replays).
    judge_votes: int = 1
    judge_facts_per_call: int = 10
    judge_max_tokens: int = 4_000
    max_plain_calls: int = 4  # plain-words lines for verified facts, batched per call
    plain_items_per_call: int = 25
    plain_max_tokens: int = 3_000
    # D-036 per-document cost gate. Model calls stop once the document's recorded cost
    # reaches it; with a cap set, a provider without a configured price is not called
    # (an unknown cost cannot be held to a cap). None = no cap (evaluation runs only).
    max_cost_usd: float | None = 0.05
    # how many of a document's model calls (text batches, judge batches, plain-words
    # batches) may run at the same time; results are always taken in batch order
    model_concurrency: int = 1


@dataclass(frozen=True)
class Price:
    """USD per million tokens. Unknown prices stay unknown (cost reported as None)."""

    input_per_mtok: float
    output_per_mtok: float


def price_from_env(provider: str, model: str = "") -> Price | None:
    """USD per million tokens from ``ENGINE_PRICE_<PROVIDER>_IN/_OUT``. One provider may
    serve models at different prices (Haiku reads plain pages, Sonnet table pages): a
    model's own ``ENGINE_PRICE_<PROVIDER>_<MODEL>_IN/_OUT`` (model id upper-cased, every
    other character an underscore) wins over the provider's."""
    p = provider.upper()
    names = [p]
    if model:
        names.insert(0, f"{p}_{re.sub(r'[^A-Z0-9]', '_', model.upper())}")
    for n in names:
        i, o = os.environ.get(f"ENGINE_PRICE_{n}_IN"), os.environ.get(f"ENGINE_PRICE_{n}_OUT")
        if i is not None and o is not None:
            return Price(float(i), float(o))
    return None


def page_price_from_env(provider: str) -> float | None:
    """USD per page for a provider billed by the page (Document AI Layout Parser:
    ENGINE_PRICE_DOCUMENTAI_PER_PAGE). Unset, unparsable, negative or not finite: unknown
    (None), so a capped run never calls it."""
    raw = os.environ.get(f"ENGINE_PRICE_{provider.upper()}_PER_PAGE", "").strip()
    try:
        price = float(raw)
    except ValueError:
        return None
    return price if math.isfinite(price) and price >= 0 else None


SPEND_CAP_VAR = "ENGINE_SPEND_CAP_USD"
MONTHLY_SPEND_CAP_VAR = "ENGINE_MONTHLY_SPEND_CAP_USD"


def spend_cap() -> tuple[float | None, str]:
    """The engine's model spend cap in USD (owner, 2026-11-29): (cap, "") or (None, why
    every model call is refused before any provider is contacted).

    * unset or empty: ``spend_cap_not_set`` - no model call at all (fail closed);
    * not a finite number >= 0: ``spend_cap_invalid`` - no model call at all;
    * ``0``: only providers whose configured price is 0 (the free test providers, D-045);
    * positive without a positive ENGINE_MONTHLY_SPEND_CAP_USD at or above it (owner
      2026-12-22): ``spend_cap_not_set`` / ``spend_cap_invalid`` - no model call at all;
    * positive: paid calls too, each reserved against the cap first (its ledger,
      ENGINE_SPEND_LEDGER, is required by ``app.api.extract.spend_ledger``). The cap is
      per UTC day (owner 2026-12-02, PROGRESS §4 #46; ``SpendLedger(daily=True)``)."""
    cap, refusal = _cap_from_env(SPEND_CAP_VAR)
    if cap is None or cap == 0:
        return cap, refusal
    month, refusal = monthly_spend_cap()
    if month is None:
        return None, refusal
    return (cap, "") if cap <= month else (None, "spend_cap_invalid")


def monthly_spend_cap() -> tuple[float | None, str]:
    """The cap per UTC month in USD (owner 2026-12-22): (cap, "") or (None, why no paid
    call may run). Must be positive."""
    month, refusal = _cap_from_env(MONTHLY_SPEND_CAP_VAR)
    return (None, "spend_cap_invalid") if month == 0 else (month, refusal)


def _cap_from_env(name: str) -> tuple[float | None, str]:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return None, "spend_cap_not_set"
    try:
        cap = float(raw)
    except ValueError:
        return None, "spend_cap_invalid"
    if not math.isfinite(cap) or cap < 0:
        return None, "spend_cap_invalid"
    return cap, ""


def is_free(price: Price | None) -> bool:
    """A configured price of zero (a free development tier). An unknown price is not."""
    return price is not None and price.input_per_mtok == 0 and price.output_per_mtok == 0


@dataclass(frozen=True)
class LedgerEntry:
    stage: str
    engine: str
    version: str
    pages: tuple[int, ...]
    seconds: float
    status: str  # ok | cached | failed | refused | skipped | invalid_output
    detail: str = ""
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float | None = 0.0
    bytes_disclosed: int = 0  # bytes of document content sent off the engine


READER_STAGES = frozenset({"primary", "docling", "pdfplumber"})


def progress_line(e: LedgerEntry) -> str:
    pages = f" p{','.join(map(str, e.pages))}" if e.pages else ""
    cost = "" if e.cost_usd is None else f" ${e.cost_usd:.4f}"
    tokens = f" {e.input_tokens}/{e.output_tokens} tok" if e.input_tokens or e.output_tokens else ""
    detail = f" ({e.detail})" if e.detail else ""
    return f"{e.stage} {e.engine}{pages}: {e.status}{detail} {e.seconds:.0f}s{tokens}{cost}"


@dataclass
class Ledger:
    started: float = field(default_factory=time.monotonic)
    entries: list[LedgerEntry] = field(default_factory=list)
    # Optional progress sink: one line per model call (stage, provider, page numbers,
    # status, seconds, tokens, cost). Never document content.
    notify: Callable[[str], None] | None = field(default=None, repr=False, compare=False)
    # providers that refused or timed out during this run: skipped from then on
    unavailable: set[str] = field(default_factory=set)
    # worst-case cost of this document's calls still in flight (model calls may run side by
    # side, ENGINE_MODEL_CONCURRENCY): the document cap counts them until they settle
    held_usd: float = 0.0
    holds: int = 0  # calls holding; 0 = nothing in flight (never a float test)
    _lock: threading.RLock = field(default_factory=threading.RLock, repr=False, compare=False)
    _settled: threading.Condition = field(init=False, repr=False, compare=False)

    def __post_init__(self) -> None:
        self._settled = threading.Condition(self._lock)

    def elapsed(self) -> float:
        return time.monotonic() - self.started

    def note(self, message: str) -> None:
        if self.notify is not None:
            with self._lock:  # one line at a time from calls running side by side
                self.notify(message)

    def add(self, entry: LedgerEntry) -> None:
        with self._lock:
            self.entries.append(entry)
            if self.notify is not None and entry.stage not in READER_STAGES:
                self.notify(progress_line(entry))

    def calls(self, stage: str) -> int:
        with self._lock:
            return sum(
                e.stage == stage and e.status in ("ok", "invalid_output", "failed")
                for e in self.entries
            )

    def cost_usd(self) -> float | None:
        with self._lock:
            costs = [e.cost_usd for e in self.entries]
        return None if any(c is None for c in costs) else round(sum(c or 0.0 for c in costs), 6)

    def hold(
        self, usd: float, cap: float | None, give_up: Callable[[], bool] = lambda: False
    ) -> bool:
        """Hold a call's worst case against the document cap. When only other calls' holds
        stand in the way it waits for them to settle; it refuses (False, nothing held) only
        when the call would pass the cap with nothing in flight - the same decision as
        calls made one at a time - or when ``give_up`` says so after a wait (the provider
        refused meanwhile, or the run's time is over). It looks again every second, so it
        never waits past the time limit."""
        with self._settled:
            while cap is not None and (self.cost_usd() or 0.0) + self.held_usd + usd > cap:
                if self.holds == 0:
                    return False
                self._settled.wait(1.0)
                if give_up():
                    return False
            self.held_usd += usd
            self.holds += 1
            return True

    def release(self, usd: float) -> None:
        """The call settled (its cost is now an entry) or was never sent."""
        with self._settled:
            self.holds = max(0, self.holds - 1)
            self.held_usd = max(0.0, self.held_usd - usd) if self.holds else 0.0
            self._settled.notify_all()

    def summary(self) -> dict[str, object]:
        by: dict[str, dict[str, float]] = {}
        for e in self.entries:
            s = by.setdefault(e.stage, {"calls": 0, "seconds": 0.0, "pages": 0, "in": 0, "out": 0})
            s["calls"] += 1
            s["seconds"] = round(s["seconds"] + e.seconds, 2)
            s["pages"] += len(e.pages)
            s["in"] += e.input_tokens
            s["out"] += e.output_tokens
        return {"stages": by, "cost_usd": self.cost_usd(), "seconds": round(self.elapsed(), 2)}


def token_cost(price: Price | None, input_tokens: int, output_tokens: int) -> float | None:
    if price is None:
        return None
    return (input_tokens * price.input_per_mtok + output_tokens * price.output_per_mtok) / 1e6


# ------------------------------------------------------------------ P0-05 budget control
#
# A model call is admitted only after its worst-case cost is reserved, against the
# document's cap (RunLimits.max_cost_usd) and, in evaluation runs, against a cumulative
# spending ledger shared by every run (SpendLedger). Estimates are deliberately high:
# input at 2.5 characters per token (English text is ~4), 8,000 tokens for every PDF page
# sent to a visual model (page image plus its text layer), and the full max_tokens of
# output. A call whose price is unknown cannot be reserved and is not made.

CHARS_PER_TOKEN = 2.5
VISUAL_TOKENS_PER_PAGE = 8_000
# The provider rejected the request before doing any work (bad request, no credit or
# budget, auth, too large, unprocessable, rate limited): nothing is charged for it.
NOT_BILLED = frozenset({400, 401, 402, 403, 404, 413, 422, 429})
# After one of these (or a timeout, status 0) the provider is not called again for the
# rest of the document: a used-up budget or a refusing gateway won't change mid-run.
PROVIDER_REFUSED = frozenset({400, 401, 402, 403, 422, 429})


def estimate_text_tokens(*parts: str) -> int:
    return int(sum(len(p) for p in parts) / CHARS_PER_TOKEN) + 1


def estimate_image_tokens(width: int, height: int) -> int:
    """Input tokens of one image block: about width * height / 750 (measured on Claude
    Haiku 5.5 through the gateway, 2026-12-07), rounded up with a small margin."""
    return int(width * height / 750 * 1.05) + 1


def estimate_visual_tokens(pages: int, *parts: str) -> int:
    return pages * VISUAL_TOKENS_PER_PAGE + estimate_text_tokens(*parts)


def worst_case_usd(price: Price, input_tokens: int, max_output_tokens: int) -> float:
    cost = token_cost(price, input_tokens, max_output_tokens)
    assert cost is not None  # noqa: S101 - price is known here
    return cost


def retry_charge_usd(failed_attempts: tuple[int, ...], worst_case: float) -> float:
    """Each failed attempt that may have been processed is charged at the worst case: a
    timeout (0) or a 5xx can be billed even though nothing usable came back."""
    return sum(worst_case for status in failed_attempts if status not in NOT_BILLED)


class BudgetExceededError(RuntimeError):
    pass


def utc_day() -> str:
    """Today's date in UTC (the web's daily cap counts the same day, ops/spend-cap.ts)."""
    from datetime import UTC, datetime  # noqa: PLC0415

    return datetime.now(UTC).date().isoformat()


class SpendLedger:
    """Spending shared by every run that names the same file: cumulative (evaluation
    budgets, the Claude token allowance) or, with ``daily``, per UTC day (the engine's
    ENGINE_SPEND_CAP_USD, owner 2026-12-02, PROGRESS §4 #46).

    Append-only JSON lines under an exclusive file lock. A reservation counts as spent
    until it is settled, so a run that crashes mid-call leaves its worst case on the
    books (conservative). ``cap_usd`` is the approved budget (per day with ``daily``).
    A daily ledger counts a call on the UTC day it was reserved (its settlement replaces
    the reservation, whatever day it is written). A row without a day (written before
    the ledger was daily) counts on every day: fail closed - an old file never frees
    budget it already spent; a new file starts the daily count.

    ``monthly_cap_usd`` (owner 2026-12-22, daily ledgers only) also caps the UTC month of
    those days. Both caps are checked under one lock before the row is written, so a call
    either one refuses uses up neither. The month is read from the same rows, so a file
    from before the monthly cap keeps counting."""

    def __init__(
        self,
        path: "os.PathLike[str] | str",
        cap_usd: float,
        *,
        daily: bool = False,
        today: Callable[[], str] = utc_day,
        provider_caps: "Mapping[str, float] | None" = None,
        monthly_cap_usd: float | None = None,
    ) -> None:
        from pathlib import Path  # noqa: PLC0415

        if cap_usd <= 0:
            raise ValueError("cap_usd must be positive")
        if any(c <= 0 for c in (provider_caps or {}).values()):
            raise ValueError("a provider cap must be positive")
        if monthly_cap_usd is not None and (not daily or monthly_cap_usd < cap_usd):
            raise ValueError("a monthly cap needs a daily ledger and a daily cap within it")
        self.path = Path(path)
        self.cap_usd = cap_usd
        self.monthly_cap_usd = monthly_cap_usd
        # a provider's TOTAL across every day in this file (an evaluation push's budget per
        # provider, owner 2026-12-09), on top of ``cap_usd``
        self.provider_caps = dict(provider_caps or {})
        self.daily = daily
        self.today = today
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.touch(exist_ok=True)

    def _locked(self) -> "_Lock":
        return _Lock(self.path)

    def _committed(self, lines: list[str], period: str | None) -> float:
        """Spend on the days that start with ``period`` (a UTC day or month); None: all."""
        import json  # noqa: PLC0415

        # per call id: (usd, the day it counts on); a settlement replaces the reservation's
        # amount and keeps its day
        calls: dict[str, tuple[float, str | None]] = {}
        for line in lines:
            if not line.strip():
                continue
            row = json.loads(line)
            rid, usd, day = row["id"], float(row["usd"]), row.get("day")
            if row["kind"] == "reserve":
                settled = calls.get(rid)
                calls[rid] = (settled[0] if settled else usd, day)
            else:
                calls[rid] = (usd, calls[rid][1] if rid in calls else day)
        return sum(
            usd
            for usd, day in calls.values()
            if period is None or day is None or day.startswith(period)
        )

    def _provider_committed(self, lines: list[str], provider: str) -> float:
        """All days' spend of ``provider``; a reservation that names no provider counts for
        every provider (fail closed)."""
        import json  # noqa: PLC0415

        calls: dict[str, tuple[float, str | None]] = {}
        for line in lines:
            if not line.strip():
                continue
            row = json.loads(line)
            rid, usd = row["id"], float(row["usd"])
            if row["kind"] == "reserve":
                settled = calls.get(rid)
                calls[rid] = (settled[0] if settled else usd, row.get("provider"))
            else:
                calls[rid] = (usd, calls[rid][1] if rid in calls else None)
        return sum(usd for usd, p in calls.values() if p in (None, provider))

    def provider_committed_usd(self, provider: str) -> float:
        with self._locked() as f:
            return round(self._provider_committed(f.read().splitlines(), provider), 6)

    def committed_usd(self) -> float:
        """What counts against the cap now: everything, or today's with ``daily``."""
        with self._locked() as f:
            return round(self._committed(f.read().splitlines(), self._day()), 6)

    def month_usd(self) -> float:
        """This UTC month's spend, by the same rules as the monthly cap."""
        with self._locked() as f:
            return round(self._committed(f.read().splitlines(), self.today()[:7]), 6)

    def _day(self) -> str | None:
        return self.today() if self.daily else None

    def reserve(self, usd: float, label: str, provider: str | None = None) -> str:
        """Reserve ``usd`` or raise BudgetExceededError; returns the reservation id. A
        provider with its own cap needs its name here: unnamed, its call is refused."""
        import json  # noqa: PLC0415
        import uuid  # noqa: PLC0415

        with self._locked() as f:
            lines = f.read().splitlines()
            day = self._day()  # read once: the check and the row are on the same day
            committed = self._committed(lines, day)
            if committed + usd > self.cap_usd:
                raise BudgetExceededError(
                    f"evaluation budget: {committed:.4f} committed + {usd:.4f} > {self.cap_usd}"
                )
            if self.monthly_cap_usd is not None and day is not None:
                month = self._committed(lines, day[:7])
                if month + usd > self.monthly_cap_usd:
                    raise BudgetExceededError(
                        f"monthly budget: {month:.4f} committed + {usd:.4f} > "
                        f"{self.monthly_cap_usd}"
                    )
            if self.provider_caps and provider is None:
                raise BudgetExceededError("provider caps set: a reservation must name its provider")
            if provider is not None and provider in self.provider_caps:
                spent = self._provider_committed(lines, provider)
                if spent + usd > self.provider_caps[provider]:
                    raise BudgetExceededError(
                        f"{provider} budget: {spent:.4f} committed + {usd:.4f} > "
                        f"{self.provider_caps[provider]}"
                    )
            rid = uuid.uuid4().hex
            row: dict[str, object] = {"kind": "reserve", "id": rid, "usd": usd, "label": label}
            if provider is not None:
                row["provider"] = provider
            if day is not None:
                row["day"] = day
            f.write(json.dumps(row) + "\n")
            return rid

    def settle(self, rid: str, usd: float) -> None:
        """Replace a reservation by what the call actually cost (may exceed it)."""
        import json  # noqa: PLC0415

        with self._locked() as f:
            f.read()
            row: dict[str, object] = {"kind": "settle", "id": rid, "usd": usd}
            if self.daily:
                row["day"] = self.today()
            f.write(json.dumps(row) + "\n")


class _Lock:
    def __init__(self, path: "os.PathLike[str]") -> None:
        self.path = path

    def __enter__(self) -> "io.TextIOWrapper":
        import fcntl  # noqa: PLC0415

        self.f = open(self.path, "a+", encoding="utf-8")
        fcntl.flock(self.f, fcntl.LOCK_EX)
        self.f.seek(0)
        return self.f

    def __exit__(self, *_: object) -> None:
        import fcntl  # noqa: PLC0415

        self.f.flush()
        os.fsync(self.f.fileno())
        fcntl.flock(self.f, fcntl.LOCK_UN)
        self.f.close()
