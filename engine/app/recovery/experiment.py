"""Rule-by-rule experiment (owner 2026-12-11): EVALUATION ONLY, off by default.

``ENGINE_EXPERIMENT_RULE_OFF`` names ONE hold rule that a measurement run skips, to count
what the rule holds back (lines gained, new false verified, new wrong lines). Unset - the
default, and always in the product - every rule applies. Never two rules at once: a list
or an unknown name stops the run instead of silently measuring something else. The
contract's own guardrails (``app.schemas``) are never switched off: a reading they refuse
stays "couldn't confirm" whatever this says.
"""

import os

OPEN_CONDITIONS = frozenset(
    {"governing_text_unverified", "external_reference", "cross_reference_unresolved"}
)
CODE_PROBLEMS = frozenset({"basis_unclear", "several_amounts_unassigned"})
VERIFIER = frozenset({"header_not_above_value_column"})
RULES = OPEN_CONDITIONS | CODE_PROBLEMS | VERIFIER


def rule_off() -> str:
    """The one rule this evaluation run skips; "" (every rule applies) when unset."""
    name = os.environ.get("ENGINE_EXPERIMENT_RULE_OFF", "").strip()
    if not name:
        return ""
    if name not in RULES:
        raise ValueError(f"ENGINE_EXPERIMENT_RULE_OFF: one of {sorted(RULES)}")
    return name
