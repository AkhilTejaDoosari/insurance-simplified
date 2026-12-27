# Data Model: AWS Launch

The tables move to the AWS database (D-149): `web/migrations/`, the same tables and columns as before without `chunks`. No data is copied.
Database setting: `DATABASE_PROVIDER` = `amplify`; unset = Supabase; there is no silent change to the other one.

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

`s3` or `supabase`; unset keeps today's behaviour. `s3` also needs `S3_BUCKET`, `AWS_REGION`. If one is
missing, uploads answer 503; there is no silent change to another store.

## EngineState (what the web app knows about the server)

| State | Means | The visitor sees |
|---|---|---|
| `asleep` | AWS says stopped | "The reader is starting. This takes about 2 minutes." after they ask for something that needs it |
| `waking` | start asked for, `/ready` not answering yet | the same line |
| `awake` | `/ready` answers | nothing |
| `unavailable` | start refused (budget stop, daily limit) or no answer after 10 minutes | "The reading service is unavailable right now. Please try again later." |

Read from AWS and the engine each time, never kept in memory. Wakes per UTC day are counted in the existing `ops_counters` table.

## AI spending counters

| Counter | Where | Limit |
|---|---|---|
| `spend:day:<UTC day>` (exists) | web, `ops_counters` | `OPS_DAILY_SPEND_CAP_USD` = 2 |
| `spend:month:<UTC month>` (new) | web, `ops_counters` | `OPS_MONTHLY_SPEND_CAP_USD` = 15 |
| day and month ledger | engine, disk volume | `ENGINE_SPEND_CAP_USD` = 2, `ENGINE_MONTHLY_SPEND_CAP_USD` = 15 |

A paid call must fit in the document, the day and the month. A missing or unreadable cap, or a daily cap above the monthly one,
means no paid call. The day is reserved before the month, so a day that is full cannot eat the month.

## MetricLine (engine log)

| Field | Type | Rule |
|---|---|---|
| `metric` | choice | request, document |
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
