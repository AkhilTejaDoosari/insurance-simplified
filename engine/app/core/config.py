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


TEXT_PAGE_IMAGES_VAR = "ENGINE_TEXT_PAGE_IMAGES"


def text_page_images() -> bool:
    """The text reader also receives the rendered image of each target page that has a
    table (owner, 2026-12-07). Read at call time; off unless set to a value other than
    ``""``, ``0``, ``false``, ``no`` or ``off``. The image only helps the reader propose:
    every proposal still goes through the same verifier and judge."""
    return os.environ.get(TEXT_PAGE_IMAGES_VAR, "").strip().lower() not in _LIGHT_OFF


LOCAL_OCR_VAR = "ENGINE_LOCAL_OCR"


def local_ocr() -> bool:
    """Local OCR of scanned pages (app.recovery.ocr), read at call time. On unless the
    variable is ``0``, ``false``, ``no`` or ``off``: off leaves scanned pages unread
    (unresolved, "check page N"), as before OCR existed."""
    value = os.environ.get(LOCAL_OCR_VAR)
    return value is None or value.strip().lower() not in _LIGHT_OFF - {""}


CLOUD_OCR_VAR = "ENGINE_CLOUD_OCR"
CLOUD_OCR_PAGES_VAR = "ENGINE_CLOUD_OCR_MONTHLY_PAGES"
CLOUD_OCR_LEDGER_VAR = "ENGINE_CLOUD_OCR_LEDGER"
# Document AI Enterprise Document OCR: the first 1,000 pages a month per billing account
# are free (Google's pricing page, read 2026-12-08). A cap above it would be billed: the
# owner decides that (owner order 2026-12-08: stop before anything is billed).
CLOUD_OCR_FREE_PAGES = 1000


def cloud_ocr() -> str | None:
    """The cloud OCR backend for scanned pages (D-089), read at call time: ``google`` or
    None (the default: scanned pages are read locally, or not at all)."""
    value = os.environ.get(CLOUD_OCR_VAR, "").strip().lower()
    return "google" if value == "google" else None


def cloud_ocr_pages() -> tuple[int | None, str]:
    """(the monthly page cap, the ledger file) or (None, why no cloud OCR may run). Both
    are required; a cap outside 1..CLOUD_OCR_FREE_PAGES is refused (fail closed)."""
    raw = os.environ.get(CLOUD_OCR_PAGES_VAR, "").strip()
    ledger = os.environ.get(CLOUD_OCR_LEDGER_VAR, "").strip()
    if not raw:
        return None, "cloud_ocr_page_cap_not_configured"
    try:
        cap = int(raw)
    except ValueError:
        return None, "cloud_ocr_page_cap_invalid"
    if not 1 <= cap <= CLOUD_OCR_FREE_PAGES:
        return None, "cloud_ocr_page_cap_above_free_tier"
    if not ledger:
        return None, "cloud_ocr_ledger_not_configured"
    return cap, ledger
