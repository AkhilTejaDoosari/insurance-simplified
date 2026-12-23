# infra/ — hosting as code (P8; NOT applied, nothing deployed)

Nothing in this folder has been applied or deployed. There is no state backend and no
deploy job. Creating these files is not permission to deploy, push, change cloud
resources or enable billing (`docs/operations.md` §4 "Approval boundary").

**Owner 2026-12-21 (D-138): Starkwolf is retired; never deploy there.** The engine goes to AWS in
Phase 5 (`../specs/002-aws-launch/`, commands in `../specs/002-aws-launch/runbook.md`). The VPS steps below stay as reference
for the Docker Compose setup, which AWS reuses.

**AWS (002, in progress; nothing applied).** One Region, us-east-2. Look with `--profile aws-view`; changes run
only in GitHub Actions after the owner clicks Approve (002 T004); never as admin, except the one bootstrap apply by the owner (002 T005). Limits and prices:
`docs/operations.md` §4 "AWS hosting". The $20 budget and the $5 anomaly alert were made by hand: never add them here.

**Owner defaults (2026-11-30, engine host replaced):** web on **Vercel Hobby**; engine as **Docker on the owner's
VPS ("Starkwolf")**, deployed by the owner with `engine-vps/deploy.sh`; **Supabase free
tier** with a daily keep-alive. User uploads: local readers, plus Claude/GPT only with the
user's consent, under the **$2/day** cap ("busy, try again later" when it is used up), through
**direct provider accounts the owner chooses** (owner #44, 2026-12-02: KodeKey is for
evaluation only; `deploy.sh` refuses it while user documents are approved for the cloud).
Free Groq/Gemini never see an upload (D-045, enforced in code).

| Path | What |
| --- | --- |
| `engine-vps/docker-compose.yml` | Engine API + job worker from one image; no published port; read-only root; limits; `/health`; ledgers on a volume; optional `tls` profile (Caddy, 80/443) for the synchronous read path only |
| `engine-vps/.env.example` | Variable NAMES the engine host needs (copy to an untracked `.env`, chmod 600) |
| `engine-vps/providers/direct.env.example`, `providers/kodekey-evaluation.env.example` | The two paid-model configurations, names only (owner #44): direct Anthropic + OpenAI accounts for user uploads; KodeKey for evaluation only. Switching: §2a below |
| `engine-vps/deploy.sh` | `deploy.sh <git-sha>`: build that commit's `engine/`, `docker compose up -d`, wait for `/health`, roll back to the previous image on failure |
| `engine-vps/Caddyfile` | Used only with `COMPOSE_PROFILES=tls` |
| `web-vercel/production.env.example` | Server-only variable NAMES for the web app on Vercel (no `NEXT_PUBLIC_*`) |
| `ops/supabase-keepalive.sh`, `ops/spend-alert.sh`, `ops/daily-upload-check.mjs` | Run by `.github/workflows/supabase-keepalive.yml` (daily), `spend-alert.yml` (hourly), `daily-upload-check.yml` (daily); each skips with a notice until configured |
| `terraform/` | Root module: Vercel project (+ firewall bot protection), Supabase free project (both **off** by default: `enable_web`, `enable_supabase`) and the AWS part, which only GitHub Actions applies |
| `terraform/bootstrap/` | AWS, applied once by the owner (002 T005): state bucket, GitHub roles, `terraform-deployer`, Region lock, key names. Not applied yet |
| `ops/infra.sh`, `ops/aws-proof.sh` | Steps of `.github/workflows/infra.yml` (plan, Approve, apply; stop, resume, destroy) and the proof that the limits hold |
| `terraform/modules/web-vercel/` | `vercel_project` (root `web/`), one sensitive server variable per name (refuses `NEXT_PUBLIC_*`), `vercel_firewall_config`: Bot Protection managed ruleset (`challenge`), bypass for `/api/internal/*` and the daily check header |
| `terraform/modules/supabase-prod/` | `supabase_project`, free tier (no `instance_size`), `prevent_destroy` |
| `terraform/modules/engine-aws/` | Network, firewall, one server (t3.medium), its role, fixed address, image registry, the $14 stop of the server |
| `terraform/modules/uploads-s3/` | Uploads bucket (private, encrypted, 1-day rule), the web app's role for Vercel, the $14 block on waking |
| `terraform/modules/monitoring/` | Log groups (14 days), numbers from log lines, dashboard, alarms, email topic |
| `terraform/allowed-resources.txt` | The only AWS resource types a plan may hold; `ops/infra.sh` refuses any other |
| `terraform/staging.tfvars.example` | Staging inputs without secrets (`OPS_DAILY_SPEND_CAP_USD = "2"`, `ENGINE_JOBS = "1"`) |

The hourly 24-hour expiry sweep runs from GitHub Actions (`.github/workflows/expire-sessions.yml`;
Vercel Hobby allows daily crons only). Pinned versions: Terraform `>= 1.10, < 2` (state locking in
S3); providers `vercel/vercel ~> 3.17`, `supabase/supabase ~> 1.11`, `hashicorp/aws ~> 6.75` (exact versions and hashes in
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
   20 MiB (20971520 bytes)** and **allowed MIME types `application/pdf` and `application/json`** only (D-076: the
   browser PUTs sets over 4 MB straight to this bucket; D-081: the sample template's `samples/v1/template.json`;
   the upload finish step still checks that every uploaded file's bytes are a PDF); leave object versioning **off** (a
   deleted object must stay deleted). Dashboard: Storage > New bucket (Public off, "Restrict
   file upload size" 20 MB, "Allowed MIME types" `application/pdf`, `application/json`); for an existing bucket,
   Storage > the bucket > Edit bucket. Or the Storage API (operator shell, the server secret
   key typed, not echoed):
   ```bash
   read -rs SUPABASE_SECRET_KEY && export SUPABASE_SECRET_KEY
   curl -sS -X PUT "$SUPABASE_URL/storage/v1/bucket/$SUPABASE_STORAGE_BUCKET" \
     -H "apikey: $SUPABASE_SECRET_KEY" -H "Authorization: Bearer $SUPABASE_SECRET_KEY" \
     -H "content-type: application/json" \
     -d "{\"id\":\"$SUPABASE_STORAGE_BUCKET\",\"name\":\"$SUPABASE_STORAGE_BUCKET\",\"public\":false,\"file_size_limit\":20971520,\"allowed_mime_types\":[\"application/pdf\",\"application/json\"]}"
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
#   origin); the paid-model block from ONE profile in providers/ (section 2a):
#   ENGINE_ANTHROPIC_* / ENGINE_OPENAI_* / ENGINE_PRICE_*, ENGINE_CLOUD_PROVIDERS,
#   ENGINE_CLOUD_RETENTION_REVIEWED, ENGINE_CLOUD_CUSTOMER_DOCUMENTS,
#   ENGINE_SPEND_CAP_USD and ENGINE_MONTHLY_SPEND_CAP_USD (either unset = no model call). Empty block = local readers only.
#   Never GEMINI_API_KEY, GROQ_API_KEY, LLM_*, ENGINE_CACHE_DIR (deploy.sh refuses them).
./deploy.sh <git-sha>            # a commit on origin/main; exit 1 = rolled back
docker compose ps
docker compose logs --tail 50 worker
```

With `COMPOSE_PROFILES=tls` and `ENGINE_PUBLIC_HOST` (DNS to the VPS first) Caddy serves
the engine API over HTTPS (then also `sudo ufw allow 80,443/tcp`). The web needs that address even
with `ENGINE_JOBS=1`: comparisons call `ENGINE_URL` directly. `ENGINE_SPEND_CAP_USD` counts per UTC day,
`ENGINE_MONTHLY_SPEND_CAP_USD` per UTC month (their ledger is on the `engine-state` volume).

### 2a. Paid models: direct accounts (user uploads) or KodeKey (evaluation only)

Owner #44 (2026-12-02): KodeKey is for evaluation only; the owner decides the direct
provider accounts for the preview's user uploads. Two configurations, names only:

| Profile | For | Base URLs | `ENGINE_CLOUD_CUSTOMER_DOCUMENTS` |
| --- | --- | --- | --- |
| none (block empty, the default) | local readers only, no model call, $0 | — | empty |
| `providers/direct.env.example` | **the preview's user uploads**: the owner's own Anthropic API account (Claude) and OpenAI API account (GPT); the engine needs both (Claude reads and judges, GPT judges what Claude proposed, D-034) | **empty** = `api.anthropic.com`, `api.openai.com/v1` | `approved` |
| `providers/kodekey-evaluation.env.example` | evaluation deployments on synthetic or public validation documents only | the gateway URLs from the KodeKey dashboard | **empty** (`deploy.sh` refuses KodeKey with a value) |

Switch (on the VPS, in `infra/engine-vps`):
1. Open `.env` (`"$EDITOR" .env`), clear every name of the paid-model block, then type the
   values of the chosen profile (its comments say which stay empty). For direct accounts:
   each account's API key, model names, its per-million-token prices
   (`ENGINE_PRICE_*`), `ENGINE_CLOUD_PROVIDERS=anthropic,openai`,
   `ENGINE_CLOUD_RETENTION_REVIEWED=anthropic,openai` only after reading and recording each
   account's data-retention terms, `ENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved`,
   `ENGINE_SPEND_CAP_USD`. Set each account's own spend limit in its console, no higher.
2. `./deploy.sh <the same git sha>` recreates both containers with the new values (it
   refuses a KodeKey base URL while `ENGINE_CLOUD_CUSTOMER_DOCUMENTS` has a value).
3. To stop every model call at once: empty `ENGINE_SPEND_CAP_USD` (or the whole block) and
   run `./deploy.sh` again; the web's `OPS_DAILY_SPEND_CAP_USD` can also be set to 0.
4. Revoke the replaced key in its provider's console. The privacy notice
   (`docs/privacy-notice-draft.md`) must name the providers actually used (§4 #48).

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
vercel env add OPS_MONTHLY_SPEND_CAP_USD production           # 5; unset = no paid call
vercel env add OPS_COST_ENGINE_DOCUMENT_USD production
```

Leave `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` and `LANGFUSE_*` unset. `--sensitive` needs
a recent Vercel CLI; otherwise mark the variables Sensitive in the dashboard.

**Opt out of AI model training (owner #45, before the first deploy).** Hobby teams are opted
in by default. In the Vercel dashboard: **Team Settings** (top left of the dashboard, the
team, *not* Account Settings) > **Data Preferences** > switch from Opt-In to **Opt-Out**.
Project-level choice exists only when the team setting is "Sharing" (then Project Settings);
opt the whole team out instead. Checked 2026-12-04 in Vercel's changelog
https://vercel.com/changelog/updates-to-terms-of-service-march-2026 ("Team Settings →
Data Preferences"; Hobby "opted in for AI model training by default") and the Terms of
Service https://vercel.com/legal/terms §3 (last updated 2026-10-19: "You may opt-out of
Model Training at any time by adjusting your Team account settings"). An opt-out applies
from then on. Not checked: the dashboard itself (no account access here); if the menu
differs, follow the Terms' "Team account settings" and record where it was. Vercel may
still use data to improve its products in ways that do not train a model (same changelog).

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
gh variable set OPS_MONTHLY_SPEND_CAP_USD --body "5"
gh workflow run daily-upload-check.yml && gh workflow run supabase-keepalive.yml && gh workflow run spend-alert.yml
```

Until they are set, each schedule ends green with a "skipped" notice. Schedules run from the
default branch only, best effort; a public repository's schedules stop after 60 days without
activity; failure e-mails go to whoever last changed the workflow's cron line.

### 6. Terraform plan (stops here without the owner's credentials)

**Reference only since 2026-12-23.** The stack now also holds the AWS part and keeps its state in the AWS state bucket, which no computer can
write to (`../specs/002-aws-launch/contracts/deployer-role.md`). The Vercel and Supabase projects exist, made by hand; managing them from
Terraform would need a stack of their own.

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

### 7. Provider spend limits

Direct accounts (user uploads): set each account's monthly spend limit in its own console no
higher than `ENGINE_SPEND_CAP_USD`, one key per deployment so it can be revoked alone.
KodeKey (evaluation deployments only, owner #44): the key's limit in the KodeKey dashboard,
same rule (runbook: `docs/operations.md` §4 "Budget alerts").
