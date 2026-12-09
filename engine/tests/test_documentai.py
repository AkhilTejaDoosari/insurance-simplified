"""Document AI Layout Parser: request, converter, reader, judge family, pipeline gate.

A small synthetic Layout Parser reply written by hand after Google's REST reference
(v1 ``Document.documentLayout``). No network beyond a local test server, no real
documents, no live calls.
"""

import base64
import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, HTTPServer
from typing import Any

import pypdfium2 as pdfium
import pytest

from app.parsing.base import sha256
from app.parsing.layout_parser import document_from_layout_parser
from app.providers.documentai import (
    PROCESSOR_VAR,
    DocumentAIClient,
    DocumentAIConfig,
    request_body,
)
from app.providers.http import ProviderError
from app.recovery.budget import RunLimits
from app.recovery.engines import DocumentAILayoutReader
from app.recovery.pipeline import Engines, RecoveryPipeline
from app.recovery.policy import CloudAuthorization, CloudPolicy, DocumentClass
from app.recovery.semantic import (
    READER_FAMILIES,
    JudgeVerdict,
    confirmed,
    interpret,
    proposer_families,
)
from app.schemas.document import Document, Table
from tests.test_reconcile import _doc, _pdf
from tests.test_recovery import GOOD_SPECIALIST, _gappy_primary

PROCESSOR = "projects/demo-project/locations/us/processors/abc123"
TOKEN = "fake-credential-must-never-appear"  # noqa: S105 - a stand-in, not a credential
SHA = "0" * 64


# ------------------------------------------------------------------ synthetic reply


def _text(text: str, box: tuple[float, float, float, float] | None = None) -> dict[str, Any]:
    block: dict[str, Any] = {"blockId": text[:8], "textBlock": {"text": text, "type": "paragraph"}}
    if box is not None:
        x0, y0, x1, y1 = box
        block["boundingBox"] = {
            "normalizedVertices": [
                {"x": x0, "y": y0},
                {"x": x1, "y": y0},
                {"x": x1, "y": y1},
                {"x": x0, "y": y1},
            ]
        }
    return block


def _cell(text: str, rows: int = 1, cols: int = 1, **kw: Any) -> dict[str, Any]:
    cell: dict[str, Any] = {"blocks": [_text(text, kw.get("box"))] if text else []}
    if rows != 1:
        cell["rowSpan"] = rows
    if cols != 1:
        cell["colSpan"] = cols
    return cell


def _row(*cells: dict[str, Any]) -> dict[str, Any]:
    return {"cells": list(cells)}


def _table(page: int, head: list[Any], body: list[Any], end: int | None = None) -> dict[str, Any]:
    return {
        "blockId": f"t{page}",
        "pageSpan": {"pageStart": page, "pageEnd": end or page},
        "boundingBox": {
            "normalizedVertices": [
                {"x": 0.1, "y": 0.2},
                {"x": 0.9, "y": 0.2},
                {"x": 0.9, "y": 0.6},
                {"x": 0.1, "y": 0.6},
            ]
        },
        "tableBlock": {"headerRows": head, "bodyRows": body},
    }


def _sbc_table(page: int = 1) -> dict[str, Any]:
    """An SBC-shaped table: a two-row header (one wide, one tall cell) and a group label
    that spans two body rows."""
    head = [
        _row(
            _cell("Common Medical Event", rows=2),
            _cell("Services You May Need", rows=2),
            _cell("What You Will Pay", cols=2),
            _cell("Limitations", rows=2),
        ),
        _row(_cell("In-Network"), _cell("Out-of-Network")),
    ]
    body = [
        _row(
            _cell("If you visit a doctor", rows=2),
            _cell("Specialist visit"),
            _cell("$45 copay/visit", box=(0.5, 0.3, 0.6, 0.32)),
            _cell("50% coinsurance"),
            _cell("None"),
        ),
        _row(
            _cell("Primary care visit"),
            _cell("No charge", cols=2),
            _cell(""),
        ),
    ]
    return _table(page, head, body)


def _reply(*tables: dict[str, Any]) -> dict[str, Any]:
    heading = {
        "blockId": "h1",
        "pageSpan": {"pageStart": 1, "pageEnd": 1},
        "textBlock": {"text": "Summary", "type": "heading-1", "blocks": list(tables)},
    }
    return {"document": {"documentLayout": {"blocks": [heading]}}}


def _only_table(doc: Document) -> Table:
    (table,) = [t for p in doc.pages for t in p.tables]
    return table


# ------------------------------------------------------------------ converter


def test_header_rows_become_each_columns_header_path() -> None:
    doc = document_from_layout_parser(_reply(_sbc_table()), SHA, 1)
    table = _only_table(doc)
    assert table.id == "p1t0" and table.page == 1
    assert [(c.id, c.header_path) for c in table.columns] == [
        ("p1t0-c2", ["What You Will Pay", "In-Network"]),
        ("p1t0-c3", ["What You Will Pay", "Out-of-Network"]),
        ("p1t0-c4", ["Limitations"]),
    ]
    assert doc.parser.name == "documentai"
    assert all(p.text == "" for p in doc.pages)  # citations come only from the PDF


def test_body_rows_give_labels_group_labels_and_cells() -> None:
    table = _only_table(document_from_layout_parser(_reply(_sbc_table()), SHA, 1))
    assert [(r.id, r.label, r.group_labels) for r in table.rows] == [
        ("p1t0-r0", "Specialist visit", ["If you visit a doctor"]),
        ("p1t0-r1", "Primary care visit", ["If you visit a doctor"]),  # filled down
    ]
    cells = {(c.row_id, c.column_id): c for c in table.cells}
    assert cells["p1t0-r0", "p1t0-c2"].text == "$45 copay/visit"
    assert cells["p1t0-r0", "p1t0-c3"].text == "50% coinsurance"
    assert cells["p1t0-r0", "p1t0-c4"].text == "None"
    assert all(c.span is None for c in table.cells)


def test_a_spanning_cell_is_kept_once_with_its_span() -> None:
    table = _only_table(document_from_layout_parser(_reply(_sbc_table()), SHA, 1))
    row1 = [c for c in table.cells if c.row_id == "p1t0-r1"]
    assert [(c.column_id, c.text, c.col_span, c.row_span) for c in row1] == [
        ("p1t0-c2", "No charge", 2, 1)  # one cell over two columns; the empty one dropped
    ]


def test_a_tall_value_cell_keeps_its_row_span() -> None:
    body = [
        _row(_cell("Specialist visit"), _cell("$45 copay/visit", rows=2)),
        _row(_cell("Urgent care")),
    ]
    table = _only_table(
        document_from_layout_parser(
            _reply(_table(1, [_row(_cell(""), _cell("Pay"))], body)), SHA, 1
        )
    )
    assert [r.label for r in table.rows] == ["Specialist visit", "Urgent care"]
    assert [(c.row_id, c.text, c.row_span) for c in table.cells] == [
        ("p1t0-r0", "$45 copay/visit", 2)
    ]


def test_bounding_boxes_are_pdf_points_from_the_top_left() -> None:
    doc = document_from_layout_parser(_reply(_sbc_table()), SHA, 1, page_sizes=[(600.0, 800.0)])
    table = _only_table(doc)
    assert table.bbox is not None
    assert (table.bbox.x0, table.bbox.y0, table.bbox.x1, table.bbox.y1) == pytest.approx(
        (60, 160, 540, 480)
    )
    cell = next(c for c in table.cells if c.text == "$45 copay/visit")
    assert cell.bbox is not None
    assert (cell.bbox.x0, cell.bbox.y0, cell.bbox.x1, cell.bbox.y1) == pytest.approx(
        (300, 240, 360, 256)
    )
    # without page sizes no box is guessed
    plain = _only_table(document_from_layout_parser(_reply(_sbc_table()), SHA, 1))
    assert plain.bbox is None and all(c.bbox is None for c in plain.cells)


def test_pages_of_a_subset_pdf_map_back_to_the_original_pages() -> None:
    doc = document_from_layout_parser(_reply(_sbc_table(page=2)), SHA, 5, page_map=[3, 4])
    assert [p.number for p in doc.pages if p.tables] == [4]
    assert _only_table(doc).id == "p4t0"


@pytest.mark.parametrize(
    "bad",
    [
        # a row span past the last body row
        _table(1, [], [_row(_cell("Specialist visit"), _cell("$45", rows=3))]),
        # ragged rows (3 cells, then 2)
        _table(
            1,
            [],
            [
                _row(_cell("A"), _cell("$1"), _cell("$2")),
                _row(_cell("B"), _cell("$3")),
            ],
        ),
        # header narrower than the body
        _table(1, [_row(_cell("Pay"))], [_row(_cell("A"), _cell("$1"))]),
        # a table across two pages
        _table(1, [], [_row(_cell("A"), _cell("$1"))], end=2),
        # a page outside the document
        _table(9, [], [_row(_cell("A"), _cell("$1"))]),
        # a span that is not a positive integer
        _table(1, [], [_row(_cell("A"), {"blocks": [_text("$1")], "colSpan": -1})]),
        # no body rows
        _table(1, [_row(_cell("A"), _cell("B"))], []),
    ],
)
def test_an_inconsistent_table_is_skipped_and_the_others_kept(bad: dict[str, Any]) -> None:
    doc = document_from_layout_parser(_reply(bad, _sbc_table()), SHA, 1)
    table = _only_table(doc)
    assert table.id == "p1t1"  # ids stay in document order
    assert [r.label for r in table.rows] == ["Specialist visit", "Primary care visit"]


def test_a_reply_without_a_layout_gives_pages_without_tables() -> None:
    doc = document_from_layout_parser({"document": {}}, SHA, 2)
    assert [p.number for p in doc.pages] == [1, 2] and not any(p.tables for p in doc.pages)


# ------------------------------------------------------------------ request


def test_the_request_carries_the_pdf_layout_options_and_page_selector() -> None:
    body = request_body(b"%PDF-1.7 test", [3, 1, 3])
    assert body["rawDocument"] == {
        "content": base64.b64encode(b"%PDF-1.7 test").decode(),
        "mimeType": "application/pdf",
    }
    assert body["processOptions"] == {
        "layoutConfig": {"returnBoundingBoxes": True},
        "individualPageSelector": {"pages": [1, 3]},
    }
    assert "individualPageSelector" not in request_body(b"x")["processOptions"]
    with pytest.raises(ProviderError):
        request_body(b"x", [0])


def test_config_from_env_and_the_regional_endpoint(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv(PROCESSOR_VAR, raising=False)
    assert DocumentAIConfig.from_env(TOKEN) is None
    monkeypatch.setenv(
        PROCESSOR_VAR, "projects/p/locations/eu/processors/f00d/processorVersions/v1"
    )
    assert DocumentAIConfig.from_env(None) is None  # no token supplied
    config = DocumentAIConfig.from_env(TOKEN)
    assert config is not None
    assert config.url == (
        "https://eu-documentai.googleapis.com/v1/"
        "projects/p/locations/eu/processors/f00d/processorVersions/v1:process"
    )
    assert config.version == "f00d@v1"
    assert TOKEN not in repr(config)
    with pytest.raises(ProviderError) as exc:
        DocumentAIConfig("not-a-resource", TOKEN)
    assert TOKEN not in str(exc.value)


class _Server:
    """A local HTTP server standing in for the endpoint; records requests."""

    def __init__(self, status: int, reply: dict[str, Any]) -> None:
        self.requests: list[tuple[dict[str, str], dict[str, Any]]] = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self) -> None:
                length = int(self.headers["content-length"])
                body = json.loads(self.rfile.read(length))
                outer.requests.append(({k.lower(): v for k, v in self.headers.items()}, body))
                # an error body that echoes the credential: it must not reach the error
                data = json.dumps(
                    reply if status == 200 else {"error": self.headers["authorization"]}
                ).encode()
                self.send_response(status)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            def log_message(self, *_: Any) -> None:
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_address[1]}"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server_factory() -> Iterator[Any]:
    made: list[_Server] = []

    def make(status: int, reply: dict[str, Any] | None = None) -> _Server:
        made.append(_Server(status, reply or {}))
        return made[-1]

    yield make
    for s in made:
        s.close()


@pytest.mark.parametrize("status", [401, 403, 500])
def test_the_token_never_appears_in_an_error(server_factory: Any, status: int) -> None:
    server = server_factory(status)
    config = DocumentAIConfig(PROCESSOR, TOKEN, base_url=server.url, max_attempts=1)
    with pytest.raises(ProviderError) as exc:
        DocumentAIClient(config).process(b"%PDF", [1])
    assert server.requests  # the call was made and the server echoed the token
    texts = [str(exc.value), repr(exc.value), *map(str, exc.value.args), exc.value.reason]
    assert not any(TOKEN in t for t in texts)
    assert exc.value.status == status


def test_the_reader_sends_only_the_chosen_pages_and_maps_them_back(server_factory: Any) -> None:
    pdf = _three_pages()
    server = server_factory(200, _reply(_sbc_table(page=1)))
    config = DocumentAIConfig(PROCESSOR, TOKEN, base_url=server.url)
    reader = DocumentAILayoutReader(DocumentAIClient(config))
    assert reader.name == "documentai" and reader.version == "layout-parser-abc123"
    doc = reader.read_pages(pdf, sha256(pdf), [2])
    ((headers, body),) = server.requests
    assert headers["authorization"] == f"Bearer {TOKEN}"
    sent = pdfium.PdfDocument(base64.b64decode(body["rawDocument"]["content"]))
    assert len(sent) == 1  # a page-subset PDF, not the whole document
    sent.close()
    assert "individualPageSelector" not in body["processOptions"]
    assert [p.number for p in doc.pages] == [1, 2, 3]
    assert _only_table(doc).page == 2


def _three_pages() -> bytes:
    src = pdfium.PdfDocument(_pdf())
    dst = pdfium.PdfDocument.new()
    dst.import_pages(src, [0, 0, 0])
    import io  # noqa: PLC0415

    buf = io.BytesIO()
    dst.save(buf)
    dst.close()
    src.close()
    return buf.getvalue()


# ------------------------------------------------------------------ judge family


def _verdict(family: str) -> JudgeVerdict:
    return JudgeVerdict(True, family, f"{family}-model", ())


def test_document_ai_facts_count_the_google_gemini_family() -> None:
    assert READER_FAMILIES["documentai"] == "google-gemini"
    assert DocumentAILayoutReader.name in READER_FAMILIES
    code = interpret("$45 copay/visit", header="In-Network")
    assert proposer_families({"documentai"}) == {"google-gemini"}
    assert confirmed(code, _verdict("google-gemini"), {"documentai", "docling"}) == (
        False,
        ("judge_same_family_as_proposer",),
    )
    assert confirmed(code, _verdict("nvidia-nemotron"), {"documentai"})[0]
    # an unknown-family judge cannot pass a model reader's fact (fail-closed)
    assert confirmed(code, _verdict("unknown"), {"documentai"}) == (
        False,
        ("judge_family_unknown",),
    )


def test_facts_of_the_other_readers_are_unchanged() -> None:
    code = interpret("$45 copay/visit", header="In-Network")
    readers = {"docling", "pdfplumber", "opendataloader"}
    assert proposer_families(readers) == set()
    assert confirmed(code, _verdict("google-gemini"), readers)[0]


# ------------------------------------------------------------------ pipeline


class FakeDocumentAI:
    name, version = "documentai", "fake-1"

    def __init__(self) -> None:
        self.pages_seen: list[list[int]] = []

    def read_pages(self, pdf: bytes, sha: str, pages: list[int]) -> Document:
        self.pages_seen.append(pages)
        return _doc("documentai", [GOOD_SPECIALIST]).model_copy(update={"sha256": sha})


DOCAI = CloudPolicy(frozenset({"documentai"}), frozenset({"documentai"}))


def _docai_auth(pdf: bytes) -> CloudAuthorization:
    return CloudAuthorization(
        sha256(pdf), DocumentClass.PUBLIC_CORPUS, frozenset({"documentai"}), "test"
    )


def test_document_ai_never_reads_a_document_the_policy_does_not_allow() -> None:
    pdf, docai = _pdf(), FakeDocumentAI()
    result = RecoveryPipeline(Engines(_gappy_primary(), documentai=docai)).run(
        pdf, _docai_auth(pdf)
    )
    assert docai.pages_seen == []
    assert ("documentai", "refused", "provider_not_enabled") in {
        (e.engine, e.status, e.detail) for e in result.ledger.entries
    }


def test_document_ai_needs_a_per_page_price_under_a_cap(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("ENGINE_PRICE_DOCUMENTAI_PER_PAGE", raising=False)
    pdf, docai = _pdf(), FakeDocumentAI()
    result = RecoveryPipeline(Engines(_gappy_primary(), documentai=docai), policy=DOCAI).run(
        pdf, _docai_auth(pdf)
    )
    assert docai.pages_seen == []
    assert ("documentai", "refused", "price_not_configured_under_cost_cap") in {
        (e.engine, e.status, e.detail) for e in result.ledger.entries
    }


def test_document_ai_reads_gap_pages_its_cells_are_verified_and_cost_recorded(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENGINE_PRICE_DOCUMENTAI_PER_PAGE", "0.01")
    pdf, docai = _pdf(), FakeDocumentAI()
    result = RecoveryPipeline(
        Engines(_gappy_primary(), documentai=docai),
        policy=DOCAI,
        limits=RunLimits(max_cost_usd=0.05),
    ).run(pdf, _docai_auth(pdf))
    assert docai.pages_seen == [[1]]
    (entry,) = [e for e in result.ledger.entries if e.stage == "documentai"]
    assert entry.status == "ok" and entry.cost_usd == pytest.approx(0.01)
    assert entry.bytes_disclosed > 0
    assert ("Specialist visit", "$45 copay/visit") in {
        (f.fact.label, f.fact.value) for f in result.facts
    }
    assert result.verified_by_stage["documentai"] > result.verified_by_stage["primary"]


def test_document_ai_waits_for_the_hidden_instruction_check() -> None:
    pdf, docai = _pdf(), FakeDocumentAI()
    engines = Engines(_gappy_primary(), documentai=docai, instructions_required=True)
    result = RecoveryPipeline(engines, policy=DOCAI).run(pdf, _docai_auth(pdf))
    assert docai.pages_seen == []
    assert ("documentai", "refused", "document_not_authorized") in {
        (e.engine, e.status, e.detail) for e in result.ledger.entries
    }


class FailingDocumentAI(FakeDocumentAI):
    def read_pages(self, pdf: bytes, sha: str, pages: list[int]) -> Document:
        self.pages_seen.append(pages)
        raise ProviderError("documentai", 401, "http_error", failed_attempts=(401,))


def test_a_refused_document_ai_call_is_ledgered_unbilled_and_not_repeated(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENGINE_PRICE_DOCUMENTAI_PER_PAGE", "0.01")
    pdf, docai = _pdf(), FailingDocumentAI()
    result = RecoveryPipeline(Engines(_gappy_primary(), documentai=docai), policy=DOCAI).run(
        pdf, _docai_auth(pdf)
    )
    (entry,) = [e for e in result.ledger.entries if e.stage == "documentai"]
    assert (entry.status, entry.detail, entry.cost_usd) == ("failed", "http_error", 0.0)
    assert "documentai" in result.ledger.unavailable
