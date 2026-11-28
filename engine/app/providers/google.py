"""Gemini through Google's OpenAI-compatible endpoint (owner decision 2026-11-28, D-045):
a reader for the brochure text stage, selectable instead of Claude, **for testing on the
public validation documents only**.

Google's free tier may use inputs to improve its products, so the cloud policy refuses
this provider for any document a user uploaded, whatever else is approved
(``app.recovery.policy.PUBLIC_DOCUMENTS_ONLY``). Text only. GEMINI_API_KEY (AI Studio);
the model id was checked against the project's model list (``models/gemini-3.8-flash``).
"""

import os
from dataclasses import dataclass
from typing import Any

from app.providers.base import ModelReply
from app.providers.compat import ChatRequestShape, chat_json
from app.providers.http import RateLimiter

PROVIDER = "google"
DEFAULT_MODEL = "gemini-3.8-flash"
GOOGLE_URL = "https://generativelanguage.googleapis.com/v1beta/openai"


@dataclass(frozen=True)
class GoogleConfig:
    api_key: str
    model: str = DEFAULT_MODEL
    base_url: str = GOOGLE_URL
    timeout_s: float = 180.0
    max_attempts: int = 2
    # free tier: a handful of requests a minute; spacing first, 429 back-off second
    min_interval_s: float = 7.0
    reasoning_effort: str = "low"
    structured: str = "json_schema"

    @classmethod
    def from_env(cls) -> "GoogleConfig | None":
        key = os.environ.get("GEMINI_API_KEY")
        if not key:
            return None
        return cls(
            api_key=key,
            model=os.environ.get("ENGINE_GOOGLE_MODEL") or DEFAULT_MODEL,
            structured=os.environ.get("ENGINE_GOOGLE_STRUCTURED") or "json_schema",
        )


class GoogleClient:
    def __init__(self, config: GoogleConfig) -> None:
        self.config = config
        self._limiter = RateLimiter(config.min_interval_s)

    @property
    def model(self) -> str:
        return self.config.model

    def complete_json(
        self, system: str, user: str, schema_name: str, schema: dict[str, Any], max_tokens: int
    ) -> ModelReply:
        return chat_json(
            PROVIDER,
            base_url=self.config.base_url,
            api_key=self.config.api_key,
            model=self.config.model,
            shape=ChatRequestShape(
                length_field="max_tokens",
                reasoning_effort=self.config.reasoning_effort,
                structured=self.config.structured,
            ),
            limiter=self._limiter,
            timeout_s=self.config.timeout_s,
            max_attempts=self.config.max_attempts,
            system=system,
            user=user,
            schema_name=schema_name,
            schema=schema,
            max_tokens=max_tokens,
        )
