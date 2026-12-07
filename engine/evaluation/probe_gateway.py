"""Which request shape and auth header does the Claude gateway (KodeKey) accept?

    uv run python -m evaluation.probe_gateway [--repo REPO] [--image-side 1400]

Uses the key the evaluation would use (found by eval_env, never printed). Prints HTTP
status codes per combination and the Claude model ids the key can see - no key, no
response bodies. The two chat requests are one-line prompts (a fraction of a cent).
``--image-side N`` also sends the same one-line prompt with a blank US Letter PNG whose
long side is N pixels and prints the input tokens with and without it: what one rendered
page costs at that size. ``--repo`` names the checkout whose env files hold the key (a
worktree has none of its own).
"""

import argparse
import base64
import io
import json
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from evaluation.eval_env import collect, resolve


def _call(url: str, headers: dict[str, str], body: dict[str, Any] | None) -> tuple[int, Any]:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(url, data=data, method="POST" if data else "GET")  # noqa: S310
    for k, v in {**headers, "content-type": "application/json"}.items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=30) as res:  # noqa: S310 - https only
            return res.status, json.loads(res.read() or b"null")
    except urllib.error.HTTPError as exc:
        return exc.code, None
    except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
        return 0, type(exc).__name__


def _letter_png(side: int) -> bytes:
    from PIL import Image  # noqa: PLC0415

    buf = io.BytesIO()
    Image.new("L", (round(side * 612 / 792), side), 255).save(buf, "PNG")
    return buf.getvalue()


def _image_tokens(root: str, headers: dict[str, str], model: str, side: int) -> dict[str, Any]:
    """Input tokens of a one-line prompt, without and with one blank page-sized image."""
    text = {"type": "text", "text": "Reply with the word ok."}
    image = {
        "type": "image",
        "source": {
            "type": "base64",
            "media_type": "image/png",
            "data": base64.b64encode(_letter_png(side)).decode(),
        },
    }
    out: dict[str, Any] = {}
    for name, content in (("text_only", [text]), ("with_image", [image, text])):
        body = {
            "model": model,
            "max_tokens": 64,
            "messages": [{"role": "user", "content": content}],
            "output_config": {"effort": "low"},
        }
        status, res = _call(f"{root}/v1/messages", headers, body)
        usage = res.get("usage", {}) if isinstance(res, dict) else {}
        out[name] = {"status": status, "input_tokens": usage.get("input_tokens")}
    a, b = out["text_only"]["input_tokens"], out["with_image"]["input_tokens"]
    if isinstance(a, int) and isinstance(b, int):
        out["image_tokens"] = b - a
    out["image_px"] = f"{round(side * 612 / 792)}x{side}"
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[2])
    ap.add_argument("--image-side", type=int, action="append", default=[])
    args = ap.parse_args(argv)
    repo = args.repo
    env, _notes, _missing, _ = resolve(*collect(repo))
    base = env.get("ENGINE_ANTHROPIC_BASE_URL", "").rstrip("/")
    key = env.get("ENGINE_ANTHROPIC_API_KEY", "")
    model = env.get("ENGINE_ANTHROPIC_MODEL", "")
    if not base.startswith("https://") or not key:
        print("no gateway configured (KODEKEY_BASE_URL / KODEKEY_API_KEY)")
        return 1
    root = base[: -len("/v1")] if base.endswith("/v1") else base
    bearer = {"authorization": f"Bearer {key}"}
    xkey = {"x-api-key": key, "anthropic-version": "2023-06-01"}
    report: dict[str, Any] = {"host": root.split("//", 1)[1], "model_asked_for": model}

    status, listing = _call(f"{root}/v1/models", bearer, None)
    report["GET /v1/models (Bearer)"] = status
    if status == 200 and isinstance(listing, dict):
        ids = [m.get("id", "") for m in listing.get("data", []) if isinstance(m, dict)]
        report["claude_models_visible"] = sorted(i for i in ids if "claude" in i.lower())
        report["models_visible_total"] = len(ids)
    report["GET /v1/models (x-api-key)"] = _call(f"{root}/v1/models", xkey, None)[0]

    ping = [{"role": "user", "content": "Reply with the word ok."}]
    report["POST /v1/chat/completions (OpenAI format, Bearer)"] = _call(
        f"{root}/v1/chat/completions", bearer, {"model": model, "messages": ping, "max_tokens": 5}
    )[0]
    anthropic_body = {"model": model, "messages": ping, "max_tokens": 5}
    report["POST /v1/messages (Anthropic format, x-api-key)"] = _call(
        f"{root}/v1/messages", xkey, anthropic_body
    )[0]
    report["POST /v1/messages (Anthropic format, Bearer)"] = _call(
        f"{root}/v1/messages", {**bearer, "anthropic-version": "2023-06-01"}, anthropic_body
    )[0]
    xkey_bearer = {**bearer, "anthropic-version": "2023-06-01"}
    for side in args.image_side:  # long side in pixels (portrait page)
        report[f"image {side}px"] = _image_tokens(root, xkey_bearer, model, side)
    print(json.dumps(report, indent=1))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
