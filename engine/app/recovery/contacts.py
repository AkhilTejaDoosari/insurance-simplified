"""Insurer and plan contacts as facts, proven from the printed words by code (P5, WP9).

No model is involved. A contact is shown only when its printed words pass a format check
and every one of them is located on the page (its evidence span and box):

* **phone**: a North American number - ten digits (an optional leading 1), area code and
  exchange starting 2-9 - or a vanity number ("1-877-7-NYSHIP") with letters; a
  parenthesised full number right after a vanity number is part of it. A number printed as
  a fax is not a contact (``ContactKind`` has no fax); the relay number 711 is never shown.
* **email**: ``local@domain.tld``.
* **website**: a scheme or ``www.`` address, or a bare domain with a known top-level
  domain. It is read on into the next printed line only where that line starts in the same
  column and the address is unfinished (no top-level domain yet, a trailing joiner such as
  ``-``, or a next piece that starts with ``.``/``/`` or carries a path), or the next line
  is one lower-case word ending the sentence. A sentence word ("If", "*See") never joins.
* **mailing address**: from a street number or P.O. Box to a ZIP code (a state's code or
  name before five digits, an optional "USA"), inside one sentence, at most 160 characters.

**Purpose** (``ContactPurpose``) from the printed words, nearest first: the contact's own
words (since the previous contact in the sentence, up to the next one); then a sentence
opening on general information ("For more information see ...", "For more information
about your coverage") = customer service; then the whole sentence; then a lead-in ending
with a colon (in the same block, or up to four lines above it). Inside each, in order:
pre-approval (prior authorization, pre-certification), emergency assistance (24/7), claims
(submitting or filing a claim, the claims process), customer service named outright
(benefit questions, member services, member portal, student account), any other named use
(rights, grievances, appeals, limitations, the Glossary, provider lists, drugs, privacy,
enrolment, wellness ...) = other, then general information = customer service. Nothing
named = other. The purpose label is the printed sentence (with its lead-in).

**Boilerplate is filtered out** (never shown):
* the relay number 711 and the federal numbers the SBC form prints (HealthCare.gov, EBSA,
  HHS Office for Civil Rights, CCIIO);
* any contact inside a federally required notice: from a line naming one (language access
  services, notice of availability, nondiscrimination, Section 1557 ...) to the page end,
  and on the next pages while they continue it (taglines or notice words, none of the SBC
  form's own headings) - except running lines (a footer or header printed at the same
  height on three or more pages); and any contact in a sentence of a language tagline;
* a ``.gov`` website or email that is not the plan's own: the plan's own is a host printed
  in the plan's "for more information about your coverage" sentence, or a sibling host
  under the same parent domain in a sentence that names no government body;
* a rating agency's website;
* a contact whose owner words name a government body or regulator (a department,
  commissioner, the Marketplace, civil rights, EBSA, CCIIO, "those agencies", a consumer
  assistance program ...): the words since the previous contact in the sentence; a bare
  list (", (800) ..., (614) ...") keeps the owner named before it; a list after "... those
  agencies is:" is theirs; "Contact X" after a sentence naming one is theirs.
"""

import re
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from itertools import pairwise

from app.reconcile.layout import PageLayout, Word
from app.schemas.common import Sha256
from app.schemas.contacts import Contact, ContactKind, ContactPurpose
from app.schemas.document import BBox, TextSpan
from app.schemas.facts import Evidence

__all__ = ["Found", "contacts", "find_contacts", "normal_value"]

ROW_TOL = 2.5  # words this close in top are on one printed line (present._order)
CHUNK_GAP = 8.0  # a wider gap between two words on a line separates two columns
ALIGN = 3.5  # a continuation line starts this close to the line it continues (points)
INDENT_EDGE = 40.0  # a paragraph's next line reaches at least this close to the right edge
WIDE_LINE = 250.0  # a full-width paragraph line is at least this wide (points)
LEAD_SLACK = 40.0  # a lead-in may start or end this far beside the contact (points)
MAX_LABEL = 240  # characters of the printed sentence kept as the purpose label
MAX_ADDRESS = 160

_TLD = r"(?:com|org|gov|net|edu|us|me|info|io|biz)"
_URL_CHARS = r"[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]"
URL_START = re.compile(r"^(?:https?://|www\.)", re.I)
URL_FULL = re.compile(
    rf"^(?:https?://)?(?:[A-Za-z0-9-]+\.)+{_TLD}(?::\d+)?(?:[/?#]{_URL_CHARS}*)?$", re.I
)
BARE_HOST = re.compile(rf"^(?:[A-Za-z0-9-]+\.)+{_TLD}(?:[/?#]|$)", re.I)
HOST_PART = re.compile(r"^[a-z0-9-]+(?:\.[A-Za-z0-9-]+)+$|^[a-z0-9-]{3,}\.$")
TAIL = re.compile(r"^[a-z0-9]+[.]$")  # "lary." alone on the next line ends the address
EMAIL = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$")
JOINERS = tuple("-/._=?&#")

# phones are matched on a line's text (words joined by one space, continuation lines
# joined by one space as well); the separators are a single space, dot or hyphen
_SEP = r"(?:\s?[.\-]\s?|\s)"
PHONE = re.compile(
    rf"(?<![\d$.,/@-])(?:\+?1{_SEP}?)?(?:\((?P<a1>[2-9]\d\d)\)\s?|(?P<a2>[2-9]\d\d){_SEP})"
    rf"[2-9]\d\d{_SEP}\d{{4}}(?![\d%$-]|\.\d|,\d)"
)
VANITY = re.compile(
    r"(?<![\w$.,/@-])(?:1-)?[2-9]\d\d-(?=[0-9A-Z-]*[A-Z])[0-9A-Z]{1,4}-[0-9A-Z]{2,7}(?![\w-])"
    r"(?:\s?\((?:1-\s?)?[2-9]\d\d-\s?\d{3}-\s?\d{4}\))?"
)
FAX_BEFORE = re.compile(r"\bfax\b[^0-9]{0,12}$", re.I)
_STATES = (
    "AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|"
    "NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|"
    "Alabama|Alaska|Arizona|Arkansas|California|Colorado|Connecticut|Delaware|Florida|"
    "Georgia|Hawaii|Idaho|Illinois|Indiana|Iowa|Kansas|Kentucky|Louisiana|Maine|Maryland|"
    "Massachusetts|Michigan|Minnesota|Mississippi|Missouri|Montana|Nebraska|Nevada|"
    "New Hampshire|New Jersey|New Mexico|New York|North Carolina|North Dakota|Ohio|Oklahoma|"
    "Oregon|Pennsylvania|Rhode Island|South Carolina|South Dakota|Tennessee|Texas|Utah|"
    "Vermont|Virginia|Washington|West Virginia|Wisconsin|Wyoming|D\\.C\\."
)
ZIP = re.compile(rf"(?:\b(?:{_STATES}),?\s+)(\d{{5}}(?:-\d{{4}})?)\b(?:,?\s+USA\b)?")
ADDRESS_START = re.compile(r"\b(?:P\.?\s?O\.?\s*Box\s+\d+|\d{1,6}\s+[A-Z0-9][A-Za-z0-9.]*\s)", re.I)

GOVERNMENT = re.compile(
    r"department of|\bdept\.? of|commissioner|insurance division|division of insurance|"
    r"marketplace|healthcare\.gov|office for civil rights|civil rights|employee benefits "
    r"security|\bebsa\b|\bcciio\b|consumer assistance|health and human services|"
    r"department of labor|\bomb\b|paperwork reduction|state insurance|insurance department|"
    r"office of the insurance|ombuds|those agencies|consumer assistance program",
    re.I,
)
RATING = re.compile(
    r"ambest|a\.?\s?m\.?\s?best|standard\s*(?:&|and)\s*poor|spglobal|moodys|moody's|fitch",
    re.I,
)
NOTICE_PAGE = re.compile(
    r"section 1557|discriminat|language assistance|language access|notice of availability|"
    r"interpreter services|aids and services|free language|taglines?",
    re.I,
)
NOTICE_START = re.compile(
    r"language access services|notice of availability|discrimination is against the law|"
    r"we[\u2019']re here for you|it[\u2019']s important we treat you fairly|non-?discrimination|"
    r"complies with applicable federal civil rights|section 1557|"
    r"multi-?language interpreter",
    re.I,
)
FORM_HEADING = re.compile(
    r"about these coverage examples|what you will pay|important questions|"
    r"services you may need|summary of benefits and coverage",
    re.I,
)
TAGLINE = re.compile(
    r"espa[nñ]ol|llame|asistencia|tagalog|中文|navajo|din[eé]\b|deutsch|fran[cç]ais|"
    r"ti[eế]ng vi[eệ]t|русск|한국어|العربية|português|kreyòl|polski|italiano|日本語|"
    r"ATENCI[OÓ]N|para obtener",
    re.I,
)

PRE_APPROVAL = re.compile(
    r"prior authori[sz]|pre-?authori[sz]|pre-?certif|precertif|pre-?approv|"
    r"prior approval",
    re.I,
)
EMERGENCY = re.compile(r"24/7|24 hours|around the clock", re.I)
CLAIMS = re.compile(
    r"submit (?:your |the |a )?claim|claim forms?\b|claims? process|claim filing|"
    r"fil(?:e|ing) a claim|"
    r"send (?:your |the )?claim|mail (?:your |the )?claim",
    re.I,
)
CUSTOMER = re.compile(
    r"for more information about your coverage|complete terms of coverage|"
    r"for more information about (?!limitations|the marketplace|prescription)|"
    r"^\W*for more information\W*$|further information on this plan|benefit questions?|"
    r"customer service|member services|student account|student zone|member portal",
    re.I,
)


@dataclass(frozen=True)
class Found:
    """One printed contact: its words on the page, what it is for and whether it is
    filtered out (``boilerplate`` names the reason; empty = shown)."""

    kind: ContactKind
    value: str
    page: int
    words: tuple[Word, ...]
    purpose: ContactPurpose
    purpose_label: str
    boilerplate: str = ""


# --- printed lines and columns ---------------------------------------------------------


def _rows(layout: PageLayout) -> list[list[Word]]:
    rows: list[list[Word]] = []
    for w in sorted(layout.words, key=lambda w: (w.box.top, w.box.x0)):
        if rows and abs(rows[-1][0].box.top - w.box.top) <= ROW_TOL:
            rows[-1].append(w)
        else:
            rows.append([w])
    return [sorted(r, key=lambda w: w.box.x0) for r in rows]


def _chunks(rows: list[list[Word]], marks: Sequence[Word] = ()) -> list[list[Word]]:
    """Each printed line split into column pieces at wide gaps (a printed mark such as a
    dash inside the gap joins the pieces)."""
    out: list[list[Word]] = []
    for row in rows:
        cur = [row[0]]
        for a, b in pairwise(row):
            bridged = any(
                m.box.x0 >= a.box.x1 - 1
                and m.box.x1 <= b.box.x0 + 1
                and abs(m.box.top - a.box.top) <= ROW_TOL * 2
                for m in marks
            )
            if b.box.x0 - a.box.x1 > CHUNK_GAP and not bridged:
                out.append(cur)
                cur = []
            cur.append(b)
        out.append(cur)
    return out


def _height(w: Word) -> float:
    return max(1.0, w.box.bottom - w.box.top)


def _below(a: list[Word], b: list[Word], layout: PageLayout, first: bool) -> bool:
    """Chunk ``b`` is the next printed line of the column ``a`` is in: it starts where
    ``a`` starts, or - right under a paragraph's indented first line - further left with
    the same right edge (both lines full width)."""
    h = _height(a[0])
    gap = b[0].box.top - a[0].box.bottom
    aligned = abs(b[0].box.x0 - a[0].box.x0) <= ALIGN
    indented = (
        b[0].box.x0 < a[0].box.x0
        and b[-1].box.x1 >= a[-1].box.x1 - INDENT_EDGE
        and a[-1].box.x1 - a[0].box.x0 >= WIDE_LINE
    )
    return (
        b[0].box.top > a[0].box.top + ROW_TOL
        and gap <= 0.9 * h + 1.0
        and (aligned or indented)
        and not layout.h_rule_between(b[0].box.x0 + 1, a[0].box.bottom, b[0].box.top + 1)
    )


def _blocks(layout: PageLayout) -> list[list[list[Word]]]:
    """Column pieces chained into blocks (a paragraph, or the lines of one table cell)."""
    chunks = _chunks(_rows(layout), layout.marks)
    taken: set[int] = set()
    nxt: dict[int, int] = {}
    for i, a in enumerate(chunks):
        for j in range(i + 1, len(chunks)):
            b = chunks[j]
            if b[0].box.top - a[0].box.bottom > 2 * _height(a[0]) + 2:
                break
            if j not in taken and _below(a, b, layout, i not in taken):
                nxt[i] = j
                taken.add(j)
                break
    blocks = []
    for i in range(len(chunks)):
        if i in taken:
            continue
        block, k = [chunks[i]], i
        while k in nxt:
            k = nxt[k]
            block.append(chunks[k])
        blocks.append(block)
    return blocks


def _continuation(layout: PageLayout, line_start: Word, after: Word) -> Word | None:
    """The first word of the next printed line that starts where ``line_start`` does."""
    h = _height(after)
    best: Word | None = None
    for w in layout.words:
        if w.box.top <= after.box.top + ROW_TOL or w.box.top - after.box.bottom > 0.9 * h + 1:
            continue
        if abs(w.box.x0 - line_start.box.x0) <= ALIGN and (
            best is None or w.box.top < best.box.top
        ):
            best = w
    return best


# --- values ------------------------------------------------------------------------------


def _strip(text: str) -> str:
    """Sentence punctuation and brackets around a printed value removed (a closing
    parenthesis is kept when the value opens one)."""
    text = text.lstrip("<'\"[“")
    if text.startswith("(") and text.count("(") > text.count(")"):
        text = text[1:]
    while text and text[-1] in ".,;:!?'\"]>”)":
        if text[-1] == ")" and text.count("(") >= text.count(")"):
            break
        text = text[:-1]
    return text


def _url_needs_more(text: str, nxt: str) -> bool:  # noqa: PLR0911 - one rule per case
    t = _strip(text) if text.endswith((".", ",", ";", ")")) else text
    if not nxt or not re.fullmatch(f"{_URL_CHARS}+", nxt):
        return False
    if text.endswith((".", ",", ";")) and URL_FULL.match(_strip(text)):
        return False  # a sentence ends after the address
    if not URL_FULL.match(t):
        return True  # an unfinished host ("http://www.anthe")
    if nxt.startswith((".", "/")):
        return True
    if not nxt[0].isalnum():
        return False
    if t.endswith(("-", "_", "=", "?", "&", "#", ".")):
        return nxt[0].islower() or nxt[0].isdigit()  # "ifp-" + "providers"
    # after a complete address, only a piece that cannot be a word of the sentence
    piece = bool(re.search(r"[/=.?&#\d_]", nxt) or re.search(r"[A-Z]", nxt[1:]))
    return piece and (t.endswith("/") or "/" in nxt)


def _websites(
    layout: PageLayout,
    line: list[Word],
    line_end: set[int],
    line_start: set[int],
    used: set[int],
) -> Iterable[tuple[str, tuple[Word, ...]]]:
    """Addresses in one column piece of a printed line, read on into the lines below
    while the address is unfinished (``_url_needs_more``)."""
    for w in line:
        if id(w) in used or "@" in w.text:
            continue
        raw = w.text.lstrip("(<'\"[“")
        host_like = id(w) in line_end and HOST_PART.match(raw)
        if not (URL_START.match(raw) or BARE_HOST.match(_strip(raw)) or host_like):
            continue
        words, text, start = [w], raw, line[0]
        while id(words[-1]) in line_end:
            nxt = _continuation(layout, start, words[-1])
            if nxt is None or id(nxt) in used:
                break
            alone = id(nxt) in line_end and id(nxt) in line_start and TAIL.match(nxt.text)
            if not (_url_needs_more(text, nxt.text) or (alone and URL_FULL.match(text))):
                break
            words.append(nxt)
            text += nxt.text
            start = nxt
        value = _strip(text)
        if URL_FULL.match(value):
            used.update(id(x) for x in words)
            yield value, tuple(words)


def _phones(text: str) -> Iterable[tuple[int, int]]:
    seen: list[tuple[int, int]] = []
    for m in VANITY.finditer(text):
        seen.append((m.start(), m.end()))
        yield m.start(), m.end()
    for m in PHONE.finditer(text):
        if any(a <= m.start() < b for a, b in seen):
            continue
        if FAX_BEFORE.search(text[max(0, m.start() - 20) : m.start()]):
            continue
        yield m.start(), m.end()


def normal_value(kind: ContactKind, value: str) -> str:
    """Comparison form: phone digits (keypad letters as digits, a parenthesised full number
    after a vanity number on its own, a leading country 1 dropped); email lower case;
    website lower case without scheme, ``www.`` and trailing slash; address letters and
    digits only."""
    if kind is ContactKind.PHONE:
        inner = re.search(r"\(([^)]*)\)", value)
        if inner and len(re.sub(r"\D", "", inner.group(1))) >= 10:
            value = inner.group(1)
        keypad = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "22233344455566677778889999")
        digits = re.sub(r"\D", "", value.upper().translate(keypad))
        return digits[1:] if len(digits) == 11 and digits.startswith("1") else digits
    if kind is ContactKind.EMAIL:
        return value.lower()
    if kind is ContactKind.WEBSITE:
        v = re.sub(r"^https?://", "", value.lower())
        return re.sub(r"^www\.", "", v).rstrip("/.")
    return re.sub(r"[^a-z0-9]", "", value.lower())


# --- purpose and boilerplate ------------------------------------------------------------

_ABBREV = re.compile(
    r"(?:\b[A-Z]|\b(?:St|Ave|Blvd|Rd|Dr|Inc|Co|Corp|Ltd|No|Mr|Ms|Mrs|Jr|Sr|vs|etc|e\.g|i\.e|"
    r"U\.S|P\.O|D\.C|Ste|Fl|Dept))$"
)


def _sentence_starts(text: str) -> list[int]:
    """Where printed sentences start: after a period, question or exclamation mark
    followed by a space and a capital (not after an abbreviation such as "W." or "U.S."),
    and after a colon followed by a space."""
    out = [0]
    for m in re.finditer(r"([.?!])\s+(?=[A-Z(\"“\[])|:\s+", text):
        if m.group(1) == "." and _ABBREV.search(text[: m.start()]):
            continue
        out.append(m.end())
    return out


def _sentence(text: str, start: int, end: int) -> tuple[int, int]:
    """The printed sentence around [start, end) as offsets into ``text``."""
    left = max((s for s in _sentence_starts(text) if s <= start), default=0)
    right = len(text)
    for m in re.finditer(r"[.?!](?=[\s\])]|$)", text):
        if m.start() >= end - 1 and not _ABBREV.search(text[: m.start()]):
            right = m.end()
            break
    return left, right


def _clean(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


STRONG_CUSTOMER = re.compile(
    r"benefits? questions?|customer service|member services|student account|"
    r"member portal|student zone|for more information about your coverage|"
    r"complete terms of coverage|further information on this plan",
    re.I,
)
OTHER_USE = re.compile(
    r"your rights|rights to|grievance|appeal|limitations|glossary|"
    r"network provider|participating provider|providers? network|find a doctor|"
    r"prescription drug|drug list|formulary|specialty pharmac|pharmacies|privacy|enrol|"
    r"waiver|quote|daily rates|plan documents?|policy document|wellness|transparency|"
    r"paper copy|visa letter|frequently asked|\bfaq\b|copy of your agreement|"
    r"benefit book|preventive services|preventive care",
    re.I,
)
CUSTOMER = re.compile(r"for more information|information about|questions", re.I)
# a sentence opening on general information ("For more information see the plan documents
# at X or call Y"): a contact whose own words name no use is for general questions
GENERAL_INFO = re.compile(
    r"\W*for (?:more|further) information(?! (?:about|on|regarding) (?!your coverage))",
    re.I,
)


def _purpose_of(text: str) -> ContactPurpose | None:  # noqa: PLR0911 - one rule per purpose
    """The purpose the printed words name, or None when they name none. Checked in this
    order: pre-approval, emergency assistance, claims, a customer-service use the words
    name outright, any other named use, then general information ("for more
    information")."""
    if PRE_APPROVAL.search(text):
        return ContactPurpose.PRE_APPROVAL
    if EMERGENCY.search(text):
        return ContactPurpose.EMERGENCY_ASSISTANCE
    if CLAIMS.search(text):
        return ContactPurpose.CLAIMS
    if STRONG_CUSTOMER.search(text):
        return ContactPurpose.CUSTOMER_SERVICE
    if OTHER_USE.search(text):
        return ContactPurpose.OTHER
    if CUSTOMER.search(text):
        return ContactPurpose.CUSTOMER_SERVICE
    return None


def _host(value: str) -> str:
    v = re.sub(r"^https?://", "", value.lower())
    return re.split(r"[/?#:]", v, maxsplit=1)[0].removeprefix("www.")


FILLER = frozenset(
    "or and at call tty tdd ttd toll free phone fax visit x ext to e mail email web".split()
)

# Federal numbers printed on the SBC form (HealthCare.gov, EBSA, HHS OCR, CCIIO): never the
# plan's, wherever they are printed.
FEDERAL_NUMBERS = frozenset({"8003182596", "8664443272", "8003681019", "8005377697", "8772672323"})


def _lead_in(layout: PageLayout, ws: tuple[Word, ...], top: float) -> str:
    """A short printed lead-in above the block of a contact whose own words name no use
    ("To check claims status ... under this policy:", "Log in to Member Portal at:"): up
    to four column pieces right above the block (``top``), over the contact's width, the
    nearest of which ends with a colon."""
    x0, x1 = min(w.box.x0 for w in ws) - LEAD_SLACK, max(w.box.x1 for w in ws) + LEAD_SLACK
    h = _height(ws[0])
    lines: list[str] = []
    for chunk in reversed(_chunks(_rows(layout), layout.marks)):
        if chunk[0].box.top >= top - ROW_TOL or chunk[-1].box.x1 < x0 or chunk[0].box.x0 > x1:
            continue
        if top - chunk[0].box.bottom > 4 * h + 2 or len(lines) >= 4:
            break
        lines.insert(0, " ".join(w.text for w in chunk))
    for i in range(len(lines) - 1, -1, -1):
        if lines[i].rstrip().endswith(":"):
            return _clean(" ".join(lines[: i + 1]))
    return ""


@dataclass
class _Hit:
    kind: ContactKind
    value: str
    words: tuple[Word, ...]
    start: int
    end: int
    gov_words: bool = False


def _classify(
    layout: PageLayout,
    text: str,
    hits: list[_Hit],
    *,
    notice_top: float | None,
    plan_hosts: set[str],
    running: set[int],
    block_top: float,
) -> list[Found]:
    """Purpose, purpose label and boilerplate of each contact found in one block."""
    hits.sort(key=lambda h: h.start)
    starts = _sentence_starts(text)
    out = []
    for i, h in enumerate(hits):
        left, right = _sentence(text, h.start, h.end)
        sentence = _clean(text[left:right])
        prev = hits[i - 1] if i and hits[i - 1].end > left else None
        nxt = hits[i + 1] if i + 1 < len(hits) and hits[i + 1].start < right else None
        before = text[(prev.end if prev else left) : h.start]
        after = text[h.end : (nxt.start if nxt else right)]
        # whose contact it is: the words since the previous contact in the sentence (a
        # bare list "..., (800) 686-1526, (614) 644-2673" keeps the owner named before it)
        owner = before
        listed = left and text[:left].rstrip().endswith(":")
        head = text[max([0, *(s for s in starts if s < left - 1)]) : left] if listed else ""
        if listed and GOVERNMENT.search(head):  # "those agencies is: X and Y"
            h.gov_words = True
        elif prev and set(re.findall(r"[a-z]+", before.lower())) <= FILLER:
            h.gov_words = prev.gov_words
        else:
            if not prev:
                owner = text[left : h.start]
                if re.match(r"\s*contact\b", owner, re.I):  # "... program can help. Contact X"
                    owner = text[max([0, *(s for s in starts if s < left - 1)]) : h.start]
            h.gov_words = bool(GOVERNMENT.search(owner))
        purpose = (
            _purpose_of(before + " " + after)
            or (ContactPurpose.CUSTOMER_SERVICE if GENERAL_INFO.match(sentence) else None)
            or _purpose_of(sentence)
        )
        label = sentence
        if purpose is None and text[:left].rstrip().endswith(":"):  # "... account: Visit X"
            lead = _clean(text[max([0, *(s for s in starts if s < left - 1)]) : left])
            purpose = _purpose_of(lead)
            label = _clean(f"{lead} {sentence}")
        if purpose is None:
            lead = _lead_in(layout, h.words, block_top)
            purpose = _purpose_of(lead)
            label = _clean(f"{lead} {sentence}") if lead else sentence
        in_notice = (
            notice_top is not None
            and min(w.box.top for w in h.words) >= notice_top - 1
            and not any(id(w) in running for w in h.words)
        )
        reason = _boilerplate(h, sentence, in_notice, plan_hosts)
        out.append(
            Found(
                h.kind,
                h.value,
                layout.number,
                h.words,
                purpose or ContactPurpose.OTHER,
                _unbroken(label, h)[:MAX_LABEL],
                reason,
            )
        )
    return out


def _unbroken(label: str, h: _Hit) -> str:
    """The sentence with an address printed over two lines written as one address."""
    if h.kind is not ContactKind.WEBSITE or len(h.words) < 2:
        return label
    return label.replace(" ".join(w.text for w in h.words), "".join(w.text for w in h.words))


def _boilerplate(h: _Hit, sentence: str, in_notice: bool, plan_hosts: set[str]) -> str:
    if h.kind is ContactKind.PHONE:
        digits = normal_value(h.kind, h.value)
        if digits == "711":
            return "relay"
        if digits[:10] in FEDERAL_NUMBERS:
            return "government"
    if in_notice or TAGLINE.search(sentence):
        return "required_notice"
    if h.kind in (ContactKind.WEBSITE, ContactKind.EMAIL):
        host = _host(h.value.split("@")[-1])
        parent = ".".join(host.split(".")[-2:])
        sibling = any(p.endswith("." + parent) or p == parent for p in plan_hosts)
        if host.endswith(".gov") and host not in plan_hosts and not (sibling and not h.gov_words):
            return "government"
        if RATING.search(host):
            return "rating_agency"
    return "government" if h.gov_words else ""


# --- the reader ----------------------------------------------------------------------


def _running_words(layouts: Sequence[PageLayout]) -> set[int]:
    """Words of running lines (a footer or header printed the same on three or more
    pages): never part of a notice."""

    def key(r: list[Word]) -> tuple[str, int]:
        return re.sub(r"\d+", "", " ".join(w.key for w in r)), round(r[0].box.top / 6)

    seen: dict[tuple[str, int], set[int]] = {}
    rows = {lay.number: _rows(lay) for lay in layouts}
    for n, rs in rows.items():
        for r in rs:
            seen.setdefault(key(r), set()).add(n)
    out: set[int] = set()
    for rs in rows.values():
        for r in rs:
            if len(seen[key(r)]) >= 3:
                out.update(id(w) for w in r)
    return out


def _notice_tops(layouts: Sequence[PageLayout]) -> dict[int, float]:
    """Where a federally required notice starts on each page (it runs to the page end):
    at the first printed line naming one (language access, notice of availability,
    nondiscrimination), or at the top of a page that continues the previous page's notice
    (taglines or notice words on it, and none of the SBC form's own headings)."""
    out: dict[int, float] = {}
    carry = False
    for lay in layouts:
        text = " ".join(w.text for w in lay.words)
        start = next(
            (r[0].box.top for r in _rows(lay) if NOTICE_START.search(" ".join(w.text for w in r))),
            None,
        )
        continued = NOTICE_PAGE.search(text) or TAGLINE.search(text)
        if carry and not FORM_HEADING.search(text) and continued:
            start = 0.0
        if start is not None:
            out[lay.number] = start
        carry = start is not None
    return out


def _page_contacts(
    layout: PageLayout, plan_hosts: set[str], notice_top: float | None, running: set[int]
) -> list[Found]:
    found: list[Found] = []
    used: set[int] = set()
    pieces = _chunks(_rows(layout), layout.marks)
    line_end = {id(c[-1]) for c in pieces}
    line_start = {id(c[0]) for c in pieces}
    for block in _blocks(layout):
        words = [w for chunk in block for w in chunk]
        pos: list[tuple[int, int, Word]] = []
        text = ""
        for w in words:
            if text:
                text += " "
            pos.append((len(text), len(text) + len(w.text), w))
            text += w.text
        hits: list[_Hit] = []
        for chunk in block:
            for value, ws in _websites(layout, chunk, line_end, line_start, used):
                at = next(p for p in pos if p[2] is ws[0])
                # an address read on into the next line ends there ("www.caremark." + "com")
                end = max((p[1] for p in pos if p[2] is ws[-1]), default=at[1])
                hits.append(_Hit(ContactKind.WEBSITE, value, ws, at[0], max(at[1], end)))
        for p in pos:
            token = _strip(p[2].text)
            if "@" in token and EMAIL.match(token):
                hits.append(_Hit(ContactKind.EMAIL, token, (p[2],), p[0], p[1]))
        for a, b in _phones(text):
            ws = tuple(p[2] for p in pos if p[0] < b and p[1] > a)
            hits.append(_Hit(ContactKind.PHONE, _strip(text[a:b].strip()), ws, a, b))
        for m in ZIP.finditer(text):
            lo = max(0, m.start() - MAX_ADDRESS)
            lo = max([lo, *(s for s in _sentence_starts(text) if s <= m.start())])
            starts = [s.start() for s in ADDRESS_START.finditer(text[lo : m.start()])]
            if not starts:
                continue
            first = lo + starts[0]
            value = re.sub(r"\s+", " ", text[first : m.end()]).strip()
            ws = tuple(p[2] for p in pos if p[0] < m.end() and p[1] > first)
            hits.append(_Hit(ContactKind.MAILING_ADDRESS, value, ws, first, m.end()))
        found += _classify(
            layout,
            text,
            hits,
            notice_top=notice_top,
            plan_hosts=plan_hosts,
            running=running,
            block_top=words[0].box.top,
        )
    return found


def find_contacts(layouts: Sequence[PageLayout]) -> list[Found]:
    """Every printed contact with its purpose, boilerplate ones marked (not dropped)."""
    notices = _notice_tops(layouts)
    running = _running_words(layouts)
    plan_hosts: set[str] = set()
    for lay in layouts:
        for f in _page_contacts(lay, set(), notices.get(lay.number), running):
            label = f.purpose_label
            if (
                f.kind is ContactKind.WEBSITE
                and STRONG_CUSTOMER.search(label)
                and not GOVERNMENT.search(label)
            ):
                plan_hosts.add(_host(f.value))
    return [
        f
        for lay in layouts
        for f in _page_contacts(lay, plan_hosts, notices.get(lay.number), running)
    ]


def _span(layout: PageLayout, words: tuple[Word, ...]) -> TextSpan | None:
    ordered = [w for r in _rows(layout) for w in r]
    pos, start, end = 0, None, None
    wanted = {id(w) for w in words}
    for w in ordered:
        if id(w) in wanted:
            start = pos if start is None else start
            end = pos + len(w.text)
        pos += len(w.text) + 1
    if start is None or end is None:
        return None
    return TextSpan(page=layout.number, start=start, end=end)


def _printed_form(kind: ContactKind, value: str) -> str:
    """The same printed value: spaces (line breaks) and, for addresses and websites,
    case and punctuation do not matter; a number printed in another format is another
    value (one contact each)."""
    if kind is ContactKind.PHONE:
        return re.sub(r"\s+", "", value)
    if kind is ContactKind.MAILING_ADDRESS:
        return normal_value(kind, value)
    return value.lower().rstrip("/")


def contacts(
    layouts: Sequence[PageLayout], document_sha256: Sha256, plan_family_id: str
) -> list[Contact]:
    """The shown contacts: boilerplate filtered out; one contact per kind, value and
    purpose, with one evidence span per printed place (page order)."""
    by_number = {lay.number: lay for lay in layouts}
    groups: dict[tuple[ContactKind, str, ContactPurpose], list[Found]] = {}
    for f in find_contacts(layouts):
        if f.boilerplate:
            continue
        groups.setdefault((f.kind, _printed_form(f.kind, f.value), f.purpose), []).append(f)
    out = []
    for (kind, _, purpose), found in groups.items():
        evidence = []
        for f in found:
            lay = by_number[f.page]
            span = _span(lay, f.words)
            if span is None:
                continue
            box = BBox(
                x0=max(0.0, min(w.box.x0 for w in f.words)),
                y0=max(0.0, min(w.box.top for w in f.words)),
                x1=max(0.0, *(w.box.x1 for w in f.words)),
                y1=max(0.0, *(w.box.bottom for w in f.words)),
            )
            evidence.append(
                Evidence(document_sha256=document_sha256, page=f.page, value_span=span, bbox=box)
            )
        if not evidence:
            continue  # a value whose words cannot be located is not shown
        out.append(
            Contact(
                plan_family_id=plan_family_id,
                kind=kind,
                value=found[0].value,
                purpose=purpose,
                purpose_label=found[0].purpose_label or None,
                evidence=evidence,
            )
        )
    return out
