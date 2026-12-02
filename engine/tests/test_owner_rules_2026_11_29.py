"""Owner rules of 2026-11-29 (after the hand check of the five brochures): fail closed,
whatever a judge says. Pages rebuild each document's geometry with made-up words; each
test fails with its rule turned off.

1. A value under plan, plan-level or person columns is couldn't confirm (the contract
   cannot carry that column yet, WP6) - verified or not covered alike. Network-tier
   columns are unchanged.
2. "Not stated" only when nothing prints a basis for the amount: a heading above it or a
   governing line anywhere in the document that prints one makes it couldn't confirm.
3. Several amounts in one cell where code cannot prove which is the value and which is a
   condition ("$50 fee after $400 excess") are couldn't confirm.
4. A sub-label printed before an amount ("Grade 2:") never names the previous amount; a
   bare percentage needs its share wording (coinsurance, plan pays) in the label or value.
"""

import io
import json
from collections.abc import Sequence
from typing import Any

import pytest
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.api.extract import extract_pdf
from app.parsing.base import sha256
from app.providers.base import ModelReply, Usage
from app.reconcile.layout import read_layouts
from app.recovery.page_context import governing_lines, headings_above, in_plan_columns
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.semantic import interpret, prints_basis
from app.schemas.facts import Basis
from tests.test_key2_extract import _confirm_all

H = 792.0


@pytest.fixture(autouse=True)
def _free(monkeypatch: pytest.MonkeyPatch) -> None:
    for k in ("NVIDIA", "ANTHROPIC", "OPENAI"):
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_OUT", "0")


def _page(words: Sequence[tuple[float, float, str]]) -> bytes:
    """A one-page unruled PDF, words at (x, baseline y) in top-down coordinates."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    for x, y, s in words:
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return buf.getvalue()


def _lines(*items: tuple[str, str, str]) -> dict[str, Any]:
    return {
        "facts": [],
        "clauses": [],
        "values": [{"page": 1, "label": a, "value": v, "quote": q} for a, v, q in items],
    }


class _Reader:
    """Proposes the given brochure lines and confirms everything when asked to judge."""

    model = "claude-opus-5-5"

    def __init__(self, lines: dict[str, Any]) -> None:
        self.lines = lines

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        if name == "judge":
            data: Any = _confirm_all(user)
        elif name == "plain_words":
            data = {"lines": [{"id": i["id"], "text": "x"} for i in json.loads(user)["items"]]}
        else:
            data = self.lines
        return ModelReply("anthropic", self.model, data, Usage(10, 10), 0.0)


class _Gpt(_Reader):
    model = "gpt-5.5"


def _states(pdf: bytes, lines: dict[str, Any]) -> dict[str, Any]:
    """Facts by printed label (a proven section heading before it is dropped)."""
    both = frozenset({"anthropic", "openai"})
    auth = CloudAuthorization(sha256(pdf), DocumentClass.PUBLIC_CORPUS, both, "t")
    x = extract_pdf(
        pdf,
        "p",
        auth,
        text_model=_Reader(lines),
        gpt_model=_Gpt(lines),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )
    return {f.benefit_label.split(" \u2014 ")[-1]: f for f in x.facts}


# ------------------------------------------- 1. plan and person columns (e4a351 p6, p12)


def _columns_page(first: str, second: str) -> bytes:
    # e4a351: a heading row naming the two columns, labels at x=57, values at 162 / 360
    return _page(
        [
            (160, 83, first),
            (360, 83, second),
            (57, 110, "Scans"),
            (360, 110, "$900 per visit"),
            (57, 130, "Births"),
            (162, 130, "No Coverage"),
        ]
    )


SCANS_AND_BIRTHS = _lines(
    ("Scans", "$900", "$900 per visit"), ("Births", "No Coverage", "No Coverage")
)


@pytest.mark.parametrize(
    ("first", "second"), [("Basic", "Premium Plan"), ("Member", "Partner Kid")]
)
def test_a_value_under_plan_or_person_columns_is_couldnt_confirm(first: str, second: str) -> None:
    (layout,) = read_layouts(_columns_page(first, second))
    assert in_plan_columns(layout, (360, 100, 420, 112))
    by_label = _states(_columns_page(first, second), SCANS_AND_BIRTHS)
    assert by_label["Scans"].state == "couldnt_confirm"
    assert by_label["Births"].state == "couldnt_confirm"  # never "not covered" either


def test_network_tier_columns_are_not_plan_columns() -> None:
    (layout,) = read_layouts(_columns_page("In-Network", "Out-of-Network"))
    assert not in_plan_columns(layout, (360, 100, 420, 112))
    # control: the same lines without a plan row verify (and "No Coverage" is not covered)
    by_label = _states(_columns_page("Benefit Outline", ""), SCANS_AND_BIRTHS)
    assert by_label["Scans"].state == "verified"
    assert by_label["Births"].state == "not_covered"


# ------------------------------------------- 2. a printed basis is never "not stated"

# e4a351 p12: a "Monthly rates" heading in the label column above the rows; ada8c8 p3: a
# governing line for every amount of the document; 4f437c p2: "(Per Person, Annually)".
RATES = [
    (50, 60, "Kid Fees"),
    (50, 80, "Monthly rates"),
    (214, 90, "Cost"),  # the column row between: the heading is not the label's section
    (54, 102, "Clinic Pass"),
    (214, 102, "$40"),
]
RATES_LINE = _lines(("Clinic Pass", "$40", "$40"))


def test_a_heading_that_prints_a_basis_keeps_an_amount_from_not_stated() -> None:
    (layout,) = read_layouts(_page(RATES))
    assert "Monthly rates" in headings_above(layout, (214, 94, 230, 104))
    fact = _states(_page(RATES), RATES_LINE)["Clinic Pass"]
    assert fact.benefit_label == "Clinic Pass"  # the heading is not in the label
    assert fact.state == "couldnt_confirm"
    # control: the same rows under a heading without a basis are "not stated"
    plain = [w if w[2] != "Monthly rates" else (50, 80, "Kid rates") for w in RATES]
    fact = _states(_page(plain), RATES_LINE)["Clinic Pass"]
    assert fact.state == "verified" and fact.value is not None
    assert fact.value.basis == Basis.NOT_STATED


def test_a_heading_basis_is_not_borrowed_by_a_copay() -> None:
    x = interpret("$30 fee", label="Clinic Visit", context=["(Each Member, Yearly)"])
    assert not x.passed and x.interpretations[0].basis is Basis.UNCLEAR
    # the amount's own printed basis still wins over the heading
    own = interpret("$30 fee per visit", label="Clinic Visit", context=["(Each Member, Yearly)"])
    assert own.passed and own.interpretations[0].basis is Basis.PER_VISIT


GOVERNED = [
    (31, 60, "Trip Benefits"),
    (60, 80, "Eligible costs are per membership period unless specifically indicated otherwise."),
    (31, 100, "Dental Care"),
    (205, 100, "Up to $300 not subject to excess"),
]
DENTAL = _lines(("Dental Care", "$300", "Up to $300 not subject to excess"))


def test_a_governing_line_keeps_every_amount_from_not_stated() -> None:
    lines = [t for t in governing_lines(read_layouts(_page(GOVERNED))) if prints_basis(t)]
    assert lines == [GOVERNED[1][2]]
    assert _states(_page(GOVERNED), DENTAL)["Dental Care"].state == "couldnt_confirm"
    control = _states(_page([w for w in GOVERNED if w is not GOVERNED[1]]), DENTAL)
    assert control["Dental Care"].state == "verified"


def test_one_benefits_count_limit_is_not_a_governing_line() -> None:
    page = _page([(31, 60, "Benefits are limited to 30 visits per year."), (31, 80, "Other")])
    assert governing_lines(read_layouts(page)) == []


# ------------------------------------------- 3. an amount printed as a condition (4f437c)


@pytest.mark.parametrize("cell", ["$50 fee after $400 excess", "Paid in full after $250 excess"])
def test_an_amount_printed_as_a_condition_is_couldnt_confirm(cell: str) -> None:
    x = interpret(cell, label="Clinic Visit")
    assert not x.passed and "amount_role_unproven" in x.problems


def test_amounts_told_apart_by_their_own_words_still_read() -> None:
    x = interpret("$10 fee/clinic visit; $15 fee/hall visit", label="Scans")
    assert x.passed and [r.number for r in x.interpretations] == [10, 15]


# ------------------------------------------- 4. sub-labels and bare percentages


def test_a_sub_label_never_names_the_previous_amount() -> None:
    # 9f0351: "Tier 1: $0 Copayment Tier 2: $0 Copayment Tier 3: $0 Copayment"
    # owner 2026-12-02 (PROGRESS §4 #55, amends D-048 rule 4): distinct printed lead-ins
    # tell the amounts apart; each lead-in names only the amount after it
    x = interpret("Grade 1: $5 Fee Grade 2: $5 Fee Grade 3: $5 Fee", label="Medicines")
    assert x.passed and "several_amounts_unassigned" not in x.problems
    assert [[c for c in r.conditions if "Grade" in c] for r in x.interpretations] == [
        ["Grade 1"],
        ["Grade 2"],
        ["Grade 3"],
    ]


@pytest.mark.parametrize(("label", "header"), [("Scans", ""), ("Scans", "Coinsurance")])
def test_a_bare_percentage_needs_its_share_words_in_the_label(label: str, header: str) -> None:
    # f649df: "Laboratory || 100%" under a "Coinsurance" column the contract cannot show
    x = interpret("100%", label=label, header=header)
    assert not x.passed and "percent_meaning_unproven" in x.problems


@pytest.mark.parametrize(
    ("value", "label"), [("100%", "Scans Coinsurance"), ("Plan pays 100%", "Scans")]
)
def test_a_percentage_with_its_share_words_reads(value: str, label: str) -> None:
    assert "percent_meaning_unproven" not in interpret(value, label=label).problems
    # SBCs: the form says what the column is (D-047)
    assert "percent_meaning_unproven" not in interpret("20%", label="X", term_rules=True).problems
