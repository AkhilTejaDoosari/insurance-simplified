# Operations — security, privacy, deployment, reliability, observability

Status: Authoritative · Consolidated 2026-11-15 from `SECURITY`, `DEPLOYMENT`,
`RELIABILITY` and `OBSERVABILITY` (all in git history `79be9a5:docs/archive/superseded/`; the
SQL-level grant audit of 2026-10-22 is preserved verbatim in
`SECURITY.md` §6.1 there and summarized in `decisions.md` D-026).

## 1. Security

**Trust boundaries.** Untrusted: browser input, uploaded PDFs, filenames, user
questions, model output. Trusted: the server-side application. Managed
dependencies: Supabase (Postgres, Storage) and generation providers. There is no
embedding provider: upload stopped embedding on 2026-11-29 (the V2 chat does no
retrieval, D-057).

| ID | Rule |
| --- | --- |
| SEC-1 | **Anonymous session capability.** No sign-up in V1 (D-015). Each session has a public id plus a high-entropy capability (accepted from a cookie, `Authorization: Bearer` or `x-session-capability`; preferred transport is a Secure, HttpOnly, SameSite cookie); only a hash is stored where practical. Every protected operation verifies the capability before touching session data. A session id alone is never authorization. |
| SEC-2 | **Object-level authorization.** Session, document, page, chunk, evidence, chat and export resources are proven to belong to the authorized session. Never trust a browser-supplied document id, object key, page number or filename. Unauthorized ≡ unknown (no existence leak). |
| SEC-3 | **Scope before retrieval.** authorize → scope → retrieve → send allowed evidence to the model. Never retrieve globally and filter answers afterwards. |
| SEC-4 | **RLS is defense in depth only.** The server uses a privileged key, so application-level scope is mandatory; never claim RLS alone protects anonymous sessions. |
| SEC-5 | **Private storage.** Private bucket, generated object keys, no public URLs; signed upload authorization (target) constrained by key, session, expiry and intent. The browser never receives a service/secret key. |
| SEC-6 | **Upload validation.** PDF only: content type, signature/parseability, size and page limits; extension is a weak hint; reject disguised, unprocessable encrypted/corrupt files and path-like names. |
| SEC-7 | **Prompt injection.** Document text is data. Prompts separate system rules, user question and document evidence with an unforgeable delimiter; document text can never change authorization, request secrets, widen scope, choose tools or alter invariants. |
| SEC-8 | **Model output is untrusted.** Schema-validated before becoming state; no authority over authorization, keys, SQL, lifecycle, eligibility, numbers, citations or requirements. |
| SEC-9 | **No arbitrary server-side URL fetch** (no SSRF surface) unless a future approved requirement adds controls. |
| SEC-10 | **Secrets.** `.env.local` locally (git-ignored); runtime secret configuration in production. Never commit, bake into images, expose via `NEXT_PUBLIC_*`, print, or return in errors. |
| SEC-11 | **Minimization.** Only context that changes the result; no name, phone or email. |
| SEC-12 | **Citations shown only after verification** of session, document, page and quote. |

New session-owned data must answer, before merge: How is it authorized? Can
session A name session B's identifier? Is scope applied before retrieval? Can
it leak through logs? How is it deleted?

**Threats → controls:** guessed ids → capability + object scope; cross-session
retrieval → filter before retrieval; PDF injection → untrusted-evidence framing;
secret in browser → server-only config; malicious upload → validation +
generated keys; public PDF → private bucket; fabricated citation → deterministic
verification; fabricated coverage → evidence states and refusal; sensitive logs
→ content-minimized logging; partial deletion claimed as success → DELETING
state with retry.

## 2. Privacy, retention and deletion

- Never log PDF text, page text, evidence quotes, full questions, prompts,
  model responses, visa/status or other context values, filenames, keys, DB
  URLs or signed URLs. Log lengths, counts, hashes and opaque session refs.
- Deletion covers PDFs, pages, chunks, vectors, evidence metadata and persisted
  results. Order: mark DELETING → derived rows/vectors → storage objects →
  remaining metadata → DELETED. Any failure leaves DELETING with a retryable
  error and the identifiers needed to finish.
- **Lifetime: 24 hours** for everything a session holds (owner, 2026-11-29;
  `docs/v2/scope.md` "Data"). One constant, `web/app/lib/ops/session-lifetime.ts`:
  capability cookie `maxAge`, the capability check, `loadSession`, the export check,
  `comparison_results.expires_at` and `extraction_jobs.expires_at` (set by the web on
  insert; the 0008 column default of 30 days is not used).
- Accepted limitations: provider backups and storage soft-delete windows keep
  deleted rows and objects for their own periods (not proven, see below) — no claim
  of immediate physical erasure; legacy tmp-fallback `*.result.json` files are not
  wiped at close.
- Third-party document handling: real PDFs that were authorized only for local
  processing must not be sent to an external LLM, telemetry, storage or
  database without separate owner approval.

**Deletion: code status (P8 / P8b, 2026-11-29; nothing deployed).**
`web/app/lib/ops/session-deletion.ts` `deleteSessionData(sessionId)` implements the
order above from durable state alone: `sessions.status = DELETING` → chunks (with
their vectors; upload writes neither since 2026-11-29, older sessions may still hold
them), pages, `extraction_jobs` (engine facts and printed words),
`comparison_results` (row and local cache file) → the PDF objects, keys read from the
`documents` rows → the `documents` rows and the session's `context_json` → `DELETED`
with `deleted_at`. Each step is idempotent; a failure returns `{ ok: false, step,
retryable: true }` and leaves DELETING; calling it again finishes. Evidence:
`web/tests/ops/session-deletion.test.ts` (order, every failure step, retry, other
session untouched, logs without ids) and `web/tests/ops/session-deletion.db.test.ts`
(local Supabase: Postgres + PostgREST + Storage; skips without a local stack; CI e2e
job). Not exercised: hosted Supabase (backups, storage soft-delete windows).

- **Closing a session** (`DELETE /api/upload`) runs `deleteSessionData` and then drops
  this instance's cache. It works on a cold instance (keys from the `documents` rows);
  a failure answers 503 retryable and leaves DELETING (unreadable); calling it again
  finishes; an already deleted session answers 200 again. Its owner may close it even
  after 24 hours. Evidence: `web/tests/ops/upload-delete-route.test.ts` (fakes) and
  `upload-delete-route.db.test.ts` (local stack, CI e2e job).
- **A failed upload** (`POST /api/upload`: parsing, the documents row, the PDF object,
  pages or a later document fails) runs `deleteSessionData` before answering its
  error, so it leaves no PDF object, no document/page/chunk/job/comparison row and no
  context answers (the session row stays DELETED with `context_json` cleared). Each
  `documents` row is written **before** its PDF object (the key derives from session,
  document id and sha256, so the row can name it first): every stored object is named by
  a durable row, so a request that dies between the two writes leaves a session the sweep
  deletes after 24 hours, object included. A row whose object was never written is
  harmless (deleting a missing key is a no-op) and never served (the capability is issued
  only on success). If the cleanup itself fails, the session stays DELETING (unreadable)
  and the sweep retries it after 15 minutes. Evidence: `web/tests/ops/upload-failure-cleanup.test.ts`
  (fakes: each failure step, a retry, cleanup failure, the crash window) and
  `upload-failure-cleanup.db.test.ts` (local stack, CI e2e job).
- **Read-side refusal.** A session 24 hours old or more (or with an unparseable or
  far-future `created_at`) is refused before any sweep runs: the capability check
  answers 401 and `loadSession` returns nothing, so the promise holds when the sweep
  is late or missed. DELETING and DELETED sessions are never served either.
- **The sweep.** `GET|POST /api/internal/expire-sessions`
  (`web/app/lib/ops/session-expiry.ts`) runs `deleteSessionData` on: sessions left
  DELETING and untouched for 15 minutes (any age, retried first; a deletion still in flight is not raced), sessions created 24 hours ago or more that are not
  DELETED, and sessions owning `documents` rows uploaded 24 hours ago or more (catches
  rows left by an upload whose cleanup only marked the session). At most 25 sessions
  per run; idempotent, so overlapping or repeated runs are harmless; a failure stays
  DELETING for the next run and makes the run answer 503. Auth: `Authorization:
  Bearer <CRON_SECRET>`, compared in constant time; `CRON_SECRET` unset → 503, never
  open. Evidence: `web/tests/ops/session-expiry.test.ts` (fakes) and
  `session-expiry.db.test.ts` (local stack, CI e2e job).
- **The schedule (owner, 2026-11-29: stay on Vercel Hobby).** Hobby allows daily crons
  only (an hourly expression fails the deploy), so `web/vercel.json` has no cron and the
  sweep runs from GitHub Actions: `.github/workflows/expire-sessions.yml`, hourly at
  minute 17 UTC (`17 * * * *`) plus a manual `workflow_dispatch`. One job, no checkout,
  `permissions: {}`, no third-party action: plain `curl` POSTs to
  `$APP_BASE_URL/api/internal/expire-sessions` (https only, 10 s connect / 60 s total
  timeout, `--fail-with-body`), the `Authorization` header passed on stdin so the secret
  is never on a command line or in the log; the answer (counts only) is printed. A
  non-2xx answer (including 503 when a deletion failed and stays DELETING) fails the run;
  the next run retries. Configuration, in the repository's Actions settings: secret
  `CRON_SECRET` (the same value as the web app's `CRON_SECRET`) and variable
  `APP_BASE_URL` (the deployed https origin). Either one missing → the job ends green with
  a "skipped" notice (today: nothing configured, nothing deployed). GitHub scheduling is
  best effort: runs start only from the default branch, can start late (minutes, longer
  at busy times) or be dropped, and a public repository's schedules are disabled after
  60 days without activity. Reads are refused at 24 hours whatever the sweep does, so a
  late or missed run delays only the physical deletion (normally ≤ about 25 hours after
  upload; at most 25 sessions per run). Evidence: `web/tests/ops/expire-sessions-workflow.test.ts`
  (the workflow text, and its shell step against a fake `curl`: skip, https only, the
  route, the secret on stdin only, failure on a non-2xx answer). Not proven: a run
  against a deployed app.

Not proven, owner/lead action:
- Hosted Supabase behaviour: point-in-time backups and storage soft-delete windows
  keep deleted data for the plan's own period; nothing here shortens them.
- The sweep has never run on a deployed project (nothing deployed); the GitHub Actions
  schedule has never run with `CRON_SECRET` and `APP_BASE_URL` configured.
- Closed (lane B, 2026-11-29; not deployed): a failed upload now deletes what it stored
  (see "A failed upload" above); before, it only marked the session DELETED and a PDF
  object stored before its `documents` row was named by no row. A request that dies
  mid-upload still waits for the sweep (up to 24 hours, plus the cron lag); nothing
  can delete it earlier without a record outside the request.
- Documents rows without `owner_session` (pre-session rows) are not session data and
  are not swept.

## 3. Configuration

Server variables (names only; values never in git): `APP_ENV`, `SUPABASE_URL`,
`SUPABASE_SECRET_KEY`, `SUPABASE_STORAGE_BUCKET`, `LLM_BASE_URL`,
`LLM_API_KEY`, `LLM_MODEL`, `LOG_LEVEL`. No `EMBEDDING_*` variables: upload makes no
embedding call and stores no chunk or vector (owner, 2026-11-29); the app ignores them
when set. Only values the
browser truly needs may be `NEXT_PUBLIC_*`. Migration credentials are
operator-only. Abuse and spend controls (§4): `OPS_COUNTER_STORE`,
`OPS_COUNTER_KEY_SALT`, `OPS_DAILY_SPEND_CAP_USD`, `OPS_COST_LLM_CALL_USD`,
`OPS_COST_ENGINE_DOCUMENT_USD`,
`OPS_RATE_WINDOW_SECONDS`, `OPS_RATE_<UPLOAD|EXTRACT|CHAT>_PER_IP`,
`OPS_RATE_<UPLOAD|EXTRACT|CHAT>_PER_SESSION`. Expiry sweep (§2): `CRON_SECRET` (secret;
unset = the sweep refuses to run). Without LLM credentials the app runs the deterministic engine
(`engine: "fallback"`); see `README.md`.

Coding-tool credentials (Claude, OpenCode, …) are never runtime configuration.

## 4. Deployment (Google Cloud Run)

- **Image:** clean-checkout Docker build; excludes `.env*`, `.git`, agent
  caches and host-only files; starts the production Next.js server on the
  configured port. Dockerfile, compose port mapping/health probe and `npm start`
  all use port 3333 (M4 task 1; `tests/contract/container-port.test.ts`).
- **Initial service:** min 0 / max 1 instance; smallest CPU/memory and a
  request timeout proven by real-PDF smoke runs; changes only from measurement.
- **Release path:** commit → tests → image (immutable tag/digest traceable to a
  commit) → new revision with no/limited traffic → `/api/ready` → smoke →
  traffic. Rollback = previous known-good revision, no rebuild; DB changes stay
  backward-compatible through the rollout window; migrations never run
  destructively on startup.
- **Production smoke (A-040):** Welcome → session → upload 1–5 PDFs (one-PDF
  explanation and multi-PDF comparison) → context → READY/PARTIAL honestly →
  reload from durable state → tier selection → document-specific groups →
  citation opens the right page → one cited chat answer → one refusal →
  new instance keeps state → A cannot read B → delete succeeds or stays
  retryable. Capture stage timings.
- **External-service spending limit is $0 until the owner approves a benchmark budget.** No cost may be incurred — paid API calls (LLM,
  embeddings, OCR, rerankers), paid tiers, paid add-ons, hosted services or
  annotation — without that approval in writing (D-020,
  open decision C-4). Free tiers only, and only after their terms are checked.
- **Cost gate:** budget alerts are warnings, not caps. Before the first deploy
  verify Cloud Run, Cloudflare and Supabase free-tier terms, set a budget alert,
  keep max instances low. Any non-zero billing exposure needs explicit owner
  approval (D-020).
- **Approval boundary:** creating deployment files is not permission to deploy,
  push, change cloud resources, enable billing or rotate secrets.
- **CI target:** on PRs and main run `npm ci`, `npm test`, `npx tsc --noEmit`,
  `npm run build`, Docker build; provider and production smoke tests are
  separate, explicitly authorized stages. No auto-deploy.

**V2 hosting (P8 code, nothing deployed).** V2 targets Vercel for `web/`, an engine
host (owner decision) and a production Supabase project (`docs/v2/scope.md`). The
Terraform skeleton is `infra/terraform/` (every part off by default, no backend, no
credentials; `infra/README.md` says how it would be applied). The Cloud Run text above
describes the V1 single-service deployment. Vercel plan: Hobby (owner, 2026-11-29), so no
Vercel Cron; the hourly expiry sweep is the GitHub Actions workflow
`.github/workflows/expire-sessions.yml` (§2 "The schedule"; repository secret
`CRON_SECRET`, repository variable `APP_BASE_URL`).

### Abuse and spend controls (P8, 2026-11-29)

**Rate limits** (`web/middleware.ts` → `web/app/lib/ops/guard.ts`, `rate-limit.ts`).
POST `/api/upload`, `/api/extract`, `/api/jobs/[id]/retry` (counts as extraction) and
`/api/chat` are counted per client IP and per session in fixed windows (defaults per
10 minutes: upload 10/IP, 5/session; extraction 20/10; chat 60/30; `OPS_RATE_*`
change them, an invalid value keeps the default). The session key is a hash of the
presented capability, never the caller-named session id; IPs and capabilities are
hashed (optionally salted with `OPS_COUNTER_KEY_SALT`) and never logged. Over the
limit: **429** `{ error: { code: "RATE_LIMITED", message, retryable: true, requestId } }`
with `Retry-After`. The client IP is `x-real-ip` / the first `x-forwarded-for` entry,
which Vercel sets; behind another proxy that header must be overwritten by the proxy.
Closing a session (`DELETE`) is never limited.

**Daily spend cap** (`web/app/lib/ops/spend-cap.ts`). Every paid model call reserves
its worst-case cost against today's (UTC) budget immediately before the provider
request: `llm/client.ts` (each attempt), `engine/client.ts` for a read with cloud
consent, and `api/extract/route.ts` before
queuing consented engine jobs (one engine document ceiling per document,
`OPS_COST_ENGINE_DOCUMENT_USD`, default $1.00 = the engine's maximum). The call is
refused (fail closed, no provider contact) when `OPS_DAILY_SPEND_CAP_USD` is unset or
not positive (the $0 limit above), the per-call estimate is unset, the counter store
is missing or fails, or the reservation would exceed the cap. Providers on this
machine (localhost) are free and not counted. Reservations are never returned
(conservative). When today's budget is used up the middleware answers chat and
extraction with **503** "We're busy right now. Please try again later." and
`Retry-After` until 00:00 UTC; a refusal inside a route surfaces as that route's
existing retryable error (extract: 503; chat: falls back to the no-model answer). The engine refuses its model calls the same way without `ENGINE_SPEND_CAP_USD` (D-053) and reports `spend_cap_not_set`, `spend_cap_invalid` or `spend_cap_zero_paid_call` in `checks_incomplete_reasons`; the web shows those as the same busy notice ("We're busy right now. Please try again later.", `checksBusy`), never as a document result (`web/tests/ops/engine-spend-cap-reasons.test.ts`).
The guard has no test-only branch: it runs the same under vitest. The vitest setup file
`web/tests/setup/spend-guard.ts` gives every test file a budget (cap and LLM
estimate when unset) and an in-memory counter store unless `OPS_COUNTER_STORE` is set,
so provider tests with mocked `fetch` keep running; `web/tests/ops/spend-cap.test.ts`
removes them to prove "no cap → refused".

**Cap values (configuration, owner 2026-11-29).** Staging: `OPS_DAILY_SPEND_CAP_USD=2`
($2 per UTC day; `infra/terraform/staging.tfvars.example`, names in `web/.env.example`).
Production: not decided (unset = $0 = no paid call). The per-call estimates
`OPS_COST_*` are still owner decisions; an unset LLM estimate refuses that call. Upload
makes no paid call (no model, no embedding), so it is never refused for spend.

Known gaps: consented jobs re-run by `/api/jobs/[id]/retry` or re-claimed after a lease
expiry are not reserved again in the web (the engine's own per-document cap and, if
set, `ENGINE_SPEND_CAP_USD` still apply); the engine runs model calls without a
cumulative cap when `ENGINE_SPEND_CAP_USD` is unset (lane A decision).

**Counters store.** Counters must be durable (never memory or `/tmp`). The store is a
table and function in the existing Supabase Postgres, migration
`db/migrations/0009_ops_counters.sql` (owner-approved 2026-11-29; tested on a local
stack by `web/tests/ops/counter-store.db.test.ts` in the CI e2e job; not applied to any
hosted project). It is used only when `OPS_COUNTER_STORE=postgrest`. Without it: in
production every guarded route answers 503 busy and paid calls are refused; in
development the rate limiter is off.

## 5. Reliability

| Dependency | If unavailable |
| --- | --- |
| Postgres / Storage | Protected durable operations return 503; readiness fails |
| Generation provider | Deterministic results still render; generation features return a retryable technical error, never NOT STATED or a fabricated answer |
| Local filesystem | Request-scoped temp only; loss destroys nothing authoritative |

- Timeouts are configuration (starting points: DB 5 s, storage 15 s,
  generation 60 s, each request below the Cloud Run timeout).
- Retry only idempotent operations, a small bounded number of times with
  exponential backoff and jitter; never retry validation, authorization,
  unsupported files, NOT STATED or semantic refusals.
- Idempotent: document registration (hash key), comparison re-run, context
  update, session deletion — no duplicate documents, evidence or
  citations.
- Failure classes stay distinct in UI, metrics and retry: REFUSAL ·
  VALIDATION FAILURE · DEPENDENCY FAILURE · APPLICATION DEFECT.
- `/api/health`: liveness only, no provider calls. `/api/ready`: configured
  dependencies; 503 with booleans only on failure.
- No Redis, queue, worker, Kafka, Kubernetes or lock service without a
  measured failure and a decision record.

## 6. Observability

- Structured JSON logs with `request_id` (and `trace_id` when available),
  `operation`, `route`, `http_status`, `duration_ms`, `session_ref_hash`,
  `document_count`, `outcome`, `error_code`; dependency calls add provider,
  model alias, duration, retry count; retrieval adds strategy, top_k,
  retrieved/useful counts; generation adds answer kind and token counts.
- Stable events: `session.created`, `context.updated`, `document.registered`,
  `document.ready|failed`, `comparison.started|ready|partial|failed`,
  `retrieval.completed`, `chat.answered|refused|failed`,
  `citation.verified|failed`, `session.deletion_started|deleted|deletion_failed`,
  `readiness.failed`.
- Per-stage timings: storage read, PDF extraction, fact extraction,
  persistence, retrieval, generation, citation verification,
  end-to-end compare and chat.
- Alerts: readiness failing; any citation-verification failure; unexpected
  scope failures; accumulating deletion failures; 5xx/503 and provider failure
  spikes; p95 above target; cost alerts before public traffic.
- No observability vendor that stores prompts, document context or responses
  without a privacy review and a decision record (Langfuse etc. deferred).
