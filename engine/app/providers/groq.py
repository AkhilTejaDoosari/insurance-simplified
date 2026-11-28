"""Groq's OpenAI-compatible endpoint (owner decision 2026-11-28, D-045): the semantic judge
(key 2) ``openai/gpt-oss-120b`` - family openai, different from Gemini and Claude - **for
testing on the public validation documents only**.

The cloud policy refuses this provider for any document a user uploaded, whatever else
is approved (``app.recovery.policy.PUBLIC_DOCUMENTS_ONLY``). Text only. GROQ_API_KEY.
The judge's family comes from the model name (``app.recovery.semantic.model_family``),
never from the provider: Groq hosts models of several families.
"""

import os
from dataclasses import dataclass
from typing import Any

from app.providers.base import ModelReply
from app.providers.compat import ChatRequestShape, chat_json
from app.providers.http import RateLimiter

PROVIDER = "groq"
DEFAULT_MODEL = "openai/gpt-oss-120b"
GROQ_URL = "https://api.groq.com/openai/v1"


@dataclass(frozen=True)
class GroqConfig:
    api_key: str
    model: str = DEFAULT_MODEL
    base_url: str = GROQ_URL
    timeout_s: float = 120.0
    max_attempts: int = 2
    # free tier: tokens per minute are the tight limit; spacing first, 429 back-off second
    min_interval_s: float = 6.0
    reasoning_effort: str = "low"

    @classmethod
    def from_env(cls) -> "GroqConfig | None":
        key = os.environ.get("GROQ_API_KEY")
        if not key:
            return None
        return cls(api_key=key, model=os.environ.get("ENGINE_GROQ_MODEL") or DEFAULT_MODEL)


class GroqClient:
    def __init__(self, config: GroqConfig) -> None:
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
            shape=ChatRequestShape(reasoning_effort=self.config.reasoning_effort),
            limiter=self._limiter,
            timeout_s=self.config.timeout_s,
            max_attempts=self.config.max_attempts,
            system=system,
            user=user,
            schema_name=schema_name,
            schema=schema,
            max_tokens=max_tokens,
        )
