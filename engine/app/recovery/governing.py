"""Governing context beyond the fact's own row and page (P1-01).

A fact's printed row is not always where its conditions live: a value says "see the
Durable Medical Equipment section", a footnote is defined pages later, an exclusion list
at the end of the document names the service. This module retrieves that context from
the same document and attaches it only through a printed, checkable relation.

Retrieval mirrors the web app's RAG (``web/app/lib/rag``): page-preserving text units
with their nearest section heading, a lexical BM25 leg, and Reciprocal Rank Fusion with
the same fixed ``k = 60`` (``fusion.ts``). The second leg here is structural (same
section, then page distance) instead of embeddings: a single document needs no vector
store and no new provider. Ranking only *finds* candidates; it is never evidence.

What it does to a verified fact (table or clause):

* **cross-reference, in this document** ("See … section", "See the <Name> chart
  below"): the target heading is located by printed text (a
  named chart/table/list: the one heading or table header cell that starts with the
  whole name, in the stated direction; a header repeated on consecutive pages is one
  chart, any other second match is ambiguous); the section's first block is
  attached as governing context and the open condition is replaced by
  ``cross_reference_located`` (the judge still reads the attached text). A target that
  cannot be located stays ``cross_reference_unresolved``. "See" and "refer to" read alike;
  a section is the one heading that starts with the whole printed name, never one that
  only contains it. Fail closed (owner, b4 step 2): every reference in every sentence
  must be located on its own - one located reference never clears another that is not
  found, a sentence with nothing the locator reads stays held, and a reference followed
  by words that place it elsewhere ("… section of the Certificate", "page 4 of your
  certificate", "… under your booklet"; only "of/in this …" names this document) is
  never located here. A printed page counter ("Page 2 of 7") points nowhere: it neither
  locates nor clears a real reference beside it. A reference counts as found only when
  its target's printed text is attached here and so reaches the judge (owner, batch b5):
  a bare page ("see page 3", "the chart starting on page 2") names no text beyond the
  page number, so it stays held, and a named chart's stated page never stands in for
  the chart's printed header.
* **cross-reference to outside material** (a URL, a phone number, "your plan
  document"): ``external_reference`` - it cannot be resolved here and stays open.
* **proven outside** (``outside_reference``, owner 2026-12-12, beta.1 plan 2 lane X): every
  sentence printed with the fact that sends the reader elsewhere names outside material
  (as above) or a document this PDF never prints apart from such references ("refer to
  your preventive schedule"), and none points into this document (a section, a page, a
  chart, "below", "this policy"). Then the fact may be the yellow "depends on another
  document" (restrictions.yellow_kind); anything unproven stays plain.
* **possible exclusion**: an item of the document's exclusion list shares a distinctive
  printed word with the fact's row label -> recorded as a retrieval candidate and shown
  to the semantic judge, which can only veto. Not an open condition and never attached
  as a restriction: sharing a word is not proof (measured: it over-flags).
* **definitions**: a printed "Term: …" / "Term means …" line in a definitions section
  for a term used in the fact is attached as supporting context (not a condition).
"""

import math
import re
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass, field

from app.reconcile.layout import PageLayout, Word, norm
from app.recovery.restrictions import CROSS_REFERENCE

RRF_K = 60  # web/app/lib/rag/fusion.ts
_TOKEN = re.compile(r"[a-z0-9]+")
_STOP = frozenset(
    "the a an of and or for to in on at by with your you this that is are be your plan "
    "care services service provider providers network covered coverage cost costs pay "
    "visit visits other per may not no yes".split()
)
_EXTERNAL = re.compile(
    r"www\.|https?:|[\w.-]+\.(?:com|gov|org|net)\b|plan document|policy (?:document|"
    r"certificate)|certificate of coverage|summary plan description|evidence of coverage|"
    r"benefit booklet|\bcall\s+(?:us\s+)?(?:at\s+)?(?:1[-\s.])?\(?\d{3}",
    re.I,
)
# A named chart/table/list ("See the Common Medical Events chart below"): the name is a
# printed title, so it starts with a capital letter (no re.I on the name).
_NAMED_REF = re.compile(
    r"\b(?i:see|refer\s+to)\s+(?i:the\s+)?(?P<name>[A-Z][\w &/'\u2019-]{2,60}?)\s+"
    r"(?i:chart|table|list|grid)\b"
    r"(?:\s+(?P<where>(?i:below|above|(?:starting\s+)?on\s+page\s+(?P<page>\d{1,3}))))?"
)
# outside_reference: a sentence that points into this document, or names it ("this policy")
_IN_DOCUMENT = re.compile(
    r"\b(?:below|above|herein|hereafter)\b|(?<![\w-])sections?\b|\bpages?\s+\d|"
    r"\b(?:chart|table|grid|appendix|glossary|article)\b|"
    r"\bth(?:is|ese)\s+(?:[\w\u2019'-]+\s+){0,2}?(?:document|summary|brochure|booklet|policy|"
    r"certificate|evidence of coverage|schedule|contract|guide|handbook)\b",
    re.I,
)
_DOCUMENT_NOUN = (
    r"(?:schedule|policy|booklet|handbook|guide|formulary|contract|agreement|rider|"
    r"endorsement|certificate|document)s?"
)
# "see / refer to [the] <Name> section": a section of this document only when nothing
# after it names other material (``_ELSEWHERE``)
_SECTION_REF = re.compile(
    r"\b(?:see|refer(?:s|red)?\s+to)\s+(?:the\s+)?([A-Z][\w &/-]{2,60}?)\s+section\b", re.I
)
# a page reference with the words that send the reader there ("see the chart starting
# on page 2"), or the bare page number
_PAGE_PHRASE = re.compile(
    r"(?:\b(?:see|refer(?:s|red)?\s+to)\b[^.;:]{0,60}?)?\bpage\s+(\d{1,3})\b", re.I
)
# Fail closed: words right after a reference that place it somewhere ("… of the
# Certificate", "… under your benefit booklet", "… in a separate guide") make it a
# reference to other material unless they name this document ("in this summary").
_ELSEWHERE = re.compile(
    r"\s*,?\s*(?:of|in|within|under|from|inside|per|at)\b(?!\s+th(?:is|ese)\b)", re.I
)
# "… of this summary": the words that name this document right after a reference
_THIS_DOCUMENT = re.compile(
    r"^\s*(?:of|in)\s+th(?:is|ese)\s+(?:[\w\u2019'-]+\s+){0,2}?"
    r"(?:document|summary|brochure|booklet|policy|certificate|schedule|guide)s?\b",
    re.I,
)
_NAME_STOPS = frozenset(
    "for to a an at on in with and or of by from the your our see refer check".split()
)
_NOT_A_NAME_WORD = r"(?!(?:for|to|a|an|at|on|in|with|and|or|of|by|from|the|your|our)\b)"
# "see / refer to [the|your|our] <up to 5 words> <document noun>": a named document
_NAMED_DOCUMENT = re.compile(
    r"\b(?:see|refer(?:s|red)?\s+to)\s+(?:the\s+|your\s+|our\s+)?"
    rf"(?P<name>(?:{_NOT_A_NAME_WORD}[\w\u2019'-]+\s+){{0,5}}?{_DOCUMENT_NOUN})\b",
    re.I,
)
# Information pointers (accuracy batch, 2026-12-28): a sentence that only says where to
# read more states no condition of its own. The whole sentence must read as one of these.
_INFO = r"(?:more|additional|further)\s+(?:information|details?)"
_URL = r"(?:https?://|www\.)\S+|[\w-]+(?:\.[\w-]+)*\.(?:com|gov|org|net)\b\S*"
_POINTER = re.compile(
    rf"(?P<before>.*?)\W*\b(?:please\s+)?(?:"
    rf"(?:see|refer\s+to)\s+(?P<target>[^;:]{{2,80}}?)\s+for\s+{_INFO}"
    rf"(?:\s+(?:about|on|regarding)\s+(?P<topic>[^;:]{{2,80}}?))?"
    rf"|for\s+{_INFO}(?:\s+(?:about|on|regarding)\s+(?P<topic2>[^;:]{{2,80}}?))?,?\s+"
    rf"(?:please\s+)?(?:see|refer\s+to|visit|go\s+to)\s+(?:{_URL})"
    rf"|for\s+{_INFO},?\s+(?:see|refer\s+to)\s+(?P<target2>[^;:]{{2,60}}?)\s+at\s+"
    rf"(?:{_URL})(?:\s+[\w-]+/)?"  # an address broken over two printed lines
    rf"|see\s+a\s+list\s+of\s+covered\s+preventive\s+services\s+at\s+(?:{_URL})"
    r")\s*[.;]?\s*",
    re.I,
)
# A starred note ("*See Prescription Drug section") says what the page's own footnote for
# the star says. The SBC form's footnote is itself an information pointer.
_STAR_FOOTNOTE = re.compile(
    rf"\W*?(?P<star>\*)?\s*for\s+{_INFO}\s+about\s+limitations\s+and\s+exceptions,?\s+see\b", re.I
)
_STAR_GAP = 18.0  # points: a quarter inch
_STAR_NOTE = re.compile(r"\*\s*see\s+(?P<name>[A-Z][\w &/-]{2,60}?)\s+section\s*\.?\s*", re.I)
# ... unless what it points to for more is itself a condition of the value
_CONDITION_WORD = re.compile(
    r"limit|exclu|except|restrict|authori[sz]|certification|approv|requir|eligib|charge|"
    r"\bcosts?\b|copay|coinsurance|deductible|maximum|not\s+cover|penalt|\bpay",
    re.I,
)
# The only words allowed before a pointer in its sentence: a condition printed whole
_WHOLE_CONDITION = re.compile(
    r"\W*(?:prior\s+authorization|pre-?authorization|pre-?certification)\s+"
    r"(?:may\s+be|is)\s+required\W*",
    re.I,
)
# "Limits apply." names a condition without saying it: a pointer beside it stays held
_UNSAID_CONDITION = re.compile(
    r"\b(?:limits?|limitations?|restrictions?|exclusions?|exceptions?|conditions?)\s+"
    r"(?:may\s+|also\s+)?apply\b",
    re.I,
)
_REFERRED = ("see", "refer to", "refers to", "referred to", "check")
# a printed page counter ("Page 3 of 7", a footer read into a note) points nowhere
_PAGE_COUNTER = re.compile(
    r"(?<!see )(?<!on )(?<!to )(?<!at )\bpage\s+\d{1,3}\s+of\s+\d{1,3}\b", re.I
)
_DETERMINERS = ("the", "your", "our")
_SENTENCE = re.compile(r"(?<=[.;!?])\s+")
_MAX_WORDS = 1000  # FoundNotConfirmed.reference_words: printed words are never cut
_EXCLUSION_HEADING = re.compile(r"exclu|not cover|does not cover|doesn.t cover", re.I)
_DEFINITION_HEADING = re.compile(r"definition|glossary|terms you should know", re.I)


@dataclass(frozen=True)
class Unit:
    """A printed block: lines that belong together, with its page and section."""

    page: int
    text: str
    box: tuple[float, float, float, float]
    section: str  # nearest preceding heading ("" when none)
    is_heading: bool


@dataclass
class Governing:
    context: list[tuple[int, str]] = field(default_factory=list)  # (page, printed text)
    definitions: list[tuple[int, str]] = field(default_factory=list)
    exclusions: list[tuple[int, str]] = field(default_factory=list)  # possible, not proven
    conditions_add: list[str] = field(default_factory=list)
    conditions_remove: list[str] = field(default_factory=list)


def _rows(layout: PageLayout) -> list[list[Word]]:
    """Line segments: words on one line, split where a wide gap separates columns."""
    lines: list[list[Word]] = []
    for w in sorted(layout.words, key=lambda w: (w.box.top, w.box.x0)):
        if lines and abs(lines[-1][0].box.top - w.box.top) <= 2.5:
            lines[-1].append(w)
        else:
            lines.append([w])
    out: list[list[Word]] = []
    for line in lines:
        line.sort(key=lambda w: w.box.x0)
        height = max(line[0].box.bottom - line[0].box.top, 6.0)
        seg = [line[0]]
        for w in line[1:]:
            if w.box.x0 - seg[-1].box.x1 > 2.5 * height:
                out.append(seg)
                seg = []
            seg.append(w)
        out.append(seg)
    return out


def _heading_like(text: str) -> bool:
    words = text.split()
    if re.match(r"\W*see\b", text, re.I):  # a reference line is never a heading
        return False
    if not 1 <= len(words) <= 9 or text.rstrip().endswith((".", ",", ";")):
        return False
    letters = [c for c in text if c.isalpha()]
    caps = sum(c.isupper() for c in letters) / max(1, len(letters))
    titled = sum(w[:1].isupper() for w in words if w[:1].isalpha()) / max(1, len(words))
    return caps > 0.6 or titled > 0.7 or text.rstrip().endswith(":")


def _unit(page: int, block: list[list[Word]], section: str) -> Unit:
    words = [w for r in block for w in r]
    text = " ".join(w.text for w in words)
    box = (
        min(w.box.x0 for w in words),
        min(w.box.top for w in words),
        max(w.box.x1 for w in words),
        max(w.box.bottom for w in words),
    )
    heading = len(block) == 1 and _heading_like(text)
    return Unit(page, text, box, text if heading else section, heading)  # section: caller


def _blocks(layout: PageLayout) -> list[list[list[Word]]]:
    """Segments joined into blocks per column: a segment continues the open block whose
    last segment sits directly above it with the same left edge."""
    blocks: list[list[list[Word]]] = []
    for seg in sorted(_rows(layout), key=lambda r: (r[0].box.top, r[0].box.x0)):
        height = max(seg[0].box.bottom - seg[0].box.top, 6.0)
        for block in reversed(blocks):
            prev = block[-1]
            gap = seg[0].box.top - prev[0].box.bottom
            if -1 <= gap <= 0.9 * height and abs(seg[0].box.x0 - block[0][0].box.x0) <= 20:
                block.append(seg)
                break
        else:
            blocks.append([seg])
    return sorted(blocks, key=lambda b: (b[0][0].box.top, b[0][0].box.x0))


def _section_for(box: tuple[float, float, float, float], heads: list[Unit], carried: str) -> str:
    """Nearest heading above the block in its own column on this page, else the section
    carried over from earlier pages (two columns must not share a heading)."""
    above = [h for h in heads if h.box[3] <= box[1] + 1 and h.box[0] < box[2] and box[0] < h.box[2]]
    return max(above, key=lambda h: h.box[3]).text if above else carried


def units(layouts: Sequence[PageLayout]) -> list[Unit]:
    """Blocks of lines per column; a heading-like one-line block (or a heading set tight
    above prose) names the section of the blocks below it in its column."""
    out: list[Unit] = []
    carried = ""
    for layout in layouts:
        heads: list[Unit] = []
        for block in _blocks(layout):
            first = " ".join(w.text for w in block[0])
            second = " ".join(w.text for w in block[1]) if len(block) > 1 else ""
            prose = len(second.split()) >= 5 or second.rstrip().endswith(".")
            parts = [block]
            if second and prose and _heading_like(first) and not _heading_like(second):
                parts = [block[:1], block[1:]]  # a heading set tight above prose
            for part in parts:
                unit = _unit(layout.number, part, "")
                if unit.is_heading:
                    heads.append(unit)
                    out.append(unit)
                    continue
                out.append(
                    Unit(
                        unit.page,
                        unit.text,
                        unit.box,
                        _section_for(unit.box, heads, carried),
                        False,
                    )
                )
        if heads:
            carried = max(heads, key=lambda h: h.box[3]).text
    return out


# ------------------------------------------------------------------ retrieval


def _terms(text: str) -> list[str]:
    return [t for t in _TOKEN.findall(text.lower()) if t not in _STOP and len(t) > 2]


def bm25(query: str, docs: Sequence[Unit], k1: float = 1.2, b: float = 0.75) -> list[int]:
    """Indices of ``docs`` by BM25 score (the lexical leg), best first, score > 0 only."""
    toks = [_terms(d.text) for d in docs]
    avg = sum(map(len, toks)) / max(1, len(toks))
    df: Counter[str] = Counter(t for ts in toks for t in set(ts))
    n = len(docs)
    q = set(_terms(query))
    scores = []
    for i, ts in enumerate(toks):
        tf = Counter(ts)
        s = 0.0
        for t in q & tf.keys():
            idf = math.log(1 + (n - df[t] + 0.5) / (df[t] + 0.5))
            s += idf * tf[t] * (k1 + 1) / (tf[t] + k1 * (1 - b + b * len(ts) / max(avg, 1)))
        if s > 0:
            scores.append((s, i))
    return [i for _s, i in sorted(scores, reverse=True)]


def rrf(*legs: Sequence[int]) -> list[int]:
    """Reciprocal Rank Fusion, k = 60 fixed (web/app/lib/rag/fusion.ts)."""
    score: dict[int, float] = {}
    for leg in legs:
        for rank, i in enumerate(leg):
            score[i] = score.get(i, 0.0) + 1.0 / (RRF_K + rank + 1)
    return sorted(score, key=lambda i: -score[i])


def retrieve(
    query: str, all_units: Sequence[Unit], page: int, section: str, k: int = 3
) -> list[Unit]:
    """Candidates only (never evidence): lexical leg fused with a structural leg."""
    lexical = bm25(query, all_units)
    structural = sorted(
        lexical, key=lambda i: (all_units[i].section != section, abs(all_units[i].page - page))
    )
    return [all_units[i] for i in rrf(lexical, structural)[:k]]


# -------------------------------------------------------------- attachments


def _section_body(all_units: Sequence[Unit], heading: Unit) -> Unit | None:
    i = all_units.index(heading)
    for u in all_units[i + 1 :]:
        if u.is_heading:
            return None
        return u
    return None


def _distinctive(label: str) -> set[str]:
    return {t for t in _terms(label) if len(t) >= 5}


def _singular(token: str) -> str:
    return token[:-1] if len(token) > 3 and token.endswith("s") else token


def _starts_with_phrase(text: str, name: str) -> bool:
    """``text`` begins with the whole printed phrase ``name`` (word by word, a plural
    printed as a singular or the reverse), never a word found somewhere inside it."""
    printed = [_singular(t) for t in _TOKEN.findall(text.lower())]
    wanted = [_singular(t) for t in _TOKEN.findall(name.lower())]
    return bool(wanted) and printed[: len(wanted)] == wanted


def _named_target(
    all_units: Sequence[Unit], name: str, where: str, on_page: int | None, page: int | None
) -> Unit | None:
    """The one printed label (a heading, or a table's header cell) that starts with the
    named phrase, where the reference says it is. A chart whose header repeats on each
    of consecutive pages is one target (its first printing); any other second match is
    ambiguous -> None (fail closed)."""
    found = [u for u in all_units if _heading_like(u.text) and _starts_with_phrase(u.text, name)]
    where = where.lower()
    if on_page is None and where in ("below", "above"):
        if page is None:
            return None  # the direction cannot be checked without the reference's page
        found = [u for u in found if (u.page >= page if where == "below" else u.page <= page)]
    if not found:
        return None
    pages = [u.page for u in found]
    one_run = len({norm(u.text) for u in found}) == 1 and pages == list(
        range(pages[0], pages[0] + len(pages))
    )
    if not one_run or (on_page is not None and pages[0] != on_page):
        return None
    return found[0]


def _attach(g: Governing, all_units: Sequence[Unit], target: Unit) -> None:
    body = _section_body(all_units, target)
    g.context.append((target.page, target.text))
    if body is not None:
        g.context.append((body.page, body.text))


def _locate(
    g: Governing, sentence: str, all_units: Sequence[Unit], n_pages: int, page: int | None
) -> bool:
    """One reference sentence is located only when every reference in it points at a
    target printed in this document (each found by its printed words and attached to
    ``g`` for the judge) and, with those references masked, nothing else in the sentence
    still sends the reader elsewhere. A sentence with no reference the locator reads, a
    target not found or ambiguous, or a reference placed in other material ("page 4 of
    your certificate") -> False (fail closed)."""
    spans: list[tuple[int, int]] = []
    ok = True

    def here(m: re.Match[str]) -> bool:
        return not _ELSEWHERE.match(sentence, m.end())

    for ref in _NAMED_REF.finditer(sentence):
        spans.append(ref.span())
        on_page = int(ref.group("page")) if ref.group("page") else None
        target = _named_target(
            all_units, ref.group("name"), ref.group("where") or "", on_page, page
        )
        if target is not None and here(ref):
            _attach(g, all_units, target)
        else:
            ok = False  # a named chart not found: its stated page alone is no proof (b5)
    for ref in _SECTION_REF.finditer(sentence):
        spans.append(ref.span())
        heads = [u for u in all_units if u.is_heading and _starts_with_phrase(u.text, ref.group(1))]
        if len(heads) == 1 and here(ref):  # one printed heading; several -> ambiguous
            _attach(g, all_units, heads[0])
        else:
            ok = False
    for ref in _PAGE_PHRASE.finditer(sentence):
        if any(a <= ref.start(1) < b for a, b in spans):
            continue  # the page of a named chart above: part of that reference
        spans.append(ref.span())
        # owner b5 ("see page N": tighten): a page number names no printed text to attach,
        # and an arbitrary block of that page is no proof -> the reference stays held
        ok = False
    spans.sort()
    rest = sentence
    for a, b in spans:
        rest = rest[:a] + " " * (b - a) + rest[b:]
    # the words after each reference, read as if they too followed "see" ("… section
    # and your preventive schedule"): another target there is not located
    tails = [
        sentence[b : (spans[i + 1][0] if i + 1 < len(spans) else None)]
        for i, (_a, b) in enumerate(spans)
    ]
    more = any(CROSS_REFERENCE.search(f"see {_THIS_DOCUMENT.sub('', t).strip()}") for t in tails)
    return ok and bool(spans) and not more and not CROSS_REFERENCE.search(rest)


def _only_information(sentence: str) -> bool:
    """The sentence only says where to read more: it names no condition, points at
    nothing in this document, and says nothing else but a condition printed whole."""
    m = _POINTER.fullmatch(sentence)
    if m is None or _IN_DOCUMENT.search(sentence):
        return False
    before = m.group("before").strip(" \u2020*")
    if before and not _WHOLE_CONDITION.fullmatch(before):
        return False
    named = " ".join(
        filter(None, (m.group("target"), m.group("target2"), m.group("topic"), m.group("topic2")))
    )
    return not _CONDITION_WORD.search(named)


def starred_pages(all_units: Sequence[Unit], layouts: Sequence[PageLayout]) -> frozenset[int]:
    """The pages that print the SBC form's starred footnote, "* For more information about
    limitations and exceptions, see ...": the star on the footnote's line, just left of it."""
    signs = {
        layout.number: [w.box for w in layout.marks if w.text.strip("[( ") == "*"]
        for layout in layouts
    }
    return frozenset(
        u.page
        for u in all_units
        if (m := _STAR_FOOTNOTE.match(u.text))
        and (
            m["star"]
            or any(
                s.top < u.box[3] and u.box[1] < s.bottom and -1 <= u.box[0] - s.x1 <= _STAR_GAP
                for s in signs.get(u.page, [])
            )
        )
    )


def _without_star_notes(text: str) -> str:
    """``text`` without its starred section names; the caller has seen the footnote."""
    return _STAR_NOTE.sub(lambda m: m[0] if _CONDITION_WORD.search(m["name"]) else " ", text)


def _without_pointers(texts: Sequence[str], *, starred: bool = False) -> list[str]:
    """``texts`` without the sentences that only point to more information. They stay
    printed with the fact and stay in front of the judge; they just hold nothing. Each
    text is read on its own: a value without a full stop is not part of the sentence
    printed in the next cell."""
    if any(_UNSAID_CONDITION.search(t) for t in texts):
        return list(texts)
    if starred:
        texts = [_without_star_notes(t) for t in texts]
    return [" ".join(s for s in _SENTENCE.split(t) if not _only_information(s)) for t in texts]


def _cross_references(
    g: Governing,
    texts: Sequence[str],
    all_units: Sequence[Unit],
    n_pages: int,
    page: int | None = None,
    *,
    pointers: bool = False,
    starred: bool = False,
) -> None:
    """Every sentence that sends the reader elsewhere must be located in this document
    before the row's reference condition is cleared: one located reference never clears
    another that is not (not found -> stays held). A printed page counter ("Page 2 of 7")
    points nowhere: it neither locates nor holds. ``pointers`` (an SBC): a sentence that
    only says where to read more holds nothing either (``_only_information``)."""
    joined = [" ".join(t.split()) for t in texts]
    whole = " ".join(joined)
    text = " ".join(_without_pointers(joined, starred=starred)) if pointers else whole
    masked = _PAGE_COUNTER.sub(" ", text)
    refs = [s for s in _SENTENCE.split(masked) if CROSS_REFERENCE.search(s)]
    located = [_locate(g, s, all_units, n_pages, page) for s in refs]
    if text != whole and not CROSS_REFERENCE.search(masked) and not _EXTERNAL.search(text):
        g.conditions_remove.append("cross_reference_unresolved")
    elif _EXTERNAL.search(text):
        g.conditions_add.append("external_reference")  # outside material: stays open
        g.conditions_remove.append("cross_reference_unresolved")
    elif (
        all(located) if refs else _PAGE_COUNTER.search(text) and not CROSS_REFERENCE.search(masked)
    ):
        g.conditions_add.append("cross_reference_located")
        g.conditions_remove.append("cross_reference_unresolved")


def outside_reference(
    texts: Sequence[tuple[int, str]], all_units: Sequence[Unit], *, text_complete: bool = True
) -> tuple[int, tuple[str, ...]] | None:
    """(page, printed sentences) when every sentence in ``texts`` - (page, printed text):
    the fact's value, its row's governing text, its footnotes - that sends the reader
    elsewhere is proven to point outside this document, all printed on one page; else
    None (fail closed: no reference, one into this document or unproven, several pages,
    or words too long to quote whole). A printed page number always reads as a pointer
    into this document. ``text_complete`` False (a page without a text layer): a named
    document can never be proven absent from this PDF, so only outside material counts."""
    found: dict[int, dict[str, None]] = {}
    for page, text in texts:
        for sentence in _SENTENCE.split(" ".join(text.split())):
            words = _PAGE_COUNTER.sub(" ", sentence)
            if not (CROSS_REFERENCE.search(words) or _EXTERNAL.search(words)):
                continue
            if not _points_outside(words, all_units, text_complete=text_complete):
                return None
            found.setdefault(page, {})[sentence] = None
    if len(found) != 1:
        return None
    ((page, sentences),) = found.items()
    if any(len(s) > _MAX_WORDS for s in sentences):
        return None
    return page, tuple(sentences)


def _points_outside(sentence: str, all_units: Sequence[Unit], *, text_complete: bool) -> bool:
    """One reference sentence names outside material, or a document this PDF never
    prints except where it is referred to - and nothing in this document."""
    if _IN_DOCUMENT.search(sentence):
        return False
    if _EXTERNAL.search(sentence):
        return True
    names = [m.group("name") for m in _NAMED_DOCUMENT.finditer(sentence)]
    return bool(names) and text_complete and all(_only_referred(name, all_units) for name in names)


def _only_referred(name: str, all_units: Sequence[Unit]) -> bool:
    """Every printing of ``name`` in the document is the end of a named document right
    after "see" / "refer to" / "check" (and "the" / "your" / "our"), as ``_NAMED_DOCUMENT``
    reads one
    ("refer to the Women's Health Preventive Schedule" refers to a preventive schedule
    too): the document never prints the thing itself (a heading, a title, a sentence
    about it). Pages read as their units in order, so a name broken over two lines is
    still found."""
    wanted = _TOKEN.findall(name.lower())
    by_page: dict[int, list[str]] = {}
    for u in all_units:
        by_page.setdefault(u.page, []).extend(_TOKEN.findall(u.text.lower()))
    for tokens in by_page.values():
        for i in range(len(tokens) - len(wanted) + 1):
            if tokens[i : i + len(wanted)] == wanted and not _after_reference(tokens, i):
                return False
    return True


def _after_reference(tokens: Sequence[str], i: int) -> bool:
    """``tokens[i:]`` starts within the name of a named document: at most five name words
    (no function word among them) back from ``i``, then an optional "the" / "your" / "our",
    then "see" / "refer to" / "check"."""
    referred = [r.split() for r in _REFERRED]
    for start in range(i, max(-1, i - 6), -1):
        if start < i and tokens[start] in _NAME_STOPS:
            return False
        j = start - 1 if start and tokens[start - 1] in _DETERMINERS else start
        if any(j >= len(r) and list(tokens[j - len(r) : j]) == r for r in referred):
            return True
    return False


def exclusion_items(all_units: Sequence[Unit], layouts: Sequence[PageLayout]) -> list[Unit]:
    """Short list items under an exclusion heading. On a ruled page the item must sit in
    the heading's box (no ruling line between them); elsewhere, in its section."""
    by_page = {lay.number: lay for lay in layouts}
    heads = [u for u in all_units if u.is_heading and _EXCLUSION_HEADING.search(u.text)]
    items: list[Unit] = []
    for u in all_units:
        layout = by_page.get(u.page)
        if layout is None or u.is_heading or len(u.text.split()) > 15:
            continue
        for h in heads:
            if layout.ruled and h.page == u.page and u.box[1] > h.box[1]:
                cx = (u.box[0] + u.box[2]) / 2
                if not layout.h_rule_between(cx, h.box[3], u.box[1]):
                    items.append(u)
                    break
            elif not layout.ruled and u.section == h.text:
                items.append(u)
                break
    return items


def _exclusions(g: Governing, label: str, items: Sequence[Unit]) -> None:
    words = _distinctive(label)
    if not words:
        return
    for u in items:
        if words & set(_terms(u.text)):
            g.exclusions.append((u.page, u.text))
    # Not an open condition: on the validation SBCs a shared word over-flagged unrelated
    # rows and missed lists whose heading wraps. The items go to the semantic judge as
    # possibly relevant text, where they can only veto (meaning incomplete), never confirm.


def _definitions(g: Governing, used: set[str], all_units: Sequence[Unit]) -> None:
    for u in all_units:
        if u.is_heading or not _DEFINITION_HEADING.search(u.section):
            continue
        term = re.match(r"\s*[\"“]?([A-Z][\w\s-]{1,40}?)[\"”]?\s*(?::|\bmeans\b)", u.text)
        if term and set(_terms(term.group(1))) and set(_terms(term.group(1))) <= used:
            g.definitions.append((u.page, u.text))


def resolve(
    *,
    texts: Sequence[str],
    label: str,
    all_units: Sequence[Unit],
    n_pages: int,
    exclusions: Sequence[Unit] = (),
    page: int | None = None,
    pointers: bool = False,
    starred: bool = False,
) -> Governing:
    """Governing context for one fact. ``texts``: its printed value and attached text;
    ``exclusions``: the document's exclusion list items (``exclusion_items``); ``page``:
    the fact's page (a reference "below"/"above" is located only when it is known);
    ``pointers``: release the sentences that only say where to read more (SBCs);
    ``starred``: the page's own footnote says a star means more information."""
    g = Governing()
    _cross_references(g, texts, all_units, n_pages, page, pointers=pointers, starred=starred)
    _exclusions(g, label, exclusions)
    _definitions(g, set(_terms(" ".join((label, *texts)))), all_units)
    return g


__all__ = [
    "Governing",
    "Unit",
    "bm25",
    "exclusion_items",
    "outside_reference",
    "resolve",
    "retrieve",
    "rrf",
    "starred_pages",
    "units",
]
