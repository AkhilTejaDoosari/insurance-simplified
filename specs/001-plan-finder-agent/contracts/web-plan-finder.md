# Contract: web endpoint

## `POST /api/plan-finder`

JSON body: `age`, `zip`, `needs`, `aiConsent`, and `countyFips` when answering the county question. Never in the address.

Order of work: check input → rate limit and daily run limit → can the visitor and the site afford the run and 2 documents →
reserve the run → engine run → fetch the 3 best plans' documents **at the same time**, then the next plans for any that failed
→ create the session → store them → queue the existing reads, which count and reserve each document as uploads do today.
The whole request stops after 120 s (`maxDuration`) with what it has. Target: 30 s (SC-005).

| Answer | Body |
|---|---|
| 202 | `sessionId`, `year`, `plans` (PickedPlan list), `priorities`, `unmatchedNeeds`, `jobs` (same shape as `/api/extract`); session cookie set |
| 200 | `status` = `choose_county` with `counties`, or `not_served`, `no_plans`, `unknown_zip`, `no_documents` with the plan names |
| 400 | `VALIDATION_ERROR` naming the field; for age 65 or over, `MEDICARE_AGE` with the Medicare message. No lookup is made |
| 429 | `RATE_LIMITED`: 5 runs a day, or 5 AI-read documents a day |
| 503 | `DEPENDENCY_UNAVAILABLE`, retryable: budget, counter store, engine or HealthCare.gov |

After a 202 the browser uses the existing `GET /api/jobs/[sessionId]` and `GET /api/results/[sessionId]`.
`context_json` of the session stays empty.
