"""D-090 item 4: every evaluation run records the configuration it used, and a model
prompt can't change without a new version (saved replies are keyed by the version)."""

import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from evaluation import run_config
from evaluation.run_config import (
    PROMPT_LOCK,
    corpus,
    merge_models,
    models_used,
    prompt_fingerprints,
    settings,
)

LOCK_HELP = (
    "edit the prompt's *_VERSION constant, then rewrite evaluation/prompt_versions.json from "
    "evaluation.run_config.prompt_fingerprints() - saved replies are keyed by the version"
)


def test_no_prompt_changes_without_a_new_version() -> None:
    lock = json.loads(PROMPT_LOCK.read_text())
    now = prompt_fingerprints()
    assert set(now) == set(lock), f"prompts added or removed: {LOCK_HELP}"
    for name, fp in now.items():
        if fp["version"] == lock[name]["version"]:
            assert fp["sha256"] == lock[name]["sha256"], (
                f"prompt {name!r} changed but kept version {fp['version']!r}: {LOCK_HELP}"
            )
        else:
            pytest.fail(f"prompt {name!r} has a new version {fp['version']!r}: {LOCK_HELP}")


def test_an_edited_prompt_is_caught(monkeypatch: pytest.MonkeyPatch) -> None:
    version, text, schema = run_config.PROMPTS["judge"]
    monkeypatch.setitem(run_config.PROMPTS, "judge", (version, text + " ", schema))
    lock = json.loads(PROMPT_LOCK.read_text())
    assert prompt_fingerprints()["judge"]["sha256"] != lock["judge"]["sha256"]
    edited_schema = {**schema, "title": "x"}
    monkeypatch.setitem(run_config.PROMPTS, "judge", (version, text, edited_schema))
    assert prompt_fingerprints()["judge"]["sha256"] != lock["judge"]["sha256"]


def test_settings_record_the_allowlist_and_never_a_secret() -> None:
    env = {
        "ENGINE_ANTHROPIC_MODEL": "claude-haiku-5-5",
        "ENGINE_LIGHT_MODE": "1",
        "ENGINE_PRICE_ANTHROPIC_IN": "0.10",
        "ENGINE_ANTHROPIC_API_KEY": "sk-secret-value",
        "ENGINE_ANTHROPIC_BASE_URL": "https://gateway.example/secret-path",
        "ENGINE_SERVICE_TOKEN": "tok-secret",
        "ENGINE_SPEND_LEDGER": "/home/someone/ledger",
        "LLM_API_KEY": "nv-secret",
    }
    got = settings(env)
    assert got["ENGINE_ANTHROPIC_MODEL"] == "claude-haiku-5-5"
    assert got["ENGINE_LIGHT_MODE"] == "1" and got["ENGINE_PRICE_ANTHROPIC_IN"] == "0.10"
    assert got["ENGINE_OPENAI_MODEL"] is None  # unset is recorded as unset
    dumped = json.dumps(got)
    for secret in ("sk-secret", "gateway.example", "tok-secret", "/home/someone", "nv-secret"):
        assert secret not in dumped
    assert not any(
        word in name for name in got for word in ("KEY", "TOKEN", "SECRET", "URL", "LEDGER")
    )


def test_corpus_is_recorded_by_name_and_key_hash_only(tmp_path: Path) -> None:
    keys = tmp_path / "keys.tsv"
    keys.write_text("doc\tline\n")
    a = corpus([tmp_path / "b.pdf", tmp_path / "a.pdf"], keys)
    b = corpus([tmp_path / "a.pdf", tmp_path / "b.pdf"], keys)
    assert a == b and a["documents"] == 2 and a["keys_sha256"]
    assert str(tmp_path) not in json.dumps(a)
    assert corpus([tmp_path / "a.pdf"], keys)["names_sha256"] != a["names_sha256"]


def test_models_used_counts_sent_and_cached_calls_per_stage() -> None:
    def e(stage: str, engine: str, ver: str, status: str) -> SimpleNamespace:
        return SimpleNamespace(stage=stage, engine=engine, version=ver, status=status)

    rows = models_used(
        [
            e("text", "anthropic", "claude-haiku-5-5", "ok"),
            e("text", "anthropic", "claude-haiku-5-5", "cached"),
            e("judge", "gemini_paid", "gemini-3.8-flash", "failed"),
            e("primary", "opendataloader", "2.5", "ok"),  # a reader, not a model
        ]
    )
    assert rows == [
        {
            "stage": "judge",
            "provider": "gemini_paid",
            "model": "gemini-3.8-flash",
            "sent": 1,
            "cached": 0,
        },
        {
            "stage": "text",
            "provider": "anthropic",
            "model": "claude-haiku-5-5",
            "sent": 1,
            "cached": 1,
        },
    ]
    assert merge_models([rows, rows])[1]["sent"] == 2


def test_a_run_config_has_every_part() -> None:
    cfg = run_config.run_config(script="x", argv=["--a"])
    assert set(cfg) == {
        "script",
        "argv",
        "git",
        "prompts",
        "settings",
        "provider_defaults",
        "packages",
        "scorers",
        "corpus",
        "models_used",
    }
    assert len(cfg["git"]["commit"]) in (40, 7)  # a commit, or "unknown"
    assert "score_keys.py" in cfg["scorers"] and "gates.py" in cfg["scorers"]
    assert cfg["provider_defaults"]["anthropic"]
