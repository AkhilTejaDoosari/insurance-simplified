"""Gemini through a PAID Gemini API account: the semantic judge for user uploads (owner
order 2026-12-07, #44).

A separate provider identity from ``google`` (the free AI Studio tier, D-045): the free
tier may use inputs to improve Google's products, so ``google`` stays in
``PUBLIC_DOCUMENTS_ONLY`` whatever is configured. This client takes its own key,
ENGINE_GEMINI_PAID_API_KEY, which must come from a project with billing enabled (paid-tier
terms: prompts are not used to improve products). Like every provider it still needs the
cloud policy (ENGINE_CLOUD_PROVIDERS, ENGINE_CLOUD_RETENTION_REVIEWED, customer-documents
approval) and a price (ENGINE_PRICE_GEMINI_PAID_*) before a user's document reaches it.

Text only (the judge sees printed lines and nearby text, never the PDF). The model id is
pinned; the thinking level is set explicitly (OpenAI-compatible ``reasoning_effort``, which
Google maps to Gemini 3 ``thinking_level``).
"""

import os
from dataclasses import dataclass
from typing import Any

from app.providers.base import ModelReply
from app.providers.compat import ChatRequestShape, chat_json
from app.providers.google import GOOGLE_URL
from app.providers.http import RateLimiter

PROVIDER = "gemini_paid"
DEFAULT_MODEL = "gemini-3.8-flash"
DEFAULT_THINKING = "low"  # judging a quote needs little reasoning
THINKING_LEVELS = frozenset({"minimal", "low", "medium", "high"})


@dataclass(frozen=True)
class GeminiPaidConfig:
    api_key: str
    model: str = DEFAULT_MODEL
    base_url: str = GOOGLE_URL
    timeout_s: float = 120.0
    max_attempts: int = 2
    min_interval_s: float = 0.2
    thinking: str = DEFAULT_THINKING

    @classmethod
    def from_env(cls) -> "GeminiPaidConfig | None":
        key = os.environ.get("ENGINE_GEMINI_PAID_API_KEY")
        if not key:
            return None
        thinking = (os.environ.get("ENGINE_GEMINI_PAID_THINKING") or DEFAULT_THINKING).lower()
        if thinking not in THINKING_LEVELS:
            return None  # a misconfigured level: no judge rather than an unknown setting
        return cls(
            api_key=key,
            model=os.environ.get("ENGINE_GEMINI_PAID_MODEL") or DEFAULT_MODEL,
            thinking=thinking,
        )


class GeminiPaidClient:
    def __init__(self, config: GeminiPaidConfig) -> None:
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
                reasoning_effort=self.config.thinking,
                structured="json_schema",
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
