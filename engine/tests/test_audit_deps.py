"""The dependency audit's rules (002 T021). No network: reports are made up."""

from typing import Any

import pytest

from scripts import audit_deps
from scripts.audit_deps import IGNORE_FILE, Accepted, problems, read_accepted


def _report(fixes: list[str], name: str = "lib") -> dict[str, Any]:
    vuln = {"id": "CVE-1", "aliases": ["GHSA-1"], "fix_versions": fixes}
    return {
        "dependencies": [
            {"name": name, "version": "1.0", "vulns": [vuln]},
            {"name": "clean", "version": "2.0", "vulns": []},
        ]
    }


def test_any_known_vulnerability_fails_with_or_without_a_fix() -> None:
    for fixes in (["1.1"], []):
        assert len(problems(_report(fixes), [])[0]) == 1


def test_an_accepted_one_passes_by_any_of_its_ids_for_its_package_only() -> None:
    for advisory in ("CVE-1", "GHSA-1"):
        failures, notes = problems(_report(["1.1"]), [Accepted("lib", advisory, "1.1")])
        assert failures == [] and len(notes) == 1
    assert problems(_report(["1.1"], "other"), [Accepted("lib", "CVE-1", "1.1")])[0]


def test_accepted_without_a_fix_fails_once_a_fix_exists() -> None:
    entry = [Accepted("lib", "CVE-1", "none")]
    assert problems(_report([]), entry)[0] == []
    assert "accepted only while there was no fix" in problems(_report(["1.1"]), entry)[0][0]


def test_a_package_that_was_not_checked_fails() -> None:
    skipped = {"dependencies": [{"name": "lib", "skip_reason": "not on PyPI"}]}
    assert problems(skipped, [])[0] == ["lib: not checked (not on PyPI)"]


def test_an_entry_needs_a_date_and_a_reason() -> None:
    for bad in ("lib CVE-1", "lib CVE-1 2026-12-23 none", "lib CVE-1 soon none because"):
        with pytest.raises(ValueError, match="audit-ignore"):
            read_accepted(bad)
    assert read_accepted(IGNORE_FILE.read_text())


def test_no_answer_fails_and_says_it_is_not_a_finding(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(audit_deps, "run_audit", lambda: None)
    assert audit_deps.main() == 1
    assert "lookup did not work" in capsys.readouterr().out
