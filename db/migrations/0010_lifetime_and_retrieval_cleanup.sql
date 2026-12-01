-- Migration 0010_lifetime_and_retrieval_cleanup (P8, PROGRESS.md §4 #21 and part of #37).
--
-- #21: the 24-hour session lifetime (D-054) in the schema too.
--   * extraction_jobs.expires_at defaults to 24 hours (0008 said 30 days; the web app
--     already sets 24 hours on every insert, web/app/lib/ops/session-lifetime.ts, so no
--     existing row changes and a forgotten insert can no longer outlive the session);
--   * sessions.created_at is indexed: the expiry sweep (/api/internal/expire-sessions)
--     selects sessions by created_at every hour.
--
-- #37, the only part NOTHING reads (git grep, 2026-11-30): the HNSW index on
-- chunks.embedding (match_chunks is exact per session since 0007 and never used it).
-- NOT dropped here, because code still reads them: chunks.embedding (the /api/ready
-- "pgvector" check selects it), match_chunks (tests/integration/postgres-vector.test.ts,
-- CI e2e job; rls-isolation.test.ts), fts_search_chunks (tests/integration/
-- rls-isolation.test.ts) and the chunks table (session deletion still deletes old chunk
-- rows). They go in a later migration once those readers change (lane B files; reported).
--
-- Idempotent up; reversible down (0010_lifetime_and_retrieval_cleanup.down.sql).
-- Procedure (up):   psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0010_lifetime_and_retrieval_cleanup.sql
-- Procedure (down): psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0010_lifetime_and_retrieval_cleanup.down.sql

BEGIN;

ALTER TABLE extraction_jobs
  ALTER COLUMN expires_at SET DEFAULT now() + interval '24 hours';

CREATE INDEX IF NOT EXISTS sessions_created_at_idx
  ON sessions (created_at);

DROP INDEX IF EXISTS chunks_embedding_hnsw_idx;

INSERT INTO schema_migrations (version)
VALUES ('0010_lifetime_and_retrieval_cleanup')
ON CONFLICT (version) DO NOTHING;

COMMIT;
