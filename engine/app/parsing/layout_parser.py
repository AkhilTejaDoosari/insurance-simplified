"""Document AI Layout Parser reply -> document model (pure; no network).

Fields read (Google REST reference v1, ``Document.documentLayout``, read 2026-12-09:
https://docs.cloud.google.com/document-ai/docs/reference/rest/v1/Document):
``blocks[]`` of ``DocumentLayoutBlock`` (``pageSpan {pageStart, pageEnd}``,
``boundingBox.normalizedVertices[] {x, y}`` - 0..1, y from the top - and one of
``textBlock {text, blocks[]}``, ``tableBlock {headerRows[], bodyRows[]}``,
``listBlock``); a row is ``{cells[]}``, a cell ``{blocks[], rowSpan, colSpan}``.

Conventions match the other readers (``app.parsing.opendataloader``): table ids
``p{page}t{i}`` in document order, columns ``{table}-c{c}`` numbered from the first value
column, rows ``{table}-r{r}``; page text stays empty and no span is set (citations come
only from the PDF's own text layer); bounding boxes in PDF points, origin top-left.

Structure comes from the parser: its header rows become each column's header path
(outermost first), its body rows the table rows. The row label is the body row's first
cell; when the second column is a label column too (SBC "Common Medical Event" +
"Services You May Need", the shared grid rule 3) the first becomes the group label.
Row and column spans are kept on the value cells. Nothing is guessed: a table whose
rows do not tile one rectangle (a span past the edge, overlapping cells, ragged rows),
that spans pages or names a page outside the document is skipped whole.
"""

from collections.abc import Iterator, Mapping, Sequence
from typing import Any

from app.parsing.grid import _label_columns, clean  # shared rule 3 (label columns)
from app.schemas.common import Market
from app.schemas.document import (
    BBox,
    Document,
    Page,
    ParserInfo,
    Table,
    TableCell,
    TableColumn,
    TableRow,
)

READER = "documentai"
DEFAULT_SIZE = (612.0, 792.0)  # US Letter, as the other converters use without geometry


class _InconsistentError(ValueError):
    """The table's cells do not form one rectangle: skip it, never repair it."""


def _tables(blocks: Any) -> Iterator[dict[str, Any]]:
    """Every block carrying a ``tableBlock``, in reading order (tables may sit inside
    heading blocks; a table inside a table cell is not a separate table)."""
    for block in blocks if isinstance(blocks, list) else []:
        if not isinstance(block, dict):
            continue
        if isinstance(block.get("tableBlock"), dict):
            yield block
            continue
        for key in ("textBlock", "listBlock"):
            inner = block.get(key)
            if isinstance(inner, dict):
                yield from _tables(inner.get("blocks"))
                for entry in inner.get("listEntries") or []:
                    if isinstance(entry, dict):
                        yield from _tables(entry.get("blocks"))


def _text(blocks: Any) -> str:
    parts: list[str] = []
    for block in blocks if isinstance(blocks, list) else []:
        if not isinstance(block, dict):
            continue
        tb = block.get("textBlock")
        if isinstance(tb, dict):
            if isinstance(tb.get("text"), str):
                parts.append(tb["text"])
            parts.append(_text(tb.get("blocks")))
    return clean(" ".join(parts))


def _bbox(block: Any, size: tuple[float, float] | None) -> BBox | None:
    if size is None or not isinstance(block, dict):
        return None
    vertices = (block.get("boundingBox") or {}).get("normalizedVertices")
    if not isinstance(vertices, list) or not vertices:
        return None
    try:
        xs = [float(v.get("x", 0.0)) for v in vertices]
        ys = [float(v.get("y", 0.0)) for v in vertices]
    except (AttributeError, TypeError, ValueError):
        return None
    if not all(0.0 <= v <= 1.0 for v in xs + ys):
        return None
    w, h = size
    return BBox(x0=min(xs) * w, y0=min(ys) * h, x1=max(xs) * w, y1=max(ys) * h)


def _union(boxes: Sequence[BBox | None]) -> BBox | None:
    if not boxes or any(b is None for b in boxes):
        return None
    real = [b for b in boxes if b is not None]
    return BBox(
        x0=min(b.x0 for b in real),
        y0=min(b.y0 for b in real),
        x1=max(b.x1 for b in real),
        y1=max(b.y1 for b in real),
    )


def _span(cell: dict[str, Any], key: str) -> int:
    value = cell.get(key, 1)
    if value in (None, 0):  # proto3 JSON omits a default; 0 is "not set"
        return 1
    if not isinstance(value, int) or isinstance(value, bool) or value < 1:
        raise _InconsistentError(key)
    return value


class _Cell:
    __slots__ = ("bbox", "col", "col_span", "row", "row_span", "text")

    def __init__(  # noqa: PLR0917 - one placed cell
        self, row: int, col: int, row_span: int, col_span: int, text: str, bbox: BBox | None
    ) -> None:
        self.row, self.col, self.row_span, self.col_span = row, col, row_span, col_span
        self.text, self.bbox = text, bbox


def _cell(raw: Any, r: int, c: int, size: tuple[float, float] | None) -> _Cell:
    if not isinstance(raw, dict):
        raise _InconsistentError("cell")
    blocks = raw.get("blocks")
    box = _union([_bbox(b, size) for b in blocks]) if isinstance(blocks, list) else None
    return _Cell(r, c, _span(raw, "rowSpan"), _span(raw, "colSpan"), _text(blocks), box)


def _put(grid: list[dict[int, _Cell]], cell: _Cell) -> int:
    """Place ``cell`` on every position it covers; returns its width."""
    if cell.row + cell.row_span > len(grid):
        raise _InconsistentError("row span past the last row")
    for dr in range(cell.row_span):
        for dc in range(cell.col_span):
            if cell.col + dc in grid[cell.row + dr]:
                raise _InconsistentError("overlapping cells")
            grid[cell.row + dr][cell.col + dc] = cell
    return cell.col_span


def _place(rows: Any, size: tuple[float, float] | None) -> tuple[list[list[_Cell]], int]:
    """Rows -> a grid of placed cells (a spanning cell fills every position it covers).
    Raises _InconsistentError unless the cells tile one rectangle exactly."""
    if not isinstance(rows, list):
        raise _InconsistentError("rows")
    n = len(rows)
    if n == 0:
        return [], 0
    grid: list[dict[int, _Cell]] = [{} for _ in range(n)]
    for r, row in enumerate(rows):
        cells = row.get("cells") if isinstance(row, dict) else None
        if not isinstance(cells, list) or not cells:
            raise _InconsistentError("row without cells")
        c = 0
        for raw in cells:
            while c in grid[r]:
                c += 1
            c += _put(grid, _cell(raw, r, c, size))
    widths = {len(g) for g in grid}
    if len(widths) != 1:
        raise _InconsistentError("ragged rows")
    width = widths.pop()
    if any(sorted(g) != list(range(width)) for g in grid):
        raise _InconsistentError("gap in a row")
    return [[g[c] for c in range(width)] for g in grid], width


def _header_paths(head: list[list[_Cell]], width: int, first: int) -> list[list[str]]:
    paths = []
    for c in range(first, width):
        path: list[str] = []
        for row in head:
            text = row[c].text
            if text and (not path or path[-1] != text):
                path.append(text)
        paths.append(path)
    return paths


def table_from_layout(
    block: dict[str, Any], page: int, table_id: str, size: tuple[float, float] | None
) -> Table | None:
    """One Layout Parser table block -> Table, or None when it is inconsistent."""
    tb = block["tableBlock"]
    try:
        head, head_width = _place(tb.get("headerRows") or [], size)
        body, width = _place(tb.get("bodyRows"), size)
    except _InconsistentError:
        return None
    if not body or width < 2 or (head and head_width != width):
        return None
    k = _label_columns([[cell.text for cell in row] for row in body], width)
    columns = [
        TableColumn(id=f"{table_id}-c{k + i}", header_path=path)
        for i, path in enumerate(_header_paths(head, width, k))
    ]
    rows: list[TableRow] = []
    cells: list[TableCell] = []
    for r, row in enumerate(body):
        row_id = f"{table_id}-r{r}"
        rows.append(
            TableRow(
                id=row_id,
                label=row[k - 1].text,
                group_labels=[row[g].text for g in range(k - 1) if row[g].text],
            )
        )
        cells += [
            TableCell(
                row_id=row_id,
                column_id=f"{table_id}-c{c}",
                text=cell.text,
                bbox=cell.bbox,
                row_span=cell.row_span,
                col_span=cell.col_span,
            )
            for c in range(k, width)
            if (cell := row[c]).row == r and cell.col == c and cell.text
        ]
    return Table(
        id=table_id, page=page, bbox=_bbox(block, size), columns=columns, rows=rows, cells=cells
    )


def document_from_layout_parser(
    response: Mapping[str, Any],
    sha: str,
    n_pages: int,
    *,
    page_map: Sequence[int] | None = None,
    page_sizes: Sequence[tuple[float, float]] | None = None,
    reader: str = READER,
    reader_version: str = "layout-parser",
) -> Document:
    """A ``ProcessResponse`` (or its ``document``) -> document model of ``n_pages`` pages.

    ``page_map``: the original page number of each page of the PDF that was sent (a
    page-subset PDF: its page i is ``page_map[i - 1]``); None when the whole document
    was sent. ``page_sizes``: (width, height) in points of every original page; without
    them no bounding box is set (the verifier locates the text itself)."""
    doc = response.get("document", response)
    layout = doc.get("documentLayout") if isinstance(doc, Mapping) else None
    blocks = layout.get("blocks") if isinstance(layout, Mapping) else None
    tables: dict[int, list[Table]] = {}
    for i, block in enumerate(_tables(blocks)):
        span = block.get("pageSpan") or {}
        start, end = span.get("pageStart"), span.get("pageEnd", span.get("pageStart"))
        if not isinstance(start, int) or start != end:
            continue  # no page, or a table across pages: not placed on one page
        if page_map is not None:
            if not 1 <= start <= len(page_map):
                continue
            start = page_map[start - 1]
        if not 1 <= start <= n_pages:
            continue
        size = page_sizes[start - 1] if page_sizes is not None else None
        built = table_from_layout(block, start, f"p{start}t{i}", size)
        if built is not None:
            tables.setdefault(start, []).append(built)
    pages = []
    for p in range(1, n_pages + 1):
        w, h = page_sizes[p - 1] if page_sizes is not None else DEFAULT_SIZE
        pages.append(
            Page(number=p, width=w, height=h, readable=True, text="", tables=tables.get(p, []))
        )
    return Document(
        sha256=sha,
        market=Market.US,
        currency="USD",
        language="en",
        parser=ParserInfo(name=reader, version=reader_version),
        pages=pages,
    )
