"""P5: insurer and plan contacts as facts, proven from the printed words by code.

Every shown contact has a format-checked value, a purpose read from the printed words,
the printed sentence as its purpose label and page evidence. Government and regulator
contacts, the relay number and anything printed inside a federally required notice are
filtered out. Pages use made-up names, numbers and domains; each test fails with its rule
turned off.
"""

import io
from collections.abc import Sequence

import pytest
from pydantic import ValidationError
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas

from app.api.extract import contacts_of_pdf, extract_pdf
from app.reconcile.layout import read_layouts
from app.recovery.contacts import Found, find_contacts, normal_value
from app.recovery.present import page_text
from app.schemas.contacts import Contact, ContactKind, ContactPurpose
from app.schemas.document import ParserInfo, TextSpan
from app.schemas.extraction import Extraction
from app.schemas.facts import Evidence

H = letter[1]
Line = tuple[float, float, str]  # x, baseline y (top-down), text


def _doc(*pages: Sequence[Line]) -> bytes:
    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=letter)
    for lines in pages:
        c.setFont("Helvetica", 9)
        for x, y, s in lines:
            c.drawString(x, H - y, s)
        c.showPage()
    c.save()
    return buf.getvalue()


def _para(y0: float, *lines: str, x: float = 40) -> list[Line]:
    return [(x, y0 + 12 * i, s) for i, s in enumerate(lines)]


def _found(pdf: bytes) -> list[Found]:
    return find_contacts(read_layouts(pdf))


def _one(found: list[Found], value: str) -> Found:
    hits = [f for f in found if f.value == value]
    assert len(hits) == 1, [f.value for f in found]
    return hits[0]


def _shown(pdf: bytes) -> dict[str, Contact]:
    return {c.value: c for c in contacts_of_pdf(pdf)}


HEADER = _para(
    60,
    "This is only a summary. For more information about your coverage, or to get a copy of",
    "the complete terms of coverage, visit www.example-plan.com or call 1-800-234-5678.",
)


def test_each_kind_is_found_with_page_evidence_on_its_printed_words() -> None:
    pdf = _doc(
        [
            *HEADER,
            *_para(120, "Questions? Write to help@example-plan.com for benefit questions."),
            *_para(
                160,
                "Mail your claim form to: Example Health, P.O. Box 4321, Springfield, IL 62701.",
            ),
        ]
    )
    shown = _shown(pdf)
    assert {c.kind for c in shown.values()} == set(ContactKind)
    layouts = read_layouts(pdf)
    for c in shown.values():
        assert c.evidence and all(e.page == 1 for e in c.evidence)
        e = c.evidence[0]
        printed = page_text(layouts[0])[e.value_span.start : e.value_span.end]
        assert normal_value(c.kind, c.value) in normal_value(c.kind, printed)
        assert e.bbox is not None
    assert shown["P.O. Box 4321, Springfield, IL 62701"].kind is ContactKind.MAILING_ADDRESS


def test_purpose_comes_from_the_printed_words() -> None:
    pdf = _doc(
        [
            *HEADER,
            *_para(120, "See www.example-plan.com/find or call 1-800-234-9999 for a list of"),
            *_para(132, "network providers."),
            *_para(170, "Prior authorization may be required, for details see"),
            *_para(182, "www.example-plan.com/pa."),
            *_para(220, "Assistance 24/7 when you travel: 1-866-345-6789."),
            *_para(260, "If you have questions about the claims process, please contact us:"),
            (40, 290, "claims@example-plan.com"),
        ]
    )
    found = _found(pdf)
    assert _one(found, "www.example-plan.com").purpose is ContactPurpose.CUSTOMER_SERVICE
    assert _one(found, "1-800-234-5678").purpose is ContactPurpose.CUSTOMER_SERVICE
    assert _one(found, "1-800-234-9999").purpose is ContactPurpose.OTHER
    assert _one(found, "www.example-plan.com/pa").purpose is ContactPurpose.PRE_APPROVAL
    assert _one(found, "1-866-345-6789").purpose is ContactPurpose.EMERGENCY_ASSISTANCE
    claims = _one(found, "claims@example-plan.com")
    assert claims.purpose is ContactPurpose.CLAIMS  # the lead-in above names the use
    assert "claims process" in claims.purpose_label


def test_purpose_label_is_the_printed_sentence() -> None:
    found = _found(_doc(HEADER))
    label = _one(found, "1-800-234-5678").purpose_label
    assert label.startswith("For more information about your coverage")
    assert label.endswith("call 1-800-234-5678.")


def test_government_and_regulator_contacts_are_filtered_out() -> None:
    pdf = _doc(
        [
            *HEADER,
            *_para(
                120,
                "The contact information for those agencies is: Example State Department of",
                "Insurance, 12 Main Street, Capital City, OH 43215, (800) 345-1111,",
                "(614) 345-2222.",
                "For more information about the Marketplace, visit www.marketplace-example.gov.",
                "You can view the Glossary at www.glossary-example.gov or call 1-800-318-2596.",
                "Ratings by www.ambest.com are shown here.",
            ),
        ]
    )
    found = _found(pdf)
    for value in ("(800) 345-1111", "(614) 345-2222", "12 Main Street, Capital City, OH 43215"):
        assert _one(found, value).boilerplate == "government"  # the list keeps its owner
    assert _one(found, "www.marketplace-example.gov").boilerplate == "government"
    assert _one(found, "www.glossary-example.gov").boilerplate == "government"
    assert _one(found, "1-800-318-2596").boilerplate == "government"  # federal number
    assert _one(found, "www.ambest.com").boilerplate == "rating_agency"
    shown = _shown(pdf)
    assert set(shown) == {"www.example-plan.com", "1-800-234-5678"}


def test_the_plans_own_gov_site_is_shown() -> None:
    pdf = _doc(
        _para(
            60,
            "For more information about your coverage, or to get a copy of the complete terms",
            "of coverage, visit benefits.example.gov or call 1-800-234-5678.",
            "For more information about the wellness program, visit wellness.example.gov.",
        )
    )
    shown = _shown(pdf)
    assert shown["benefits.example.gov"].purpose is ContactPurpose.CUSTOMER_SERVICE
    assert shown["wellness.example.gov"].purpose is ContactPurpose.OTHER


def test_contacts_inside_a_required_notice_are_filtered_out_but_running_footers_stay() -> None:
    footer = (40, 740, "For more information see the plan documents at www.example-plan.com.")
    notice = [
        (40, 400, "Language Access Services:"),
        (40, 420, "Spanish (Espanol): Para obtener asistencia, llame al 1-800-234-5678."),
        (40, 440, "For free help in your language, call 1-800-234-5678 (TTY: 711)."),
    ]
    pdf = _doc([*HEADER, footer], [*_para(60, "Benefits table."), footer], [*notice, footer])
    found = _found(pdf)
    in_notice = [f for f in found if f.page == 3 and f.value == "1-800-234-5678"]
    assert len(in_notice) == 2 and all(f.boilerplate == "required_notice" for f in in_notice)
    assert not any(f.value == "711" for f in found if not f.boilerplate)
    site = next(
        c
        for c in contacts_of_pdf(pdf)
        if c.value == "www.example-plan.com" and c.purpose is ContactPurpose.OTHER
    )
    # the running footer under the notice is the plan's, not the notice's
    assert [e.page for e in site.evidence] == [1, 2, 3]


def test_a_fax_and_a_form_number_are_not_contacts() -> None:
    found = _found(
        _doc(_para(60, "Phone: 1-617-234-5000 Fax: 1-617-234-5001", "Form 0938-1146 rev 2030"))
    )
    assert [f.value for f in found] == ["1-617-234-5000"]
    # the relay number is never a contact, inside a notice or not
    relay = _found(_doc(_para(60, "Hearing impaired? Call TTY 711 or 1-617-234-5002.")))
    assert [f.value for f in relay if not f.boilerplate] == ["1-617-234-5002"]


def test_an_address_split_across_lines_is_read_whole_and_a_sentence_word_is_not() -> None:
    pdf = _doc(
        [
            (40, 60, "More drug information is at http://www.example-pl"),
            (40, 72, "an.com/pharmacy-"),
            (40, 84, "information/"),
            (40, 96, "If you need help, ask."),
            (300, 60, "Drug list: www.example-plan.com/rx/"),
            (300, 72, "If you need it."),
        ]
    )
    values = {f.value for f in _found(pdf)}
    assert "http://www.example-plan.com/pharmacy-information/" in values
    assert "www.example-plan.com/rx/" in values


def test_the_sentence_of_an_address_split_across_lines_shows_it_whole() -> None:
    """The quote stopped at "www.example." (live check 2026-12-29)."""
    pdf = _doc(
        [
            (40, 60, "More information about"),
            (40, 72, "prescription drug coverage"),
            (40, 84, "is available at www.example."),
            (40, 96, "com."),
        ]
    )
    f = _one(_found(pdf), "www.example.com")
    assert f.purpose_label == (
        "More information about prescription drug coverage is available at www.example.com."
    )


def test_one_contact_per_value_and_purpose_with_every_printed_place() -> None:
    footer = (40, 740, "For more information about limitations, see www.example-plan.com/terms.")
    pdf = _doc([*HEADER, footer], [footer])
    shown = contacts_of_pdf(pdf)
    terms = [c for c in shown if c.value == "www.example-plan.com/terms"]
    assert len(terms) == 1 and [e.page for e in terms[0].evidence] == [1, 2]
    assert terms[0].purpose is ContactPurpose.OTHER


def test_a_contact_whose_words_cannot_be_located_is_not_shown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    pdf = _doc([*HEADER])
    assert contacts_of_pdf(pdf)  # control: shown while its words are located
    monkeypatch.setattr("app.recovery.contacts._span", lambda layout, words: None)
    assert contacts_of_pdf(pdf) == []


def test_extract_returns_the_contacts_with_the_documents_family() -> None:
    pdf = _doc([*HEADER])
    x = extract_pdf(pdf, "plan-a")
    assert {c.value for c in x.contacts} == {"www.example-plan.com", "1-800-234-5678"}
    assert x.plan_family is not None
    assert all(c.plan_family_id == x.plan_family.id for c in x.contacts)


def _contact(sha: str = "a" * 64, page: int = 1, family: str = "fam-1") -> Contact:
    span = TextSpan(page=page, start=0, end=4)
    return Contact(
        plan_family_id=family,
        kind=ContactKind.PHONE,
        value="1-800-234-5678",
        purpose=ContactPurpose.OTHER,
        evidence=[Evidence(document_sha256=sha, page=page, value_span=span)],
    )


def test_the_contract_refuses_a_contact_from_elsewhere() -> None:
    base = {
        "document_sha256": "a" * 64,
        "pages": 2,
        "parser": ParserInfo(name="t", version="0"),
        "facts": [],
    }
    Extraction(**base, contacts=[_contact()])
    with pytest.raises(ValidationError, match="in this document"):
        Extraction(**base, contacts=[_contact(sha="b" * 64)])
    with pytest.raises(ValidationError, match="page of this document"):
        Extraction(**base, contacts=[_contact(page=3)])
    with pytest.raises(ValidationError, match="evidence"):
        Contact(
            plan_family_id="fam-1",
            kind=ContactKind.PHONE,
            value="1-800-234-5678",
            purpose=ContactPurpose.OTHER,
            evidence=[],
        )
