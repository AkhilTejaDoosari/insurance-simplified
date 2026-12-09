"""D-090 item 3: keep a change only when it beats the noise and stays within tolerance."""

import copy
import json
from pathlib import Path
from typing import Any

from evaluation import keep_or_rollback as kr

CONFIG: dict[str, Any] = {
    "script": "image_arms",
    "argv": [],
    "git": {"commit": "a", "dirty": False},
    "prompts": {"text": {"version": "v5", "sha256": "x"}},
    "settings": {"ENGINE_ANTHROPIC_MODEL": "claude-haiku-5-5"},
    "scorers": {"score_keys.py": "h"},
    "corpus": {"documents": 2, "names_sha256": "n", "keys_sha256": "k"},
    "models_used": [
        {"stage": "text", "provider": "anthropic", "model": "m", "sent": 3, "cached": 0}
    ],
}


def run(  # noqa: PLR0917 - a test fixture's knobs
    keyed: int = 45,
    fv: int = 0,
    usd: float = 0.05,
    secs: tuple[float, float] = (60.0, 80.0),
    cached: int = 0,
    config: dict[str, Any] | None = None,
    rewrites: tuple[int, int] | None = (10, 10),
) -> dict[str, Any]:
    calls = [{"status": "ok"}] * 3 + [{"status": "cached"}] * cached
    return {
        "documents": [
            {"model_cost_usd": usd, "wall_seconds": secs[0], "calls": calls},
            {"model_cost_usd": usd, "wall_seconds": secs[1], "calls": []},
        ],
        "sbc_scores": {
            "recovery": {
                "documents": 2,
                "keys": 50,
                "correct_keys_with_clauses": keyed + 5,  # proven, not all shown
                "presentable_correct_keys": keyed,
                "false_verified_with_clauses": fv,
            },
            "basis": {"false_verified_wrong_basis": 0},
        },
        "config": copy.deepcopy(config or CONFIG),
        # plain lines shown, and how many the line judge found faithful (D-094)
        **(
            {"faithful_rewrites": {"shown": rewrites[0], "faithful": rewrites[1]}}
            if rewrites
            else {}
        ),
    }


def noise_of(*runs: dict[str, Any]) -> dict[str, Any]:
    return kr.noise(list(runs))


def test_summary_measures() -> None:
    s = kr.summarize(run(keyed=45, fv=1))
    assert s["keyed_verified"] == 45 and s["false_verified"] == 1
    assert s["mistake_cost"] == 100 + 5 and s["cost_per_document"] == 0.05
    assert s["p95_seconds"] == 80.0 and s["complete"] and s["cached_replies"] == 0


def test_noise_is_the_spread_of_fresh_runs_of_one_version() -> None:
    n = noise_of(run(keyed=45), run(keyed=43), run(keyed=44))
    assert n["noise"]["keyed_verified"] == 2 and n["noise"]["mistake_cost"] == 2
    assert n["problems"] == []


def test_noise_refuses_cached_replies_and_different_configs() -> None:
    other = copy.deepcopy(CONFIG)
    other["prompts"]["text"]["sha256"] = "y"
    n = noise_of(run(cached=2), run(config=other), run())
    assert any("cached" in p for p in n["problems"])
    assert any("prompts.text" in p for p in n["problems"])
    assert kr.decide([run()], [run(keyed=50)], n)[0] == "refused"


def test_a_better_candidate_beyond_the_noise_is_kept() -> None:
    n = noise_of(run(keyed=45), run(keyed=44), run(keyed=45))  # noise 1
    verdict, why = kr.decide([run(keyed=45)], [run(keyed=48)], n)
    assert verdict == "keep", why


def test_a_gain_within_the_noise_is_rolled_back() -> None:
    n = noise_of(run(keyed=45), run(keyed=42), run(keyed=44))  # noise 3
    verdict, why = kr.decide([run(keyed=45)], [run(keyed=47)], n)
    assert verdict == "rollback" and "noise" in why[0]


def test_any_false_verified_rolls_back_whatever_else_improves() -> None:
    n = noise_of(run(), run(), run())
    verdict, why = kr.decide([run(keyed=30)], [run(keyed=50, fv=1)], n)
    assert verdict == "rollback" and any("false verified 1" in w for w in why)


def test_cost_and_time_tolerances() -> None:
    n = noise_of(run(), run(), run())
    assert kr.decide([run(keyed=40)], [run(keyed=48, usd=0.055)], n)[0] == "keep"
    verdict, why = kr.decide([run(keyed=40)], [run(keyed=48, usd=0.0551)], n)
    assert verdict == "rollback" and "cost a document" in why[0]
    assert kr.decide([run(keyed=40)], [run(keyed=48, secs=(60, 88))], n)[0] == "keep"
    verdict, why = kr.decide([run(keyed=40)], [run(keyed=48, secs=(60, 88.1))], n)
    assert verdict == "rollback" and "p95" in why[0]


def test_a_verified_drop_within_the_noise_is_allowed_beyond_it_is_not() -> None:
    # the drop is held back values, so the mistake cost rises too: a cheaper wrong-basis fix
    # is the realistic case; here only the keyed tolerance is under test
    n = {
        "noise": {
            "keyed_verified": 2,
            "mistake_cost": 0,
            "false_verified": 0,
            "cost_per_document": 0,
            "p95_seconds": 0,
        },
        "problems": [],
    }
    cur, cand = run(keyed=45), run(keyed=43)
    cand["sbc_scores"]["recovery"]["keys"] = 40  # fewer held back: a lower cost
    assert kr.decide([cur], [cand], n)[0] == "keep"
    cand["sbc_scores"]["recovery"]["presentable_correct_keys"] = 42
    verdict, why = kr.decide([cur], [cand], n)
    assert verdict == "rollback" and "keyed values verified drop" in why[0]


def test_configs_may_differ_only_in_the_change_under_test() -> None:
    n = noise_of(run(), run(), run())
    other = copy.deepcopy(CONFIG)
    other["prompts"]["text"] = {"version": "v6", "sha256": "z"}
    assert kr.decide([run(keyed=40)], [run(keyed=48, config=other)], n)[0] == "refused"
    verdict, _ = kr.decide([run(keyed=40)], [run(keyed=48, config=other)], n, ["prompts.text"])
    assert verdict == "keep"
    other["scorers"] = {"score_keys.py": "changed"}  # a frozen scorer: never comparable
    verdict, why = kr.decide(
        [run(keyed=40)], [run(keyed=48, config=other)], n, ["prompts.text", "scorers.score_keys.py"]
    )
    assert verdict == "refused" and "scorers" in why[0]


def test_cli(tmp_path: Path) -> None:
    for name, keyed in (("a", 45), ("b", 44), ("c", 45), ("new", 48)):
        (tmp_path / name).mkdir()
        (tmp_path / name / "run.json").write_text(json.dumps(run(keyed=keyed)))
    noise_path = tmp_path / "noise.json"
    assert kr.main(["noise", *(str(tmp_path / x) for x in "abc"), "--out", str(noise_path)]) == 0
    assert (
        kr.main(
            [
                "decide",
                "--current",
                str(tmp_path / "a"),
                "--candidate",
                str(tmp_path / "new"),
                "--noise",
                str(noise_path),
            ]
        )
        == 0
    )


def test_brochure_rows_count_their_documents() -> None:
    from types import SimpleNamespace  # noqa: PLC0415

    from evaluation.image_arms import _documents  # noqa: PLC0415

    scores = [SimpleNamespace(type=t) for t in ("student", "student", "travel")]
    assert _documents("all", scores) == 3
    assert _documents("all student", scores) == 2
    assert _documents("all travel", scores) == 1
    assert _documents("4f437c", scores) == 1


# ------------------------------------------------------------ owner charter 2026-12-09 (D-094)


def test_every_rewrite_must_be_faithful_and_measured() -> None:
    n = noise_of(run(keyed=45), run(keyed=44), run(keyed=45))
    better = run(keyed=60)
    assert kr.decide([run(keyed=45)], [better], n)[0] == "keep"
    verdict, why = kr.decide([run(keyed=45)], [run(keyed=60, rewrites=(10, 9))], n)
    assert verdict == "rollback" and any("faithful rewrites 9/10" in w for w in why)
    assert kr.decide([run(keyed=45)], [run(keyed=60, rewrites=None)], n)[0] == "refused"


def test_a_speed_change_is_kept_when_faster_beyond_its_noise_and_no_worse() -> None:
    n = noise_of(run(secs=(60, 80)), run(secs=(60, 82)), run(secs=(60, 84)))  # p95 noise 4
    cur = [run(secs=(60, 80))]
    assert kr.decide(cur, [run(secs=(30, 50))], n, kind="speed")[0] == "keep"
    # the accuracy rule never keeps it: no mistake-cost gain
    assert kr.decide(cur, [run(secs=(30, 50))], n)[0] == "rollback"
    # faster only within the noise
    verdict, why = kr.decide(cur, [run(secs=(60, 77))], n, kind="speed")
    assert verdict == "rollback" and any("p95 improves" in w for w in why)
    # faster but worse beyond the noise, or a false verified: never kept
    assert kr.decide(cur, [run(secs=(30, 50), keyed=40)], n, kind="speed")[0] == "rollback"
    assert kr.decide(cur, [run(secs=(30, 50), fv=1)], n, kind="speed")[0] == "rollback"
    assert kr.decide(cur, [run(secs=(30, 50))], n, kind="other")[0] == "refused"


def test_sbc_keyed_values_are_the_ones_shown_not_the_ones_proven() -> None:
    """D-097: a key the code proved but the semantic check or judge held is not shown."""
    r = run(keyed=45)
    r["sbc_scores"]["recovery"]["correct_keys_with_clauses"] = 400
    assert kr.summarize(r)["keyed_verified"] == 45
