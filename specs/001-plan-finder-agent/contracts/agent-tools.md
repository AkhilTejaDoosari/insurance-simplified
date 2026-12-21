# Contract: what the model can call and return

| Lookup | Input from the model | Code adds | Returns to the model |
|---|---|---|---|
| `find_counties` | nothing | ZIP code | counties (name, state, code) |
| `search_plans` | optional `metal_levels`, `plan_types`, `sort` (price only) | age, county, state, ZIP code, year | up to 20 PlanCandidates |
| `get_plan` | `plan_id` from this run's search | year | one PlanCandidate |

The model never supplies a place, an age, an address or a key. Unknown lookups, extra fields and plan ids not seen in
this run are refused and counted. At most 8 lookups and 4 model turns.

Final answer (schema-checked): `plan_ids` (1–5, in order), `reasons` per plan, `priorities`, `unmatched_needs` (a count).
An invalid answer is retried once, then the run falls back to code: the lowest-priced plans from different insurers
and default priorities.
