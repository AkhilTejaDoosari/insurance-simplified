"""M1 hidden conditions: a verified fact shown without a condition its printed words lack."""

from evaluation.shown_conditions import carried


def test_carried_ignores_spacing_and_punctuation() -> None:
    assert carried("60 days/benefit period", "Covers 60 days / benefit period.")
    assert not carried("60 days/benefit period", "0% coinsurance")
    assert carried("", "anything")
