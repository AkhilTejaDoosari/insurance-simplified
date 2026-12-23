"""Known vulnerabilities in the engine's locked dependencies (002 T021, FR-019).

    uv run python scripts/audit_deps.py

Asks PyPI's advisory service about every package in ``uv.lock``, development and evaluation
groups included. pip-audit gives no severity, so any known vulnerability fails unless
``audit-ignore.txt`` accepts it with a date and a reason. A lookup that did not work is a
failure too, with its own message: no answer is not "no vulnerabilities"."""

import json
import re
import subprocess
import sys
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any

ENGINE = Path(__file__).resolve().parents[1]
IGNORE_FILE = ENGINE / "audit-ignore.txt"
PIP_AUDIT = "pip-audit==2.10.1"
# pip-audit's own dependencies: nothing published after this day, so every run uses the same
TOOLS_BEFORE = "2026-12-22T00:00:00Z"
ENTRY = re.compile(r"(\S+) (\S+) (\d{4}-\d{2}-\d{2}) (\S+) (\S.*)")


@dataclass(frozen=True)
class Accepted:
    package: str
    advisory: str
    fixed_in: str


def read_accepted(text: str) -> list[Accepted]:
    out = []
    for line in text.splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        m = ENTRY.fullmatch(line.strip())
        if m is None:
            raise ValueError(f"audit-ignore.txt needs package, id, date, fix, reason: {line!r}")
        out.append(Accepted(m[1], m[2], m[4]))
    return out


def problems(report: dict[str, Any], accepted: list[Accepted]) -> tuple[list[str], list[str]]:
    """(what fails the audit, notes about accepted entries)."""
    failures, notes = [], []
    used: set[Accepted] = set()
    for dep in report["dependencies"]:
        if "skip_reason" in dep:
            failures.append(f"{dep['name']}: not checked ({dep['skip_reason']})")
        for vuln in dep.get("vulns", []):
            ids = {vuln["id"], *vuln["aliases"]}
            fixes = ", ".join(vuln["fix_versions"])
            found = f"{dep['name']} {dep['version']}: {vuln['id']} (fixed in: {fixes or 'none'})"
            entry = next(
                (a for a in accepted if a.package == dep["name"] and a.advisory in ids), None
            )
            if entry is None:
                failures.append(found)
                continue
            used.add(entry)
            if entry.fixed_in == "none" and fixes:
                failures.append(f"{found}: accepted only while there was no fix")
            else:
                notes.append(f"accepted: {found}")
    notes += [
        f"no longer found, remove it: {a.package} {a.advisory}" for a in accepted if a not in used
    ]
    return failures, notes


def run_audit() -> dict[str, Any] | None:
    """pip-audit's report on the lock file, or None when it gave none."""
    with tempfile.TemporaryDirectory() as tmp:
        requirements, output = Path(tmp) / "requirements.txt", Path(tmp) / "report.json"
        subprocess.run(  # noqa: S603 - fixed command
            ["uv", "export", "--frozen", "--all-groups", "--no-emit-project", "--quiet",  # noqa: S607
             "--output-file", str(requirements)],
            cwd=ENGINE, check=True, stdout=subprocess.DEVNULL,
        )  # fmt: skip
        subprocess.run(  # noqa: S603 - exits 1 for findings and for errors alike: read the report
            ["uvx", "--python", "3.12", "--exclude-newer", TOOLS_BEFORE, PIP_AUDIT,  # noqa: S607
             "--requirement", str(requirements), "--require-hashes", "--disable-pip",
             "--progress-spinner", "off", "--format", "json", "--output", str(output)],
            cwd=ENGINE, check=False,
        )  # fmt: skip
        if not output.exists():
            return None
        try:
            report: dict[str, Any] = json.loads(output.read_text())
        except ValueError:
            return None
        return report if report.get("dependencies") else None


def main() -> int:
    accepted = read_accepted(IGNORE_FILE.read_text())
    report = run_audit()
    if report is None:
        print("::error title=Engine audit::the advisory lookup did not work (see above). This is "
              "not a finding, and nothing was checked: run the job again.")  # fmt: skip
        return 1
    failures, notes = problems(report, accepted)
    for note in notes:
        print(note)
    for failure in failures:
        print(f"::error title=Engine audit::{failure}")
    print(f"engine audit: {len(report['dependencies'])} packages, {len(failures)} to fix")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
