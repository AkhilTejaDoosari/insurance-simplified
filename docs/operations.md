# Operations — security, privacy, deployment, reliability, observability

Status: Authoritative · Consolidated 2026-11-15 from `SECURITY`, `DEPLOYMENT`,
`RELIABILITY` and `OBSERVABILITY` (all in git history `79be9a5:docs/archive/superseded/`; the
SQL-level grant audit of 2026-10-22 is preserved verbatim in
`SECURITY.md` §6.1 there and summarized in `decisions.md` D-026).

## 1. Security

**Trust boundaries.** Untrusted: browser input, uploaded PDFs, filenames, user
questions, model output. Trusted: the server-side application. Managed
dependencies: Supabase (Postgres, Storage), embedding and generation providers.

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
- Verified V1 behaviour: sessions have a 7-day lifetime; comparison results a
  30-day `expires_at`; close removes local temp state, vectors, objects, the
  session row and the stored result with fail-closed retryable 503s.
- Accepted limitations: expiry deletion is opportunistic (on the next save; no
  scheduler); legacy tmp-fallback `*.result.json` files are not wiped at close;
  provider backups retain deleted rows for their own windows — no claim of
  immediate physical erasure.
- Third-party document handling: real PDFs that were authorized only for local
  processing must not be sent to an external LLM, telemetry, storage or
  database without separate owner approval.

**Deletion: code status (P8, 2026-11-29).**
`web/app/lib/ops/session-deletion.ts` `deleteSessionData(sessionId)` implements the
order above from durable state alone: `sessions.status = DELETING` → chunks (with
their vectors), pages, `extraction_jobs` (engine facts and printed words),
`comparison_results` (row and local cache file) → the PDF objects, keys read from the
`documents` rows → the `documents` rows and the session's `context_json` → `DELETED`
with `deleted_at`. Each step is idempotent; a failure returns `{ ok: false, step,
retryable: true }` and leaves DELETING; calling it again finishes. Evidence:
`web/tests/ops/session-deletion.test.ts` (order, every failure step, retry, other
session untouched, logs without ids) and `web/tests/ops/session-deletion.db.test.ts`
(local Supabase: Postgres + PostgREST + Storage; skips without a local stack; CI e2e
job). Not exercised: hosted Supabase (backups, storage soft-delete windows).

Open gaps, owner/lead action needed:
- **`DELETE /api/upload` does not use it yet** (route owned by lane B). The route
  today: no DELETING mark; deletes the `documents` rows (cascading pages and chunks)
  *before* the objects; takes the object keys from the instance cache, so on a cold
  instance (any other Vercel function) the PDFs stay in Storage with no row naming
  them; never deletes `extraction_jobs` rows; keeps `context_json`; marks DELETED
  before removing `comparison_results`; answers 404 after durable deletes on a cold
  instance. Fix: replace the durable block with `deleteSessionData(sessionId)`
  (503 retryable when `ok` is false), keeping the capability check and the local
  cache removal.
- The 24-hour deletion of session data (`docs/v2/scope.md` "Data") needs a scheduler
  that calls `deleteSessionData` for expired sessions: not built (a new runtime
  component, owner decision).

## 3. Configuration

Server variables (names only; values never in git): `APP_ENV`, `SUPABASE_URL`,
`SUPABASE_SECRET_KEY`, `SUPABASE_STORAGE_BUCKET`, `LLM_BASE_URL`,
`LLM_API_KEY`, `LLM_MODEL`, `EMBEDDING_BASE_URL`, `EMBEDDING_API_KEY`,
`EMBEDDING_MODEL`, `EMBEDDING_DIMENSION=1024`, `LOG_LEVEL`. Only values the
browser truly needs may be `NEXT_PUBLIC_*`. Migration credentials are
operator-only. Abuse and spend controls (§4): `OPS_COUNTER_STORE`,
`OPS_COUNTER_KEY_SALT`, `OPS_DAILY_SPEND_CAP_USD`, `OPS_COST_LLM_CALL_USD`,
`OPS_COST_EMBEDDING_CALL_USD`, `OPS_COST_ENGINE_DOCUMENT_USD`,
`OPS_RATE_WINDOW_SECONDS`, `OPS_RATE_<UPLOAD|EXTRACT|CHAT>_PER_IP`,
`OPS_RATE_<UPLOAD|EXTRACT|CHAT>_PER_SESSION`. Without LLM credentials the app runs the deterministic engine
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
describes the V1 single-service deployment.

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
request: `llm/client.ts` (each attempt), `rag/embeddings.ts` (each attempt),
`engine/client.ts` for a read with cloud consent, and `api/extract/route.ts` before
queuing consented engine jobs (one engine document ceiling per document,
`OPS_COST_ENGINE_DOCUMENT_USD`, default $1.00 = the engine's maximum). The call is
refused (fail closed, no provider contact) when `OPS_DAILY_SPEND_CAP_USD` is unset or
not positive (the $0 limit above), the per-call estimate is unset, the counter store
is missing or fails, or the reservation would exceed the cap. Providers on this
machine (localhost) are free and not counted. Reservations are never returned
(conservative). When today's budget is used up the middleware answers chat and
extraction with **503** "We're busy right now. Please try again later." and
`Retry-After` until 00:00 UTC; a refusal inside a route surfaces as that route's
existing retryable error (extract: 503; chat: falls back to the no-model answer).
Test seam: under vitest only (`VITEST=true` and `NODE_ENV=test`) the call-path guard is
skipped unless `OPS_SPEND_GUARD=enforce`, so existing provider tests with mocked
`fetch` keep running; `web/tests/ops` enforces it.

Known gaps: consented jobs re-run by `/api/jobs/[id]/retry` or re-claimed after a lease
expiry are not reserved again in the web (the engine's own per-document cap and, if
set, `ENGINE_SPEND_CAP_USD` still apply); the engine runs model calls without a
cumulative cap when `ENGINE_SPEND_CAP_USD` is unset (lane A decision).

**Counters store.** Counters must be durable (never memory or `/tmp`). The proposed
store is a table and function in the existing Supabase Postgres,
`infra/proposals/ops-counters.sql` (validated on a throwaway local stack only; **not
in `db/migrations/`**, owner decision). It is used only when `OPS_COUNTER_STORE=postgrest`.
Without it: in production every guarded route answers 503 busy and paid calls are
refused; in development and tests the rate limiter is off.

## 5. Reliability

| Dependency | If unavailable |
| --- | --- |
| Postgres / Storage | Protected durable operations return 503; readiness fails |
| Embedding provider | Ingestion never marks READY with missing vectors; chat cannot pretend success |
| Generation provider | Deterministic results still render; generation features return a retryable technical error, never NOT STATED or a fabricated answer |
| Local filesystem | Request-scoped temp only; loss destroys nothing authoritative |

- Timeouts are configuration (starting points: DB 5 s, storage 15 s,
  embedding 30 s, generation 60 s, each request below the Cloud Run timeout).
- Retry only idempotent operations, a small bounded number of times with
  exponential backoff and jitter; never retry validation, authorization,
  unsupported files, NOT STATED or semantic refusals.
- Idempotent: document registration (hash key), comparison re-run, context
  update, session deletion — no duplicate documents, chunks, evidence or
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
- Per-stage timings: storage read, PDF extraction, fact extraction, chunking,
  embedding, persistence, retrieval, generation, citation verification,
  end-to-end compare and chat.
- Alerts: readiness failing; any citation-verification failure; unexpected
  scope failures; accumulating deletion failures; 5xx/503 and provider failure
  spikes; p95 above target; cost alerts before public traffic.
- No observability vendor that stores prompts, document context or responses
  without a privacy review and a decision record (Langfuse etc. deferred).
