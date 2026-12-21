"""Document-relative comparison: every benefit in exactly one section (P5, WP9).

Stateless: the selected documents' extractions (and their page text) in, a ``Comparison``
out. No model is involved and no checklist: a row exists only because a selected plan
states the benefit.

* **Plans.** A column is one selected plan: a document's whole plan, or one plan level it
  prints. A plan states the document's shared facts and its own level's facts.
* **Same benefit** (cross-document matching, ``docs/v2/scope.md``): a fact's benefit is
  the printed row name (the label before an em-dash sub-label such as "— Maximum limit:").
  Two facts are the same benefit when their names map to the same dictionary category by
  the verified synonym match (``app.categories``), or, for names no category holds, when
  the names are equal in comparison form. Anything else stays a separate row ("below the
  cutoff kept separate"); no fuzzy or model matching is done. A printed section heading
  the name starts with (the reader's group row, ``Fact.group_heading``, or a heading
  several of the plan's names share, ``group_headings``) is not part of the benefit: the
  row name after it matches another document's whole name (``_Row.holds``), and under
  the reader's heading the row name decides the category.
* **A benefit's own sub-labels** (D-071): a label "Heading — Sub-label" whose sub-label
  names no benefit (``labelled.generic_label``: "Maximum limit:", "Limit per day:") is the
  heading's benefit, the heading proven from the page layout. Inside one plan it is the
  same benefit as a row name printed under the reader's proven group heading on the same
  page ("Terrorism — Maximum limit:" and "Other Services / Terrorism"); the sub-labels
  of one benefit ("— Maximum Limit per adult:", "— per Child:") stay separate facts of
  that row.
* **Cells.** A plan that states the benefit shows its first fact in document order
  (verified first, then not covered, conflicting, couldn't confirm) and lists every fact
  under ``details``. An out-of-network fact is the cell only when the plan states no other
  (owner 2026-12-21): an in-network value that couldn't be confirmed stays the cell, so a
  verified out-of-network price never stands in for it. A plan that does not is searched
  first (search before "not mentioned"): the dictionary search the extraction recorded
  (``category_search``) and the row's printed names in the document's page text. Found on a page
  -> **couldn't confirm, check page N**; not found, and every page has text -> **not
  mentioned in this document**; a scanned page left unread -> couldn't confirm on that page.
* **Section** from how many plans state the benefit (couldn't confirm counts as stated:
  the document prints its words): in all / in some / only one.
* **Markers** from verified values only. ``different_basis``: two plans state a basis
  (other than not stated / unclear / not applicable) for the same network tier, or with no
  shared tier for the benefit as a whole, and the sets of bases differ - never "same",
  never merged. ``differs``: the verified values (kind, number, currency, text, basis)
  differ for a shared tier, or one plan's verified fact is not covered in another. Printed
  words that differ in punctuation or spacing only are the same value (owner 2026-12-21).
* **Order and weight**: importance group (dictionary tier; unrecognized = good to know),
  then weight (tier weight, x1.5 when plans differ), then first appearance.
"""

import hashlib
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime

from app.categories.dictionary import BY_KEY, CATEGORIES, comparison_form, match_synonym
from app.categories.sbc import sbc_row as sbc_form_row
from app.reconcile.layout import norm
from app.recovery.labelled import generic_label
from app.schemas.comparison import (
    CompareDocument,
    ComparePlan,
    CompareRequest,
    Comparison,
    ComparisonRow,
    ImportanceGroup,
    RowMarker,
    Section,
)
from app.schemas.extraction import DocumentKind, Extraction
from app.schemas.facts import Basis, Fact, FactState, NetworkTier, Provenance

__all__ = [
    "after_heading",
    "benefit_name",
    "category_of",
    "compare",
    "name_tokens",
    "proven_heading",
    "same_label",
]

SUB_LABEL = " — "  # "Row — Sub-label:" (the engine's brochure sub-label join)
GROUPS = {
    1: ImportanceGroup.MUST_KNOW,
    2: ImportanceGroup.IMPORTANT,
    3: ImportanceGroup.GOOD_TO_KNOW,
}
TIER_WEIGHT = {1: 3.0, 2: 2.0, 3: 1.0}
DIFFERS_BOOST = 1.5
STATE_ORDER = {
    FactState.VERIFIED: 0,
    FactState.NOT_COVERED: 1,
    FactState.CONFLICTING: 2,
    FactState.COULDNT_CONFIRM: 3,
}
NO_BASIS = frozenset({Basis.NOT_STATED, Basis.UNCLEAR, Basis.NOT_APPLICABLE})


COLUMN_HEADS = re.compile(
    r"^(?:co-?insurance|co-?payments?|co-?pays?|deductibles?|maximums?|limits?|benefits?|"
    r"amounts?|in-?network|out-?of-?network|non-?ppo|ppo)$",
    re.I,
)


def benefit_name(label: str) -> str:
    """The printed row name of a fact label. "Column — Row" (a value shown with its
    column's heading, which names a cost share or a network: "Coinsurance — Surgery"): the
    row. "Row — Sub-label" ("Bedside Visit — Maximum limit:"): the row. Without a
    trailing colon."""
    if SUB_LABEL in label:
        head, tail = label.split(SUB_LABEL, 1)
        label = tail if COLUMN_HEADS.match(head.strip()) else head
    return label.strip().rstrip(":").strip()


def proven_heading(label: str) -> str:
    """The benefit heading of a "Heading — Sub-label" label whose sub-label names no
    benefit (``labelled.generic_label``: limit words, an age band, a person level): the
    clause reader joins a heading to such a label only when the page layout proves it
    (D-071). "" for any other label - a column heading ("Coinsurance — Surgery"), a
    sub-label that names something ("— Deductible per occurrence:"), no sub-label."""
    if SUB_LABEL not in label:
        return ""
    head, tail = label.split(SUB_LABEL, 1)
    if COLUMN_HEADS.match(head.strip()) or not generic_label(tail):
        return ""
    return head.strip()


_EXAMPLE = re.compile(r"\((?:e\.\s?g\.|such as|for example|i\.\s?e\.)[^)]*\)", re.I)
_ADDRESS = re.compile(r"[\w-]*[./][\w./-]*")  # a printed web address or its broken pieces
_LIST_NUMBER = re.compile(r"^\s*(?:\d{1,2}|[a-z])[.)]\s+", re.I)  # "6. ", "b) "
_COST_WORDS = re.compile(r"\s+(?:co-?payments?|co-?pays?)$", re.I)


def name_tokens(name: str) -> tuple[str, ...]:
    """A row name's words for matching: without web addresses (an address in a heading
    does not change the benefit), without example parentheses ("(e.g., ...)"), letters and
    digits only."""
    name = _LIST_NUMBER.sub("", _EXAMPLE.sub(" ", name))
    words = [w for w in name.split() if not _ADDRESS.fullmatch(w.strip("()[],;:"))]
    return tuple(t for w in words if (t := norm(w)))


def _synonym_prefix(name: str) -> str | None:
    """The one category whose synonym the name starts with, followed by more words
    ("Coinsurance Treatment Outside the USA", "Deductible for Eligible Medical Expenses");
    the longest synonym decides, two categories at that length = none."""
    form = comparison_form(name)
    best: dict[str, int] = {}
    for c in CATEGORIES:
        for syn in c.synonyms:
            sf = comparison_form(syn)
            if form.startswith(sf + " ") or form.startswith(sf + ":"):
                best[c.key] = max(best.get(c.key, 0), len(sf))
    if not best:
        return None
    top = max(best.values())
    keys = [k for k, n in best.items() if n == top]
    return keys[0] if len(keys) == 1 else None


def category_of(name: str) -> str | None:
    """The dictionary category of a row name by the verified synonym match: the name, its
    part before a colon ("Hospital Emergency Room: International"), the name without a
    trailing copayment word ("Urgent Care Center Co-payment"), else a synonym the name
    starts with (``_synonym_prefix``)."""
    joined = re.sub(r"(?<=[a-z])-(?=[a-z])", "", name, flags=re.I)  # "In-Patient"
    for candidate in (name, name.split(":", 1)[0], _COST_WORDS.sub("", name), joined):
        hit = match_synonym(candidate)
        if hit:
            return hit.key
    return _synonym_prefix(name) or _synonym_prefix(joined)


def same_label(a: tuple[str, ...], b: tuple[str, ...], *, across: bool = True) -> bool:
    """Two row names (``name_tokens``) are the same benefit:
    * equal;
    * across documents only (``across``): one is the other's first two or more words
      followed by more words (a part or a qualifier of the same benefit: "Natural
      Disaster" / "Natural Disaster Replacement Accommodations") - inside one document a
      heading and the rows under it are different benefits;
    * they end with the same two or more words and what precedes them in one is the start
      of what precedes them in the other - the same group heading printed shorter, or none
      ("... other special health Home health care" / "... special health needs Home health
      care"; "Specialty drugs" under the drugs heading).
    "Rehabilitation services" / "Habilitation services" share one word only: different."""
    if a == b:
        return True
    short, long_ = sorted((a, b), key=len)
    if across and len(short) >= 2 and long_[: len(short)] == short:
        return True
    common = 0
    while common < len(short) and a[-1 - common] == b[-1 - common]:
        common += 1
    if common < 2:
        return False
    pa, pb = a[: len(a) - common], b[: len(b) - common]
    ps, pl = sorted((pa, pb), key=len)
    return pl[: len(ps)] == ps


_Spot = tuple[str, int | None, tuple[str, ...]]  # (plan, page, printed name)


@dataclass(frozen=True)
class _Place:
    """Where a fact's benefit name is printed, for matching inside its own plan: its
    proven sub-label heading (``proven_heading``), or its row name under the reader's
    proven group heading (``after_heading``), each with the plan and the page."""

    headed: _Spot | None
    under: _Spot | None


def _place(plan_id: str, fact: Fact, name: str) -> _Place:
    page = fact.evidence[0].page if fact.evidence else fact.check_page
    head = name_tokens(proven_heading(fact.benefit_label))
    row = name_tokens(after_heading(name, fact.group_heading))
    return _Place(
        (plan_id, page, head) if head else None,
        (plan_id, page, row) if row else None,
    )


@dataclass
class _Row:
    """A benefit being collected: its category, the printed names it holds and the facts
    each plan states for it."""

    category: str | None
    names: list[str] = field(default_factory=list)
    tokens: list[tuple[str, ...]] = field(default_factory=list)
    rows_only: list[tuple[str, ...]] = field(default_factory=list)
    facts: dict[str, list[Fact]] = field(default_factory=dict)
    # where the row's names are printed (``_Place``), for matching inside one plan
    headed: set[_Spot] = field(default_factory=set)
    under: set[_Spot] = field(default_factory=set)

    def holds(
        self,
        forms: list[tuple[str, ...]],
        row_only: tuple[str, ...] | None,
        plan_id: str,
        place: _Place | None = None,
    ) -> bool:
        """The printed names match (``same_label``). A row name without its group heading
        ("Intensive Care" under "Inpatient or Outpatient Services") matches only another
        document's whole name, equal or as its first words ("Intensive Care Unit"); two
        such row names never match each other ("Facility fee" under outpatient surgery is
        not "Facility fee" under hospital stay). Inside one plan, a sub-label's proven
        benefit heading and a row name under the reader's proven heading, equal and on the
        same page, are one benefit (module docstring)."""
        across = plan_id not in self.facts
        if any(same_label(t, n, across=across) for t in self.tokens for n in forms):
            return True
        if not across:
            return place is not None and (
                (place.headed is not None and place.headed in self.under)
                or (place.under is not None and place.under in self.headed)
            )
        pairs = [(row_only, t) for t in self.tokens] if row_only else []
        pairs += [(r, f) for r in self.rows_only for f in forms]
        return any(
            a == b or (len(a) >= 2 and b[: len(a)] == a) or (len(b) >= 2 and a[: len(b)] == b)
            for a, b in pairs
        )

    def add(
        self,
        plan_id: str,
        fact: Fact,
        name: str,
        forms: list[tuple[str, ...]],
        row_only: tuple[str, ...] | None,
        *,
        place: _Place | None = None,
    ) -> None:
        self.facts.setdefault(plan_id, []).append(fact)
        if place is not None and place.headed is not None:
            self.headed.add(place.headed)
        if place is not None and place.under is not None:
            self.under.add(place.under)
        if name not in self.names:
            self.names.append(name)
            self.tokens += [f for f in forms if f not in self.tokens]
            if row_only and row_only not in self.rows_only:
                self.rows_only.append(row_only)


def group_headings(names: Iterable[str]) -> dict[str, str]:
    """Row names printed after a group heading, from one plan's names: a heading is two or
    more leading words that start at least two of its names, each going on with a
    capitalised word ("Inpatient or Outpatient Services Hospitalization/Room Board" and
    "... Intensive Care"). Name -> the name without its heading (only names that have
    one)."""
    split = {n: n.split() for n in dict.fromkeys(names)}
    out: dict[str, str] = {}
    for name, words in split.items():
        best = 0
        for other, ow in split.items():
            if other == name:
                continue
            k = 0
            while k < min(len(words), len(ow)) - 1 and words[k] == ow[k]:
                k += 1
            if k >= 2 and words[k][:1].isupper() and ow[k][:1].isupper():
                best = max(best, k)
        if best:
            out[name] = " ".join(words[best:])
    return out


def after_heading(name: str, heading: str | None) -> str:
    """The row name printed after the fact's section heading as the reader proved it
    (``Fact.group_heading``): "Emergency Services Political Evacuation" under "Emergency
    Services" -> "Political Evacuation". Empty when there is no heading, the name does not
    start with it, or nothing follows it."""
    head = [t for w in (heading or "").split() if (t := norm(w))]
    if not head:
        return ""
    words = name.split()
    i = k = 0
    while i < len(words) and k < len(head):
        t = norm(words[i])
        i += 1
        if not t:
            continue
        if t != head[k]:
            return ""
        k += 1
    rest = " ".join(words[i:]).strip()
    return rest if k == len(head) and name_tokens(rest) else ""


_HEAD_COLON = re.compile(r":(?!//)")  # not the colon of a web address ("http://")


def _assign(
    rows: list[_Row], plan_id: str, fact: Fact, headings: dict[str, str], *, sbc: bool = False
) -> None:
    """The row of a fact: a row holding the same printed name (``same_label``); else the
    row of its dictionary category, unless this plan already states that row under another
    name (a document that prints two names of one category states two benefits: "Bedside
    Visit" and "Emergency Reunion"); else a new row. In an SBC (``sbc``), a known form
    row's category is the form table's (``app.categories.sbc``), none included."""
    name = benefit_name(fact.benefit_label)
    tokens = name_tokens(name) or (norm(name),)
    forms = [tokens]
    if len(parts := _HEAD_COLON.split(name, maxsplit=1)) > 1 and (head := name_tokens(parts[0])):
        forms.append(head)  # "6. PREVENTATIVE CARE: Charges for ..." is preventative care
    proven = after_heading(name, fact.group_heading)
    row_name = headings.get(name, "") or proven
    row_only = name_tokens(row_name) if row_name else None
    form_row = sbc_form_row(fact.benefit_label, fact.group_heading) if sbc else None
    category = (
        form_row.key
        if form_row is not None
        else (category_of(proven) if proven else None)
        or category_of(name)
        or (fact.category_key if name == fact.benefit_label else None)
        or (category_of(row_name) if row_name else None)
    )
    place = _place(plan_id, fact, name)
    row = next((r for r in rows if r.holds(forms, row_only, plan_id, place)), None)
    if row is None and category:
        row = next((r for r in rows if r.category == category and plan_id not in r.facts), None)
    if row is None:
        row = _Row(category)
        rows.append(row)
    row.add(plan_id, fact, name, forms, row_only, place=place)


def _ident(*parts: str) -> str:
    return hashlib.sha256("|".join(parts).encode()).hexdigest()[:20]


def _plan_facts(plan: ComparePlan, x: Extraction) -> list[Fact]:
    """The plan's facts in document order: shared ones and its own level's, filed under
    the plan's column."""
    return [
        f.model_copy(update={"plan_id": plan.plan_id})
        for f in x.facts
        if f.qualifiers.plan_level_id in (None, plan.level_id)
        and f.state is not FactState.NOT_MENTIONED
    ]


def _provenance(x: Extraction) -> Provenance:
    return Provenance(parser=x.parser, created_at=datetime.now(UTC))


STOP = frozenset(
    "a an and are as at be by for from have if in is it of on or the to you your with "
    "need needs".split()
)
WINDOW = 10  # a printed name's words lie within this many words per word of the name


def _printed_on(tokens: tuple[str, ...], page: list[str]) -> bool:
    """Every content word of the name is printed close together on the page (table text
    interleaves columns, so the words need not be adjacent)."""
    words = {t for t in tokens if t not in STOP} or set(tokens)
    if not words:
        return False
    span = max(12, WINDOW * len(words))
    hits = [i for i, w in enumerate(page) if w in words]
    for i, start in enumerate(hits):
        seen = {page[j] for j in hits[i:] if j - start < span}
        if seen >= words:
            return True
    return False


_SBC_GROUP = re.compile(r"^if (?:you|your)\b", re.I)


def sbc_row(name: str) -> str:
    """The row of an SBC chart label printed after its group heading ("If you are
    pregnant Office visits" -> "Office visits"): from the last word with a capital first
    letter that follows a lower-case word. Empty for any other name."""
    if not _SBC_GROUP.match(name):
        return ""
    words = name.split()
    for i in range(len(words) - 1, 0, -1):
        if words[i][:1].isupper() and words[i - 1][:1].islower():
            return " ".join(words[i:])
    return ""


def _search(doc: CompareDocument, category: str | None, names: Iterable[str]) -> int | None:
    """The first page that prints the benefit: the extraction's own dictionary search for
    a category, then any of the row's printed names (their words close together) in the
    page text."""
    x = doc.extraction
    if category:
        page = x.category_search.get(category)
        if page is not None:
            return page

    wanted = [name_tokens(v) for n in names for v in (n, sbc_row(n)) if v]
    own = {name_tokens(n) for n in names}
    for f in x.facts:  # the document states it for another of its levels: send the user there
        name = benefit_name(f.benefit_label)
        if (category and category_of(name) == category) or name_tokens(name) in own:
            page = f.evidence[0].page if f.evidence else f.check_page
            if page is not None:
                return page
    for number, text in enumerate(doc.pages, start=1):
        printed = [t for w in text.split() if (t := norm(w))]
        if any(_printed_on(t, printed) for t in wanted):
            return number
    return None


def _absent(
    plan: ComparePlan,
    *,
    doc: CompareDocument,
    row: _Row,
    row_id: str,
    label: str,
    stating: list[str],
) -> Fact:
    """The cell of a plan that states no fact for the benefit, after the search."""
    x = doc.extraction
    page = _search(doc, row.category, row.names)
    scanned = x.document_class.scanned_pages if x.document_class else []
    if page is None and scanned:
        page = scanned[0]  # a page the readers could not read: never "not mentioned"
    base = {
        "plan_id": plan.plan_id,
        "benefit_label": label,
        "category_key": row.category,
        "provenance": _provenance(x),
    }
    if page is not None:
        return Fact(
            id=f"cc-{_ident(plan.plan_id, row_id)}",
            state=FactState.COULDNT_CONFIRM,
            check_page=page,
            **base,
        )
    return Fact(
        id=f"nm-{_ident(plan.plan_id, row_id)}",
        state=FactState.NOT_MENTIONED,
        searched_document=True,
        mentioned_by_plan_ids=stating,
        **base,
    )


def _by_tier(facts: list[Fact]) -> dict[NetworkTier, list[Fact]]:
    out: dict[NetworkTier, list[Fact]] = {}
    for f in facts:
        out.setdefault(f.qualifiers.network_tier, []).append(f)
    return out


def _bases(facts: list[Fact]) -> frozenset[Basis]:
    return frozenset(
        f.value.basis
        for f in facts
        if f.state is FactState.VERIFIED and f.value and f.value.basis not in NO_BASIS
    )


# punctuation that is not between two digits ("$1,500", "80/20" and "2.5" keep theirs);
# signs that change a value ($ % + < > and their kin) are never punctuation here
_PUNCTUATION = re.compile(r"(?<!\d)[^\w\s$€£%+<>≤≥=]|[^\w\s$€£%+<>≤≥=](?!\d)")


def _bare(text: str | None) -> str | None:
    return None if text is None else " ".join(_PUNCTUATION.sub(" ", text).split())


def _shown(facts: list[Fact]) -> list[Fact]:
    """One plan's facts of a row, the cell's first: verified first, then not covered,
    conflicting, couldn't confirm, in document order inside each state (sorted is stable);
    then the first that is not out of network moves to the front, if there is one."""
    ordered = sorted(facts, key=lambda f: STATE_ORDER.get(f.state, 9))
    out = NetworkTier.OUT_OF_NETWORK
    first = next((f for f in ordered if f.qualifiers.network_tier is not out), ordered[0])
    return [first, *(f for f in ordered if f is not first)]


def _values(facts: list[Fact]) -> frozenset[tuple[object, ...]]:
    return frozenset(
        (f.value.kind, f.value.number, f.value.currency, _bare(f.value.text), f.value.basis)
        for f in facts
        if f.state is FactState.VERIFIED and f.value
    )


def _markers(details: dict[str, list[Fact]]) -> list[RowMarker]:
    """Different basis and differs, from verified values only (module docstring)."""
    pairs: list[tuple[list[Fact], list[Fact]]] = []
    plans = list(details.values())
    for i in range(len(plans)):
        for j in range(i + 1, len(plans)):
            a, b = _by_tier(plans[i]), _by_tier(plans[j])
            common = [t for t in a if t in b]
            if common:
                pairs += [(a[t], b[t]) for t in common]
            else:
                pairs.append((plans[i], plans[j]))
    out = []
    if any(_bases(a) and _bases(b) and _bases(a) != _bases(b) for a, b in pairs):
        out.append(RowMarker.DIFFERENT_BASIS)
    verified = [_values(a) and _values(b) and _values(a) != _values(b) for a, b in pairs]

    def states(fs: list[Fact]) -> set[FactState]:
        return {f.state for f in fs} & {FactState.VERIFIED, FactState.NOT_COVERED}

    covered_vs_not = any(
        len(states(a) | states(b)) == 2 and states(a) != states(b) for a, b in pairs
    )
    if any(verified) or covered_vs_not or RowMarker.DIFFERENT_BASIS in out:
        out.insert(0, RowMarker.DIFFERS)
    return out


def compare(request: CompareRequest) -> Comparison:
    docs = {d.extraction.document_sha256: d for d in request.documents}
    plan_ids = [p.plan_id for p in request.plans]
    rows: list[_Row] = []
    for plan in request.plans:
        x = docs[plan.document_sha256].extraction
        facts = _plan_facts(plan, x)
        headings = group_headings(benefit_name(f.benefit_label) for f in facts)
        sbc = x.document_class is not None and x.document_class.kind is DocumentKind.SBC
        for f in facts:
            _assign(rows, plan.plan_id, f, headings, sbc=sbc)
    out: list[tuple[int, float, int, ComparisonRow]] = []
    for order, row in enumerate(rows):
        category = BY_KEY.get(row.category) if row.category else None
        shared_category = category and sum(r.category == row.category for r in rows) == 1
        label = category.name if category and shared_category else row.names[0]
        tier = category.tier if category else 3
        row_id = _ident(row.category or "", *row.names[:1])
        details = {pid: _shown(fs) for pid, fs in row.facts.items()}
        stating = [pid for pid in plan_ids if pid in details]
        cells: dict[str, Fact] = {}
        for plan in request.plans:
            if plan.plan_id in details:
                cells[plan.plan_id] = details[plan.plan_id][0]
            else:
                cells[plan.plan_id] = _absent(
                    plan,
                    doc=docs[plan.document_sha256],
                    row=row,
                    row_id=row_id,
                    label=label,
                    stating=stating,
                )
        said = [pid for pid in plan_ids if cells[pid].state is not FactState.NOT_MENTIONED]
        section = (
            Section.IN_ALL
            if len(said) == len(plan_ids)
            else Section.ONLY_ONE
            if len(said) == 1
            else Section.IN_SOME
        )
        markers = _markers(details)
        weight = TIER_WEIGHT[tier] * (DIFFERS_BOOST if RowMarker.DIFFERS in markers else 1.0)
        out.append(
            (
                tier,
                -weight,
                order,
                ComparisonRow(
                    key=f"row-{row_id}",
                    label=label,
                    category_key=row.category,
                    group=GROUPS[tier],
                    weight=weight,
                    section=section,
                    cells=cells,
                    details=details,
                    markers=markers,
                ),
            )
        )
    out.sort(key=lambda t: t[:3])
    return Comparison(plan_ids=plan_ids, rows=[r for *_, r in out])
