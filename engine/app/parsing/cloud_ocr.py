"""Scanned pages read by a cloud OCR service (D-089): Google Document AI.

The sandbox's reader for ``ocr_isolated(..., reader_name="docai")``: the page is rendered
here, only its image goes to Document AI (app.providers.docai), and the reply's tokens
become the local OCR's words (app.parsing.ocr.OcrWord: text, box in points, confidence).
Ruling lines, dark bars, shading and unread ink are found from the same image locally, and
the readers' text twin is the same ``rendition`` - so every check after this is the one a
locally read scanned page gets.
"""

from collections.abc import Sequence

from app.parsing.ocr import OcrPage, OcrWord, read_pages, rendition
from app.providers.docai import DocAiClient, DocAiConfig, words


class DocAiOcr:
    def __init__(self) -> None:
        config = DocAiConfig.from_env()
        if config is None:
            raise RuntimeError("docai_not_configured")
        self.client = DocAiClient(config)

    def _words(self, png: bytes, width: float, height: float) -> list[OcrWord]:
        document = self.client.read_image(png)
        return [OcrWord(t, box, c) for t, box, c in words(document, width, height)]

    def read_pages(self, pdf: bytes, pages: Sequence[int]) -> list[OcrPage]:
        return read_pages(pdf, pages, cloud=self._words)

    def rendition(self, pdf: bytes, pages: Sequence[OcrPage], min_confidence: float) -> bytes:
        return rendition(pdf, pages, min_confidence)


__all__ = ["DocAiOcr"]
