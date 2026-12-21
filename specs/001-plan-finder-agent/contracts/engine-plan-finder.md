# Contract: engine endpoints

Both need the service token (`require_service_token`), like every engine route. After the change run
`uv run python scripts/export_openapi.py`, then `npm run contract:types` in `web/`.

## `POST /v1/plan-finder/runs`

Body: `FinderRequest`. Answer 200: `FinderResult` ([data-model.md](../data-model.md)).

| Status | Code | When |
|---|---|---|
| 422 | `BAD_FINDER_INPUT` | a rule in FinderRequest is broken; names the field, never its value |
| 503 | `FINDER_BUDGET` | spend cap missing, unreadable or used up; no paid call made |
| 503 | `FINDER_UNCONFIGURED` | no Marketplace key, Bedrock model or price set |
| 502 | `MARKETPLACE_UNAVAILABLE` | HealthCare.gov failed or limited us; retryable |
| 504 | `FINDER_TIMEOUT` | 45 s passed; retryable |

## `POST /v1/plan-finder/documents`

Body: `{ "plan_id": PlanCandidate.plan_id, "year": integer }`. There is no address field, and an unknown field is refused.
Answer 200: the PDF (`application/pdf`).

| Status | Code | When |
|---|---|---|
| 404 | `SBC_UNAVAILABLE` | no link, or the insurer did not answer with 200 |
| 422 | `SBC_REFUSED` | the link failed an address rule |
| 415 / 413 / 504 | `SBC_NOT_PDF` / `SBC_TOO_LARGE` / `SBC_TIMEOUT` | as named |
| 409 | `SBC_WRONG_PLAN` / `SBC_WRONG_YEAR` | the document's printed plan name or year does not match |

No error body or log line contains an address, ZIP code, age, county, needs text or key.
