-- Migration 0011_value_reports (sprint item 8, owner-approved 2026-12-07): "Report a wrong
-- value", one row per fact a user marked wrong in their own session. Counts only: the row
-- names the fact (document id + benefit key, both the app's own identifiers) and the state
-- the user saw; never printed words, a value, free text, a filename or capability material.
--
-- Session-scoped: the row references sessions(id) ON DELETE CASCADE, and the verified
-- session deletion (web/app/lib/ops/session-deletion.ts, step "derived") deletes it
-- explicitly, because closing a session soft-deletes the sessions row. Reporting the same
-- fact twice keeps one row (primary key).
--
-- Idempotent up; reversible down (0011_value_reports.down.sql).
-- Procedure (up):   psql "$SUPABASE_DB_URL" -f db/migrations/0011_value_reports.sql
-- Procedure (down): psql "$SUPABASE_DB_URL" -f db/migrations/0011_value_reports.down.sql

BEGIN;

CREATE TABLE IF NOT EXISTS value_reports (
  session_id  TEXT        NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  fact_key    TEXT        NOT NULL
    CONSTRAINT value_reports_fact_key_check CHECK (fact_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:~|-]{0,199}$'),
  shown_state TEXT        NOT NULL
    CONSTRAINT value_reports_shown_state_check
    CHECK (shown_state IN ('verified', 'not_covered', 'couldnt_confirm', 'conflicting')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, fact_key)
);

-- Server only (service key, after session-capability authorization). No policies.
ALTER TABLE value_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON value_reports FROM anon, authenticated;

INSERT INTO schema_migrations (version)
VALUES ('0011_value_reports')
ON CONFLICT (version) DO NOTHING;

COMMIT;
