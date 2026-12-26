# Runbook: launch commands and undo steps

Used by T005 and T026 to T031. Names only, never values. What has been run is only in `tasks.md`. If a step differs from `tasks.md`,
`tasks.md` wins. Checks after the launch: [quickstart.md](./quickstart.md).

**The way back for the code** is the tag `checkpoint/pre-v2.0` (51622c4). Pushing `main` runs tests only and
deploys nothing (D-138).

**Until the launch**, https://insurance-simplified-demo.vercel.app is still the old version and still sends
uploads to the engine on Starkwolf. Keep that server on until the quickstart passes; switched off sooner,
uploads on the public site fail.

## Settings decided by the owner (D-138, D-142)

| Setting | Where | Value |
| --- | --- | --- |
| AI for visitor uploads | engine | on, only for a visitor who ticks the consent box |
| `OPS_MONTHLY_SPEND_CAP_USD` | web | `5` (US dollars per UTC month, all visitors together; new in T045) |
| `OPS_DAILY_SPEND_CAP_USD` | web | `2` (per UTC day, inside the month) |
| `OPS_COST_ENGINE_DOCUMENT_USD` | web | `0.20`, the most one document may cost; 10 documents a day, 25 a month |
| `OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY` | web | `5` (also the default) |
| `ENGINE_MONTHLY_SPEND_CAP_USD` | engine | `5` (per UTC month; new in T045) |
| `ENGINE_SPEND_CAP_USD` | engine | `2` (per UTC day; a second lock behind the web's) |
| `ENGINE_DOCUMENT_COST_CAP_USD` | engine | `0.20`, equal to the web's number (highest measured: $0.127) |
| `ENGINE_JOBS` | web | `1` (background reading; an SBC takes about 2.6 minutes, too long for one web request) |

When a limit is reached, the visitor is told so. Nothing is ever shown as confirmed because a check
was skipped.

## 0. Bootstrap, once, by the owner (T005)

In your own Terminal, not through Claude. Needs Terraform 1.11 or later.

```sh
cd infra/terraform/bootstrap
aws configure set region us-east-2 --profile bootstrap-once # first: login asks for a region even with --region
aws login --profile bootstrap-once                         # pick akhil-admin in the browser; paste nothing more until it is done
export AWS_PROFILE=bootstrap-once
export TF_VAR_github_subject_prefix="$(gh api repos/{owner}/{repo}/actions/oidc/customization/sub --jq .sub_claim_prefix)"
export TF_VAR_vercel_team_slug=<the part after vercel.com/ in your team's address>
# the budget must be monthly and $20 before any plan; Terraform checks only the $20 (its AWS provider does not read the period)
aws budgets describe-budget --budget-name "My Monthly Cost Budget" \
  --account-id "$(aws sts get-caller-identity --query Account --output text)" \
  --query 'Budget.[TimeUnit,BudgetLimit.Amount,BudgetLimit.Unit]' --output text   # expect: MONTHLY  20.0  USD; else stop
terraform init
terraform plan -out=boot.tfplan                            # expect: 22 to add, 0 to change, 0 to destroy
terraform apply boot.tfplan                                # starts at once, asks nothing: the plan was the question
```

Don't sign in to `aws-view` while the browser is signed in as `akhil-admin`: the wrong pick would put admin rights in that profile.

Then move its state into the new bucket, so that it does not live only on the Mac (git ignores `*_override.tf`):

```sh
cat > backend_override.tf <<EOF
terraform {
  backend "s3" {
    bucket       = "$(terraform output -raw state_bucket)"
    key          = "boot/terraform.tfstate"
    region       = "us-east-2"
    use_lockfile = true
  }
}
EOF
terraform init -migrate-state
rm boot.tfplan terraform.tfstate terraform.tfstate.backup  # only after "terraform state list" still shows everything
```

In GitHub → **Settings**:

1. **Environments → New environment** → `production`. Required reviewers: you. "Prevent self-review": off. "Allow administrators to
   bypass": **off**. Deployment branches: **Selected branches**, `main` only.
   Check it before anything else below. It must print `AkhilTejaDoosari | self-review blocked: false | admin bypass: false`, then `main (branch)` alone:
   ```sh
   E=repos/AkhilTejaDoosari/insurance-simplified/environments/production
   gh api $E --jq '(.protection_rules[] | select(.type == "required_reviewers")) as $r | "\([$r.reviewers[].reviewer.login] | join(", ")) | self-review blocked: \($r.prevent_self_review) | admin bypass: \(.can_admins_bypass)"'
   gh api $E/deployment-branch-policies --jq '.branch_policies[] | "\(.name) (\(.type))"'
   ```
2. **Secrets and variables → Actions**: secret `AWS_ACCOUNT_ID`, 12 digits without dashes (a secret only so that the public logs hide it),
   and secret `ALERT_EMAIL`, the address that gets the budget and alarm emails. The first plan fails without it.
3. On the same page under **Variables**, two names, no secrets: `VERCEL_TEAM_SLUG` (the same as above) and `VERCEL_PROJECT` =
   `insurance-simplified-demo`. `APP_BASE_URL` exists already and must be the live site's https address without a slash at the end.
   For the spend alerts also `OPS_DAILY_SPEND_CAP_USD` = `2` and `OPS_MONTHLY_SPEND_CAP_USD` = `5`.
4. **Last**, there too: `AWS_INFRA_READY` = `true`. Never before step 1: GitHub creates a missing environment by
   itself, without any approval rule. Until T006 is done, run only `proof`.

Do step 1a now. Then show that no key reached Terraform's state. The refresh comes first, because that is when a leak would happen:

```sh
terraform apply -refresh-only                              # still in infra/terraform/bootstrap; answer yes
cd ../../.. && bash infra/ops/state-key-check.sh           # expect "not in state" three times; prints names only
```

If it says FOUND IN STATE: stop, and replace that key at its provider. Then sign out: `aws logout --profile bootstrap-once`, delete that profile from `~/.aws/config`, and sign out in the browser.
Only then: `aws login --profile aws-view`, and before anyone uses it `aws sts get-caller-identity --profile aws-view --query Arn --output text` must end in
`user/aws-view`. If it ends in `akhil-admin`: `aws logout --profile aws-view` at once.

**Undo:** none needed; what it creates costs a few cents a month at most.

## 1a. Paste the keys (T005, and whenever a key changes)

Three parameters exist after bootstrap, each holding the word PLACEHOLDER:

- `/insurance-app/ENGINE_SERVICE_TOKEN`
- `/insurance-app/ENGINE_ANTHROPIC_API_KEY`
- `/insurance-app/ENGINE_GEMINI_PAID_API_KEY`

1. Sign in to the AWS console as `akhil-admin`. Top right: Region **US East (Ohio) us-east-2**.
2. Search for **Systems Manager** → **Parameter Store** (left menu).
3. Click the parameter's name → **Edit**.
4. Leave Tier **Standard** and Type **SecureString** as they are. Replace **Value** with the key, with no space or line break after it.
5. **Save changes**. Repeat for the other two.
6. Check: each one shows **Version 2** or higher. Don't click "Show decrypted value" while sharing your screen.
7. **Sign out.**

`ENGINE_SERVICE_TOKEN` must be the same value as in Vercel. A running engine uses a changed key only after a restart. Terraform never puts the
placeholder back and never stores a real value.

## 1. AWS, from Terraform (T026)

Nothing on the Mac can change AWS. Every change goes the same way:

1. Push to `main`. GitHub → **Actions** → the `infra` run shows the plan.
2. Read it. Anything not in [contracts/aws-resources.md](./contracts/aws-resources.md) means: reject.
3. Open the waiting run → **Review deployments** → `production` → **Approve and deploy**.

The bootstrap stack is the one exception: the owner applies it once as `akhil-admin`, then signs out (T005).
Looking: `--profile aws-view`.

An address for the engine with HTTPS (Caddy gets the certificate). **The web needs this address:**
comparisons call the engine directly (`ENGINE_URL`, `web/app/lib/engine/compare.ts`), even when
uploads are read by the background worker.

**Undo:** run the `infra` workflow with `destroy` and approve it. It removes the main stack only. The bootstrap stack, the budget and the anomaly alert stay.

**To stop all server cost at once:** run the `infra` workflow with `stop` and approve it. It removes the Vercel role's start permission
and stops the server. The
address, disk and images still cost about $5.40 a month until the stack is destroyed.

## 2. Engine on the EC2 server (T027)

Nothing is typed on the server. The run of **Engine release** that starts with every push to `main` that changes the engine builds, scans and, after your approval,
publishes the image, wakes the server and runs `infra/engine-vps/deploy.sh` there.

1. GitHub → **Settings → Secrets and variables → Actions → Variables**: `ENGINE_PUBLIC_HOST` = the engine's host name, without `https://`.
   Without it the run ends after the scan. The name must already point at the fixed address (step 1).
   A DuckDNS name works (owner 2026-12-26): make a new one, not the old Starkwolf name, and type the fixed address into its IP field
   on duckdns.org. The address never changes, so no updater is needed. Let's Encrypt counts each DuckDNS name on its own.
2. The settings (models, prices, providers, caps) are in `infra/engine-vps/live.settings`, in git. `ENGINE_CLOUD_RETENTION_REVIEWED` is
   `anthropic,gemini_paid` since the owner accepted both accounts' data-retention terms (T044); emptied, no AI model is called. A changed setting goes live with the next approved release.
3. The three keys come from Parameter Store at every start (step 1a). The monthly limits in both provider consoles are T044.
4. GitHub → **Actions** → **Engine release** → the newest run on `main` (or **Re-run all jobs**) → **Review deployments** → approve.

**Before AI is on:** the privacy page is public (T025).

After the 360 minutes of a day are used up, a wake lasts about a minute, so release on the next day.

**Undo:** a release that does not become healthy goes back to the previous version by itself. Otherwise revert the commit, push and approve
that release. To stop AI only: empty `ENGINE_SPEND_CAP_USD` in `live.settings` and release.

## 3. Database, with the web (T028)

The AWS database starts empty, and the website's release creates its tables from `web/migrations/` (D-149). Nothing is copied: visitor data
lives 24 hours. The owner's yes is for the file `20261226233000_first_tables.sql`. The names to set: `DATABASE_PROVIDER` = `amplify`; no
`SUPABASE_*` name on AWS. The environment's role permissions must be on **full**, or the site loses S3 and the engine's server (AWS's
default lets it reach only its database).

If the database is paused (limit reached, or 7 days unused): `aws amplifygen3 backend resume`, through an approved workflow.

**Undo:** the old site never left Supabase, so nothing has to go back. Rolling the website back does not remove the tables.

## 4. Sample, after the engine and before the web (T029)

Replaces the two student plans with the two State Health Plan SBCs. Needs the hosted project's
`SUPABASE_URL` and `SUPABASE_SECRET_KEY` in the shell, and the S3 names and seeding option that T017 adds
(the script writes to `SUPABASE_STORAGE_BUCKET`; an approved workflow run then copies `samples/` to S3, so the Mac needs no AWS access).

```sh
cd web && ./node_modules/.bin/tsx scripts/seed-demo/seed.ts \
  --pdf-dir ../.local/corpus --extraction-dir ../.local/eval-out/b5/C/C-r1-sbc/extractions \
  --doc 85c5ad0d="State Health Plan - Savings Plan.pdf" \
  --doc b2ee39c5="State Health Plan - Standard Plan.pdf"
```

This saved reading has both deductibles; each of the final three runs missed a value the demo uses.
Expect `documents=2 pages=12`. It overwrites the hosted sample. Then GitHub → **Actions** → **Copy samples** → **Run workflow** → approve it. It needs the GitHub variable `SUPABASE_STORAGE_BUCKET`
(the bucket's name) next to the others. **Undo:** seed the old pair again and copy again.

## 5. Web on Vercel, after steps 2 to 4 (T030)

The Vercel CLI is not installed on this Mac (`npm i -g vercel`, then `vercel login`). Set `ENGINE_URL`
to the new HTTPS address, `ENGINE_SERVICE_TOKEN` to the engine's token, and the web names in the table
above. All names: `infra/web-vercel/production.env.example`. In the project's settings, **OIDC** (Vercel's identity tokens) must be on with issuer mode
**Team**; `AWS_REGION` must be typed as `us-east-2`, or Vercel fills in its own Region and uploads fail.

```sh
cd web && vercel link            # project insurance-simplified-demo, root web/
vercel env ls production         # names only
vercel deploy --prod
```

**Undo:** Vercel dashboard > Deployments > the previous one > Promote (it needs its old `ENGINE_URL`).

### 5a. Bot protection (before the site is shared)

Vercel's own, free, no account or key. The Terraform for it is switched off, so set it by hand. In the project: **Firewall**.

1. **Rules**: add two custom rules, action **Bypass**: path starts with `/api/internal/`; header `x-ops-check` equals the value of
   `OPS_CHECK_TOKEN`. Without them the hourly deletion, the engine's worker and the daily test upload are blocked.
2. **Rules → Bot Management → Bot Protection → Challenge**, then **Review Changes → Publish**. Command-line version: `infra/README.md` §4.

**Undo:** set Bot Protection to Off and publish.

### 5b. GitHub secrets for the scheduled jobs (right after the deploy)

GitHub → **Settings → Secrets and variables → Actions**. **A job without its value skips and still shows green.**

| Name | Kind | Used by |
| --- | --- | --- |
| `CRON_SECRET` | secret, the same value as in Vercel | the hourly deletion after 24 hours |
| `OPS_CHECK_TOKEN` | secret, the same value as in the firewall rule | daily test upload, health check |
| `SUPABASE_OPS_KEY` | secret, a second Supabase secret key | daily keep-alive, spend alerts |
| `SUPABASE_URL` | variable | daily keep-alive, spend alerts |

Then run **Expire sessions** by hand and open its log. It must show counts, not "skipped".

## If the live check fails

Undo step 5, then step 2.
