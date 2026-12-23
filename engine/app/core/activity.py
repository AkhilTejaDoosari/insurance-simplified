"""Signs for the sleeping server (002 T040): infra/engine-vps/idle-stop.sh reads them on the
host and stops the server when nobody uses it.

Empty files in ENGINE_ACTIVITY_DIR (the state volume, set in docker-compose.yml): when they
were touched and who holds the lock is all they say. Unset, as on a developer's computer:
nothing happens.
"""

import fcntl
import logging
import os
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Literal

ACTIVITY_DIR_VAR = "ENGINE_ACTIVITY_DIR"
JOB_LOCK = "job.lock"
log = logging.getLogger("engine.activity")


def _folder() -> Path | None:
    raw = os.environ.get(ACTIVITY_DIR_VAR, "").strip()
    return Path(raw) if raw else None


def mark(sign: Literal["last-request", "last-job"]) -> None:
    """Somebody used the engine just now. Never fails the work it reports."""
    folder = _folder()
    if folder is None:
        return
    try:
        (folder / sign).touch()
        os.utime(folder / sign)
    except OSError as exc:
        log.warning("activity sign not written", extra={"error": type(exc).__name__})


@contextmanager
def job_lock() -> Iterator[bool]:
    """Held from before the worker asks for a job until that job has ended. False: the server
    is about to stop and holds it, so take no job. The kernel frees the lock when the worker
    dies, however it dies, so it can never keep the server on by itself."""
    folder = _folder()
    if folder is None:
        yield True
        return
    try:
        file = open(folder / JOB_LOCK, "a", encoding="utf-8")
    except OSError as exc:  # read without the lock rather than not at all
        log.warning("job lock not available", extra={"error": type(exc).__name__})
        yield True
        return
    try:
        try:
            fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            yield False
            return
        try:
            yield True
        finally:
            # said out loud: a reader process forked meanwhile has a copy of this file
            fcntl.flock(file, fcntl.LOCK_UN)
    finally:
        file.close()
