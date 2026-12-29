"""An SBC "Answers" value that ends "for In-Network Providers" carries that network."""

import pytest

from app.recovery.semantic import interpret
from app.schemas.facts import NetworkTier

IN, OUT, NONE = NetworkTier.IN_NETWORK, NetworkTier.OUT_OF_NETWORK, NetworkTier.UNSPECIFIED


@pytest.mark.parametrize(
    ("value", "header", "tier"),
    [
        ("$1,500/person or $3,000/family for In-Network Providers.", "Answers", IN),
        ("$1,500/person or $3,000/family for Out-of-Network Providers.", "Answers", OUT),
        # two networks, a second statement, or no closing words: nothing is claimed
        ("$1,500 in-network, $3,000 for Out-of-Network Providers.", "Answers", NONE),
        ("$1,500/person. $50 for In-Network Providers.", "Answers", NONE),
        ("$1,500/person or $3,000/family", "Answers", NONE),
        # another column is never overruled by the value
        ("$1,500/person for In-Network Providers.", "Tier 1", NONE),
    ],
)
def test_the_closing_network_is_read(value: str, header: str, tier: NetworkTier) -> None:
    check = interpret(value, label="What is the overall deductible?", header=header)
    assert {r.network_tier for r in check.interpretations} == {tier}
