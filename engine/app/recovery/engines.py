"""Engine adapters. Each is small, typed by a Protocol, and replaceable on its own.

Readers return the document model; model proposers return Candidates for the verifier.
None of them decides what is verified.
"""

from collections.abc import Iterable, Sequence
from typing import Any, Protocol, runtime_checkable

from app.parsing.layout_parser import document_from_layout_parser
from app.parsing.opendataloader import document_from_odl, odl_version, run_opendataloader
from app.parsing.sandbox import ParseResult, parse_isolated
from app.providers.base import ModelReply
from app.providers.documentai import DocumentAIClient, DocumentAIConfig
from app.recovery.context import page_subset_pdf
from app.schemas.document import Document


class DocumentReader(Protocol):
    name: str
    version: str

    def read(self, pdf: bytes) -> Document: ...


class PageReader(Protocol):
    """Reads only the given pages (other pages come back without tables)."""

    name: str
    version: str

    def read_pages(self, pdf: bytes, sha: str, pages: list[int]) -> Document: ...


class TextModel(Protocol):
    @property
    def model(self) -> str: ...

    def complete_json(
        self, system: str, user: str, schema_name: str, schema: dict[str, Any], max_tokens: int
    ) -> ModelReply: ...


@runtime_checkable
class ImageTextModel(Protocol):
    """A text model that can also take rendered page images (PNG) before the text."""

    @property
    def model(self) -> str: ...

    def complete_json_with_images(  # noqa: PLR0917
        self,
        system: str,
        user: str,
        images: Sequence[bytes],
        schema_name: str,
        schema: dict[str, Any],
        max_tokens: int,
    ) -> ModelReply: ...


class VisualModel(Protocol):
    @property
    def model(self) -> str: ...

    def read_pdf_pages(
        self, pdf: bytes, system: str, instruction: str, schema: dict[str, Any], max_tokens: int
    ) -> ModelReply: ...


class ReaderFailedError(RuntimeError):
    pass


def _unwrap(result: ParseResult, name: str) -> Document:
    if result.document is None:
        raise ReaderFailedError(f"{name}: {result.failure} {result.detail}".strip())
    return result.document


def restrict(doc: Document, pages: Iterable[int]) -> Document:
    """The same document with tables kept only on ``pages``."""
    keep = set(pages)
    return doc.model_copy(
        update={
            "pages": [
                p if p.number in keep else p.model_copy(update={"tables": []}) for p in doc.pages
            ]
        }
    )


class OpenDataLoaderPrimary:
    """Stage 1: OpenDataLoader's native Java pass, every page, in the parser sandbox."""

    name = "opendataloader"

    def __init__(self) -> None:
        self.version = odl_version()

    def read(self, pdf: bytes) -> Document:
        return _unwrap(parse_isolated(pdf, "opendataloader"), self.name)


class DoclingViaOpenDataLoader:
    """Stage 2: Docling on chosen pages through OpenDataLoader's own hybrid integration.

    ``hybrid_url`` is a running ``opendataloader-pdf-hybrid`` backend bound to
    127.0.0.1 (start it with ``opendataloader_pdf.hybrid_launcher.HybridServer``, never
    the CLI default of 0.0.0.0: the backend has no authentication). OpenDataLoader's
    own triage is bypassed (``hybrid_mode="full"``) because the pages are chosen by our
    verification gaps; Java fallback is off so a Docling failure is reported as one."""

    name = "docling"

    def __init__(self, hybrid_url: str, docling_version: str = "hybrid") -> None:
        self.hybrid_url = hybrid_url
        self.version = f"odl-{odl_version()}+{docling_version}"

    def read_pages(self, pdf: bytes, sha: str, pages: list[int]) -> Document:
        data = run_opendataloader(pdf, pages=pages, hybrid_url=self.hybrid_url)
        doc = document_from_odl(data, sha, reader=self.name, reader_version=self.version)
        return restrict(doc, pages)


class PdfplumberTables:
    """Stage 3: pdfplumber's own table finder on chosen pages (sandboxed)."""

    name = "pdfplumber"

    def __init__(self) -> None:
        from importlib.metadata import version  # noqa: PLC0415

        self.version = version("pdfplumber")

    def read_pages(self, pdf: bytes, sha: str, pages: list[int]) -> Document:
        return restrict(_unwrap(parse_isolated(pdf, "pdfplumber"), self.name), pages)


class DocumentAILayoutReader:
    """Google Document AI Layout Parser on chosen pages: one more reader, never proof.

    Only a page-subset PDF of the chosen pages leaves the engine (built from scratch, the
    source's metadata not carried over); its page i maps back to ``pages[i - 1]``. The
    pipeline admits the call first (cloud policy, spend cap, per-page price). Layout
    Parser is a Google model: facts it proposes count the family ``google-gemini`` in the
    judge rule (``app.recovery.semantic.READER_FAMILIES``)."""

    name = "documentai"

    def __init__(self, client: DocumentAIClient) -> None:
        self.client = client
        self.version = f"layout-parser-{client.version}"

    @property
    def config(self) -> DocumentAIConfig:
        """The retry budget the pipeline reserves for (``max_attempts``)."""
        return self.client.config

    def read_pages(self, pdf: bytes, sha: str, pages: list[int]) -> Document:
        sizes = page_sizes(pdf)
        chosen = sorted({p for p in pages if 1 <= p <= len(sizes)})
        if not chosen:
            raise ReaderFailedError(f"{self.name}: no page to read")
        response = self.client.process(page_subset_pdf(pdf, chosen))
        doc = document_from_layout_parser(
            response,
            sha,
            len(sizes),
            page_map=chosen,
            page_sizes=sizes,
            reader=self.name,
            reader_version=self.version,
        )
        return restrict(doc, chosen)


def page_sizes(pdf: bytes) -> list[tuple[float, float]]:
    """(width, height) in PDF points of every page."""
    import pypdfium2 as pdfium  # noqa: PLC0415 - pdfplumber's own renderer

    doc = pdfium.PdfDocument(pdf)
    try:
        return [(float(w), float(h)) for w, h in (doc[i].get_size() for i in range(len(doc)))]
    finally:
        doc.close()
