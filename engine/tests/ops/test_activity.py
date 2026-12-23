"""The signs idle-stop.sh reads (002 T040, FR-026): real use is marked, health checks and
refused calls are not, and the job lock is free again however the worker ends."""

import fcntl
import os
import signal
import subprocess
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.core.activity import ACTIVITY_DIR_VAR, JOB_LOCK, job_lock, mark
from app.core.config import Environment, Settings
from app.jobs.worker import run_once
from app.main import create_app
from tests.test_jobs_worker import MemorySource, staged_read

TOKEN = "zz-test-token"  # noqa: S105 - a fake token for the test app


@pytest.fixture
def signs(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> Path:
    monkeypatch.setenv(ACTIVITY_DIR_VAR, str(tmp_path))
    return tmp_path


def _lock_is_free(folder: Path) -> bool:
    with open(folder / JOB_LOCK, encoding="utf-8") as f:
        try:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            return False
        return True


def test_only_real_use_is_a_sign(signs: Path) -> None:
    c = TestClient(create_app(Settings(Environment.TEST, TOKEN, "INFO")))
    for path in ("/health", "/ready", "/wp-login.php", "/v1/meta"):  # the last: no token
        c.get(path)
    c.post("/health")
    assert not (signs / "last-request").exists()
    c.get("/v1/meta", headers={"authorization": f"Bearer {TOKEN}"})
    assert (signs / "last-request").exists()


def test_a_sign_changes_every_time(signs: Path) -> None:
    mark("last-job")
    os.utime(signs / "last-job", (1, 1))
    mark("last-job")
    assert (signs / "last-job").stat().st_mtime > 1


def test_a_job_is_a_sign_and_an_empty_queue_is_not(signs: Path) -> None:
    src = MemorySource()
    assert run_once(src, "w1", staged_read) is None
    assert not (signs / "last-job").exists()
    src.enqueue("d1")
    assert run_once(src, "w1", staged_read) == "completed"
    assert (signs / "last-job").exists()


def test_the_lock_is_held_during_the_work_and_free_after(signs: Path) -> None:
    with job_lock() as free:
        assert free and not _lock_is_free(signs)
    assert _lock_is_free(signs)
    with pytest.raises(RuntimeError), job_lock():
        raise RuntimeError
    assert _lock_is_free(signs)


def test_no_job_is_taken_while_the_server_stops(signs: Path) -> None:
    (signs / JOB_LOCK).touch()
    with open(signs / JOB_LOCK, encoding="utf-8") as host:
        fcntl.flock(host, fcntl.LOCK_EX)
        with job_lock() as free:
            assert not free


def test_a_killed_worker_leaves_no_lock(signs: Path) -> None:
    code = (
        "import time\nfrom app.core.activity import job_lock\n"
        "with job_lock():\n    print('held', flush=True)\n    time.sleep(60)\n"
    )
    child = subprocess.Popen(  # noqa: S603 - our own interpreter and code
        [sys.executable, "-c", code], stdout=subprocess.PIPE, text=True
    )
    assert child.stdout is not None and child.stdout.readline() == "held\n"
    assert not _lock_is_free(signs)
    child.send_signal(signal.SIGKILL)
    child.wait()
    child.stdout.close()
    assert _lock_is_free(signs)


def test_without_a_folder_or_with_a_broken_one_the_work_goes_on(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    monkeypatch.delenv(ACTIVITY_DIR_VAR, raising=False)
    mark("last-job")
    with job_lock() as free:
        assert free
    monkeypatch.setenv(ACTIVITY_DIR_VAR, str(tmp_path / "missing"))
    mark("last-job")
    with job_lock() as free:
        assert free
