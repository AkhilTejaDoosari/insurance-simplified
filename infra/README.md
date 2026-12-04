# infra/ — hosting as code (P8; NOT applied, nothing deployed)

Nothing in this folder has been applied or deployed. There is no state backend and no
deploy job. Creating these files is not permission to deploy, push, change cloud
resources or enable billing (`docs/operations.md` §4 "Approval boundary").

**Owner defaults (2026-11-30):** web on **Vercel Hobby**; engine as **Docker on the owner's
VPS ("Starkwolf")**, deployed by the owner with `engine-vps/deploy.sh`; **Supabase free
tier** with a daily keep-alive. User uploads: local readers, plus Claude/GPT through the
KodeKey gateway only with the user's consent, under the **$2/day** cap ("busy, try again
later" when it is used up). Free Groq/Gemini never see an upload (D-045, enforced in code).

| Path | What |
| --- | --- |
| `engine-vps/docker-compose.yml` | Engine API + job worker from one image; no published port; read-only root; limits; `/health`; ledgers on a volume; optional `tls` profile (Caddy, 80/443) for the synchronous read path only |
| `engine-vps/.env.example` | Variable NAMES the engine host needs (copy to an untracked `.env`, chmod 600) |
| `engine-vps/deploy.sh` | `deploy.sh <git-sha>`: build that commit's `engine/`, `docker compose up -d`, wait for `/health`, roll back to the previous image on failure |
| `engine-vps/Caddyfile` | Used only with `COMPOSE_PROFILES=tls` |
| `web-vercel/production.env.example` | Server-only variable NAMES for the web app on Vercel (no `NEXT_PUBLIC_*`) |
| `ops/supabase-keepalive.sh`, `ops/spend-alert.sh`, `ops/daily-upload-check.mjs` | Run by `.github/workflows/supabase-keepalive.yml` (daily), `spend-alert.yml` (hourly), `daily-upload-check.yml` (daily); each skips with a notice until configured |
| `terraform/` | Root module: Vercel project (+ firewall bot protection), Supabase free project, engine host record. Every part **off** by default (`enable_web`, `enable_supabase`, `enable_engine`) |
| `terraform/modules/web-vercel/` | `vercel_project` (root `web/`), one sensitive server variable per name (refuses `NEXT_PUBLIC_*`), `vercel_firewall_config`: Bot Protection managed ruleset (`challenge`), bypass for `/api/internal/*` and the daily check header |
| `terraform/modules/supabase-prod/` | `supabase_project`, free tier (no `instance_size`), `prevent_destroy` |
| `terraform/modules/engine-host/` | Documented null module: the VPS is not managed by Terraform (no provider, no resource) |
| `terraform/staging.tfvars.example` | Staging inputs without secrets (`OPS_DAILY_SPEND_CAP_USD = "2"`, `ENGINE_JOBS = "1"`) |

The hourly 24-hour expiry sweep runs from GitHub Actions (`.github/workflows/expire-sessions.yml`;
Vercel Hobby allows daily crons only). Pinned versions: Terraform `>= 1.9, < 2`; providers
`vercel/vercel ~> 3.17`, `supabase/supabase ~> 1.11` (exact versions and hashes in
`terraform/.terraform.lock.hcl`); Caddy image `caddy:2.10.2-alpine` (tls profile only).

## Checking it (no account needed)

```bash
cd infra/terraform
terraform fmt -recursive -check
terraform init -backend=false
terraform validate
# plan needs the owner's credentials (section 6 below); without them it stops at the providers
cd ../engine-vps
ENGINE_IMAGE=x ENGINE_SERVICE_TOKEN=x docker compose config -q
shellcheck deploy.sh ../ops/*.sh
```

## Owner runs these

Names only; every value is typed or pasted by the owner in their own shell or dashboard,
never into a file in git, a logged command line, or a chat. Shared secrets are made once
and used in two places (noted). `read -rs NAME && export NAME` keeps a value off the
screen and out of shell history.

### 0. Secrets to make once

```bash
umask 077
openssl rand -hex 32 > ~/.is-engine-service-token   # ENGINE_SERVICE_TOKEN: Vercel + VPS .env
openssl rand -hex 32 > ~/.is-cron-secret            # CRON_SECRET: Vercel + GitHub secret
openssl rand -hex 32 > ~/.is-ops-check-token        # OPS_CHECK_TOKEN: GitHub secret + Terraform
openssl rand -hex 32 > ~/.is-counter-salt           # OPS_COUNTER_KEY_SALT: Vercel only
```

### 1. Supabase (free plan)

1. Dashboard: new project on the **Free** plan (or Terraform, section 6, with
   `-var enable_supabase=true`). Database > Extensions: enable `vector`.
2. Migrations, in order (operator shell; `SUPABASE_DB_URL` from Settings > Database):
   ```bash
   read -rs SUPABASE_DB_URL && export SUPABASE_DB_URL
   for f in $(ls db/migrations/*.sql | grep -v '\.down\.sql$' | sort); do
     psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f "$f"
   done
   psql "$SUPABASE_DB_URL" -c "SELECT version FROM schema_migrations ORDER BY 1;"   # ten rows, 0001 … 0010
   ```
3. Storage: a **private** bucket named as `SUPABASE_STORAGE_BUCKET` with **file size limit
   20 MiB (20971520 bytes)** and **allowed MIME types `application/pdf`** only (D-076: the
   browser PUTs sets over 4 MB straight to this bucket); leave object versioning **off** (a
   deleted object must stay deleted). Dashboard: Storage > New bucket (Public off, "Restrict
   file upload size" 20 MB, "Allowed MIME types" `application/pdf`); for an existing bucket,
   Storage > the bucket > Edit bucket. Or the Storage API (operator shell, the server secret
   key typed, not echoed):
   ```bash
   read -rs SUPABASE_SECRET_KEY && export SUPABASE_SECRET_KEY
   curl -sS -X PUT "$SUPABASE_URL/storage/v1/bucket/$SUPABASE_STORAGE_BUCKET" \
     -H "apikey: $SUPABASE_SECRET_KEY" -H "Authorization: Bearer $SUPABASE_SECRET_KEY" \
     -H "content-type: application/json" \
     -d "{\"id\":\"$SUPABASE_STORAGE_BUCKET\",\"name\":\"$SUPABASE_STORAGE_BUCKET\",\"public\":false,\"file_size_limit\":20971520,\"allowed_mime_types\":[\"application/pdf\"]}"
   ```
   The project's global upload limit (Storage settings) must be at least 20 MiB (the free
   plan allows 50 MB).
4. Settings > API keys: the server secret key → Vercel `SUPABASE_SECRET_KEY`; create a
   **second** secret key for GitHub Actions → GitHub secret `SUPABASE_OPS_KEY` (revocable
   on its own).

### 2. Engine on the VPS

```bash
# on the VPS, once: Docker Engine + compose plugin + git; inbound firewall SSH only
sudo ufw default deny incoming && sudo ufw allow OpenSSH && sudo ufw enable
git clone <repository URL> ~/insurance-simplified
cd ~/insurance-simplified/infra/engine-vps
cp .env.example .env && chmod 600 .env && "$EDITOR" .env
#   ENGINE_SERVICE_TOKEN (~/.is-engine-service-token), ENGINE_WEB_URL (the app's https
#   origin), the KodeKey names ENGINE_ANTHROPIC_* / ENGINE_OPENAI_* / ENGINE_PRICE_*,
#   ENGINE_CLOUD_PROVIDERS, ENGINE_CLOUD_RETENTION_REVIEWED,
#   ENGINE_CLOUD_CUSTOMER_DOCUMENTS, ENGINE_SPEND_CAP_USD (unset = no model call).
#   Never GEMINI_API_KEY, GROQ_API_KEY, LLM_*, ENGINE_CACHE_DIR (deploy.sh refuses them).
./deploy.sh <git-sha>            # a commit on origin/main; exit 1 = rolled back
docker compose ps
docker compose logs --tail 50 worker
```

With `COMPOSE_PROFILES=tls` and `ENGINE_PUBLIC_HOST` (DNS to the VPS first) Caddy serves
the engine API over HTTPS (then also `sudo ufw allow 80,443/tcp`); only needed when the web
runs without `ENGINE_JOBS`. `ENGINE_SPEND_CAP_USD` is cumulative (its ledger is on the
`engine-state` volume): it is the engine's total paid budget until the ledger is reset.

### 3. Web on Vercel Hobby

```bash
cd web && vercel link            # the project; root directory web/
# one per name in infra/web-vercel/production.env.example; each prompts for its value
vercel env add SUPABASE_URL production
vercel env add SUPABASE_SECRET_KEY production --sensitive
vercel env add SUPABASE_STORAGE_BUCKET production
vercel env add ENGINE_URL production
vercel env add ENGINE_SERVICE_TOKEN production --sensitive     # ~/.is-engine-service-token
vercel env add ENGINE_JOBS production                         # 1
vercel env add CRON_SECRET production --sensitive              # ~/.is-cron-secret
vercel env add OPS_COUNTER_STORE production                   # postgrest
vercel env add OPS_COUNTER_KEY_SALT production --sensitive     # ~/.is-counter-salt
vercel env add OPS_DAILY_SPEND_CAP_USD production             # 2 for the preview
vercel env add OPS_COST_ENGINE_DOCUMENT_USD production
```

Leave `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` and `LANGFUSE_*` unset. Vercel account
settings: **opt out of AI model training** (the Hobby terms allow it otherwise; see
`docs/privacy-notice-draft.md`). `--sensitive` needs a recent Vercel CLI; otherwise mark the
variables Sensitive in the dashboard.

### 4. Bot protection keys

No third-party account or key: Vercel's own Bot Protection. With Terraform it comes with the
web project (`bot_protection_action = "challenge"`, `TF_VAR_ops_check_token` from
`~/.is-ops-check-token`). Without Terraform, the Vercel CLI, then the two bypass rules in the
dashboard (Firewall > Rules > custom rule, action Bypass: path starts with `/api/internal/`;
header `x-ops-check` equals the token):

```bash
vercel firewall managed-rulesets update bot-protection --action challenge --yes
vercel firewall publish
```

### 5. GitHub Actions secrets and variables

```bash
gh secret set CRON_SECRET       < ~/.is-cron-secret
gh secret set OPS_CHECK_TOKEN   < ~/.is-ops-check-token
gh secret set SUPABASE_OPS_KEY                                  # prompts: the GitHub Actions secret key
gh variable set APP_BASE_URL            --body "https://<app host>"
gh variable set SUPABASE_URL            --body "https://<project ref>.supabase.co"
gh variable set OPS_DAILY_SPEND_CAP_USD --body "2"
gh workflow run daily-upload-check.yml && gh workflow run supabase-keepalive.yml && gh workflow run spend-alert.yml
```

Until they are set, each schedule ends green with a "skipped" notice. Schedules run from the
default branch only, best effort; a public repository's schedules stop after 60 days without
activity; failure e-mails go to whoever last changed the workflow's cron line.

### 6. Terraform plan (stops here without the owner's credentials)

```bash
cd infra/terraform
read -rs VERCEL_API_TOKEN && export VERCEL_API_TOKEN
read -rs SUPABASE_ACCESS_TOKEN && export SUPABASE_ACCESS_TOKEN
read -rs TF_VAR_supabase_db_password && export TF_VAR_supabase_db_password
export TF_VAR_ops_check_token="$(cat ~/.is-ops-check-token)"
cp staging.tfvars.example staging.tfvars      # untracked; add the secret web_env values
terraform init
terraform plan -var-file=staging.tfvars -var enable_web=true -var enable_supabase=true \
  -var supabase_organization_id=<org slug> -var github_repository=<owner/name> -out=staging.tfplan
# review with the owner, then: terraform apply staging.tfplan
```

A state file can hold secret values: add a backend with encryption and locking in
`versions.tf` before the first apply; never commit state. Staging first; smoke test
(`docs/operations.md` §4 A-040) and the daily test upload; production only on the owner's yes.

### 7. KodeKey dashboard limit

Set the key's spend limit in the KodeKey dashboard no higher than `OPS_DAILY_SPEND_CAP_USD`
and `ENGINE_SPEND_CAP_USD`, one key for the VPS engine only (runbook: `docs/operations.md`
§4 "Budget alerts").
