"""Google Cloud Document AI (Enterprise Document OCR): the words on a scanned page image.

Owner order 2026-12-08 (D-089): an optional OCR backend, off unless ENGINE_CLOUD_OCR=google.
What is sent is ONLY the rendered image (PNG) of one page the engine found to have no text
layer (identity rule ``scanned_pages``, chosen by the pipeline): never the PDF, never a
page with a text layer. No premium features or add-ons are requested (the add-ons are
billed separately), and the reply is cut to the page's words (``fieldMask``).

What comes back is mapped to the local OCR's words (app.parsing.ocr.OcrWord): each token's
text, its box in PDF points, and Document AI's own confidence for the token. Everything
after that - the doubt threshold, unread ink, the verifier, the judge - is unchanged.

Configuration, names only (values never logged):
  ENGINE_DOCAI_PROJECT      Google Cloud project id
  ENGINE_DOCAI_LOCATION     ``us`` or ``eu`` (default ``us``)
  ENGINE_DOCAI_PROCESSOR    the Enterprise Document OCR processor id
  ENGINE_DOCAI_PROCESSOR_VERSION  optional pinned version (default: the processor's)
  ENGINE_DOCAI_CREDENTIALS  path to a service-account key file (JSON); never the key itself

Auth is the standard service-account flow: a JWT signed with the key (RS256) is exchanged
at Google's token endpoint for a one-hour access token, kept in this process only.
"""

import base64
import json
import os
import re
import time
from collections.abc import Iterable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.providers.http import post_json

PROVIDER = "docai"
SCOPE = "https://www.googleapis.com/auth/cloud-platform"
TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - a URL, not a secret
LOCATIONS = frozenset({"us", "eu"})
_ID = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
FIELD_MASK = "text,pages.pageNumber,pages.dimension,pages.tokens"

Box4 = tuple[float, float, float, float]


@dataclass(frozen=True)
class DocAiConfig:
    project: str
    location: str
    processor: str
    credentials: Path
    processor_version: str = ""
    timeout_s: float = 60.0
    max_attempts: int = 2

    @classmethod
    def from_env(cls) -> "DocAiConfig | None":
        """None unless every setting is present and well formed (fail closed: no call)."""
        project = os.environ.get("ENGINE_DOCAI_PROJECT", "").strip()
        location = os.environ.get("ENGINE_DOCAI_LOCATION", "us").strip() or "us"
        processor = os.environ.get("ENGINE_DOCAI_PROCESSOR", "").strip()
        version = os.environ.get("ENGINE_DOCAI_PROCESSOR_VERSION", "").strip()
        creds = os.environ.get("ENGINE_DOCAI_CREDENTIALS", "").strip()
        if not (project and processor and creds) or location not in LOCATIONS:
            return None
        if not all(_ID.match(v) for v in (project, processor)) or (
            version and not _ID.match(version)
        ):
            return None
        if not Path(creds).is_file():
            return None
        return cls(project, location, processor, Path(creds), version)

    @property
    def version(self) -> str:
        """Recorded in provenance and the OCR cache key."""
        return f"documentai-enterprise-ocr-{self.processor_version or 'default'}"

    @property
    def url(self) -> str:
        base = (
            f"https://{self.location}-documentai.googleapis.com/v1/projects/{self.project}"
            f"/locations/{self.location}/processors/{self.processor}"
        )
        if self.processor_version:
            base += f"/processorVersions/{self.processor_version}"
        return base + ":process"


def _b64url(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode()


def signed_assertion(key: dict[str, Any], now: float) -> str:
    """The service account's signed JWT for the token exchange (RFC 7523)."""
    from cryptography.hazmat.primitives import hashes, serialization  # noqa: PLC0415
    from cryptography.hazmat.primitives.asymmetric import padding, rsa  # noqa: PLC0415

    header = {"alg": "RS256", "typ": "JWT", "kid": key.get("private_key_id", "")}
    claims = {
        "iss": key["client_email"],
        "scope": SCOPE,
        "aud": key.get("token_uri") or TOKEN_URL,
        "iat": int(now),
        "exp": int(now) + 3600,
    }
    signing_input = f"{_b64url(json.dumps(header).encode())}.{_b64url(json.dumps(claims).encode())}"
    private = serialization.load_pem_private_key(key["private_key"].encode(), password=None)
    if not isinstance(private, rsa.RSAPrivateKey):
        raise ValueError("service-account key is not RSA")
    signature = private.sign(signing_input.encode(), padding.PKCS1v15(), hashes.SHA256())
    return f"{signing_input}.{_b64url(signature)}"


@dataclass
class DocAiClient:
    config: DocAiConfig
    _token: str = ""
    _expires: float = 0.0
    pages_sent: int = field(default=0)

    def _access_token(self) -> str:
        now = time.time()
        if self._token and now < self._expires - 60:
            return self._token
        key = json.loads(self.config.credentials.read_text())
        token_url = key.get("token_uri") or TOKEN_URL
        reply = post_json(
            PROVIDER,
            token_url,
            {},
            {
                "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                "assertion": signed_assertion(key, now),
            },
            timeout_s=30.0,
            max_attempts=2,
            form=True,
        )
        self._token = str(reply["access_token"])
        self._expires = now + float(reply.get("expires_in", 3600))
        return self._token

    def read_image(self, png: bytes) -> dict[str, Any]:
        """Document AI's reply for one page image (one billed page)."""
        body = {
            "skipHumanReview": True,
            "rawDocument": {"content": base64.b64encode(png).decode(), "mimeType": "image/png"},
            "fieldMask": FIELD_MASK,
        }
        headers = {"authorization": f"Bearer {self._access_token()}"}
        self.pages_sent += 1
        reply = post_json(
            PROVIDER,
            self.config.url,
            headers,
            body,
            timeout_s=self.config.timeout_s,
            max_attempts=self.config.max_attempts,
        )
        document = reply.get("document")
        if not isinstance(document, dict):
            raise ValueError("docai reply without a document")
        return document


def _index(raw: Any) -> int:
    # proto3 JSON leaves out a zero index and writes int64 as a string
    return int(raw or 0)


def _text(document: dict[str, Any], layout: dict[str, Any]) -> str:
    full = str(document.get("text", ""))
    segments = (layout.get("textAnchor") or {}).get("textSegments") or []
    return "".join(full[_index(s.get("startIndex")) : _index(s.get("endIndex"))] for s in segments)


def _box(
    layout: dict[str, Any], dimension: dict[str, Any], width: float, height: float
) -> Box4 | None:
    poly = layout.get("boundingPoly") or {}
    points = poly.get("normalizedVertices") or []
    if points:
        xs = [float(p.get("x", 0.0)) * width for p in points]
        ys = [float(p.get("y", 0.0)) * height for p in points]
    else:
        pw, ph = float(dimension.get("width") or 0), float(dimension.get("height") or 0)
        points = poly.get("vertices") or []
        if not points or pw <= 0 or ph <= 0:
            return None
        xs = [float(p.get("x", 0)) / pw * width for p in points]
        ys = [float(p.get("y", 0)) / ph * height for p in points]
    return (min(xs), min(ys), max(xs), max(ys))


def words(
    document: dict[str, Any], width: float, height: float
) -> Iterable[tuple[str, Box4, float]]:
    """(text, box in points on a ``width`` x ``height`` page, confidence) per token of the
    reply's single page. A token with no box is dropped (its ink is then "unread" to the
    caller); a token with no confidence gets 0 (doubtful)."""
    pages = document.get("pages") or []
    if len(pages) != 1:
        raise ValueError(f"docai reply has {len(pages)} pages for one image")
    page = pages[0]
    dimension = page.get("dimension") or {}
    for token in page.get("tokens") or []:
        layout = token.get("layout") or {}
        text = _text(document, layout).strip()
        box = _box(layout, dimension, width, height)
        if not text or box is None:
            continue
        yield text, box, float(layout.get("confidence") or 0.0)


__all__ = ["PROVIDER", "DocAiClient", "DocAiConfig", "signed_assertion", "words"]
