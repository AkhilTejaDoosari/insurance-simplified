"""Engine light mode (owner, 2026-12-04, demo-first): OpenDataLoader + pdfplumber only.

``ENGINE_LIGHT_MODE`` turns Docling off, read at call time; unset keeps today's behaviour.
A page that would have gone to Docling falls back to the readers that remain and then to
the existing open-item ("check page N") path: never a guessed value. With the flag on,
Docling and its model stack are never imported, in the engine process or in any reader
child (proven with an import blocker that records every attempt).

Synthetic PDFs and fake readers only: no real documents, no network, no model call.
"""

import json
import os
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

from app.core.config import LIGHT_MODE_VAR, light_mode
from app.parsing import opendataloader
from app.recovery.pipeline import Engines, RecoveryPipeline, RecoveryResult
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import GOOD_SPECIALIST, FakePageReader, _gappy_primary

ENGINE = Path(__file__).resolve().parents[1]


def _facts(result: RecoveryResult) -> set[tuple[str, str]]:
    return {(f.fact.label, f.fact.value) for f in result.facts}


@pytest.mark.parametrize("value", [None, "", "0", "false", "No", " off "])
def test_unset_or_off_keeps_todays_behaviour(
    monkeypatch: pytest.MonkeyPatch, value: str | None
) -> None:
    if value is None:
        monkeypatch.delenv(LIGHT_MODE_VAR, raising=False)
    else:
        monkeypatch.setenv(LIGHT_MODE_VAR, value)
    assert light_mode() is False


@pytest.mark.parametrize("value", ["1", "true", "YES", "on", "light", "typo"])
def test_any_other_value_is_light(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    """An unclear value takes the lighter path: fewer readers never adds a verified value."""
    monkeypatch.setenv(LIGHT_MODE_VAR, value)
    assert light_mode() is True


def test_flag_is_read_at_call_time(monkeypatch: pytest.MonkeyPatch) -> None:
    pdf = _pdf()
    docling = FakePageReader(_doc("docling", [GOOD_SPECIALIST]))
    pipeline = RecoveryPipeline(Engines(_gappy_primary(), docling=docling))
    monkeypatch.setenv(LIGHT_MODE_VAR, "1")
    pipeline.run(pdf)
    assert docling.pages_seen == []
    monkeypatch.delenv(LIGHT_MODE_VAR)
    pipeline.run(pdf)
    assert docling.pages_seen == [[1]]


def test_light_mode_skips_docling_and_fails_closed(monkeypatch: pytest.MonkeyPatch) -> None:
    """The gap page Docling would have settled stays open: the same result as an engine
    without Docling, the stage recorded as skipped, and no value guessed."""
    pdf = _pdf()
    without = RecoveryPipeline(Engines(_gappy_primary())).run(pdf)
    monkeypatch.setenv(LIGHT_MODE_VAR, "1")
    docling = FakePageReader(_doc("docling", [GOOD_SPECIALIST]))
    light = RecoveryPipeline(Engines(_gappy_primary(), docling=docling)).run(pdf)

    assert docling.pages_seen == []
    assert ("Specialist visit", "$45 copay/visit") not in _facts(light)
    assert _facts(light) == _facts(without)
    assert {(u.page, u.label, u.state) for u in light.unresolved} == {
        (u.page, u.label, u.state) for u in without.unresolved
    }
    assert any(u.page == 1 for u in light.unresolved)  # the page stays an open item
    skipped = [e for e in light.ledger.entries if e.stage == "docling"]
    assert [(e.status, e.detail, e.pages) for e in skipped] == [("skipped", "light_mode", (1,))]
    assert "docling" not in light.verified_by_stage


def test_light_mode_keeps_pdfplumber_on_gap_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv(LIGHT_MODE_VAR, "1")
    docling = FakePageReader(_doc("docling", [GOOD_SPECIALIST]))
    plumber = FakePageReader(_doc("pdfplumber", [GOOD_SPECIALIST]))
    plumber.name = "pdfplumber"
    result = RecoveryPipeline(Engines(_gappy_primary(), docling=docling, pdfplumber=plumber)).run(
        _pdf()
    )
    assert docling.pages_seen == [] and plumber.pages_seen == [[1]]
    assert ("Specialist visit", "$45 copay/visit") in _facts(result)


def test_light_mode_refuses_a_docling_backend_before_opendataloader_runs(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class NoOdl:
        def convert(self, **_: object) -> None:
            raise AssertionError("OpenDataLoader must not run with a Docling backend")

    monkeypatch.setitem(sys.modules, "opendataloader_pdf", NoOdl())
    monkeypatch.setenv(LIGHT_MODE_VAR, "1")
    with pytest.raises(RuntimeError, match="light mode"):
        opendataloader.run_opendataloader(b"%PDF-1.4", pages=[1], hybrid_url="http://127.0.0.1:9")


# ------------------------------------------------- Docling is never imported (proof)

FORBIDDEN = (
    "docling",
    "docling_core",
    "docling_parse",
    "docling_ibm_models",
    "torch",
    "transformers",
    "easyocr",
    "rapidocr_onnxruntime",
    "onnxruntime",
    # Docling's server. Its launcher (``opendataloader_pdf.hybrid_launcher``, standard
    # library only) is imported by ``import opendataloader_pdf`` itself and loads nothing;
    # starting it would run ``python -m opendataloader_pdf.hybrid_server`` in a new process,
    # which inherits this blocker through PYTHONPATH.
    "opendataloader_pdf.hybrid_server",
    "pymupdf",
    "fitz",
)

# Loaded by every Python process started with this folder on PYTHONPATH, the engine and
# each spawned reader child: any attempt to import a forbidden module is written down
# (then refused), so an import that is caught and ignored is still seen.
SITECUSTOMIZE = f"""
import importlib.abc, os, sys
FORBIDDEN = {FORBIDDEN!r}
class _Block(importlib.abc.MetaPathFinder):
    def find_spec(self, name, path=None, target=None):
        if any(name == f or name.startswith(f + ".") for f in FORBIDDEN):
            with open(os.environ["LIGHT_IMPORT_LOG"], "a") as fh:
                fh.write(name + "\\n")
            raise ImportError("forbidden in light mode: " + name)
        return None
sys.meta_path.insert(0, _Block())
"""

# The read a user upload gets (extract_pdf: real OpenDataLoader and pdfplumber, each in
# its sandbox child), a pipeline that has a Docling reader configured, a direct Docling
# read, and the evaluation entry that would start a local Docling backend.
SCRIPT = """
import json, sys
from app.api.extract import extract_pdf
from app.recovery.engines import DoclingViaOpenDataLoader, ReaderFailedError
from app.recovery.pipeline import Engines, RecoveryPipeline
from tests.test_reconcile import _pdf
from tests.test_recovery import _gappy_primary

pdf = _pdf()
x = extract_pdf(pdf, "plan-1")
docling = DoclingViaOpenDataLoader("http://127.0.0.1:9")
r = RecoveryPipeline(Engines(_gappy_primary(), docling=docling)).run(pdf)
try:
    docling.read_pages(pdf, "sha", [1])
    direct = "read"
except (ReaderFailedError, RuntimeError) as exc:
    direct = str(exc)
from evaluation.recovery_eval import main
rc = main(["--start-hybrid", "--keys", "k.tsv", "--pdfs", "."])
print(json.dumps({
    "pages": x.pages,
    "docling": [(e.status, e.detail) for e in r.ledger.entries if e.stage == "docling"],
    "direct": direct,
    "start_hybrid_rc": rc,
    "loaded": sorted(m for m in sys.modules if m.split(".")[0] in ("docling", "torch")),
}))
"""


def _run(tmp_path: Path, code: str, light: bool) -> tuple[subprocess.CompletedProcess[str], str]:
    shim = tmp_path / "shim"
    shim.mkdir(exist_ok=True)
    (shim / "sitecustomize.py").write_text(SITECUSTOMIZE)
    log = tmp_path / "imports.log"
    log.write_text("")
    env = {k: v for k, v in os.environ.items() if k != LIGHT_MODE_VAR}
    env.update(PYTHONPATH=f"{shim}{os.pathsep}{ENGINE}", LIGHT_IMPORT_LOG=str(log))
    if light:
        env[LIGHT_MODE_VAR] = "1"
    proc = subprocess.run(  # noqa: S603 - this interpreter, a fixed script
        [sys.executable, "-c", textwrap.dedent(code)],
        cwd=ENGINE,
        env=env,
        capture_output=True,
        text=True,
        timeout=300,
        check=False,
    )
    return proc, log.read_text()


def test_light_mode_never_imports_docling(tmp_path: Path) -> None:
    proc, attempted = _run(tmp_path, SCRIPT, light=True)
    assert proc.returncode == 0, proc.stderr[-2000:]
    assert attempted == "", f"imported in light mode: {attempted.split()}"
    out = json.loads(proc.stdout.strip().splitlines()[-1])
    assert out["pages"] == 1  # the real readers ran
    assert out["docling"] == [["skipped", "light_mode"]]
    assert "light mode" in out["direct"]
    assert out["start_hybrid_rc"] == 2
    assert out["loaded"] == []


def test_the_import_blocker_sees_engine_and_reader_children(tmp_path: Path) -> None:
    """Control: the blocker above does record an attempt, in the engine process and in a
    spawned child (how the sandbox starts readers), so an empty log means none was made."""
    code = """
    import multiprocessing as mp
    def child():
        try:
            import torch  # noqa: F401
        except ImportError:
            pass
    if __name__ == "__main__":
        try:
            import docling  # noqa: F401
        except ImportError:
            pass
        p = mp.get_context("spawn").Process(target=child)
        p.start(); p.join()
    """
    script = tmp_path / "control.py"
    script.write_text(textwrap.dedent(code))
    proc, attempted = _run(
        tmp_path, f"import runpy; runpy.run_path({str(script)!r}, run_name='__main__')", light=True
    )
    assert proc.returncode == 0, proc.stderr[-2000:]
    assert sorted(attempted.split()) == ["docling", "torch"]
