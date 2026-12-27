# Database

## The AWS database: `web/migrations/` (D-149)

Each deployment of the website to AWS Amplify applies the new files of `web/migrations/`, in name order, each in one
transaction. AWS fixes the folder's place (next to `amplify.jsonc`). Keep only `.sql` files in it.

- Name: `<UTC time as YYYYMMDDHHMMSS>_<what>.sql`. Never edit, rename or delete a file that was applied. No `COMMIT` in it.
- A migration still needs the owner's explicit yes, asked for by name before the release that carries it.
- Rolling the website back does not roll the tables back, so a change must also work with the version before it.
- Every new table: row level security on, nothing for `anon` and `authenticated`, explicit grants to `service_role`.
- Try it first: `scripts/local-amplify-database.sh`, then `npx vitest run tests/ops/amplify-database.db.test.ts` in `web/`.

## The old Supabase database: `db/migrations/`

Used by the old site, local work and CI until Supabase is switched off. No new files, except `0011` if the old site needs it.

Supabase Postgres backing for the durable session store (`app/lib/rag/persist-session.ts`,
`app/lib/session-db.ts`, `app/lib/ops/session-deletion.ts`). Since 2026-11-29 upload writes
no chunk rows and no vectors (the V2 chat does no retrieval, D-057). Migration 0010 dropped
the HNSW index (nothing read it); the `chunks` table, its `embedding` column,
`match_chunks` and `fts_search_chunks` stay until their last readers change (the
`/api/ready` pgvector check, `tests/integration/postgres-vector.test.ts` and
`rls-isolation.test.ts`), and session deletion still removes old chunk rows.

## Env contract

| Variable               | Required for | Notes                                                        |
| ---------------------- | ------------ | ------------------------------------------------------------ |
| `SUPABASE_URL`         | DB access    | Project URL, e.g. `https://xyzcompany.supabase.co`.          |
| `SUPABASE_SECRET_KEY`  | DB access    | **Secret key, server-side only.** Never `NEXT_PUBLIC_`, never committed, never logged. Legacy fallback `SUPABASE_SERVICE_KEY` is also accepted. |
| `SUPABASE_DB_URL`      | Migrations   | Direct Postgres connection string for `psql` (migration only). |

Rules:

- Adapters resolve credentials **lazily at call time**; importing them never
  throws when credentials are absent.
- Without `SUPABASE_URL` / `SUPABASE_SECRET_KEY`, persistence methods throw
  `PostgresUnconfiguredError`, integration tests **SKIP** (never fake-green),
  and the eval FTS leg prints `SKIP` (never fake zeros).
- No `RLS` bypass claims: row-level security is enforced by
  `migrations/0003_rls.sql` (defense-in-depth on `auth.uid()`; proven by
  `tests/integration/rls-isolation.test.ts`). The `SECRET_KEY` stays a
  full-access server secret — do not expose it to the browser.

## Migration procedure

```sh
# 1. Enable pgvector first: Supabase dashboard > Database > Extensions > vector.
# 2. Apply in order (each idempotent — safe to re-run):
psql "$SUPABASE_DB_URL" -f db/migrations/0001_init.sql
psql "$SUPABASE_DB_URL" -f db/migrations/0002_object_key.sql
psql "$SUPABASE_DB_URL" -f db/migrations/0003_rls.sql
psql "$SUPABASE_DB_URL" -f db/migrations/0004_sessions.sql
psql "$SUPABASE_DB_URL" -f db/migrations/0005_comparison_results.sql
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0006_schema_migrations_lock.sql
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0007_exact_session_match.sql
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0008_extraction_jobs.sql
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0009_ops_counters.sql
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0010_lifetime_and_retrieval_cleanup.sql
# 3. Verify:
psql "$SUPABASE_DB_URL" -c "SELECT version FROM schema_migrations;"
#    expect ten rows: 0001_init, 0002_object_key, 0003_rls, 0004_sessions, 0005_comparison_results, 0006_schema_migrations_lock, 0007_exact_session_match, 0008_extraction_jobs, 0009_ops_counters, 0010_lifetime_and_retrieval_cleanup
```

`db/schema.sql` is the canonical readable reference; `db/migrations/*.sql`
are what operators run in order. Keep them in sync (same tables/indexes/functions/policies).

## Backup note

Point-in-time recovery (PITR) and scheduled backups live in the Supabase
dashboard per project — see the Supabase docs for the project's plan. The
canonical restore unit here is the `documents` row plus its `pages` (and any old
`chunks`, via `ON DELETE CASCADE`). Nothing is embedded, so a restore needs no
re-embedding.

## Layout

- `schema.sql` — canonical schema (tables `documents`/`pages`/`chunks`/`sessions`,
  `match_chunks` + `fts_search_chunks` RPC helpers).
- `migrations/0001_init.sql` — idempotent base (pgvector guard + same
  DDL + `schema_migrations` bookkeeping).
- `migrations/0002_object_key.sql` — additive `documents.object_key` pointer.
- `migrations/0003_rls.sql` — additive `documents.owner_user_id` + RLS
  policies/grants (defense-in-depth; app seam scoping unchanged).
- `migrations/0004_sessions.sql` — additive sessions table + RLS policies
  (request-scoped persistence; idempotent DDL).
- `migrations/0005_comparison_results.sql` — additive comparison_results
  table (validated result payload + document fingerprint; server-only, no
  authenticated grants; `.down.sql` reverses it).
- `migrations/0006_schema_migrations_lock.sql` — hardens `schema_migrations`:
  RLS enabled with a service-role-only SELECT policy, and
  `TRUNCATE/REFERENCES/TRIGGER` revoked from `anon`/`authenticated` on all
  public tables (`.down.sql` reverses it; drops the recorded ledger row).
- `migrations/0007_exact_session_match.sql` — replaces the `match_chunks`
  body (same signature, grants, SECURITY INVOKER): exact per-session cosine
  search (session-scoped MATERIALIZED CTE, so the HNSW index can never drop a
  session's own top-k) and a mandatory `filter_session` (NULL/blank raises).
  Evidence: `evals/runs/m5-filt1/` (FILT-1). `.down.sql` restores the 0001
  body.
- `migrations/0008_extraction_jobs.sql` — WP5 background jobs: one row per
  (session, document) with the lifecycle uploaded → parsing → extracting →
  verifying → completed / failed / cancelled, a leased claim
  (`claim_extraction_job`, `FOR UPDATE SKIP LOCKED`; an expired lease makes the
  job claimable again until `max_attempts`), heartbeat, finish, idempotent
  cancel and retry. Server-only (service role); `.down.sql` reverses it.
  `expires_at` defaulted to 30 days; the web app sets it to 24 hours on every
  insert (the session lifetime, `web/app/lib/ops/session-lifetime.ts`), and 0010
  makes 24 hours the default too.
- `migrations/0009_ops_counters.sql` — durable counters for the web app's rate
  limits and daily spend cap: `ops_counters` (opaque keys, integer values,
  `expires_at`) and `ops_counter_hit` (atomic add-within-limit under a row lock).
  Server-only (service role; RLS on, no policies); `.down.sql` reverses it.
  Then set `OPS_COUNTER_STORE=postgrest` on the web service.
- `migrations/0010_lifetime_and_retrieval_cleanup.sql` — `extraction_jobs.expires_at`
  defaults to 24 hours; index `sessions.created_at` (the hourly expiry sweep); drops
  the HNSW index on `chunks.embedding` (no reader). `.down.sql` restores all three. Evidence: `web/tests/ops/migration-0010.db.test.ts` (local stack).
