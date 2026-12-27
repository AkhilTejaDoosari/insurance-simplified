-- The database on AWS Amplify (D-149): the tables the app uses today, in one file. The older files in
-- db/migrations/ built the Supabase database step by step and stay there until it is switched off.
-- They can't run here (Supabase's auth.users, its owner role), and they also hold what nothing reads
-- any more: document chunks, embeddings and their search functions (D-057, D-059).
--
-- Every deployment applies new files of this folder once, in name order, each in its own transaction.
-- NEVER edit a file that was applied; add a new one. No COMMIT in a file. Rolling the website back does
-- not roll this back.
--
-- Who may read: only the website's server, which AWS lets in as service_role because it signs its
-- requests. No grant and no policy for anon or authenticated: the browser never talks to this database,
-- and nobody has an account. Session access is checked in the app before every read.
--
-- Ids sort by their bytes (collate "C"), so the order of documents doesn't depend on a language.

create table public.sessions (
  id              text collate "C" primary key,
  status          text        not null default 'DRAFT'
    check (status in ('DRAFT', 'PROCESSING', 'READY', 'PARTIAL', 'FAILED', 'DELETING', 'DELETED')),
  context_json    jsonb       not null default '{}',
  capability_hash text        not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  deleted_at      timestamptz,
  owner_user_id   text -- always null: there are no accounts
);
create index sessions_status_idx on public.sessions (status);
create index sessions_created_at_idx on public.sessions (created_at);

-- owner_session has no foreign key, as before: the sweep also finds documents whose session is gone.
create table public.documents (
  id            text collate "C" primary key,
  owner_session text collate "C",
  filename      text        not null,
  sha256        text        not null,
  object_key    text,
  status        text        not null default 'active',
  uploaded_at   timestamptz not null default now()
);
create index documents_owner_session_idx on public.documents (owner_session);
create index documents_uploaded_at_idx on public.documents (uploaded_at);

create table public.pages (
  id          bigint generated always as identity primary key,
  document_id text collate "C" not null references public.documents (id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  text        text    not null,
  text_hash   text    not null,
  unique (document_id, page_number)
);

create table public.comparison_results (
  session_id           text collate "C" primary key references public.sessions (id) on delete cascade,
  status               text        not null default 'READY' check (status in ('READY', 'STALE')),
  document_fingerprint text        not null,
  result_json          jsonb       not null,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  expires_at           timestamptz not null
);
create index comparison_results_expires_at_idx on public.comparison_results (expires_at);

create table public.value_reports (
  session_id  text collate "C" not null references public.sessions (id) on delete cascade,
  fact_key    text        not null check (fact_key ~ '^[A-Za-z0-9][A-Za-z0-9_.:~|-]{0,199}$'),
  shown_state text        not null check (shown_state in ('verified', 'not_covered', 'couldnt_confirm', 'conflicting')),
  created_at  timestamptz not null default now(),
  primary key (session_id, fact_key)
);

-- ---------------------------------------------------------------- jobs (as 0008_extraction_jobs.sql)
create table public.extraction_jobs (
  id               text collate "C" primary key,
  session_id       text collate "C" not null references public.sessions (id) on delete cascade,
  document_id      text collate "C" not null,
  status           text        not null default 'uploaded'
    check (status in ('uploaded', 'parsing', 'extracting', 'verifying', 'completed', 'failed', 'cancelled')),
  cloud_consent    boolean     not null default false,
  attempts         integer     not null default 0 check (attempts >= 0),
  max_attempts     integer     not null default 3 check (max_attempts >= 1),
  lease_owner      text,
  lease_expires_at timestamptz,
  cancel_requested boolean     not null default false,
  result_json      jsonb,
  error_code       text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  expires_at       timestamptz not null default now() + interval '24 hours',
  unique (session_id, document_id)
);
create index extraction_jobs_claim_idx on public.extraction_jobs (status, lease_expires_at, created_at);

-- Claim the oldest claimable job: uploaded, or in progress with an expired lease (its
-- worker died). Jobs that already used every attempt are failed instead.
CREATE FUNCTION public.claim_extraction_job(p_worker TEXT, p_lease_seconds INTEGER)
RETURNS SETOF extraction_jobs
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE extraction_jobs
     SET status = 'failed', error_code = 'too_many_attempts', lease_owner = NULL,
         lease_expires_at = NULL, updated_at = now()
   WHERE status IN ('parsing', 'extracting', 'verifying')
     AND lease_expires_at < now()
     AND attempts >= max_attempts;
  UPDATE extraction_jobs
     SET status = 'cancelled', lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
   WHERE cancel_requested
     AND status IN ('parsing', 'extracting', 'verifying')
     AND lease_expires_at < now();
  RETURN QUERY
  UPDATE extraction_jobs j
     SET status = 'parsing',
         attempts = j.attempts + 1,
         lease_owner = p_worker,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         error_code = NULL,
         updated_at = now()
   WHERE j.id = (
     SELECT id FROM extraction_jobs
      WHERE expires_at > now()
        AND NOT cancel_requested
        AND attempts < max_attempts
        AND (status = 'uploaded'
             OR (status IN ('parsing', 'extracting', 'verifying') AND lease_expires_at < now()))
      ORDER BY created_at, id
      FOR UPDATE SKIP LOCKED
      LIMIT 1)
  RETURNING j.*;
END;
$$;

-- Heartbeat with the stage reached: only the lease holder of a running job may report;
-- the lease is extended. Returns the job (the caller reads cancel_requested), or nothing
-- when the lease was lost (another worker took over, or the job ended).
CREATE FUNCTION public.progress_extraction_job(
  p_id TEXT, p_worker TEXT, p_status TEXT, p_lease_seconds INTEGER)
RETURNS SETOF extraction_jobs
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF p_status NOT IN ('parsing', 'extracting', 'verifying') THEN
    RAISE EXCEPTION 'progress_extraction_job: % is not a running state', p_status;
  END IF;
  RETURN QUERY
  UPDATE extraction_jobs
     SET status = p_status,
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         updated_at = now()
   WHERE id = p_id AND lease_owner = p_worker
     AND status IN ('parsing', 'extracting', 'verifying')
  RETURNING *;
END;
$$;

-- End a job: completed (with its result), failed (with a short code) or cancelled. Only
-- the lease holder of a running job; a second call changes nothing (idempotent).
CREATE FUNCTION public.finish_extraction_job(
  p_id TEXT, p_worker TEXT, p_status TEXT, p_result JSONB, p_error TEXT)
RETURNS SETOF extraction_jobs
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF p_status NOT IN ('completed', 'failed', 'cancelled') THEN
    RAISE EXCEPTION 'finish_extraction_job: % is not a final state', p_status;
  END IF;
  RETURN QUERY
  UPDATE extraction_jobs
     SET status = p_status,
         result_json = CASE WHEN p_status = 'completed' THEN p_result ELSE NULL END,
         error_code = CASE WHEN p_status = 'failed' THEN left(p_error, 64) ELSE NULL END,
         lease_owner = NULL,
         lease_expires_at = NULL,
         updated_at = now()
   WHERE id = p_id AND lease_owner = p_worker
     AND status IN ('parsing', 'extracting', 'verifying')
  RETURNING *;
END;
$$;

-- Cancel a session's jobs: waiting ones end at once, running ones when their worker next
-- reports (or when its lease expires). Finished jobs are untouched. Idempotent.
CREATE FUNCTION public.cancel_extraction_jobs(p_session TEXT)
RETURNS SETOF extraction_jobs
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE extraction_jobs
     SET status = 'cancelled', cancel_requested = true, updated_at = now()
   WHERE session_id = p_session AND status = 'uploaded';
  UPDATE extraction_jobs
     SET cancel_requested = true, updated_at = now()
   WHERE session_id = p_session AND status IN ('parsing', 'extracting', 'verifying');
  RETURN QUERY SELECT * FROM extraction_jobs WHERE session_id = p_session ORDER BY created_at, id;
END;
$$;

-- Retry a session's failed or cancelled jobs from the start. Completed and running jobs
-- are untouched. Idempotent.
CREATE FUNCTION public.retry_extraction_jobs(p_session TEXT)
RETURNS SETOF extraction_jobs
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  UPDATE extraction_jobs
     SET status = 'uploaded', attempts = 0, cancel_requested = false, result_json = NULL,
         error_code = NULL, lease_owner = NULL, lease_expires_at = NULL, updated_at = now()
   WHERE session_id = p_session AND status IN ('failed', 'cancelled');
  RETURN QUERY SELECT * FROM extraction_jobs WHERE session_id = p_session ORDER BY created_at, id;
END;
$$;

-- ---------------------------------------------------- counters (as 0009_ops_counters.sql)
create table public.ops_counters (
  key        text collate "C" primary key check (char_length(key) <= 200),
  value      bigint      not null default 0 check (value >= 0),
  expires_at timestamptz not null
);
create index ops_counters_expires_at_idx on public.ops_counters (expires_at);

-- Add p_amount to p_key only if the result stays <= p_limit; atomic under concurrency
-- (row lock). An expired row restarts at 0. Returns whether it was added and the value.
CREATE FUNCTION public.ops_counter_hit(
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

-- ---------------------------------------------------------------- access: the server only
alter table public.sessions           enable row level security;
alter table public.documents          enable row level security;
alter table public.pages              enable row level security;
alter table public.comparison_results enable row level security;
alter table public.value_reports      enable row level security;
alter table public.extraction_jobs    enable row level security;
alter table public.ops_counters       enable row level security;

revoke all on public.sessions, public.documents, public.pages, public.comparison_results, public.value_reports,
  public.extraction_jobs, public.ops_counters from public, anon, authenticated;
grant select, insert, update, delete on public.sessions, public.documents, public.pages, public.comparison_results,
  public.value_reports, public.extraction_jobs, public.ops_counters to service_role;

revoke all on function public.claim_extraction_job(text, integer), public.progress_extraction_job(text, text, text, integer),
  public.finish_extraction_job(text, text, text, jsonb, text), public.cancel_extraction_jobs(text),
  public.retry_extraction_jobs(text), public.ops_counter_hit(text, bigint, bigint, integer)
  from public, anon, authenticated;
grant execute on function public.claim_extraction_job(text, integer), public.progress_extraction_job(text, text, text, integer),
  public.finish_extraction_job(text, text, text, jsonb, text), public.cancel_extraction_jobs(text),
  public.retry_extraction_jobs(text), public.ops_counter_hit(text, bigint, bigint, integer)
  to service_role;
