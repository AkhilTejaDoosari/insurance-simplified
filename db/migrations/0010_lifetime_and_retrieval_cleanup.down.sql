-- Reverses migration 0010_lifetime_and_retrieval_cleanup: the 0008 job default (30 days),
-- no sessions.created_at index, and the 0001 HNSW index on chunks.embedding back. No row
-- is changed.

BEGIN;

ALTER TABLE extraction_jobs
  ALTER COLUMN expires_at SET DEFAULT now() + interval '30 days';

DROP INDEX IF EXISTS sessions_created_at_idx;

CREATE INDEX IF NOT EXISTS chunks_embedding_hnsw_idx
  ON chunks USING hnsw (embedding vector_cosine_ops);

DELETE FROM schema_migrations WHERE version = '0010_lifetime_and_retrieval_cleanup';

COMMIT;
