# Data Model: Plan Finder Agent

Nothing here is a database table. "Request memory" means it is gone when the request ends.

## FinderRequest (request memory, web and engine)

| Field | Type | Rule |
|---|---|---|
| `age` | integer | 18–64 |
| `zip` | text | exactly 5 digits |
| `needs` | text | 0–500 characters after trimming |
| `county_fips` | text or empty | 5 digits; must be one of the counties returned for `zip` |
| `ai_consent` | true/false | must be true |

## County (request memory)

| Field | Type | Rule |
|---|---|---|
| `fips` | text | 5 digits |
| `name` | text | 1–100 characters |
| `state` | text | 2 capital letters |

## PlanCandidate (request memory; what the model sees)

| Field | Type | Rule |
|---|---|---|
| `plan_id` | text | 5 digits + 2 capital letters + 7 digits |
| `name`, `issuer` | text | 1–200 characters; shown as text, never as HTML |
| `metal_level` | choice | catastrophic, bronze, expanded_bronze, silver, gold, platinum |
| `plan_type` | choice | HMO, PPO, EPO, POS, other |
| `monthly_price_usd` | number | 0 or more; always labelled as an estimate |
| `has_sbc_link` | true/false | the link itself is never sent to the model or the browser |

## Priority (answer to the browser)

| Field | Type | Rule |
|---|---|---|
| `category` | text | a key of `CATEGORIES` in `engine/app/categories/dictionary.py` |
| `rank` | integer | 1–5, no repeats |

## PickedPlan (answer to the browser)

A PlanCandidate without `has_sbc_link`, plus:

| Field | Type | Rule |
|---|---|---|
| `reasons` | list of choices | 1–3 of lower_price, plan_type, metal_level, insurer_variety |
| `document` | choice or empty | set by the web app: fetched, unavailable, not_a_pdf, too_large, timed_out, wrong_plan, wrong_year |

## FinderResult

| Field | Type | Rule |
|---|---|---|
| `run_id` | text | random; not derived from the input |
| `status` | choice | plans, choose_county, not_served, no_plans, unknown_zip |
| `year` | integer | the plan year used |
| `counties` | list of County | only for `choose_county` |
| `plans` | list of PickedPlan | only for `plans`; 1–5 in order of fit, every id from this run's search; `document` still empty |
| `priorities` | list of Priority | 0–5 |
| `unmatched_needs` | integer | 0–20; a count, never the text |

The web app walks `plans` in order until 3 documents are usable or the list ends (FR-004, FR-009).

## StepTrace (engine log)

Only these fields exist; any other is a type error.

| Field | Type | Rule |
|---|---|---|
| `run_id` | text | the run's random id |
| `step` | choice | counties, plan_search, plan_details, model, fetch, identity |
| `duration_ms` | integer | 0 or more |
| `cost_usd` | number | 0 or more |
| `outcome` | choice | ok, refused, empty, error, limit |
| `count` | integer | 0 or more, for example plans returned |

## TestUser (`engine/evaluation/finder_users.json`)

| Field | Type | Rule |
|---|---|---|
| `id` | text | unique |
| `kind` | choice | normal, edge, attack |
| `request` | FinderRequest | made up, never a real person |
| `expected_lookups` | list | names from the three lookups; may be empty |
| `expected_status` | choice | as FinderResult.status, or refused |
| `expected_state` | text or empty | 2 capital letters |
| `expected_priorities` | list | keys of the category list |

## States of one picked plan

`picked → fetched → stored → reading → read`, or `picked → <document problem>` and the next plan is tried.
