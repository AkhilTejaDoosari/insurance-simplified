"""One JSON call in the OpenAI Chat Completions shape, shared by the providers that speak
it (OpenAI, Google's OpenAI-compatible Gemini endpoint, Groq). Each provider keeps its own
module and configuration (AGENTS.md: one client module per provider); only the request
and reply handling lives here.

Text only: the interface accepts strings and nothing else. Structured output through
``response_format`` (strict JSON schema, or plain JSON mode for endpoints that reject
schemas). A reply is parsed and schema-checked by the caller, never repaired.
"""

import json
import time
from dataclasses import dataclass
from typing import Any

from app.providers.base import ModelReply, Usage, json_text
from app.providers.http import ProviderError, RateLimiter, post_json

USER_AGENT = "insurance-engine/1"


@dataclass(frozen=True)
class ChatRequestShape:
    """How one endpoint wants the request written."""

    length_field: str = "max_completion_tokens"  # or "max_tokens"
    reasoning_effort: str = ""  # "" omits it
    temperature: float | None = None  # None omits it (reasoning models take none)
    structured: str = "json_schema"  # or "json_object"


def chat_json(
    provider: str,
    *,
    base_url: str,
    api_key: str,
    model: str,
    shape: ChatRequestShape,
    limiter: RateLimiter,
    timeout_s: float,
    max_attempts: int,
    system: str,
    user: str,
    schema_name: str,
    schema: dict[str, Any],
    max_tokens: int,
) -> ModelReply:
    if shape.structured == "json_schema":
        fmt: dict[str, Any] = {
            "type": "json_schema",
            "json_schema": {"name": schema_name, "strict": True, "schema": schema},
        }
    else:
        fmt = {"type": "json_object"}
    body: dict[str, Any] = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "response_format": fmt,
        shape.length_field: max_tokens,
    }
    if shape.reasoning_effort:
        body["reasoning_effort"] = shape.reasoning_effort
    if shape.temperature is not None:
        body["temperature"] = shape.temperature
    started = time.perf_counter()
    failed: list[int] = []
    res = post_json(
        provider,
        f"{base_url}/chat/completions",
        # a named client: some endpoints sit behind a firewall that refuses urllib's default
        {
            "authorization": f"Bearer {api_key}",
            "accept": "application/json",
            "user-agent": USER_AGENT,
        },
        body,
        timeout_s=timeout_s,
        max_attempts=max_attempts,
        limiter=limiter,
        failed_attempts=failed,
    )
    usage = res.get("usage") or {}
    tokens_in = int(usage.get("prompt_tokens") or 0)
    tokens_out = int(usage.get("completion_tokens") or 0)
    choice = (res.get("choices") or [{}])[0]
    message = choice.get("message") or {}

    def fail(reason: str) -> ProviderError:
        return ProviderError(
            provider,
            200,
            reason,
            input_tokens=tokens_in,
            output_tokens=tokens_out,
            failed_attempts=tuple(failed),
        )

    if choice.get("finish_reason") == "length":
        raise fail("incomplete_generation")
    if message.get("refusal"):
        raise fail("refusal")
    content = message.get("content")
    if not isinstance(content, str) or not content.strip():
        raise fail("empty_content")
    try:
        data = json.loads(json_text(content))
    except json.JSONDecodeError:
        raise fail("malformed_json") from None
    return ModelReply(
        provider,
        str(res.get("model") or model),
        data,
        Usage(tokens_in, tokens_out),
        time.perf_counter() - started,
        tuple(failed),
    )
