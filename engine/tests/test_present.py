"""Engine facts -> user contract; the contract's own validators are the last gate."""

from typing import Any

import pytest

from app.reconcile.layout import read_layouts
from app.recovery import present
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.present import page_text, to_contract
from app.schemas.document import ParserInfo
from app.schemas.facts import Basis, FactScope, FactState, NetworkTier
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import NET, OPEN, OUT, FakeReader, _auth
from tests.test_semantic import FakeJudge


@pytest.fixture(autouse=True)
def _prices(monkeypatch: pytest.MonkeyPatch) -> None:
    for provider in ("NVIDIA", "ANTHROPIC"):
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_IN", "0")
        monkeypatch.setenv(f"ENGINE_PRICE_{provider}_OUT", "0")


def _facts(judge: FakeJudge | None, rows: list[tuple[str, str, str]]) -> tuple[Any, bytes]:
    pdf = _pdf()
    reader = FakeReader(_doc("opendataloader", rows))
    result = RecoveryPipeline(Engines(reader, judge=judge), policy=OPEN).run(pdf, _auth(pdf))
    return result, pdf


def _contract(fact: Any, pdf: bytes, sha: str) -> list[Any]:
    layouts = {lay.number: lay for lay in read_layouts(pdf)}
    return to_contract(
        fact,
        fact.readings,
        fact.judge,
        layouts=layouts,
        document_sha256=sha,
        plan_id="plan-a",
        parser=ParserInfo(name="opendataloader", version="test"),
    )


def test_presentable_fact_is_verified_with_both_keys_and_its_span() -> None:
    result, pdf = _facts(FakeJudge(), [("Specialist visit", NET, "$45 copay/visit")])
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    assert fact.presentable_as_verified, (fact.open_conditions, fact.semantic_reasons)
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.VERIFIED
    assert c.value.number == 45 and c.value.basis is Basis.PER_VISIT
    assert c.qualifiers.network_tier is NetworkTier.IN_NETWORK
    assert c.provenance.structural_check.passed and c.provenance.judge_check.passed
    span = c.evidence[0].value_span
    text = page_text(read_layouts(pdf)[0])
    assert text[span.start : span.end] == "$45 copay/visit"


def test_printed_not_covered_is_not_covered_with_both_keys() -> None:
    result, pdf = _facts(FakeJudge(), [("Urgent care", "Out-of-Network Provider", "Not covered")])
    fact = next(f for f in result.facts if f.fact.value == "Not covered")
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.NOT_COVERED and c.value is None and c.semantics.negated


def test_anything_unconfirmed_is_couldnt_confirm_with_its_page() -> None:
    result, pdf = _facts(None, [("Specialist visit", NET, "$45 copay/visit")])
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.check_page == 1 and c.value is None


def test_couldnt_confirm_carries_the_printed_words_but_no_value() -> None:
    result, pdf = _facts(None, [("Specialist visit", NET, "$45 copay/visit")])
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM and c.value is None  # nothing interpreted
    span = c.evidence[0].value_span
    assert page_text(read_layouts(pdf)[0])[span.start : span.end] == "$45 copay/visit"


def test_box_text_keeps_only_the_cells_own_words_across_lines() -> None:
    from app.reconcile.layout import Box, PageLayout, Word  # noqa: PLC0415
    from app.recovery.present import box_text, span_of  # noqa: PLC0415

    def w(text: str, x0: float, top: float) -> Word:
        return Word(text=text, key=text.lower(), box=Box(x0, top, x0 + 30, top + 10))

    # two columns, two lines each: the left cell's lines are interleaved with the right
    # column's words in page reading order
    lay = PageLayout(
        number=1,
        width=600,
        height=800,
        words=[w("Yes.", 10, 10), w("Why", 300, 10), w("See", 10, 25), w("this", 300, 25)],
    )
    left = (0.0, 5.0, 200.0, 40.0)
    assert box_text(lay, left) == "Yes. See"
    span = span_of(lay, left)
    assert span is not None and page_text(lay)[span.start : span.end] == "Yes. Why See"


def _same_text_in_both_columns() -> bytes:
    """The table of tests.test_reconcile._pdf, with one row printing the same words in the
    network and the out-of-network column (as "Covered in full" | "Covered in full")."""
    import io  # noqa: PLC0415

    from reportlab.lib.pagesizes import letter  # noqa: PLC0415
    from reportlab.pdfgen import canvas  # noqa: PLC0415

    from tests.test_reconcile import H, X, Y  # noqa: PLC0415

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for y in Y:
        c.line(X[1] if y == Y[0] else X[0], H - y, X[3], H - y)
    for x in X:
        c.line(x, H - (Y[0] if x in (X[1], X[3]) else Y[1]), x, H - Y[-1])
    for x, y, s in (
        (X[1] + 40, Y[0] + 14, "What You Will Pay"),
        (X[1] + 5, Y[1] + 14, "Network Provider"),
        (X[1] + 5, Y[1] + 28, "(You will pay the least)"),
        (X[2] + 5, Y[1] + 14, "Out-of-Network Provider"),
        (X[0] + 5, Y[2] + 14, "Specialist visit"),
        (X[1] + 5, Y[2] + 14, "$45 copay/visit"),
        (X[2] + 5, Y[2] + 14, "50% coinsurance"),
        (X[0] + 5, Y[3] + 14, "Urgent care"),
        (X[1] + 5, Y[3] + 14, "$90 copay/visit"),
        (X[2] + 5, Y[3] + 14, "$90 copay/visit"),
    ):
        c.drawString(x, H - y, s)
    c.showPage()
    c.save()
    return buf.getvalue()


def test_the_same_words_in_two_columns_are_two_facts_with_their_own_ids() -> None:
    # 4f437c: "Covered in full" printed under In-Network and under Out-of-Network shared
    # one fact id, so the in-network cell was shown under the out-of-network header
    pdf = _same_text_in_both_columns()
    rows = [("Urgent care", NET, "$90 copay/visit"), ("Urgent care", OUT, "$90 copay/visit")]
    reader = FakeReader(_doc("opendataloader", rows))
    result = RecoveryPipeline(Engines(reader, judge=FakeJudge()), policy=OPEN).run(pdf, _auth(pdf))
    facts = [f for f in result.facts if f.fact.label == "Urgent care"]
    assert len(facts) == 2
    out = [c for f in facts for c in _contract(f, pdf, result.document_sha256)]
    assert {c.state for c in out} == {FactState.VERIFIED}
    assert len({c.id for c in out}) == 2
    assert {c.qualifiers.network_tier for c in out} == {
        NetworkTier.IN_NETWORK,
        NetworkTier.OUT_OF_NETWORK,
    }


def _two_equal_amounts() -> tuple[Any, Any]:
    """One printed cell holding the same amount twice, each with its own words."""
    from app.reconcile.engine import Fact as TableFact  # noqa: PLC0415
    from app.recovery.restrictions import VerifiedFact  # noqa: PLC0415
    from app.recovery.semantic import JudgeVerdict, interpret  # noqa: PLC0415
    from tests.test_owner_rules_2026_11_29 import _page  # noqa: PLC0415

    value = "$30 In-Network $30 Out-of-Network"
    (layout,) = read_layouts(_page([(59, 200, "Widget visit"), (300, 200, value)]))
    cell = [w for w in layout.words if w.box.x0 >= 299]
    box = (
        min(w.box.x0 for w in cell),
        min(w.box.top for w in cell),
        max(w.box.x1 for w in cell),
        max(w.box.bottom for w in cell),
    )
    readings = interpret(value, label="Widget visit").interpretations
    assert [r.printed for r in readings] == ["$30", "$30"]  # the case: equal printed amounts
    fact = VerifiedFact(
        TableFact(1, "Widget visit", (), "Cover", 1, value, box, bounded=False),
        semantic_confirmed=True,
        readings=readings,
        judge=JudgeVerdict(True, "openai-gpt", "judge-x", ()),
    )
    return fact, layout


def test_equal_amounts_in_one_cell_are_two_facts_with_their_own_ids() -> None:
    # ISI p6 "$25 ... $50 ... $25 ...": the two $25 facts shared one id (evidence-core §6)
    fact, layout = _two_equal_amounts()
    out = to_contract(
        fact,
        fact.readings,
        fact.judge,
        layouts={1: layout},
        document_sha256="a" * 64,
        plan_id="plan-a",
        parser=ParserInfo(name="opendataloader", version="test"),
    )
    assert [c.state for c in out] == [FactState.VERIFIED, FactState.VERIFIED]
    assert [c.semantics.conditions for c in out] == [["In-Network"], ["Out-of-Network"]]
    assert len({c.id for c in out}) == 2
    again = to_contract(
        fact,
        fact.readings,
        fact.judge,
        layouts={1: layout},
        document_sha256="a" * 64,
        plan_id="plan-a",
        parser=ParserInfo(name="opendataloader", version="test"),
    )
    assert [c.id for c in again] == [c.id for c in out]  # stable


def test_unique_id_numbers_a_taken_id_and_is_stable() -> None:
    from app.recovery.present import unique_id  # noqa: PLC0415

    fact, layout = _two_equal_amounts()
    (first, *_) = to_contract(
        fact,
        fact.readings,
        fact.judge,
        layouts={1: layout},
        document_sha256="a" * 64,
        plan_id="plan-a",
        parser=ParserInfo(name="opendataloader", version="test"),
    )
    taken: set[str] = set()
    ids = [unique_id(first, taken).id for _ in range(3)]
    assert ids[0] == first.id and len(set(ids)) == 3
    again: set[str] = set()
    assert [unique_id(first, again).id for _ in range(3)] == ids  # same order, same ids


def test_an_extraction_never_has_duplicate_fact_ids(monkeypatch: pytest.MonkeyPatch) -> None:
    """Whatever the presentation makes (here: every fact twice), the extraction's fact ids
    are unique and each keeps its printed words."""
    import app.api.extract as ex  # noqa: PLC0415
    from tests.test_claude_text_recovery import ALLOW, AUTH, PDF, FakeClaude  # noqa: PLC0415

    real = to_contract  # what extract_pdf calls

    def twice(*a: Any, **k: Any) -> list[Any]:
        made = real(*a, **k)
        return made + made

    monkeypatch.setattr(ex, "to_contract", twice)
    x = ex.extract_pdf(PDF, "plan-a", AUTH, text_model=FakeClaude(), policy=ALLOW)
    ids = [f.id for f in x.facts]
    assert ids and len(ids) == len(set(ids))
    assert all(f.id in x.printed for f in x.facts if f.evidence)


def test_a_fact_the_contract_refuses_is_held_back_never_failing_the_document(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Lane A finding (b4bd2d27, 2026-12-07): the SBC not-covered list parser named a
    neighbouring item as a covered person; the Fact validator refused the verified fact
    (a person value needs its column header as evidence) and the error failed the whole
    upload. The fact is now "couldn't confirm" at its page; the validator is unchanged."""
    result, pdf = _facts(FakeJudge(), [("Specialist visit", NET, "$45 copay/visit")])
    fact = next(f for f in result.facts if f.fact.label == "Specialist visit")
    monkeypatch.setattr(
        present,
        "_where",
        lambda cell, known: present._Where(FactScope.SHARED, None, "Dental care (Adult)"),
    )
    (c,) = _contract(fact, pdf, result.document_sha256)
    assert c.state is FactState.COULDNT_CONFIRM
    assert c.value is None and c.check_page == fact.fact.page


def test_box_text_keeps_the_marks_printed_between_the_words() -> None:
    """ "$3,000 person + 1" was shown as "$3,000 person 1" (live check 2026-12-29)."""
    from app.reconcile.layout import Box, PageLayout, Word  # noqa: PLC0415
    from app.recovery.present import box_text  # noqa: PLC0415

    def w(text: str, x0: float, top: float = 10.0) -> Word:
        key = "".join(c for c in text.lower() if c.isalnum())
        return Word(text=text, key=key, box=Box(x0, top, x0 + 20, top + 10))

    printed = ["$1,500", "person", "/", "$3,000", "person", "+", "1"]
    words = [w(t, 10 + 25 * i) for i, t in enumerate(printed)]
    lay = PageLayout(
        number=1,
        width=600,
        height=800,
        words=[x for x in words if x.key] + [w("Why", 400)],
        marks=[x for x in words if not x.key] + [w("&", 430), w("*", 10, 60)],
    )
    assert box_text(lay, (0.0, 5.0, 200.0, 40.0)) == "$1,500 person / $3,000 person + 1"
    # the page text the evidence offsets index is unchanged
    assert page_text(lay) == "$1,500 person $3,000 person 1 Why"
