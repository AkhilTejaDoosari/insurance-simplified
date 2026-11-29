-- PROPOSAL (P8, lane D) - NOT a migration. Needs the owner's approval; if approved,
-- the lead copies it to db/migrations/0009_ops_counters.sql (+ a .down.sql) under the
-- migration lock. Nothing reads this file at runtime.
--
-- Durable counters for the web app's rate limits and daily spend cap
-- (web/app/lib/ops/counter-store.ts, docs/operations.md §4). Production state may not
-- live in process memory or /tmp, and Vercel functions share no memory, so the counters
-- live in the existing Supabase Postgres: no new service, no new dependency.
--
-- Keys are opaque: "rl:<bucket>:ip|sess:<sha256 prefix>:<window>" and
-- "spend:day:<YYYY-MM-DD>". No raw IP, capability, session id, filename or document
-- content is ever stored. Values are integers (requests, or micro-USD for spend).
--
-- After applying, set OPS_COUNTER_STORE=postgrest on the web service.
-- Validated 2026-11-29 on a throwaway local Supabase stack only (see docs/operations.md).

BEGIN;

CREATE TABLE IF NOT EXISTS ops_counters (
  key        TEXT        PRIMARY KEY CHECK (char_length(key) <= 200),
  value      BIGINT      NOT NULL DEFAULT 0 CHECK (value >= 0),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS ops_counters_expires_at_idx ON ops_counters (expires_at);

-- Server only (service key). No policies: anon/authenticated cannot read or write.
ALTER TABLE ops_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ops_counters FROM anon, authenticated;

-- Add p_amount to p_key only if the result stays <= p_limit; atomic under concurrency
-- (row lock). An expired row restarts at 0. Returns whether it was added and the value.
CREATE OR REPLACE FUNCTION ops_counter_hit(
  p_key TEXT, p_amount BIGINT, p_limit BIGINT, p_ttl_seconds INTEGER
)
RETURNS TABLE (allowed BOOLEAN, current_value BIGINT)
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v BIGINT;
BEGIN
  IF p_amount < 0 OR p_limit < 0 OR p_ttl_seconds < 1 THEN
    RAISE EXCEPTION 'ops_counter_hit: invalid arguments';
  END IF;

  INSERT INTO ops_counters (key, value, expires_at)
  VALUES (p_key, 0, now() + make_interval(secs => p_ttl_seconds))
  ON CONFLICT (key) DO NOTHING;

  SELECT c.value INTO v FROM ops_counters c WHERE c.key = p_key FOR UPDATE;

  IF (SELECT c.expires_at FROM ops_counters c WHERE c.key = p_key) <= now() THEN
    UPDATE ops_counters
       SET value = 0, expires_at = now() + make_interval(secs => p_ttl_seconds)
     WHERE key = p_key;
    v := 0;
  END IF;

  IF v + p_amount > p_limit THEN
    RETURN QUERY SELECT false, v;
    RETURN;
  END IF;

  UPDATE ops_counters SET value = value + p_amount WHERE key = p_key;

  -- opportunistic cleanup of long-expired windows (bounded, cheap)
  DELETE FROM ops_counters
   WHERE key IN (SELECT key FROM ops_counters WHERE expires_at < now() - interval '1 day' LIMIT 100);

  RETURN QUERY SELECT true, v + p_amount;
END;
$$;

REVOKE ALL ON FUNCTION ops_counter_hit(TEXT, BIGINT, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION ops_counter_hit(TEXT, BIGINT, BIGINT, INTEGER) TO service_role;

COMMIT;

-- Down (if applied): DROP FUNCTION IF EXISTS ops_counter_hit(TEXT, BIGINT, BIGINT, INTEGER);
--                    DROP TABLE IF EXISTS ops_counters;
