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
