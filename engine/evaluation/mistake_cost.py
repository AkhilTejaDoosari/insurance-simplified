"""Mistake cost (D-090 item 2): one number that ranks two configurations that both keep the
0 false verified gate. It never replaces that gate: a run with any wrong verified value
fails it, whatever its cost.

    cost = 100 x wrong verified + 100 x wrong "not covered" + 25 x wrong basis + 1 x held back

Weights are the owner's (2026-12-08), frozen in ``mistake_weights.json``. Every count comes
from a frozen scorer's existing output; the scorers are not changed:

* brochures (``score_brochures``, per type): its ``false_verified`` already includes a
  wrong "not covered" (reason ``wrong_state``) and a wrong basis (reason ``wrong_basis``),
  so those two are taken out of it and weighed on their own;
* SBCs (``recovery_eval``): ``false_verified_with_clauses`` counts wrong values and columns
  (a wrong "not covered" is a wrong value there, at the same weight); the basis is scored
  separately by ``score_basis`` (``false_verified_wrong_basis``), not measured without it;
* held back: a keyed value not shown correctly (``core_total - core_hit``, SBC
  ``keys - presentable_correct_keys``, D-097). A key line that carried a wrong value is counted
  here too (1 on top of its 100: it is also missing for the reader).

A part that was not measured is listed and left out of the sum, never counted as 0.
"""

import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

WEIGHTS_FILE = Path(__file__).resolve().parent / "mistake_weights.json"
PARTS = ("wrong_verified", "wrong_not_covered", "wrong_basis", "held_back")

Parts = dict[str, int | None]


def weights() -> dict[str, int]:
    w = json.loads(WEIGHTS_FILE.read_text())
    if set(w) != set(PARTS) or not all(isinstance(v, int) and v > 0 for v in w.values()):
        raise ValueError("mistake_weights.json must give a positive integer for each part")
    return {k: int(w[k]) for k in PARTS}


def _int(v: Any) -> int | None:
    return None if isinstance(v, bool) or not isinstance(v, int | float) else int(v)


def from_brochures(b: Mapping[str, Any]) -> Parts:
    """One type's ``score_brochures`` block (a Counter: an absent count was measured 0)."""
    false_verified = int(b.get("false_verified", 0))
    wrong_basis = int(b.get("wrong_basis", 0))
    wrong_state = int(b.get("wrong_state", 0))
    hit, total = b["core_old"]
    return {
        "wrong_verified": false_verified - wrong_basis - wrong_state,
        "wrong_not_covered": wrong_state,
        "wrong_basis": wrong_basis,
        "held_back": int(total) - int(hit),
    }


def from_sbc(sbc: Mapping[str, Any], sbc_basis: Mapping[str, Any] | None = None) -> Parts:
    """A ``recovery_eval`` report, and ``score_basis``'s output when it was run."""
    # held back = not shown as fully verified (D-097): proven but held by the semantic check
    # or the judge counts as held
    keys, hit = _int(sbc.get("keys")), _int(sbc.get("presentable_correct_keys"))
    return {
        "wrong_verified": _int(sbc.get("false_verified_with_clauses")),
        "wrong_not_covered": 0,  # a wrong value there, already in wrong_verified
        "wrong_basis": _int((sbc_basis or {}).get("false_verified_wrong_basis")),
        "held_back": None if keys is None or hit is None else keys - hit,
    }


def cost(parts: Parts, documents: int | None = None) -> dict[str, Any]:
    w = weights()
    measured = {k: v for k, v in parts.items() if v is not None}
    total = sum(w[k] * v for k, v in measured.items())
    return {
        "cost": total,
        "per_document": round(total / documents, 2) if documents else None,
        "parts": dict(parts),
        "not_measured": [k for k in PARTS if parts.get(k) is None],
    }


def shown(c: Mapping[str, Any] | None) -> str:
    if not c:
        return "not measured"
    text = str(c["cost"])
    if c.get("per_document") is not None:
        text += f" ({c['per_document']} a document)"
    if c["not_measured"]:
        text += " - not measured: " + ", ".join(p.replace("_", " ") for p in c["not_measured"])
    return text


__all__ = ["PARTS", "cost", "from_brochures", "from_sbc", "shown", "weights"]
