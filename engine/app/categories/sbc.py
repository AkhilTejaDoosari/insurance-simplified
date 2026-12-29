"""SBC form rows -> categories (owner, 2026-12-05). SBC documents only.

A Summary of Benefits and Coverage prints one uniform form: questions on page 1 ("What
is the overall deductible?") and rows under each "common medical event" ("If you need
immediate medical attention" / "Emergency room care"). The engine's label for such a row
carries the event question in front of the row name, so the general synonym match
(``app.categories.dictionary.match_synonym``: the whole label is a synonym) misses it.

This module knows the form: a closed list of its questions, a closed list of its event
questions, and a closed table of its row names. A label maps only when it IS a known
question, or a known event question followed by exactly a known row name, or exactly a
known row name - compared in ``norm`` form (letters and digits only, so the printed
variants "out-of-pocket" / "out-ofpocket" / "out-of- pocket" are one). No free substring
matching: anything else is not a known form row and keeps the general rule.

The drugs event question is followed by "More information about prescription drug
coverage is available at <address>"; the address is free text, so such a drugs row is
known only under the reader's proven group heading (``Fact.group_heading``) - never by
guessing where the address ends.

A known row the table maps to no category (``SbcRow.key`` None) gets none, even where a
general synonym would match: "Office visits" under "If you are pregnant" is maternity
care, not a doctor visit.
"""

from dataclasses import dataclass

from app.reconcile.layout import norm

# The form's page-1 questions -> category (None: a known question that is no category).
QUESTIONS: dict[str, str | None] = {
    "whatistheoveralldeductible": "ded",
    "whatistheoutofpocketlimitforthisplan": "oop",
    "whatisnotincludedintheoutofpocketlimit": None,
    "arethereservicescoveredbeforeyoumeetyourdeductible": None,
    "arethereotherdeductiblesforspecificservices": None,
    "willyoupaylessifyouuseanetworkprovider": None,
    "doyouneedareferraltoseeaspecialist": None,
    "doineedareferraltoseeaspecialist": None,
}

DRUGS = "ifyouneeddrugstotreatyourillnessorcondition"
DRUG_NOTE = "moreinformationaboutprescriptiondrugcoverageisavailableat"

# The form's "common medical event" questions (and the printed variants of them).
EVENTS = frozenset(
    {
        "ifyouvisitahealthcareprovidersofficeorclinic",
        "ifyouhaveatest",
        DRUGS,
        "ifyouhaveoutpatientsurgery",
        "ifyouneedimmediatemedicalattention",
        "ifyouhaveahospitalstay",
        "ifyouneedmentalhealthbehavioralhealthorsubstanceabuseservices",
        "ifyouhavementalhealthbehavioralhealthorsubstanceabuseservices",
        "ifyouneedmentalhealthbehavioralhealthorsubstanceuseservices",
        "ifyouarepregnant",
        "ifyouneedhelprecoveringorhaveotherspecialhealthneeds",
        "ifyouneedhelprecoveringorhaveotherspecialneeds",
        "ifyouneedhelprecoveringorhaveotherspecialhealth",
        "ifyourchildneedsdentaloreyecare",
    }
)

# The form's row names -> category. Rows not listed keep the general rule; rows listed
# with None get no category (a general synonym would be wrong for them).
ROWS: dict[str, str | None] = {
    "emergencyroomcare": "er",
    "emergencymedicaltransportation": "ambulance",
    "urgentcare": "urgent",
    "primarycarevisittotreataninjuryorillness": "doc",
    "specialistvisit": "spec",
    "genericdrugs": "rx",
    "genericdrugstier1": "rx",
    # not the target rows of their categories
    "officevisits": None,  # "If you are pregnant": maternity, not a doctor visit
    "preferredbranddrugs": None,
    "preferredbranddrugstier2": None,
    "nonpreferredbranddrugs": None,
    "nonpreferredbranddrugstier3": None,
    "specialtydrugs": None,
    "specialtydrugstier4": None,
    # an excluded-services line about all drugs, not the generic drugs row (D-168): shown as
    # "Generic prescriptions: Not covered" beside a drug table that prints prices
    "prescriptiondrugs": None,
    "prescriptiondrug": None,
    "outpatientprescriptiondrugs": None,
}


@dataclass(frozen=True)
class SbcRow:
    """A known SBC form row (``norm`` form) and its category (None: no category)."""

    row: str
    key: str | None


def _words(text: str) -> list[str]:
    return [t for w in text.replace("†", " ").split() if (t := norm(w))]  # "†" dropped


def _event(heading: str) -> bool:
    if heading in EVENTS:
        return True
    return heading.startswith(DRUGS + DRUG_NOTE)  # the address after it: the reader's cell


def _row(row: str) -> SbcRow | None:
    return SbcRow(row, ROWS[row]) if row in ROWS else None


def sbc_row(label: str, group_heading: str | None = None) -> SbcRow | None:
    """The known SBC form row a fact's label is, or None when it is none (the general rule
    then applies). Call only for a document classified as an SBC."""
    words = _words(label)
    whole = "".join(words)
    if whole in QUESTIONS:
        return SbcRow(whole, QUESTIONS[whole])
    head = _words(group_heading or "")
    if head and len(words) > len(head) and words[: len(head)] == head:
        heading, rest = "".join(head), "".join(words[len(head) :])
        if heading in QUESTIONS:  # a question's sub-label ("Per family:"): no category
            return SbcRow(heading + rest, None)
        return _row(rest) if _event(heading) else None
    for event in sorted(EVENTS, key=len, reverse=True):
        if whole.startswith(event) and (row := _row(whole[len(event) :])):
            return row
    return _row(whole)


__all__ = ["SbcRow", "sbc_row"]
