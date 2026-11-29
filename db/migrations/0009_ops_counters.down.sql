-- Reverses migration 0009_ops_counters: drops the counter function and table.
-- Nothing else references them. After this the web app's guard has no counter store:
-- unset OPS_COUNTER_STORE first (production guarded routes then answer 503 "busy" and
-- paid calls are refused, the documented fail-closed state).

BEGIN;

DROP FUNCTION IF EXISTS ops_counter_hit(TEXT, BIGINT, BIGINT, INTEGER);
DROP INDEX IF EXISTS ops_counters_expires_at_idx;
DROP TABLE IF EXISTS ops_counters;

DELETE FROM schema_migrations WHERE version = '0009_ops_counters';

COMMIT;
