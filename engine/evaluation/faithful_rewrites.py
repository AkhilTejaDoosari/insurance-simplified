"""Metric 3, FAITHFUL REWRITES (owner charter 2026-12-09, D-094): plain lines whose meaning
matches the printed words / plain lines shown.

    uv run python -m evaluation.faithful_rewrites RUN_DIR [RUN_DIR ...] --type PREFIX=sbc ... \\
        --cache FILE [--sample 50 --sample-out FILE --seed N]

Reads each run's saved extractions (``image_arms --save-extractions``). A line is *shown*
when the web would show it: the engine-checked line (``Extraction.plain``) of a VERIFIED
fact that the web's several-amounts rule (``shown-value.ts``, evidence-core §6) leaves
verified (D-095). Each distinct shown line, with the fact's conditions (the engine's own
check item, ``check_item``), is judged once by an independent judge from
another company than both the line's writer (code or Claude) and the engine's checker
(Gemini): GPT (ENGINE_OPENAI_*; public documents only), with ``FAITHFUL_CHECK_SYSTEM``:
the engine's plain-check-3 text and the owner's two clarifications only (D-109), not the
stricter in-app rules. Verdicts are cached in ``--cache``
so later runs only pay for new lines.

Adds ``faithful_rewrites`` to each RUN_DIR/run.json (``keep_or_rollback`` reads it):
shown, faithful, unfaithful, unjudged, by type, what differed, and the verified facts with
no line shown (none written, or the engine's check failed, was capped or did not run). Writes
RUN_DIR/rewrites.json (one row per line: derived document data, keep it out of git).
``--sample`` writes N random shown lines with their page and evidence box for the owner's
review tool (``evaluation.review_tool``). Every call is reserved against the evaluation
spend ledger first (ENGINE_SPEND_CAP_USD,
ENGINE_MONTHLY_SPEND_CAP_USD, ENGINE_SPEND_LEDGER).
"""

import argparse
import hashlib
import json
import random
import re
import sys
from collections import Counter
from collections.abc import Callable, Sequence
from pathlib import Path
from typing import Any

from app.api.extract import spend_ledger
from app.providers.http import STOPPING_RUN
from app.providers.openai import OpenAIClient, OpenAIConfig
from app.reconcile.layout import PageLayout, norm, read_layouts
from app.recovery.budget import BudgetExceededError, price_from_env
from app.recovery.plain import (
    FAITHFUL_CHECK_PROMPT_VERSION,
    FAITHFUL_CHECK_SYSTEM,
    PLAIN_CHECK_DIFFERS,
    PLAIN_CHECK_SCHEMA,
    PlainCheckItem,
    complete_line,
    display,
    explain_line,
    plain_check_request,
    template_line,
)
from app.schemas.extraction import Extraction
from app.schemas.facts import FactState, FactValue

BATCH = 25
MAX_TOKENS = 3_000
NOT_STATED_WORDS = "basis not stated in document"
# shown-value.ts PRINTED_AMOUNT
_PRINTED_AMOUNT = re.compile(r"\$\s?\d[\d,]*(?:\.\d+)?|\b\d{1,3}(?:\.\d+)?\s?%")


def _plain_words(s: str) -> str:
    return " ".join(s.split()).lower()


def web_keeps_verified(quote: str, value: FactValue | None) -> bool:
    """shown-value.ts ``shownValue`` + client.ts ``shownState``: a verified value whose
    printed words hold several amounts stays verified only when the shown value carries
    them all, in printed order."""
    if value is None:
        return False
    if len(_PRINTED_AMOUNT.findall(quote)) <= 1:
        return True
    shown = (
        f"{quote or display(value)} ({NOT_STATED_WORDS})"
        if value.basis.value == "not_stated"
        else display(value)
    )
    printed = _plain_words(quote)
    return printed != "" and printed in _plain_words(shown)


_WHY = ("why", "this", "matters")
_REACH = 60  # points above or below the value: the same row of the questions table


def _why_this_matters_left(page: PageLayout) -> float | None:
    """The left edge of the printed "Why This Matters" header on the page, if printed once."""
    w = page.words
    found = [w[i].box.x0 for i in range(len(w) - 2) if tuple(v.key for v in w[i : i + 3]) == _WHY]
    return found[0] if len(found) == 1 else None


def _printed_left(page: PageLayout, text: str, top: float) -> float | None:
    """Where the condition's first words are printed on the page: the left edge of the
    occurrence nearest the value's top (a cell's text may start above a value centred in
    its row), within one row's reach; None if not printed there."""
    keys = [k for t in text.split() if (k := norm(t))][:4]
    if not keys:
        return None
    w = page.words
    starts = [
        w[i].box
        for i in range(len(w) - len(keys) + 1)
        if [v.key for v in w[i : i + len(keys)]] == keys and abs(w[i].box.top - top) <= _REACH
    ]
    return min(starts, key=lambda b: abs(b.top - top)).x0 if starts else None


def grader_conditions(
    document_kind: str,
    column_header: str,
    conds: list[str],
    page: PageLayout | None = None,
    top: float | None = None,
) -> list[str]:
    """The conditions the grader is told travel with a line. An SBC's "Answers" column sits
    beside the form's "Why This Matters" column: that text is the form's standard
    explanation of the question, not a condition of this plan. Only a condition the page
    proves is printed in that column (its first words, nearest the value's row, start right
    of the column's printed header) is left out (owner 2026-12-19); the Answers cell's own
    conditions, and any condition whose place is not proven, still reach the grader. The
    engine, its line and its own check are unchanged."""
    if (
        document_kind != "sbc"
        or " ".join(column_header.split()).casefold() != "answers"
        or page is None
        or top is None
        or (left := _why_this_matters_left(page)) is None
    ):
        return conds
    return [c for c in conds if (x := _printed_left(page, c, top)) is None or x < left - 2]


def lines_of(
    x: Extraction, pages: Sequence[PageLayout] | None = None
) -> tuple[list[dict[str, Any]], int]:
    """(shown lines, verified facts shown with no line). The web shows a fact's
    ``Extraction.plain`` line under a fact it shows as VERIFIED (D-095) only when that line
    is the very line it rebuilds (plain-line.ts ``shownLine``: the explaining sentence or the
    template, completed, D-110); any other stored line (a model-written one) is never shown,
    and the fact keeps its printed words and conditions."""
    levels = {lvl.id: lvl.name or "" for lvl in x.plan_levels or []}
    shown: list[dict[str, Any]] = []
    hidden = 0
    for f in x.facts:
        printed = (x.printed or {}).get(f.id)
        if f.state is not FactState.VERIFIED or printed is None or not f.evidence:
            continue
        if not web_keeps_verified(printed.text, f.value):
            continue
        line = (x.plain or {}).get(f.id)
        columns = (
            printed.column_header,
            levels.get(f.qualifiers.plan_level_id or "", ""),
            f.qualifiers.covered_person or "",
        )
        conds = list(f.semantics.conditions)
        rebuilt = explain_line(f.category_key, list(columns), f.value, printed.text, conds)
        rebuilt = rebuilt or template_line(f.benefit_label, list(columns), f.value, printed.text)
        if not line or line != complete_line(rebuilt, columns, printed.text, conds):
            hidden += 1
            continue
        ev = f.evidence[0]
        box = ev.bbox
        shown.append(
            {
                "doc": x.document_sha256,
                "fact": f.id,
                "page": ev.page,
                "bbox": None if box is None else [box.x0, box.y0, box.x1, box.y1],
                "label": f.benefit_label,
                "columns": [c for c in columns if c],
                "printed": printed.text,
                "line": line,
                "conditions": grader_conditions(
                    x.document_class.kind if x.document_class else "",
                    printed.column_header,
                    list(f.semantics.conditions),
                    next((p for p in pages or () if p.number == ev.page), None),
                    None if box is None else box.y0,
                ),
            }
        )
    return shown, hidden


def check_item(row: dict[str, Any]) -> PlainCheckItem:
    """The engine's check item for a shown line (``_plain_lines``): the same printed words,
    columns, line and conditions, so the independent judge judges what the engine's did."""
    return PlainCheckItem(
        row["label"],
        tuple(row["columns"]),
        row["printed"],
        row["line"],
        tuple(row.get("conditions", ())),
    )


def _key(row: dict[str, Any], model: str) -> str:
    """The verdict's cache key: exactly what the judge is sent for this line (conditions
    included), the judge model and the check prompt's version."""
    blob = json.dumps(
        [plain_check_request([check_item(row)]), model, FAITHFUL_CHECK_PROMPT_VERSION],
        ensure_ascii=False,
    )
    return hashlib.sha256(blob.encode()).hexdigest()


def parse_verdicts(data: Any, n: int) -> list[tuple[bool, str] | None]:
    """Per id: (faithful, what differs), or None when not answered exactly once."""
    out: list[tuple[bool, str] | None] = [None] * n
    seen: Counter[int] = Counter()
    checks = data.get("checks") if isinstance(data, dict) else None
    for c in checks if isinstance(checks, list) else []:
        if (
            isinstance(c, dict)
            and isinstance(c.get("id"), int)
            and 0 <= c["id"] < n
            and isinstance(c.get("faithful"), bool)
            and c.get("differs") in PLAIN_CHECK_DIFFERS
        ):
            seen[c["id"]] += 1
            out[c["id"]] = (c["faithful"] and c["differs"] == "none", c["differs"])
    return [v if seen[i] == 1 else None for i, v in enumerate(out)]


Judge = Callable[[list[dict[str, Any]]], list[tuple[bool, str] | None]]


def gpt_judge(client: OpenAIClient) -> Judge:
    """GPT judges a batch of lines, each call reserved against the spend ledger first."""
    spend, refusal = spend_ledger()
    price = price_from_env("openai")
    if refusal or spend is None or price is None:
        raise SystemExit(f"no spend ledger or OpenAI price: {refusal or 'ENGINE_PRICE_OPENAI_*'}")

    def judge(rows: list[dict[str, Any]]) -> list[tuple[bool, str] | None]:
        request = plain_check_request([check_item(r) for r in rows])
        worst = ((len(FAITHFUL_CHECK_SYSTEM) + len(request)) / 3 * price.input_per_mtok
                 + MAX_TOKENS * price.output_per_mtok) / 1e6  # fmt: skip
        try:
            rid = spend.reserve(worst, "faithful_rewrites", "openai")
        except BudgetExceededError:
            raise SystemExit("spend cap reached: stopping (verdicts so far are cached)") from None
        try:
            reply = client.complete_json(
                FAITHFUL_CHECK_SYSTEM, request, "plain_check", PLAIN_CHECK_SCHEMA, MAX_TOKENS
            )
        except Exception as exc:  # any failure leaves the batch unjudged
            spend.settle(rid, 0.0)
            if getattr(exc, "reason", "") in STOPPING_RUN:
                raise SystemExit(f"stopped ({exc}); verdicts so far are cached") from None
            print(f"judge call failed: {exc}",
                  file=sys.stderr)  # fmt: skip
            return [None] * len(rows)
        usd = (
            reply.usage.input_tokens * price.input_per_mtok
            + reply.usage.output_tokens * price.output_per_mtok
        ) / 1e6
        spend.settle(rid, usd)
        return parse_verdicts(reply.data, len(rows))

    return judge


def _vote_key(row: dict[str, Any], model: str, vote: int) -> str:
    """Vote 0 is the single verdict's key (a verdict already cached counts as the first
    vote); each further vote has its own key (D-111)."""
    base = _key(row, model)
    return base if vote == 0 else hashlib.sha256(f"{base}:vote:{vote}".encode()).hexdigest()


def judge_all(
    rows: Sequence[dict[str, Any]],
    judge: Judge,
    cache: dict[str, Any],
    model: str,
    votes: int = 1,
) -> None:
    """Fills ``cache`` with ``votes`` verdicts for every distinct row not yet judged, each
    vote its own call (one retry per vote)."""
    for vote in range(votes):
        for _ in range(2):
            todo = {
                _vote_key(r, model, vote): r for r in rows if _vote_key(r, model, vote) not in cache
            }
            pending = list(todo.items())
            for start in range(0, len(pending), BATCH):
                batch = pending[start : start + BATCH]
                for (k, _row), v in zip(batch, judge([r for _, r in batch]), strict=True):
                    if v is not None:
                        cache[k] = {"faithful": v[0], "differs": v[1]}


def verdict(
    row: dict[str, Any], cache: dict[str, Any], model: str, votes: int = 1
) -> dict[str, Any] | None:
    """The row's verdict: with one vote, that vote; with several (D-111, owner 2026-12-12),
    the majority - faithful only when more than half the votes say faithful; otherwise
    unfaithful with the most named difference. None until every vote is in."""
    got = [cache.get(_vote_key(row, model, i)) for i in range(votes)]
    if any(v is None for v in got):
        return None
    if votes == 1:
        return got[0]
    yes = sum(1 for v in got if v and v["faithful"])
    said = f"{yes}/{votes} faithful"
    if yes * 2 > votes:
        return {"faithful": True, "differs": "none", "votes": said}
    named = Counter(v["differs"] for v in got if v and not v["faithful"])
    return {"faithful": False, "differs": named.most_common(1)[0][0], "votes": said}


def score(
    rows: Sequence[dict[str, Any]], hidden: int, types: dict[str, str], cache: dict[str, Any],
    model: str, *, votes: int = 1,
) -> dict[str, Any]:  # fmt: skip
    by_type: dict[str, Counter[str]] = {}
    differs: Counter[str] = Counter()
    for r in rows:
        v = verdict(r, cache, model, votes)
        r["verdict"] = v
        t = next((t for p, t in types.items() if r["doc"].startswith(p)), "")
        c = by_type.setdefault(t, Counter())
        c["shown"] += 1
        if v is None:
            c["unjudged"] += 1
        elif v["faithful"]:
            c["faithful"] += 1
        else:
            c["unfaithful"] += 1
            differs[v["differs"]] += 1
    total = sum(by_type.values(), Counter())
    return {
        "judge": model,
        "prompt": FAITHFUL_CHECK_PROMPT_VERSION,
        "votes": votes,
        "shown": total["shown"],
        "faithful": total["faithful"],
        "unfaithful": total["unfaithful"],
        "unjudged": total["unjudged"],
        "verified_lines_not_shown": hidden,
        "by_type": {t: dict(c) for t, c in sorted(by_type.items())},
        "differs": dict(differs),
    }


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("runs", type=Path, nargs="+")
    ap.add_argument("--type", action="append", default=[], help="PREFIX=sbc|student|travel")
    ap.add_argument("--cache", type=Path, required=True)
    ap.add_argument("--sample", type=int, default=0)
    ap.add_argument("--sample-out", type=Path)
    ap.add_argument("--seed", type=int, default=20261209)
    ap.add_argument("--votes", type=int, default=3, help="GPT votes per line, majority wins")
    ap.add_argument("--pdfs", type=Path, help="the PDFs (<sha256>.pdf): where conditions print")
    args = ap.parse_args(argv)
    config = OpenAIConfig.from_env()
    if config is None:
        print("missing ENGINE_OPENAI_API_KEY (the evaluation gateway)")
        return 2
    types = dict(t.split("=", 1) for t in args.type)
    cache: dict[str, Any] = json.loads(args.cache.read_text()) if args.cache.is_file() else {}
    per_run: dict[Path, tuple[list[dict[str, Any]], int]] = {}
    for run in args.runs:
        rows: list[dict[str, Any]] = []
        hidden = 0
        for path in sorted((run / "extractions").glob("*.json")):
            x = Extraction.model_validate_json(path.read_text())
            pdf = args.pdfs / f"{x.document_sha256}.pdf" if args.pdfs else None
            pages = read_layouts(pdf.read_bytes()) if pdf and pdf.is_file() else None
            shown, h = lines_of(x, pages)
            rows += shown
            hidden += h
        per_run[run] = (rows, hidden)
    every = [r for rows, _ in per_run.values() for r in rows]
    try:
        judge_all(every, gpt_judge(OpenAIClient(config)), cache, config.model, args.votes)
    finally:
        args.cache.write_text(json.dumps(cache))
    for run, (rows, hidden) in per_run.items():
        result = score(rows, hidden, types, cache, config.model, votes=args.votes)
        report = json.loads((run / "run.json").read_text())
        report["faithful_rewrites"] = result
        (run / "run.json").write_text(json.dumps(report, indent=1))
        (run / "rewrites.json").write_text(json.dumps(rows, indent=1, ensure_ascii=False))
        print(run.name, json.dumps({k: v for k, v in result.items() if k != "by_type"}))
        print("  by type", json.dumps(result["by_type"]))
    if args.sample and args.sample_out:
        unique = list({_key(r, config.model): r for r in every}.values())
        picked = random.Random(args.seed).sample(  # noqa: S311 - a reproducible review sample
            unique, min(args.sample, len(unique))
        )
        args.sample_out.write_text(json.dumps(picked, indent=1, ensure_ascii=False))
        print(f"sample: {len(picked)} lines -> {args.sample_out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
