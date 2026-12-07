"""Rendered page images for the text reader (owner 2026-12-07): synthetic documents and
fake models only. The image helps the reader propose; it never verifies anything."""

import io
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from app.api.extract import extract_pdf
from app.providers import anthropic
from app.providers.base import ModelReply, Usage
from app.reconcile.layout import read_layouts
from app.recovery.cache import Cache
from app.recovery.context import page_png
from evaluation.brochure_run import SavedReplies
from tests.test_claude_text_recovery import ALLOW, AUTH, PDF, PROPOSALS

INVENTED = {
    "facts": [],
    "clauses": [],
    "values": [
        # printed on no page: an image cannot make it a value
        {"page": 2, "label": "Hospital", "value": "$9,999", "quote": "$9,999 per day"},
        {"page": 1, "label": "Hospital", "value": "$9,999", "quote": "$9,999 per day"},
    ],
}


class Reader:
    """A text reader that takes images; records what each call carried."""

    model = "claude-haiku-5-5"

    def __init__(self, data: Any = PROPOSALS) -> None:
        self.data = data
        self.calls: list[tuple[str, list[bytes]]] = []

    def complete_json(self, system: str, user: str, *_: Any) -> ModelReply:
        self.calls.append((user, []))
        return ModelReply("anthropic", self.model, self.data, Usage(4_000, 1_500), 0.01)

    def complete_json_with_images(
        self, system: str, user: str, images: list[bytes], *_: Any
    ) -> ModelReply:
        self.calls.append((user, list(images)))
        return ModelReply("anthropic", self.model, self.data, Usage(6_000, 1_500), 0.01)


class TextOnlyReader(Reader):
    complete_json_with_images = None  # type: ignore[assignment]


@pytest.fixture(autouse=True)
def price(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_IN", "0.10")
    monkeypatch.setenv("ENGINE_PRICE_ANTHROPIC_OUT", "0.50")
    monkeypatch.delenv("ENGINE_DOCUMENT_COST_CAP_USD", raising=False)
    monkeypatch.delenv("ENGINE_TEXT_PAGE_IMAGES", raising=False)


def _shown(x: Any) -> set[tuple[str, str, str]]:
    by_id = {f.id: f for f in x.facts}
    return {(by_id[i].benefit_label, str(by_id[i].state), p.text) for i, p in x.printed.items()}


def test_off_by_default_the_request_is_text_only() -> None:
    reader = Reader()
    extract_pdf(PDF, "plan-a", AUTH, text_model=reader, policy=ALLOW)
    assert reader.calls and all(not images for _, images in reader.calls)
    assert all("images before this text" not in user for user, _ in reader.calls)


def test_a_batch_with_a_table_page_carries_that_page_image(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "1")
    assert [lay.ruled for lay in read_layouts(PDF)] == [False, True]  # page 2: a table
    reader = Reader()
    extract_pdf(PDF, "plan-a", AUTH, text_model=reader, policy=ALLOW)
    user, images = reader.calls[0]
    assert len(images) == 1  # page 2 only: page 1 has no table
    assert "show page(s) 2 as printed" in user
    assert "never from an image" in user
    png = Image.open(io.BytesIO(images[0]))
    assert png.format == "PNG" and max(png.size) == 1400


def test_images_never_change_what_is_verified(monkeypatch: pytest.MonkeyPatch) -> None:
    """Same proposals with and without the image: the same facts, states and quotes."""
    plain = Reader()
    without = extract_pdf(PDF, "plan-a", AUTH, text_model=plain, policy=ALLOW)
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "1")
    seeing = Reader()
    with_images = extract_pdf(PDF, "plan-a", AUTH, text_model=seeing, policy=ALLOW)
    assert any(images for _, images in seeing.calls)
    assert _shown(with_images) == _shown(without)
    assert _shown(with_images)  # not vacuous


def test_a_value_seen_only_in_an_image_is_never_a_value(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "1")
    reader = Reader(INVENTED)
    x = extract_pdf(PDF, "plan-a", AUTH, text_model=reader, policy=ALLOW)
    assert any(images for _, images in reader.calls)
    assert all("9,999" not in p.text for p in x.printed.values())
    assert all(f.state != "verified" for f in x.facts)


def test_a_reader_without_image_input_gets_the_text_request(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "1")
    reader = TextOnlyReader()
    extract_pdf(PDF, "plan-a", AUTH, text_model=reader, policy=ALLOW)
    assert reader.calls and all(not images for _, images in reader.calls)
    assert all("images before this text" not in user for user, _ in reader.calls)


def test_saved_replies_are_keyed_by_the_images(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    """A reply saved with images replays only with images on; a text-only replay of the
    same pages does not take it (the request it answered was different)."""
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "1")
    cache = Cache(tmp_path)
    live = extract_pdf(PDF, "plan-a", AUTH, text_model=Reader(), policy=ALLOW, cache=cache)
    saved = SavedReplies("claude-haiku-5-5")
    replay = extract_pdf(PDF, "plan-a", AUTH, text_model=saved, policy=ALLOW, cache=cache)
    assert _shown(replay) == _shown(live) and _shown(live)
    monkeypatch.setenv("ENGINE_TEXT_PAGE_IMAGES", "0")
    text_only = extract_pdf(PDF, "plan-a", AUTH, text_model=saved, policy=ALLOW, cache=cache)
    assert not _shown(text_only)


def test_page_png_long_side() -> None:
    png, width, height = page_png(PDF, 2, 1000)
    assert max(width, height) == 1000
    assert Image.open(io.BytesIO(png)).size == (width, height)


def test_anthropic_request_puts_images_before_text_and_sets_effort(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: list[dict[str, Any]] = []

    def fake_post(provider: str, url: str, headers: dict[str, str], body: dict, **_: Any):  # type: ignore[no-untyped-def,type-arg]
        sent.append(body)
        return {
            "model": "claude-haiku-5-5",
            "stop_reason": "end_turn",
            "content": [{"type": "text", "text": '{"ok": true}'}],
            "usage": {"input_tokens": 10, "output_tokens": 5},
        }

    monkeypatch.setattr(anthropic, "post_json", fake_post)
    client = anthropic.AnthropicClient(
        anthropic.AnthropicConfig(api_key="k", model="claude-haiku-5-5", effort="low")
    )
    client.complete_json_with_images("s", "u", [b"\x89PNG1", b"\x89PNG2"], "n", {}, 100)
    client.complete_json("s", "u", "n", {}, 100)
    blocks = sent[0]["messages"][0]["content"]
    assert [b["type"] for b in blocks] == ["image", "image", "text"]
    assert blocks[0]["source"]["media_type"] == "image/png"
    assert all(b["output_config"]["effort"] == "low" for b in sent)
    plain = anthropic.AnthropicClient(anthropic.AnthropicConfig(api_key="k"))
    plain.complete_json("s", "u", "n", {}, 100)
    assert "effort" not in sent[-1]["output_config"]  # unset: the model's default
