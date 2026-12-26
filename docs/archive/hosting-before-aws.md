HISTORY — not a plan, a rule or a status; the plan is specs/

# Hosting before AWS

Moved from `docs/operations.md` §4 on 2026-12-26 (D-147), word for word.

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
**From "Budget alerts":**

  **KodeKey dashboard limit (evaluation deployments only):** the gateway's own limit is
  set only in the KodeKey dashboard: (1) sign in to KodeKey;
  (2) set the key's daily (or monthly) spend limit no higher than the app's cap
  (`OPS_DAILY_SPEND_CAP_USD`, staging $2/day) and the engine's `ENGINE_SPEND_CAP_USD`;
  (3) turn on its usage e-mail if offered; (4) one key per deployment (VPS engine only),
  so it can be revoked alone; (5) after a spend alert: compare the dashboard's usage with
  the alert, and lower `OPS_DAILY_SPEND_CAP_USD` or set it to 0 (no paid call) if they
  disagree. KodeKloud describes KodeKey as "not production-grade" and limits it to
  non-commercial use (privacy draft); the owner decided (§4 #44): evaluation only.
