"""Google Document AI Layout Parser: one more table reader (owner order 2026-12-09).

Its output is never proof. The reader built on it (``app.recovery.engines``) turns the
reply into one more ``Document`` that reconcile checks against the PDF's own text and
geometry, exactly like Docling and pdfplumber. The pipeline sends it only what the cloud
policy, the spend cap and the per-page price allow (``app.recovery.pipeline``).

The request and reply fields come from Google's REST reference for v1 (read 2026-12-09):
``projects.locations.processors.process`` takes ``rawDocument {content (base64),
mimeType}`` and ``processOptions``; ``ProcessOptions.layoutConfig`` is "only applicable
to LAYOUT_PARSER_PROCESSOR" and carries ``returnBoundingBoxes``; the page range is the
union field ``individualPageSelector.pages[]`` ("Indices of the pages (starting from
1)"). https://docs.cloud.google.com/document-ai/docs/reference/rest/v1/ProcessOptions
and .../rest/v1/Document (``documentLayout.blocks[]``). Table blocks are part of the
Layout Parser's default output; ``enableTableAnnotation`` only adds generated table
descriptions, which we neither need nor trust, so it stays off.

The access token is the caller's (evaluation takes it from ``gcloud auth
print-access-token``). It goes into the Authorization header and nowhere else: it is
never logged, printed, kept in a ``repr`` or put in an error (``app.providers.http``
errors carry status and reason only). Standard library only, through the one HTTP path.
"""

import base64
import os
import re
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from app.providers.http import ProviderError, post_json

PROVIDER = "documentai"
PROCESSOR_VAR = "ENGINE_DOCUMENTAI_PROCESSOR"
_RESOURCE = re.compile(
    r"^projects/[A-Za-z0-9-]+/locations/(?P<location>[a-z0-9-]+)"
    r"/processors/(?P<processor>[A-Za-z0-9]+)(?:/processorVersions/(?P<version>[A-Za-z0-9._-]+))?$"
)


@dataclass(frozen=True)
class DocumentAIConfig:
    """``processor``: the full resource name, ``projects/P/locations/L/processors/ID``
    (optionally ``/processorVersions/V``). ``base_url`` overrides the regional endpoint
    (tests point it at a local server)."""

    processor: str
    access_token: str = field(repr=False)
    base_url: str = ""
    timeout_s: float = 120.0
    max_attempts: int = 2

    def __post_init__(self) -> None:
        if not _RESOURCE.match(self.processor):
            raise ProviderError(PROVIDER, 0, "processor_resource_name_invalid")

    @classmethod
    def from_env(cls, access_token: str | None) -> "DocumentAIConfig | None":
        """None when the processor is not configured or no token was supplied."""
        processor = (os.environ.get(PROCESSOR_VAR) or "").strip()
        if not processor or not access_token:
            return None
        return cls(processor=processor, access_token=access_token)

    @property
    def location(self) -> str:
        match = _RESOURCE.match(self.processor)
        assert match is not None  # noqa: S101 - checked in __post_init__
        return match["location"]

    @property
    def version(self) -> str:
        """Processor id (and version, when pinned): the reader's cache and ledger version."""
        match = _RESOURCE.match(self.processor)
        assert match is not None  # noqa: S101 - checked in __post_init__
        pinned = match["version"]
        return f"{match['processor']}@{pinned}" if pinned else match["processor"]

    @property
    def url(self) -> str:
        base = self.base_url or f"https://{self.location}-documentai.googleapis.com"
        return f"{base.rstrip('/')}/v1/{self.processor}:process"


def request_body(pdf: bytes, pages: Sequence[int] | None = None) -> dict[str, Any]:
    """The ``:process`` request for a PDF (Layout Parser options; 1-based page selector)."""
    options: dict[str, Any] = {"layoutConfig": {"returnBoundingBoxes": True}}
    if pages:
        if any(p < 1 for p in pages):
            raise ProviderError(PROVIDER, 0, "page_numbers_start_at_1")
        options["individualPageSelector"] = {"pages": sorted(set(pages))}
    return {
        "rawDocument": {
            "content": base64.b64encode(pdf).decode("ascii"),
            "mimeType": "application/pdf",
        },
        "processOptions": options,
    }


class DocumentAIClient:
    def __init__(self, config: DocumentAIConfig) -> None:
        self.config = config

    @property
    def version(self) -> str:
        return self.config.version

    def process(self, pdf: bytes, pages: Sequence[int] | None = None) -> dict[str, Any]:
        """The ``ProcessResponse`` (``{"document": {...}}``) for ``pdf``; raises
        ``ProviderError`` (status and reason only) on any failure."""
        return post_json(
            PROVIDER,
            self.config.url,
            {"authorization": f"Bearer {self.config.access_token}"},
            request_body(pdf, pages),
            timeout_s=self.config.timeout_s,
            max_attempts=self.config.max_attempts,
        )
