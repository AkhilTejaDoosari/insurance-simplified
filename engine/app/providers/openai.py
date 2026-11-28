"""OpenAI GPT through an OpenAI-compatible Chat Completions endpoint (owner decision
2026-11-28: gpt-5.5 through KodeKey, as the semantic judge of facts Claude proposed).

Text only: this client's interface accepts strings and nothing else. Engine-specific
variable names (ENGINE_OPENAI_*) so it never picks up another tool's configuration.
Structured output through ``response_format`` (strict JSON schema); a reply is parsed
and schema-checked by the caller, never repaired.
"""

import os
from dataclasses import dataclass
from typing import Any

from app.providers.base import ModelReply
from app.providers.compat import ChatRequestShape, chat_json
from app.providers.http import RateLimiter

PROVIDER = "openai"
FAMILY = "openai-gpt"
DEFAULT_MODEL = "gpt-5.5"
OPENAI_URL = "https://api.openai.com/v1"


@dataclass(frozen=True)
class OpenAIConfig:
    api_key: str
    model: str = DEFAULT_MODEL
    base_url: str = OPENAI_URL
    timeout_s: float = 180.0
    max_attempts: int = 2
    min_interval_s: float = 0.5
    reasoning_effort: str = "low"  # judging a quote needs little reasoning; "" omits it

    @classmethod
    def from_env(cls) -> "OpenAIConfig | None":
        key = os.environ.get("ENGINE_OPENAI_API_KEY")
        if not key:
            return None
        return cls(
            api_key=key,
            model=os.environ.get("ENGINE_OPENAI_MODEL") or DEFAULT_MODEL,
            base_url=(os.environ.get("ENGINE_OPENAI_BASE_URL") or OPENAI_URL).rstrip("/"),
            reasoning_effort=os.environ.get("ENGINE_OPENAI_REASONING_EFFORT", "low"),
        )


class OpenAIClient:
    def __init__(self, config: OpenAIConfig) -> None:
        self.config = config
        self._limiter = RateLimiter(config.min_interval_s)

    @property
    def model(self) -> str:
        return self.config.model

    def _headers(self) -> dict[str, str]:
        return {"authorization": f"Bearer {self.config.api_key}", "accept": "application/json"}

    def complete_json(
        self, system: str, user: str, schema_name: str, schema: dict[str, Any], max_tokens: int
    ) -> ModelReply:
        # GPT-5 models count reasoning in max_completion_tokens and take no temperature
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
