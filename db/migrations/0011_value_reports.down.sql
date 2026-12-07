-- Reverses migration 0011_value_reports. Session rows are unaffected.
BEGIN;
DROP TABLE IF EXISTS value_reports;
DELETE FROM schema_migrations WHERE version = '0011_value_reports';
COMMIT;
