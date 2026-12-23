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
  constitution, principle V; plan: `specs/`). One constant, `web/app/lib/ops/session-lifetime.ts`:
  capability cookie `maxAge`, the capability check, `loadSession`, the export check,
  `comparison_results.expires_at` and `extraction_jobs.expires_at` (set by the web on
  insert; the 0008 column default of 30 days is not used).
- Accepted limitations: provider backups and storage soft-delete windows keep
  deleted rows and objects for their own periods — no claim of immediate physical
  erasure. On the Supabase **free** plan there are no automatic backups and no PITR, and a
  deleted Storage object is permanent unless bucket versioning is on (Supabase docs, read
  2026-11-30; `docs/privacy-notice-draft.md`); model providers keep what they received
  under their own terms (Anthropic 30 days, Google 55 days, longer if flagged or required by law); legacy tmp-fallback `*.result.json` files are not
  wiped at close.
- Third-party document handling: real PDFs that were authorized only for local
  processing must not be sent to an external LLM, telemetry, storage or
  database without separate owner approval.

**Uploads on S3 (002, built 2026-12-23, not live yet).** The deletion promise does not change: closing a session, a failed upload and
the hourly sweep delete from the chosen store, including files no row names. The bucket is private and encrypted, public
access is blocked, versioning is off, and a 1-day rule on `sessions/` is only a second net, because S3 can apply it up to a
day late. The web app reaches it with short-lived access through Vercel's identity, never a stored AWS key. 24 hours after the
switch the old Supabase bucket must hold no visitor file, and that is checked (002 T032).

**Deletion: code status (P8 / P8b, 2026-11-29; nothing deployed).**
`web/app/lib/ops/session-deletion.ts` `deleteSessionData(sessionId)` implements the
order above from durable state alone: `sessions.status = DELETING` → chunks (with
their vectors; upload writes neither since 2026-11-29, older sessions may still hold
them), pages, `extraction_jobs` (engine facts and printed words),
`comparison_results` (row and local cache file), `value_reports` (D-086) → the PDF objects, keys read from the
`documents` rows, then **every other object under `sessions/<id>/`** (D-076: a
direct-upload PUT no row names; `web/app/lib/ops/session-objects.ts`, Storage list + bulk
delete) → the `documents` rows and the session's `context_json` → `DELETED`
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
  DELETING for the next run and makes the run answer 503. **Orphan objects (D-076):**
  each run then lists the session folders under `sessions/` in the bucket, looks their
  sessions up and empties the folder of every session that is DELETED or has no row (at
  most 25 folders per run; a live session, DRAFT included, is never touched). A browser
  PUT to a one-time upload URL (valid 2 hours) that lands after its session was refused or
  closed is therefore removed by the next hourly run; the session row is written before
  any URL is signed, so a folder never precedes its row. A failure there counts as one
  failed deletion (503) and the next run retries; the log carries counts only
  (`session.orphan_objects`). Evidence: `web/tests/ops/session-objects.test.ts` (fakes)
  and `session-objects.db.test.ts` (local stack: a PUT through a signed URL after the
  deletion, then the sweep; an unnamed object under a deleted session's prefix). Auth: `Authorization:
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
- Hosted Supabase behaviour on the project itself (free plan per its published docs: no
  automatic backups, no PITR, Storage deletion permanent unless versioning is on): to be
  confirmed on the real project (plan, bucket versioning off, no manual exports).
- The sweep has never run on a deployed project (nothing deployed); the GitHub Actions
  schedules (sweep, keep-alive, spend alert, daily test upload) have never run with
  their secrets and variables configured.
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
`OPS_COUNTER_KEY_SALT`, `OPS_DAILY_SPEND_CAP_USD`, `OPS_MONTHLY_SPEND_CAP_USD`, `OPS_COST_LLM_CALL_USD`,
`OPS_COST_ENGINE_DOCUMENT_USD`,
`OPS_RATE_WINDOW_SECONDS`, `OPS_RATE_<UPLOAD|EXTRACT|CHAT|COMPARE>_PER_IP`,
`OPS_RATE_<UPLOAD|EXTRACT|CHAT|COMPARE>_PER_SESSION`. Expiry sweep (§2): `CRON_SECRET` (secret;
unset = the sweep refuses to run). Background reads: `ENGINE_JOBS=1` (production; the VPS
worker pulls jobs). Production list: `infra/web-vercel/production.env.example` (no
`NEXT_PUBLIC_*`; `LLM_*` left unset). Engine host: `infra/engine-vps/.env.example`.
GitHub Actions: secrets `CRON_SECRET`, `SUPABASE_OPS_KEY`, `OPS_CHECK_TOKEN`; variables
`APP_BASE_URL`, `SUPABASE_URL`, `OPS_DAILY_SPEND_CAP_USD`, `OPS_MONTHLY_SPEND_CAP_USD`. Without LLM credentials the app runs the deterministic engine
(`engine: "fallback"`); see `README.md`.

**Added by 002 (live values are set at the launch).** Web: `OBJECT_STORE_PROVIDER` (`s3` or `supabase`; unset = today's
behaviour), `S3_BUCKET`, `AWS_REGION`, `AWS_ROLE_ARN`, `OPS_MONTHLY_SPEND_CAP_USD`. Engine: `ENGINE_MONTHLY_SPEND_CAP_USD`. The
engine's keys live in AWS SSM Parameter Store as SecureString under `/insurance-app/`, created by the bootstrap
stack with a placeholder and pasted by the owner in the AWS console (`specs/002-aws-launch/runbook.md` step 1a); they never reach Terraform's state, and the server holds them in memory only.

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

**V2 hosting (owner defaults 2026-11-30; code and config only, nothing deployed).** The
Cloud Run text above describes the V1 single-service deployment.

| Part | Where | As code | Evidence |
| --- | --- | --- | --- |
| `web/` | **Vercel Hobby** (non-commercial use; runtime logs 1 h; daily crons only; AI-training opt-out in Team Settings > Data Preferences, owner #45, `infra/README.md` §3) | `infra/terraform/modules/web-vercel` (project, server-only env, firewall); env names `infra/web-vercel/production.env.example` | `web/tests/ops/vercel-env.test.ts`, `bot-protection.test.ts`; `terraform validate` |
| `engine/` | **AWS in Phase 5** (owner 2026-12-21, D-138: one EC2 + Docker Compose + HTTPS, `specs/002-aws-launch/runbook.md`). **Starkwolf is retired, never deploy there**; the VPS text below describes it. Until 2026-12-21: Docker on the owner's VPS ("Starkwolf"), engine API + job worker from one image | `infra/engine-vps/` (compose, `.env.example`, `deploy.sh`); Terraform `modules/engine-aws` (server, network, registry) | `web/tests/ops/engine-vps.test.ts`; built, started and rolled back on Docker locally (below) |
| Database + files | **Supabase free tier** (no automatic backups, no PITR; pauses after a week idle) | `modules/supabase-prod` (no `instance_size` = free); daily keep-alive `.github/workflows/supabase-keepalive.yml` | `web/tests/ops/ops-schedules.test.ts` |

**AWS hosting (002; D-141, D-142; approved, nothing applied).** The plan is `specs/002-aws-launch/`; these are the operating rules.

| Rule | Value |
| --- | --- |
| Region | us-east-2 only, held by a permission lock; Bedrock calls may also reach us-east-1 and us-west-2 |
| Engine server | one t3.medium. Wakes on a visitor's action, stops after 20 idle minutes, at most 6 hours per UTC day. About 2 minutes to wake (estimate) |
| Money | $20 a month in total: AWS at most $15 (the server is stopped at $14), live-site AI at most $5 |
| Budget | $20 budget and $5 anomaly alert, made by hand; Terraform never creates, changes or imports them |
| Open ports | 443 and 80 (redirect only). No SSH; admin through AWS Session Manager |
| Who | `aws-view` looks and can change nothing; AWS changes run only in GitHub Actions after the owner clicks Approve, as `terraform-deployer`; admin applies bootstrap once |
| Never | EKS, RDS, NAT gateway, GPU |
| Alerts | by email: 5xx above 5% for 5 minutes, more than 300 requests in 5 minutes, server on 6 hours in a day, a wake that fails, AI spend at 80% of the day or month cap. A sleeping engine is healthy and must not alert |
| Logs | CloudWatch, 14 days, numbers and route names only |

- **Engine on the AWS server (002 T009, T040; code only, nothing deployed).** `infra/engine-vps/`: `deploy.sh <commit> <digest>`
  pulls the image by digest and returns to the previous image, files and units on failure; `boot.sh` starts the engine after every
  wake with keys from Parameter Store in memory; `idle-stop.sh` stops the server. The container rules of the next point stay.
  Settings: `infra/engine-vps/live.settings`. Tests: `web/tests/ops/engine-vps.test.ts`, `engine-sleep.test.ts`.
- **What the engine logs (FR-024).** One metric line per request and document (`engine/app/core/metrics.py`), and route templates;
  never a path, address or exception text. Caddy writes no access log.
- **Engine light mode (D-080). `ENGINE_LIGHT_MODE` (VPS default 1): OpenDataLoader + pdfplumber only;
  Docling is never imported, started or called; pages it would read stay "couldn't confirm – check page N".
  The image never installs Docling. Measured: idle 50 MB, peak 276 MB for a 10-page PDF (607 MB for 43 pages).
- **Engine on the VPS (history: Starkwolf, until 002).** The web app runs with `ENGINE_JOBS=1`; the worker claims jobs from
  the web's internal job API over HTTPS (`ENGINE_WEB_URL`, `ENGINE_SERVICE_TOKEN`), so the
  engine publishes **no port**. Containers: read-only root, `/tmp` tmpfs (request scratch
  only), no capabilities, `no-new-privileges`, memory/CPU limits, `restart: unless-stopped`,
  `/health` healthcheck, rotated logs. The spend and token ledgers live on the named
  volume `engine-state` (never `/tmp`). Only allow-listed variable names reach a container
  (no `env_file`): `GEMINI_API_KEY`, `GROQ_API_KEY`, `LLM_*` (NVIDIA development endpoint)
  and `ENGINE_CACHE_DIR` (derived document data beyond 24 h) are never passed, and
  `deploy.sh` refuses to run while `.env` gives one a value or is readable by others.
  `deploy.sh <git-sha>` builds `insurance-engine:<sha12>` from that commit's `engine/`
  (`git archive`, no checkout), runs `docker compose up -d`, waits for `/health` inside the
  engine container and a running worker, and on failure brings back the previous image
  (`.deployed-image`). Optional profile `tls` adds Caddy (ports 80/443, automatic HTTPS)
  only for the synchronous read path (`ENGINE_JOBS` unset). Evidence 2026-11-30 (this Mac,
  dummy token): `docker compose config` ok; `deploy.sh cb2060b` built and started engine +
  worker, `/health` answered, no published port, root read-only, the state volume
  writable, a synthetic PDF read through `/v1/extract` (2 pages, 0 model calls, $0);
  `deploy.sh` of a commit whose image never answered `/health` rolled back to the
  previous image (exit 1, previous healthy); refusals (bad sha, readable `.env`, a
  forbidden name) started nothing; stack stopped and removed. shellcheck clean.
- **Bot protection (§4 #13).** Vercel's Bot Protection managed ruleset (available on all
  plans) in **challenge** mode, as Terraform (`vercel_firewall_config`, created with the web
  project): a JavaScript challenge for traffic unlikely to be a browser; a page that passed
  it keeps a session in which its own `/api/*` calls go through. Two bypass rules run first:
  `/api/internal/*` (the sweep and the engine worker; every such route checks its own bearer
  secret, tested) and the daily check's `x-ops-check` header (only when `ops_check_token` is
  set, ≥ 32 characters). No new service, account or dependency. `log` or `off` via
  `bot_protection_action`. Emergency switch: Vercel Attack Mode (dashboard, all plans).
  The rate limits and spend cap below stay the hard limits. Not proven: the challenge on a
  deployed project (it is off for non-production preview URLs unless configured).
- **Where an upload can go (P8 task 7).** Only the engine's local readers and, with the
  user's consent per document, Claude and GPT. **Owner #44 (2026-12-02): KodeKey is for
  evaluation only**; the preview's user uploads go through direct provider accounts the
  owner chooses. Both configurations are prepared, names only:
  `infra/engine-vps/providers/direct.env.example` (Anthropic + OpenAI accounts, base URLs
  empty = the providers' own hosts) and `providers/kodekey-evaluation.env.example`;
  switching: `infra/README.md` §2a. `deploy.sh` refuses a KodeKey/KodeKloud base URL while
  `ENGINE_CLOUD_CUSTOMER_DOCUMENTS` has a value (`web/tests/ops/engine-vps.test.ts`).
  The tests below were written with a KodeKey host; the rule they prove (only the
  configured Claude/GPT hosts, never Groq, Gemini or NVIDIA) holds for any host. Proven by
  tests at the network edge: `engine/tests/ops/test_upload_paths.py` (every provider
  configured and approved, Gemini/Groq/NVIDIA keys set; a consented upload contacts only
  the gateway host; no consent contacts nothing; consent naming google, groq, nvidia or
  gemini is refused 422 before any call; no engine cap, or a used-up one, sends nothing)
  and `web/tests/ops/upload-provider-paths.test.ts` (the web's only model path,
  `completeJson`, refuses Groq, the Gemini API and NVIDIA hosts in `reservePaidCall`
  before any budget is touched, in code: `web/app/lib/ops/provider-policy.ts`).
- **Daily test upload (P9 gate "7 days running").** `.github/workflows/daily-upload-check.yml`
  runs `infra/ops/daily-upload-check.mjs` at 07:41 UTC: uploads the generated fixture
  `web/tests/fixtures/plan-a.pdf` (never a real document), reads it with
  `cloudConsent: false` (local readers only, nothing reserved or spent), waits for every job
  to complete, checks one document with pages and facts or open items and no model checks,
  closes the session and checks it is gone (the session is closed even after a failure).
  Skips until `APP_BASE_URL` is set. Evidence: fake-app tests (`ops-schedules.test.ts`),
  and a real run 2026-11-30 against `next start` + the engine container + the local
  Supabase stack (synchronous path): upload, read, result (2 pages, 3 open items), close —
  exit 0, no spend counter written. The jobs path (202 + polling) is proven against the
  fake app only.
- **Health alert.** `.github/workflows/health-alert.yml` (every 15 minutes) runs
  `infra/ops/health-alert.mjs`: the deployed app's `/api/health` and `/api/ready` (which
  includes the engine's `/ready`; the engine publishes no port) must answer 200, with one
  retry. A sleeping or waking engine is healthy and the job never wakes it (002). A wake that was
  asked for and not answered within 10 minutes is `engine=wake_failed` and 503 until the engine
  answers again (`ops_counters` keys `wake:asked`, `wake:answered:<second>`; to clear it by hand after
  a repair, run the daily test upload). A failure fails the run and opens one GitHub issue "[ops] Production health check
  failing" (or comments on the open one), which e-mails the owner; the next passing run
  closes it. Prints routes, statuses and ready check states only. Evidence: fake-app tests
  (`web/tests/ops/health-alert.test.ts`); production answered 200 on both routes
  2026-12-07.
- **Dependency audit (002 T021).** CI job "Dependency audit" on every push. Engine: `engine/scripts/audit_deps.py` (pip-audit
  over `uv.lock`, all groups); any known vulnerability fails unless `engine/audit-ignore.txt` accepts it with a date and a
  reason. Web: `web/scripts/audit-deps.mjs` (npm audit); high and critical fail, development packages included. A lookup
  that did not work also fails and says it is not a finding: run the job again.
- **Budget alerts.** `.github/workflows/spend-alert.yml` (hourly at :47) runs
  `infra/ops/spend-alert.sh`: today's reservations (`ops_counters` key `spend:day:<UTC
  day>`, micro-USD) at or above 80% of `OPS_DAILY_SPEND_CAP_USD` (`SPEND_ALERT_PERCENT`),
  or this month's (`spend:month:<UTC month>`) of `OPS_MONTHLY_SPEND_CAP_USD`,
  fail the run; GitHub notifies the user who last changed the workflow's cron line. Prints a
  percentage only. No new service. Alerts are warnings; the caps are the stops.
  **Provider limits:** with direct accounts (user uploads, owner #44) each account's own
  spend limit, set in its console no higher than `ENGINE_SPEND_CAP_USD`, is the last stop.
  **KodeKey dashboard limit (evaluation deployments only):** the gateway's own limit is
  set only in the KodeKey dashboard: (1) sign in to KodeKey;
  (2) set the key's daily (or monthly) spend limit no higher than the app's cap
  (`OPS_DAILY_SPEND_CAP_USD`, staging $2/day) and the engine's `ENGINE_SPEND_CAP_USD`;
  (3) turn on its usage e-mail if offered; (4) one key per deployment (VPS engine only),
  so it can be revoked alone; (5) after a spend alert: compare the dashboard's usage with
  the alert, and lower `OPS_DAILY_SPEND_CAP_USD` or set it to 0 (no paid call) if they
  disagree. KodeKloud describes KodeKey as "not production-grade" and limits it to
  non-commercial use (privacy draft); the owner decided (§4 #44): evaluation only.
- **Instructions alert (D-090, owner 2026-12-08: alert, not silence).**
  - *When:* the hidden-instruction check could not run on a consented read (no Gemini or GPT
    checker, a spend cap, or every attempt failed). No AI reads that document.
  - *Logged twice:* the engine logs `instructions_check_unrun` with the provider, the checker
    and why. The web logs the same alert with a count and adds it to the durable counter
    `alert:instructions_unrun:day:<UTC day>` (`web/app/lib/ops/instructions-alert.ts`). A
    background job is counted once, however often it is polled.
  - *Alert:* the second job of `spend-alert.yml` runs hourly. It runs
    `infra/ops/instructions-alert.sh`, which fails when today's count is above 0. The output
    gives counts only, never the document or its text.
  - *After an alert:* check the engine's checker keys (`ENGINE_GEMINI_PAID_*`,
    `ENGINE_OPENAI_*`), `ENGINE_SPEND_CAP_USD` and the engine logs.
- **Keep-alive.** `.github/workflows/supabase-keepalive.yml` (daily, 06:23 UTC) reads one
  opaque key from `ops_counters` with a dedicated Supabase secret key (`SUPABASE_OPS_KEY`,
  revocable on its own). The spend alert reads the project every hour too.
- **Migration 0010** (`db/migrations/0010_lifetime_and_retrieval_cleanup.sql`, `.down.sql`):
  `extraction_jobs.expires_at` defaults to 24 hours; index `sessions(created_at)` for the
  sweep; drops the unused HNSW index on `chunks.embedding`. Up and down tested on the local
  stack (`web/tests/ops/migration-0010.db.test.ts`; CI e2e job). `chunks.embedding`,
  `match_chunks`, `fts_search_chunks` and `chunks` stay until a migration 0011 drops them;
  since D-066 no app code reads them (`/api/ready` no longer probes pgvector); only
  `tests/integration/postgres-vector.test.ts`, `rls-isolation.test.ts` and DB-test setup rows
  do (map in `web/tests/CHAT-V1-TEST-MAP.md`).
- **Direct upload, ops side (D-076).** The bucket holds files of at most 20 MiB
  (`file_size_limit` 20971520 = `MAX_FILE_BYTES`) declared `application/pdf`, plus the sample
  template's `application/json` (D-081), so Storage itself refuses a larger or other-type PUT
  before "finish" downloads it; "finish" still checks every uploaded file's bytes are a PDF.
  `POST /api/sample` has its own rate bucket (upload's allowance, `OPS_RATE_SAMPLE_*`) and is
  never refused for spend (no paid call). Set on the local stack by `scripts/e2e-local-supabase.sh` (create, then
  update an existing bucket) and on the hosted project by the owner (`infra/README.md`
  "Owner runs these" §1; the Supabase Terraform provider manages no bucket). Evidence:
  `web/tests/ops/session-objects.db.test.ts` (a text file and a 20 MiB + 1 byte file
  refused through a one-time upload URL, a PDF accepted; failed with the limits removed).
  Rate limit: a direct upload counts as one upload (§4 "Abuse and spend controls").
  **CSP:** no Content-Security-Policy is set today. A future CSP must list the Supabase
  project origin (`SUPABASE_URL`) in `connect-src`, or the browser's PUT to the signed
  upload URL is blocked and every set over 4 MB fails. Not proven until the deploy:
  hosted Storage CORS for that PUT.
- **Owner commands** (names only): `infra/README.md` "Owner runs these".
- **Privacy notice:** `docs/privacy-notice-draft.md` (DRAFT, not published).

### Abuse and spend controls (P8, 2026-11-29)

**Rate limits** (`web/middleware.ts` → `web/app/lib/ops/guard.ts`, `rate-limit.ts`).
POST `/api/upload`, `/api/extract`, `/api/jobs/[id]/retry` (counts as extraction),
`/api/chat` and `/api/compare` (owner #66: one synchronous engine `/v1/compare` call each)
are counted per client IP and per session in fixed windows (defaults per 10 minutes:
upload 10/IP, 5/session; extraction 20/10; chat 60/30; compare 60/30, enough for every
selection of 2 or more of 5 plans; `OPS_RATE_*` change them, an invalid value keeps the
default). POST `/api/engine/wake` (002) is counted the same way, 40/IP and 20/session, and all
visitors together start the engine's server at most 40 times per UTC day (`ops_counters` key
`wake:day:<UTC day>`, `web/app/lib/engine/wake.ts`), 8 of them for one IP. Each sleep is started and
counted once however many requests ask; a failed start is not counted and is retried after 5 minutes. Production without the counter store answers every one of them 503 (fail
closed). The comparison is model-free, so it is never refused for spend. **A direct
upload counts as one upload** (D-076): a set over 4 MB is two JSON POSTs to `/api/upload`
("start", "finish") instead of one form POST. The middleware gets no body, so it tells
them apart by content type, as the route does: a JSON step counts one unit, any other
upload request two, against twice the configured limit (`UPLOAD_UNITS_PER_SET`,
`rate-limit.ts`). The user-facing allowance is the same on both paths (default 10
uploads per IP, 5 per session, per 10 minutes); a caller sending only "start" steps gets
at most 20 starts (each writes rows and signs URLs, carries no PDF bytes). Evidence:
`web/tests/ops/rate-limit.test.ts` (three direct uploads pass where three form uploads
pass, a mix, per session, the content-type test). The session key is a hash of the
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
refused (fail closed, no provider contact) when `OPS_DAILY_SPEND_CAP_USD` or `OPS_MONTHLY_SPEND_CAP_USD` is unset or
not positive (the $0 limit above) or the daily one is above the monthly one, the per-call estimate is unset, the counter store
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
Production (owner 2026-12-21, D-138): `OPS_DAILY_SPEND_CAP_USD=2`,
`OPS_COST_ENGINE_DOCUMENT_USD=0.20`, and at most 5 AI documents per visitor per UTC day
(`OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY`). **Monthly cap (owner 2026-12-22, D-142): $5 per UTC month**, day and document caps
inside it, in the web and in the engine; a missing monthly cap, or a daily cap above it, means no paid call. Built in 002 T045
(`OPS_MONTHLY_SPEND_CAP_USD`, `ENGINE_MONTHLY_SPEND_CAP_USD`). The web reserves the day before the month (counter
`spend:month:<UTC month>`) and reads the month first, so a refusal by either normally uses up neither; the engine checks both
under one lock. Evaluation scripts and `run-local.sh --ai` have no default for the month: it must be given. The per-call estimates
`OPS_COST_*` are still owner decisions; an unset LLM estimate refuses that call. Upload
makes no paid call (no model, no embedding), so it is never refused for spend.

Retries (D-066): `/api/jobs/[id]/retry` reserves one engine document per consented failed or
cancelled job before resetting anything (503 "busy" at the cap); a consented job re-claimed on
attempt 2+ reserves one document, and at the cap ends as failed `spend_cap_busy` (worker gets 204).
Known gap: a job that fails between the retry's list and its reset is reset without a reservation
(closing it needs the retry function to return its rows: schema change). The engine refuses every model
call without `ENGINE_SPEND_CAP_USD` (D-053), and counts it **per UTC day**, like the
web's cap (`SpendLedger(daily=True)`, owner §4 #46). A used-up engine ledger reports
`evaluation_budget_reservation`, shown as "busy, try again later" (D-066,
`ENGINE_BUDGET_SPENT_REASONS`); the token ledger's `evaluation_token_reservation` is not mapped
to busy yet (§4 #52).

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
  dependencies (Supabase, storage, the engine's `/ready`, and the AI model when one is
  configured); 503 with booleans only on failure. An AI model intentionally off (light mode:
  neither `LLM_BASE_URL` nor `LLM_API_KEY` set) is `llm: "off"` and does not fail readiness;
  only one of the two set is a misconfiguration (owner order 2026-12-05).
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
