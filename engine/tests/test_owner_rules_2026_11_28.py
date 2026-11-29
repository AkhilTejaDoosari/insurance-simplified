"""Owner rules of 2026-11-28 (after the hand check of e4a351, ada8c8 and 4f437c): fail
closed, whatever a judge says. Pages rebuild each document's geometry with made-up words.

1. A column heading comes from the table's header row aligned with the column - never a
   section title or another cell's value; a cell spanning plan columns is never one plan's.
2. A basis comes only from the printed words with the amount; never mapped to another.
3. A negation with a condition keeps it, or is couldn't confirm - never plain "not covered".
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
from app.reconcile.verify import Candidate, Status, verify
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.present import to_contract
from app.recovery.semantic import interpret
from app.schemas.document import ParserInfo
from app.schemas.facts import Basis, FactState, NetworkTier
from tests.test_key2_extract import _confirm_all
from tests.test_reconcile import _doc
from tests.test_recovery import OPEN, FakeReader, _auth
from tests.test_semantic import FakeJudge

H = 792.0


@pytest.fixture(autouse=True)
def _free(monkeypatch: pytest.MonkeyPatch) -> None:
    for k in ("NVIDIA", "ANTHROPIC", "OPENAI"):
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{k}_OUT", "0")


def _page(
    h_rules: Sequence[tuple[float, float, float]],
    v_rules: Sequence[tuple[float, float, float]],
    words: Sequence[tuple[float, float, str]],
) -> bytes:
    """A one-page PDF: rules as (at, from, to) in top-down page coordinates, words at
    (x, baseline y)."""
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    c.setFont("Helvetica", 9)
    for y, a, b in h_rules:
        c.line(a, H - y, b, H - y)
    for x, a, b in v_rules:
        c.line(x, H - a, x, H - b)
    for x, y, s in words:
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return buf.getvalue()


# ------------------------------------------------- 1. column headings (e4a351, 4f437c)

# e4a351 page 7: the plan split (x=354) is drawn only in the header row (70-92) and in
# one two-plan row (279-325); a full-width section title sits under the header row, and
# the benefit rows below are one cell spanning both plans.
E4_RULES_H: list[tuple[float, float, float]] = [
    (70, 50, 550),
    (92, 50, 550),
    (117, 50, 550),
    (279, 50, 550),
    (325, 50, 550),
]
E4_RULES_H += [(378, 50, 550), (412, 50, 550), (446, 50, 550)]
E4_RULES_V: list[tuple[float, float, float]] = [
    (51, 70, 725),
    (156, 70, 633),
    (354, 70, 92),
    (354, 279, 325),
    (550, 70, 725),
]
E4_WORDS: list[tuple[float, float, str]] = [
    (160, 83, "Basic"),
    (358, 83, "Premium Plan"),
    (162, 107, "Approval Rules and Waiting Times"),
    (57, 132, "Approval"),
    (169, 132, "Transfers need approval from the Insurer before they happen."),
    (57, 295, "Earlier Illness"),
    (162, 295, "Paid after 12 Months of Membership"),
    (360, 295, "Paid after 6 Months of Membership"),
    (57, 393, "Clinic Costs"),
    (162, 393, "Paid to the Term Maximum"),
    (57, 427, "Specialist Visit"),
    (162, 427, "Paid to the Term Maximum, one a day"),
]
E4_PAGE7 = _page(E4_RULES_H, E4_RULES_V, E4_WORDS)

# e4a351 page 8: the same header row, then benefit rows only - the first data row is what
# a reader took for the header.
E4_PAGE8 = _page(
    [(70, 50, 550), (92, 50, 550), (115, 50, 550), (149, 50, 550)],
    [(51, 91, 713), (156, 70, 562), (354, 70, 92), (550, 91, 713)],
    [
        (160, 83, "Basic"),
        (358, 83, "Premium Plan"),
        (57, 107, "Scans"),
        (162, 107, "Paid to the Term Maximum"),
        (57, 131, "Infusions"),
        (162, 131, "Paid to the Term Cap"),
    ],
)


def _cand(label: str, header: str, value: str) -> Candidate:
    return Candidate("opendataloader", 1, (), label, ("Schedule", header), value)


@pytest.mark.parametrize(
    ("pdf", "label", "header", "value"),
    [
        # a full-width section title under the plan header row
        (E4_PAGE7, "Clinic Costs", "Approval Rules and Waiting Times", "Paid to the Term Maximum"),
        # the first data row's value taken for the header
        (E4_PAGE8, "Infusions", "Paid to the Term Maximum", "Paid to the Term Cap"),
    ],
)
def test_a_section_title_or_a_value_is_never_a_column_heading(
    pdf: bytes, label: str, header: str, value: str
) -> None:
    (layout,) = read_layouts(pdf)
    v = verify(_cand(label, header, value), layout)
    assert v.status is not Status.VERIFIED
    assert "header_not_in_header_row" in v.reasons


def test_a_cell_spanning_both_plans_is_not_one_plans_value() -> None:
    (layout,) = read_layouts(E4_PAGE7)
    for plan in ("Basic", "Premium Plan"):
        v = verify(_cand("Clinic Costs", plan, "Paid to the Term Maximum"), layout)
        assert v.status is not Status.VERIFIED


def test_a_proven_plan_column_is_still_verified() -> None:
    # the two-plan row: each cell sits under its own plan heading in the header row
    (layout,) = read_layouts(E4_PAGE7)
    for plan, value in (
        ("Basic", "Paid after 12 Months of Membership"),
        ("Premium Plan", "Paid after 6 Months of Membership"),
    ):
        v = verify(_cand("Earlier Illness", plan, value), layout)
        assert v.status is Status.VERIFIED, v.reasons


# 4f437c page 2: ruled grid; plan title and a note in the label column, the two network
# headings in the header row, one row printing the same words in both columns.
F4_PAGE = _page(
    [(108, 54, 558), (137, 54, 558), (166, 54, 558), (196, 54, 558)],
    [(54, 108, 196), (221, 108, 196), (401, 108, 196), (558, 108, 196)],
    [
        (106, 120, "Plan Outline"),
        (280, 126, "In-Network"),
        (437, 126, "Out-of-Network"),
        (79, 133, "(Each Member, Yearly)"),
        (88, 155, "Yearly Excess"),
        (298, 155, "$100"),
        (467, 155, "$400"),
        (66, 184, "Checkup Services"),
        (274, 184, "Paid in full"),
        (443, 184, "Paid in full"),
    ],
)


def test_the_same_words_under_two_network_headings_are_two_facts() -> None:
    rows = [
        ("Checkup Services", "In-Network", "Paid in full"),
        ("Checkup Services", "Out-of-Network", "Paid in full"),
    ]
    result = RecoveryPipeline(
        Engines(FakeReader(_doc("opendataloader", rows)), judge=FakeJudge()), policy=OPEN
    ).run(F4_PAGE, _auth(F4_PAGE))
    facts = [f for f in result.facts if f.fact.label == "Checkup Services"]
    assert {f.fact.header for f in facts} == {"In-Network", "Out-of-Network"}  # rule 1 holds
    layouts = {lay.number: lay for lay in read_layouts(F4_PAGE)}
    out = [
        c
        for f in facts
        for c in to_contract(
            f,
            f.readings,
            f.judge,
            layouts=layouts,
            document_sha256=result.document_sha256,
            plan_id="p",
            parser=ParserInfo(name="opendataloader", version="t"),
        )
    ]
    assert {c.state for c in out} == {FactState.VERIFIED}
    assert len({c.id for c in out}) == 2  # one id per printed cell
    assert {c.qualifiers.network_tier for c in out} == {
        NetworkTier.IN_NETWORK,
        NetworkTier.OUT_OF_NETWORK,
    }


# ------------------------------------------------- 2. basis (e4a351, ada8c8)


def test_the_basis_comes_from_the_amounts_own_statement() -> None:
    # e4a351's emergency room cell: several statements printed in one cell, no full stops
    cell = (
        "Up to the Period of Coverage Limit Injury: Not Subject to Clinic Room Excess "
        "Illness: Subject to a $250 Excess for Each Clinic Room Visit That Does not Lead to a "
        "Stay."
    )
    (r,) = interpret(cell, label="Clinic Room").interpretations
    assert r.basis is Basis.PER_VISIT  # not per period of coverage
    # another statement's basis in the same cell never reaches the amount
    two = "Paid per day while staying. Then a $40 charge for each follow-up visit."
    (r,) = interpret(two, label="Aftercare").interpretations
    assert r.basis is Basis.PER_VISIT


def test_a_day_printed_as_words_is_per_day() -> None:
    # ada8c8: "Up to $100 a day after a 12-hour delay ..." prints its basis
    x = interpret("Up to $100 a day after a 12-hour wait.", label="Delay", term_rules=False)
    assert x.passed and x.interpretations[0].basis is Basis.PER_DAY


def test_a_limits_name_is_not_a_basis() -> None:
    x = interpret("$900 up to the Period of Coverage Limit", label="Scans", term_rules=False)
    (r,) = x.interpretations  # D-047: no basis printed - not stated, never per period
    assert r.basis is Basis.NOT_STATED


def test_two_bases_with_one_amount_are_unclear() -> None:
    x = interpret("$90 per visit per day", label="Therapy", term_rules=False)
    assert not x.passed and "basis_unclear" in x.problems


# ada8c8 page 3: an unruled benefit list, label at x=31, value at x=205.
ADA_PAGE = _page(
    [],
    [],
    [
        (36, 60, "Trip Schedule of Benefits and Limits"),
        (31, 100, "Excess"),
        (205, 100, "$250 per covered trip"),
        (31, 120, "Shelter Costs"),
        (205, 120, "Up to $90 per day for up to 4 days"),
    ],
)
ADA_LINES = {
    "facts": [],
    "clauses": [],
    "values": [
        {"page": 1, "label": "Excess", "value": "$250", "quote": "$250 per covered trip"},
        {
            "page": 1,
            "label": "Shelter Costs",
            "value": "$90",
            "quote": "Up to $90 per day for up to 4 days",
        },
    ],
}


class _Reader:
    """Proposes ada8c8's lines and confirms everything when asked to judge."""

    model = "claude-opus-5-5"

    def complete_json(self, system: str, user: str, name: str, *_: Any) -> ModelReply:
        if name == "judge":
            data: Any = _confirm_all(user)
        elif name == "plain_words":
            data = {"lines": [{"id": i["id"], "text": "x"} for i in json.loads(user)["items"]]}
        else:
            data = ADA_LINES
        return ModelReply("anthropic", self.model, data, Usage(10, 10), 0.0)


class _Gpt(_Reader):
    model = "gpt-5.5"


def test_per_trip_is_per_trip_never_per_coverage_period() -> None:
    both = frozenset({"anthropic", "openai"})
    auth = CloudAuthorization(sha256(ADA_PAGE), DocumentClass.PUBLIC_CORPUS, both, "t")
    x = extract_pdf(
        ADA_PAGE,
        "p",
        auth,
        text_model=_Reader(),
        gpt_model=_Gpt(),
        policy=CloudPolicy(enabled_providers=both, retention_reviewed=both),
    )
    by_label = {f.benefit_label: f for f in x.facts}
    excess = by_label["Excess"]  # D-047: per trip has its own value; never the coverage period
    assert excess.state == "verified" and excess.value is not None
    assert excess.value.basis == "per_trip"
    shelter = by_label["Shelter Costs"]  # control: a printed per-day basis still verifies
    assert shelter.state == "verified" and shelter.value is not None
    assert shelter.value.basis == "per_day"


# ------------------------------------------------- 3. conditional negation (e4a351)


@pytest.mark.parametrize(
    "printed",
    [
        "Charges are Excluded Until the Member has Held 6 Months of Continuous Cover.",
        "Not covered for the first 12 months of membership",
        "No coverage unless the Insurer approves it first",
        "Excluded except when needed after an accident",
        "Not covered after 3 months away from home",
    ],
)
def test_a_negation_with_a_condition_is_never_plain_not_covered(printed: str) -> None:
    for prose in (False, True):
        x = interpret(printed, label="Earlier Illness", prose=prose)
        assert not x.passed and "negation_has_condition" in x.problems
        (r,) = x.interpretations
        assert r.negated and any(c for c in r.conditions)  # the condition travels with it


def test_a_plain_negation_still_reads_as_not_covered() -> None:
    x = interpret("No Coverage", label="Births")
    assert x.passed and x.interpretations[0].negated
