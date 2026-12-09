"""The one HTTP path to model providers: HTTPS only, bounded retries, no body in errors.

Standard library only (no new dependency). Error messages carry status codes and
reason names, never response bodies or request content: both can echo the document.

**Every call ends within a bound** (owner 2026-11-29: a run must never hang). Each
attempt runs with the provider's own timeout, at most ``ENGINE_PROVIDER_TIMEOUT_S``
(default 300 s); at most ``ENGINE_PROVIDER_MAX_ATTEMPTS`` attempts (default 3, never more
than the provider's own ``max_attempts``) with exponential back-off between them; and the
whole call - every attempt and every back-off - within ``ENGINE_PROVIDER_DEADLINE_S`` of
wall-clock time (default 600 s). A socket timeout alone does not bound a call (a server
that trickles bytes, a slow name lookup), so each attempt runs on a worker thread that
the call stops waiting for at its deadline: the call then fails with
``deadline_exceeded`` (status 0, no response). A provider that gave no response, stayed
overloaded (503/529), hit a daily cap or whose account is over its budget (402, a gateway's
``budget_exceeded``) is not called again for the document (pipeline),
and an evaluation run stops cleanly on it (``STOPPING_RUN``: exit 3, resumable from the
saved replies).
"""

import http.client
import json
import os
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
# no response at all (a timeout, a broken connection, the call's deadline)
NO_RESPONSE = frozenset(
    {
        "deadline_exceeded",
        "TimeoutError",
        "URLError",
        "ConnectionError",
        "ConnectionResetError",
        "ConnectionRefusedError",
        "ConnectionAbortedError",
        "RemoteDisconnected",
        "IncompleteRead",
        "OSError",
    }
)
# the account behind the key is out of money or over its own budget (402, or a gateway's
# 4xx "budget_exceeded", e.g. 422): no later call can succeed until the owner raises it
_ACCOUNT_SPENT_MARKERS = ("budget_exceeded", "exceededbudget", "over budget", "insufficient_quota")
# a failure after which an evaluation run stops (and resumes later from its saved replies)
STOPPING_RUN = STOPPING_429 | {"overloaded", "account_budget"} | NO_RESPONSE

DEFAULT_TIMEOUT_S = 300.0
DEFAULT_MAX_ATTEMPTS = 3
DEFAULT_DEADLINE_S = 600.0


def _env_float(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name, "") or default)
    except ValueError:
        return default
    return value if value > 0 else default


def bounds(timeout_s: float, max_attempts: int) -> tuple[float, int, float]:
    """(per-attempt timeout, attempts, whole-call deadline) after the env caps."""
    timeout = min(timeout_s, _env_float("ENGINE_PROVIDER_TIMEOUT_S", DEFAULT_TIMEOUT_S))
    cap = int(_env_float("ENGINE_PROVIDER_MAX_ATTEMPTS", DEFAULT_MAX_ATTEMPTS))
    attempts = max(1, min(max_attempts, cap))
    return timeout, attempts, _env_float("ENGINE_PROVIDER_DEADLINE_S", DEFAULT_DEADLINE_S)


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


def post_json(  # noqa: PLR0912, PLR0915 - one branch per failure kind, kept together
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
    timeout_s, max_attempts, deadline_s = bounds(timeout_s, max_attempts)
    deadline = time.monotonic() + deadline_s

    def left() -> float:
        return deadline - time.monotonic()

    for attempt in range(1, max_attempts + 1):
        if limiter:
            limiter.wait()
        if left() <= 0:
            failures.append(0)
            raise ProviderError(provider, 0, "deadline_exceeded", failed_attempts=tuple(failures))
        req = urllib.request.Request(  # noqa: S310 - scheme checked by require_secure
            url, data=data, method="POST", headers={"content-type": "application/json", **headers}
        )
        try:
            status, parsed = _attempt(req, min(timeout_s, left()), left())
            if not isinstance(parsed, dict):
                raise ProviderError(provider, status, "response_not_an_object")
            return parsed
        except _DeadlineError:
            failures.append(0)
            raise ProviderError(
                provider, 0, "deadline_exceeded", failed_attempts=tuple(failures)
            ) from None
        except urllib.error.HTTPError as exc:
            failures.append(exc.code)
            retry_after = exc.headers.get("retry-after") if exc.headers else None
            if exc.code == 402 or (400 <= exc.code < 500 and _account_spent(exc)):
                raise ProviderError(
                    provider, exc.code, "account_budget", failed_attempts=tuple(failures)
                ) from None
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
        except json.JSONDecodeError:
            raise ProviderError(
                provider, 200, "response_not_json", failed_attempts=(*failures, 200)
            ) from None
        except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
            # no response: TimeoutError, URLError, a reset connection, a cut-off body
            failures.append(0)
            last = ProviderError(provider, 0, type(exc).__name__, failed_attempts=tuple(failures))
            if attempt == max_attempts:
                raise last from None
            delay = base_delay_s * 2 ** (attempt - 1)
        if delay >= left():  # waiting would pass the call's deadline: stop now
            raise last or ProviderError(provider, 0, "deadline_exceeded")
        time.sleep(delay)
    raise last or ProviderError(provider, 0, "no_attempt")  # pragma: no cover


class _DeadlineError(Exception):
    """The attempt did not finish before the call's deadline."""


def _attempt(req: urllib.request.Request, timeout_s: float, wait_s: float) -> tuple[int, Any]:
    """One request on a worker thread: (status, parsed JSON), the request's own error, or
    _DeadlineError when it has not finished after ``wait_s``. The thread is then abandoned:
    a daemon cannot keep the process alive, and its socket times out on its own."""
    out: dict[str, Any] = {}

    def run() -> None:
        try:
            with urllib.request.urlopen(req, timeout=max(0.1, timeout_s)) as res:  # noqa: S310
                out["value"] = (res.status, json.loads(res.read()))
        except BaseException as exc:
            out["error"] = exc

    worker = threading.Thread(target=run, name="provider-call", daemon=True)
    worker.start()
    worker.join(max(0.0, wait_s))
    if worker.is_alive():
        raise _DeadlineError
    if "error" in out:
        raise out["error"]
    status, parsed = out["value"]
    return int(status), parsed


def get_json(provider: str, url: str, headers: dict[str, str], timeout_s: float) -> Any:
    require_secure(url, provider)
    req = urllib.request.Request(url, headers=headers)  # noqa: S310
    timeout_s, _, deadline_s = bounds(timeout_s, 1)
    try:
        return _attempt(req, timeout_s, min(timeout_s, deadline_s) + 1.0)[1]
    except _DeadlineError:
        raise ProviderError(provider, 0, "deadline_exceeded") from None
    except urllib.error.HTTPError as exc:
        raise ProviderError(provider, exc.code, "http_error") from None
    except (urllib.error.URLError, OSError, http.client.HTTPException) as exc:
        raise ProviderError(provider, 0, type(exc).__name__) from None


def _head(exc: urllib.error.HTTPError) -> str:
    """The start of an error body, lower-cased, for classification only: never kept,
    logged or put in an error."""
    cached = getattr(exc, "_head_text", None)
    if isinstance(cached, str):
        return cached
    try:
        text = (exc.read(4096) or b"").decode("utf-8", "replace").lower()
    except (OSError, ValueError, AttributeError):
        text = ""
    exc._head_text = text  # type: ignore[attr-defined]  # read once, several checks
    return text


def _account_spent(exc: urllib.error.HTTPError) -> bool:
    head = _head(exc)
    return any(m in head for m in _ACCOUNT_SPENT_MARKERS)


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
