"""Test-wide setup.

The engine refuses every model call when ENGINE_SPEND_CAP_USD is unset (owner,
2026-11-29). Tests that exercise model stages with fake models run under a positive cap
with a session ledger (set before any module fixture), so every earlier rule (document
cost cap, uncapped paid calls, free tiers) is tested as before; the cap's own rules are
tested in ``test_spend_cap.py``, which unsets or overrides these variables per test.
"""

from collections.abc import Iterator

import pytest


@pytest.fixture(autouse=True, scope="session")
def _spend_cap(tmp_path_factory: pytest.TempPathFactory) -> Iterator[None]:
    ledger = tmp_path_factory.mktemp("spend") / "spend-ledger.jsonl"
    with pytest.MonkeyPatch.context() as mp:
        mp.setenv("ENGINE_SPEND_CAP_USD", "100")
        mp.setenv("ENGINE_MONTHLY_SPEND_CAP_USD", "100")
        mp.setenv("ENGINE_SPEND_LEDGER", str(ledger))
        yield
