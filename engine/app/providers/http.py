"""The one HTTP path to model providers: HTTPS only, bounded retries, no body in errors.

Standard library only (no new dependency). Error messages carry status codes and
reason names, never response bodies or request content: both can echo the document.
"""

import json
import threading
import time
import urllib.error
import urllib.request
from typing import Any
from urllib.parse import urlparse

RETRYABLE = frozenset({408, 409, 429, 500, 502, 503, 504, 529})
_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})
# 429 back-off (free tiers): wait out a short per-minute limit (bounded by max_attempts);
# a daily cap, or a wait longer than this, stops at once - never a retry loop. The caller
# stops calling the provider and a later run resumes from the saved replies.
MAX_RATE_LIMIT_WAIT_S = 60.0
STOPPING_429 = frozenset({"daily_cap", "rate_limit_wait_too_long"})
OVERLOADED = frozenset({503, 529})  # "high demand": still failing after the retries
_DAILY_MARKERS = ("per day", "perday", "(rpd)", "(tpd)", "daily")


class ProviderError(RuntimeError):
    """A provider call failed. ``status`` is the HTTP status (0: no response)."""

    def __init__(
        self,
        provider: str,
        status: int,
        reason: str,
        *,
        input_tokens: int = 0,
        output_tokens: int = 0,
        failed_attempts: tuple[int, ...] = (),
    ) -> None:
        super().__init__(f"{provider}: {reason} (status {status})")
        self.provider = provider
        self.status = status
        self.reason = reason
        # Budget accounting (P0-05): tokens a provider reported before the call was
        # rejected here (billed even though no usable output came back), and the HTTP
        # status of every failed attempt (0 = no response: it may still have been billed).
        self.input_tokens = input_tokens
        self.output_tokens = output_tokens
        self.failed_attempts = failed_attempts


def require_secure(url: str, provider: str) -> None:
    """Document content leaves the engine only over TLS (local test servers excepted)."""
    parsed = urlparse(url)
    if parsed.scheme == "https":
        return
    if parsed.scheme == "http" and parsed.hostname in _LOCAL_HOSTS:
        return
    raise ProviderError(provider, 0, "insecure_transport_refused")


class RateLimiter:
    """Minimum spacing between calls (NVIDIA's free tier allows 40 requests a minute)."""

    def __init__(self, min_interval_s: float) -> None:
        self.min_interval_s = min_interval_s
        self._last = 0.0
        self._lock = threading.Lock()

    def wait(self) -> None:
        with self._lock:
            delay = self._last + self.min_interval_s - time.monotonic()
            if delay > 0:
                time.sleep(delay)
            self._last = time.monotonic()


def post_json(
    provider: str,
    url: str,
    headers: dict[str, str],
    body: dict[str, Any],
    *,
    timeout_s: float,
    max_attempts: int = 3,
    base_delay_s: float = 1.5,
    limiter: RateLimiter | None = None,
    failed_attempts: list[int] | None = None,
) -> dict[str, Any]:
    """``failed_attempts`` (optional, out): the status of every attempt that failed, in
    order, whether or not a later attempt succeeded - the caller charges them to the
    budget. The raised error carries the same list."""
    require_secure(url, provider)
    data = json.dumps(body).encode()
    last: ProviderError | None = None
    failures = failed_attempts if failed_attempts is not None else []
    for attempt in range(1, max_attempts + 1):
        if limiter:
            limiter.wait()
        req = urllib.request.Request(  # noqa: S310 - scheme checked by require_secure
            url, data=data, method="POST", headers={"content-type": "application/json", **headers}
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout_s) as res:  # noqa: S310
                parsed: Any = json.loads(res.read())
                if not isinstance(parsed, dict):
                    raise ProviderError(provider, res.status, "response_not_an_object")
                return parsed
        except urllib.error.HTTPError as exc:
            failures.append(exc.code)
            retry_after = exc.headers.get("retry-after") if exc.headers else None
            if exc.code == 429 and (stop := _rate_limit_stop(provider, exc, retry_after)):
                raise ProviderError(provider, 429, stop, failed_attempts=tuple(failures)) from None
            if exc.code == 400 and _output_off_schema(exc):
                # the endpoint checked the model's output against the schema and rejected
                # it (Groq: json_validate_failed): bad output, not a refusal - one more
                # attempt within max_attempts, then the batch stays unconfirmed
                last = ProviderError(
                    provider, 200, "output_off_schema", failed_attempts=tuple(failures)
                )
                if attempt == max_attempts:
                    raise last from None
                time.sleep(base_delay_s)
                continue
            reason = "overloaded" if exc.code in OVERLOADED else "http_error"
            last = ProviderError(provider, exc.code, reason, failed_attempts=tuple(failures))
            if exc.code not in RETRYABLE or attempt == max_attempts:
                raise last from None
            delay = _retry_after(retry_after) or base_delay_s * 2 ** (attempt - 1)
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
            failures.append(0)
            last = ProviderError(provider, 0, type(exc).__name__, failed_attempts=tuple(failures))
            if attempt == max_attempts:
                raise last from None
            delay = base_delay_s * 2 ** (attempt - 1)
        except json.JSONDecodeError:
            raise ProviderError(
                provider, 200, "response_not_json", failed_attempts=(*failures, 200)
            ) from None
        time.sleep(delay)
    raise last or ProviderError(provider, 0, "no_attempt")  # pragma: no cover


def get_json(provider: str, url: str, headers: dict[str, str], timeout_s: float) -> Any:
    require_secure(url, provider)
    req = urllib.request.Request(url, headers=headers)  # noqa: S310
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as res:  # noqa: S310
            return json.loads(res.read())
    except urllib.error.HTTPError as exc:
        raise ProviderError(provider, exc.code, "http_error") from None
    except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
        raise ProviderError(provider, 0, type(exc).__name__) from None


def _head(exc: urllib.error.HTTPError) -> str:
    """The start of an error body, lower-cased, for classification only: never kept,
    logged or put in an error."""
    try:
        return (exc.read(4096) or b"").decode("utf-8", "replace").lower()
    except (OSError, ValueError, AttributeError):
        return ""


def _output_off_schema(exc: urllib.error.HTTPError) -> bool:
    return "json_validate_failed" in _head(exc)


def _rate_limit_stop(provider: str, exc: urllib.error.HTTPError, retry_after: str | None) -> str:
    """ "daily_cap", "rate_limit_wait_too_long" or "" (a short limit: back off and retry).
    The response body is read only to tell a daily quota from a per-minute one (Groq:
    "tokens per day (TPD)"; Google: "...PerDay..." quota ids); it is never kept, logged or
    put in the error."""
    head = _head(exc)
    # on Groq the request-limit headers are the per-day ones (elsewhere: per minute)
    remaining = exc.headers.get("x-ratelimit-remaining-requests") if exc.headers else None
    if any(m in head for m in _DAILY_MARKERS) or (provider == "groq" and remaining == "0"):
        return "daily_cap"
    try:
        wait = float(retry_after) if retry_after else 0.0
    except ValueError:
        wait = 0.0
    return "rate_limit_wait_too_long" if wait > MAX_RATE_LIMIT_WAIT_S else ""


def _retry_after(value: str | None) -> float | None:
    try:
        seconds = float(value) if value else 0.0
    except ValueError:
        return None
    return min(seconds, 60.0) if seconds > 0 else None
