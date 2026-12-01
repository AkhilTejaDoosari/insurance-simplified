"""P10 blind-run script: every refusal happens before the sealed batch folder is touched.

The tests never point at a real batch: BLIND_CORPUS is a folder that does not exist, so any
read of it would show up as a different error than the expected refusal.
"""

import os
import subprocess
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "run_blind.sh"


def run(args: list[str], env: dict[str, str]) -> subprocess.CompletedProcess[str]:
    base = {k: v for k, v in os.environ.items() if not k.startswith(("BLIND_", "OWNER_UNSEAL"))}
    base.pop("ENGINE_SPEND_CAP_USD", None)
    return subprocess.run(  # noqa: S603 - fixed script path
        ["/bin/bash", str(SCRIPT), *args],
        env={**base, **env},
        capture_output=True,
        text=True,
        timeout=60,
        check=False,
    )


def sha() -> str:
    return subprocess.run(  # noqa: S603
        ["git", "-C", str(SCRIPT.parent), "rev-parse", "--short=12", "HEAD"],  # noqa: S607
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


@pytest.mark.parametrize("batch", [[], ["validation"], ["blind-c"], ["../validation"]])
def test_refuses_anything_but_a_named_blind_batch(batch: list[str]) -> None:
    r = run(batch, {})
    assert r.returncode == 2 and "REFUSED: usage" in r.stderr


def test_refuses_without_the_owner_phrase(tmp_path: Path) -> None:
    r = run(["blind-a"], {"BLIND_CORPUS": str(tmp_path / "nope")})
    assert r.returncode == 2 and "OWNER_UNSEAL" in r.stderr
    assert not (tmp_path / "nope").exists()


def test_phrase_must_name_this_batch_and_this_code() -> None:
    for phrase in (f"unseal blind-b at {sha()}", "unseal blind-a at 000000000000", "yes"):
        r = run(["blind-a"], {"OWNER_UNSEAL": phrase})
        assert r.returncode == 2 and "OWNER_UNSEAL" in r.stderr


def test_refuses_without_keys_or_cap_even_with_the_phrase(tmp_path: Path) -> None:
    env = {"OWNER_UNSEAL": f"unseal blind-a at {sha()}", "BLIND_CORPUS": str(tmp_path / "nope")}
    r = run(["blind-a"], env)
    assert r.returncode == 2 and "REFUSED" in r.stderr
    assert not (tmp_path / "nope").exists()
