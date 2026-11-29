# infra/ — hosting as code (P8 skeleton, NOT applied)

Nothing in this folder has been applied. There is no state backend, no account, no
credential and no deploy job. Creating these files is not permission to deploy, push,
change cloud resources or enable billing (`docs/operations.md` §4 "Approval boundary").
The external-service spending limit is **$0** until the owner approves a budget.

| Path | What |
| --- | --- |
| `terraform/` | Root module: Vercel project for `web/`, the engine host, the production Supabase project. Every part is **off** by default (`enable_web`, `enable_engine`, `enable_supabase`). |
| `terraform/modules/web-vercel/` | `vercel_project` (root directory `web/`, Next.js) and one encrypted server variable per name. Refuses `NEXT_PUBLIC_*` names. |
| `terraform/modules/supabase-prod/` | `supabase_project` with `prevent_destroy`. Migrations and the bucket are operator steps (below). |
| `terraform/modules/engine-host/` | Stub with checks only: the host is an owner decision (Starkwolf VPS or a managed host). It lists what the real module must provide. |
| `terraform/staging.tfvars.example` | Staging inputs without secrets, including the staging daily spend cap `OPS_DAILY_SPEND_CAP_USD = "2"` (owner, 2026-11-29). Copy to an untracked `staging.tfvars` and add the secret values there. |

The durable rate-limit and spend counters are migration `db/migrations/0009_ops_counters.sql`
(owner-approved 2026-11-29; was `proposals/ops-counters.sql`). The 24-hour session expiry
runs hourly from GitHub Actions, not Vercel Cron (Vercel Hobby allows daily crons only;
owner, 2026-11-29): `.github/workflows/expire-sessions.yml` POSTs to
`/api/internal/expire-sessions` at minute 17 of every hour (UTC) and on manual dispatch
(`docs/operations.md` §2 "The schedule").

| Repository setting (Actions) | Kind | Value |
| --- | --- | --- |
| `CRON_SECRET` | secret | the same value as the web app's `CRON_SECRET` server variable |
| `APP_BASE_URL` | variable | the deployed app's https origin (no path) |

Until both are set the job ends with a "skipped" notice, not a failure. GitHub runs
schedules from the default branch only and best effort: a run can start late or be
dropped, and a public repository's schedules stop after 60 days without activity. Reads
refuse a session at 24 hours regardless, so a late run only delays the physical deletion.

Pinned versions: Terraform `>= 1.9, < 2`; providers `vercel/vercel ~> 3.17` and
`supabase/supabase ~> 1.11`, exact versions and hashes in `terraform/.terraform.lock.hcl`.

## Checking it (no account needed)

```bash
cd infra/terraform
terraform fmt -recursive -check
terraform init -backend=false     # downloads the pinned providers only
terraform validate
```

## How it would be applied (only after the owner's written yes)

1. Owner decisions first (PROGRESS.md §4): engine host; production AI provider and
   billing; daily spend cap value; Vercel plan (Hobby for now, owner 2026-11-29; Hobby is non-commercial, Pro is paid);
   Supabase plan (free projects pause after a week idle); state backend.
2. Add a backend block (for example an encrypted bucket with locking) in `versions.tf`.
   State can contain secret values: never commit it.
3. Credentials only in the operator's shell, never in files: `VERCEL_API_TOKEN`,
   `SUPABASE_ACCESS_TOKEN` (and the engine host's token once chosen).
4. Secret inputs at plan time only, e.g. `TF_VAR_supabase_db_password`, or in an
   untracked `staging.tfvars` copied from `terraform/staging.tfvars.example` (`web_env` is
   one map of the server variable names in `docs/operations.md` §3 and §4: the
   non-secret ones are in the example, the secret ones are added only in the copy).
5. Staging first: `terraform plan -var-file=staging.tfvars -var enable_supabase=true`
   then review the plan with the owner, then `terraform apply` of that saved plan.
6. Supabase operator steps after creation: enable `vector`, apply `db/migrations/` in
   order (`db/README.md`; 0009 creates the ops counters), create the private bucket, set
   `OPS_COUNTER_STORE=postgrest` and `CRON_SECRET` (the expiry sweep refuses to run
   without it); then the repository secret `CRON_SECRET` (same value) and the repository
   variable `APP_BASE_URL`, so the hourly workflow starts calling the sweep.
7. Then the engine host (once chosen), then the web project with `ENGINE_URL` set.
8. Smoke test (`docs/operations.md` §4 A-040) on staging; production only on the
   owner's yes. Budget alerts are warnings, not caps: the app's own daily spend cap
   (`OPS_DAILY_SPEND_CAP_USD`) and the engine's caps are the hard stops.
