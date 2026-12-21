# Data Model: AWS Launch

No database table changes. Migration `0011_value_reports`, already in the repository, is applied to the hosted database.

## StoredObject (S3)

| Field | Type | Rule |
|---|---|---|
| `key` | text | `sessions/<session>/documents/<document>/<sha256>.pdf` built by `sessionObjectKeyFor`, or `samples/v1/...` |
| `type` | choice | `application/pdf`; `application/json` only for the sample template |
| `size` | number | 1 byte to 20 MiB |
| `age` | time | under `sessions/`: deleted at close or by the sweep after 24 hours |

States: `reserved` (row written, address signed) → `stored` → `deleted`. An object without a live session is an orphan and the
sweep removes it.

## Setting `OBJECT_STORE_PROVIDER`

`s3` or `supabase`; unset keeps today's behaviour. `s3` also needs `S3_BUCKET`, `AWS_REGION`, `AWS_ROLE_ARN`. If one is
missing, uploads answer 503; there is no silent change to another store.

## MetricLine (engine log)

| Field | Type | Rule |
|---|---|---|
| `metric` | choice | request, document, agent_run, marketplace_refused |
| `route` | choice | a route template, never a filled-in path |
| `status` | integer | 100–599 |
| `duration_ms`, `cost_usd`, `count` | number | 0 or more |

No other field. Ids, names, text and addresses are not in it.

## Release

| Field | Type | Rule |
|---|---|---|
| `commit` | text | 12 characters; the image tag, never reused |
| `image_digest` | text | what the server really runs; must equal the scanned image |
| `state` | choice | published, live, rolled_back; `live` only after the owner approved it |
