"""Settings from the environment. Values are never logged; only names appear in errors."""

import os
from dataclasses import dataclass
from enum import StrEnum


class Environment(StrEnum):
    DEVELOPMENT = "development"
    TEST = "test"
    PRODUCTION = "production"


@dataclass(frozen=True)
class Settings:
    environment: Environment
    service_token: str | None
    log_level: str

    @classmethod
    def from_env(cls) -> "Settings":
        token = os.environ.get("ENGINE_SERVICE_TOKEN") or None
        return cls(
            environment=Environment(os.environ.get("ENGINE_ENV", "production")),
            service_token=token,
            log_level=os.environ.get("ENGINE_LOG_LEVEL", "INFO").upper(),
        )


LIGHT_MODE_VAR = "ENGINE_LIGHT_MODE"
_LIGHT_OFF = frozenset({"", "0", "false", "no", "off"})


def light_mode() -> bool:
    """Engine light mode for a small host (owner, 2026-12-04): OpenDataLoader + pdfplumber
    only; Docling (and its model stack) is never imported, started or called.

    Read at call time. Unset, empty, ``0``, ``false``, ``no`` or ``off`` keep today's
    behaviour; any other value is light (an unclear value takes the path with fewer
    readers, which can only leave more lines as "couldn't confirm", never add a value)."""
    return os.environ.get(LIGHT_MODE_VAR, "").strip().lower() not in _LIGHT_OFF


MODEL_CONCURRENCY_VAR = "ENGINE_MODEL_CONCURRENCY"
MODEL_CONCURRENCY_DEFAULT = 4
MODEL_CONCURRENCY_MAX = 8


def model_concurrency() -> int:
    """How many of one document's model calls may run at the same time (owner 2026-12-08:
    p95 latency). Each call is still reserved against the document cap and the daily spend
    cap before it is sent, and each provider's own pacing still spaces call starts. Read at
    call time; 1 = one at a time (the behaviour before); unset or unreadable = 4; at most 8."""
    raw = os.environ.get(MODEL_CONCURRENCY_VAR, "").strip()
    try:
        n = int(raw) if raw else MODEL_CONCURRENCY_DEFAULT
    except ValueError:
        n = MODEL_CONCURRENCY_DEFAULT
    return max(1, min(n, MODEL_CONCURRENCY_MAX))


TEXT_PAGE_IMAGES_VAR = "ENGINE_TEXT_PAGE_IMAGES"


def text_page_images() -> bool:
    """The text reader also receives the rendered image of each target page that has a
    table (owner, 2026-12-07). Read at call time; off unless set to a value other than
    ``""``, ``0``, ``false``, ``no`` or ``off``. The image only helps the reader propose:
    every proposal still goes through the same verifier and judge."""
    return os.environ.get(TEXT_PAGE_IMAGES_VAR, "").strip().lower() not in _LIGHT_OFF


READ_ALL_PAGES_VAR = "ENGINE_READ_ALL_PAGES"
DOCLING_URL_VAR = "ENGINE_DOCLING_URL"


def read_all_pages() -> bool:
    """Open the tap (owner, 2026-12-09): every page with a text layer goes to the readers,
    not only pages with a gap. Off unless set to a value other than ``""``, ``0``,
    ``false``, ``no`` or ``off``. More proposals, never more trust: every one is still
    checked by the same verifier and judge."""
    return os.environ.get(READ_ALL_PAGES_VAR, "").strip().lower() not in _LIGHT_OFF


def docling_url() -> str:
    """A running Docling (OpenDataLoader hybrid) backend on 127.0.0.1 (evaluation, owner
    2026-12-09): "" (unset) or light mode leaves Docling out."""
    url = os.environ.get(DOCLING_URL_VAR, "").strip()
    return "" if light_mode() else url


LOCAL_OCR_VAR = "ENGINE_LOCAL_OCR"


def local_ocr() -> bool:
    """Local OCR of scanned pages (app.recovery.ocr), read at call time. On unless the
    variable is ``0``, ``false``, ``no`` or ``off``: off leaves scanned pages unread
    (unresolved, "check page N"), as before OCR existed."""
    value = os.environ.get(LOCAL_OCR_VAR)
    return value is None or value.strip().lower() not in _LIGHT_OFF - {""}
