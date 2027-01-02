# Runbook: launch commands and undo steps

Used by T005 and T026 to T031. Names only, never values. What has been run is only in `tasks.md`. If a step differs from `tasks.md`,
`tasks.md` wins. Checks after the launch: [quickstart.md](./quickstart.md).

**The way back for the code** is the tag `checkpoint/pre-v2.0` (51622c4). Pushing `main` runs tests and
builds; nothing goes live without your Approve click (D-138).

**The live site is https://insurance-simplified.amplify.app** (since 2026-12-27). Until T050,
https://insurance-simplified-demo.vercel.app is still the old version and sends its uploads to the engine on
Starkwolf: once that server is off (T036), uploads on the old site fail.

## Settings decided by the owner (D-138, D-142)

| Setting | Where | Value |
| --- | --- | --- |
| AI for visitor uploads | engine | on, only for a visitor who ticks the consent box |
| `OPS_MONTHLY_SPEND_CAP_USD` | web | `15` (US dollars per UTC month, all visitors together; D-157) |
| `OPS_DAILY_SPEND_CAP_USD` | web | `2` (per UTC day, inside the month). `15` while testing: back to `2` before the public release (D-157) |
| `OPS_COST_ENGINE_DOCUMENT_USD` | web | `0.30`, the most one document may cost; 6 documents a day, 50 a month |
| `OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY` | web | `5` (also the default). Set to `100` in `infra/ops/web.settings` while testing: back to `5` before the public release (D-155) |
| `ENGINE_MONTHLY_SPEND_CAP_USD` | engine | `15` (per UTC month; D-157) |
| `ENGINE_SPEND_CAP_USD` | engine | `2` (per UTC day; a second lock behind the web's). `15` while testing, as above |
| `ENGINE_DOCUMENT_COST_CAP_USD` | engine | `0.30`, equal to the web's number (D-153) |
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
3. On the same page under **Variables**: `APP_BASE_URL` exists already and must be the live site's https address without a slash at the end.
   For the spend alerts also `OPS_DAILY_SPEND_CAP_USD` and `OPS_MONTHLY_SPEND_CAP_USD`, the same numbers as `infra/ops/web.settings`.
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

## 0b. Bootstrap a second time, by the owner (T048)

Done once already: step 0. This adds the website's release role, lets the website write its own log, and removes Vercel's access to AWS. Only after PR 6
is merged, in your own Terminal, in the checkout that has `backend_override.tf`:

```sh
git switch main && git pull --ff-only
cd infra/terraform/bootstrap
aws configure set region us-east-2 --profile bootstrap-once
aws login --profile bootstrap-once                         # pick akhil-admin in the browser
export AWS_PROFILE=bootstrap-once
export TF_VAR_github_subject_prefix="$(gh api repos/{owner}/{repo}/actions/oidc/customization/sub --jq .sub_claim_prefix)"
terraform init
terraform plan -out=boot.tfplan                            # expect: 5 to add, 1 to change, 1 to destroy
```

To add: the role `insurance-boot-github-web` and its policy, the role `insurance-boot-timer` and its policy, and AWS's own role for API destinations. To change: the policy `insurance-boot-boundary`. To destroy: Vercel's identity provider, and
nothing else. Any other line: stop and show it to Claude. Only then:

```sh
terraform apply boot.tfplan                                # starts at once, asks nothing
rm boot.tfplan
aws logout --profile bootstrap-once
```

Sign out in the browser too. Then run `infra` with mode `proof` and approve it, and on the Mac `bash infra/ops/aws-proof.sh view`: everything refused.

**Undo:** the old site does not use this access. To take the new role away, revert the commit and apply again the same way.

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

`ENGINE_SERVICE_TOKEN` must be a **new** value, never the old site's: until step 5.4 the new engine asks the old site for work, and with
the same token it would take old visitors' documents. With a new one it is refused and waits. It must be the same value as the secret of that name in GitHub's `production` environment (step 5). A running engine uses a changed key only after a restart. Terraform never puts the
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

**To stop all server cost at once:** run the `infra` workflow with `stop` and approve it. It removes the website role's start permission
and stops the server. The
address, disk and images still cost about $5.40 a month until the stack is destroyed.

## 2. Engine on the EC2 server (T027)

Nothing is typed on the server. The run of **Engine release** that starts with every push to `main` that changes the engine builds, scans and, after your approval,
publishes the image, wakes the server and runs `infra/engine-vps/deploy.sh` there.

1. GitHub → **Settings → Secrets and variables → Actions → Variables**: `ENGINE_PUBLIC_HOST` = `insurance-simplified-engine.duckdns.org`.
   Without it the run ends after the scan. The name must already point at the fixed address (step 1).
   The owner made this DuckDNS name on 2026-12-27; it holds a placeholder until the owner types the fixed address into its IP field
   on duckdns.org and presses **update ip**. Never change `starkwolf-insurance`: the old site uses it. The address never changes, so no updater is needed. Let's Encrypt counts each DuckDNS name on its own.
2. The settings (models, prices, providers, caps) are in `infra/engine-vps/live.settings`, in git. `ENGINE_CLOUD_RETENTION_REVIEWED` is
   `anthropic,gemini_paid` since the owner accepted both accounts' data-retention terms (T044); emptied, no AI model is called. A changed setting goes live with the next approved release.
3. The three keys come from Parameter Store at every start (step 1a). The monthly limits in both provider consoles are T044.
4. GitHub → **Actions** → **Engine release** → the newest run on `main` (or **Re-run all jobs**) → **Review deployments** → approve.

**Before AI is on:** the privacy page is public (T025).

After the 360 minutes of a day (720 while testing, D-158) are used up, a wake lasts about a minute, so release on the next day.

**Undo:** a release that does not become healthy goes back to the previous version by itself. Otherwise revert the commit, push and approve
that release. To stop AI only: empty `ENGINE_SPEND_CAP_USD` in `live.settings` and release.

## 3. Database, with the web (T028)

The AWS database starts empty, and the website's release creates its tables from `web/migrations/` (D-149). Nothing is copied: visitor data
lives 24 hours. The owner's yes is for the file `20261226233000_first_tables.sql`. The names to set: `DATABASE_PROVIDER` = `amplify`; no
`SUPABASE_*` name on AWS. The release sets all this, and the role permissions to **full**: AWS's default would keep the site from S3 and the engine's server.

If the database is paused (limit reached, or 7 days unused): run **Website release** with mode `resume` and approve it.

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

## 5. Website on AWS Amplify, after steps 0b and 2 to 4 (T030)

Every push to `main` that changes the website builds it, waits for CI and, after your approval, publishes exactly that build
(`.github/workflows/web-release.yml`). Nothing is typed in AWS. The settings that are not secret are in `infra/ops/web.settings`.

1. GitHub → **Settings → Environments → production → Environment secrets**, two secrets:
   - `ENGINE_SERVICE_TOKEN`: the same value as in AWS Parameter Store (step 1a);
   - `OPS_COUNTER_KEY_SALT`: a new random value, from `openssl rand -hex 32`.
   `CRON_SECRET` exists already as a repository secret and stays the same, because the old site uses it too.
2. The same **Settings** → **Secrets and variables → Actions → Variables**: `AWS_WEB_READY` = `true`.
3. **Actions → Website release → Run workflow** (mode `release`), then **Review deployments** → approve. The first run also makes the app and
   its empty database. It ends with the new address and sets AWS's hourly timer for the deletion. If its check fails, there is no older version to go back to; the old site is untouched.
4. Variables again: `OLD_SITE_URL` = the old address now in `APP_BASE_URL`, then `APP_BASE_URL` = the new address, both without a slash at
   the end. The hourly deletion then cleans both sites.
5. Approve two more runs, in this order, because both hold the site's address: **infra** (mode `apply`; the browser may then upload to
   S3) and **Engine release** (**Re-run all jobs**; the engine then takes its work from the new site).
6. Run **Expire sessions** by hand and open its log. It must show counts for both sites, not "skipped". Then AWS console → EventBridge → **Rules** → `insurance-app-hourly` → **Monitoring**: after the next minute 17 it shows a call without a failure.

Uploads work only after 5. Share the address only after the whole quickstart passes.

**Bot protection:** Vercel's challenge does not exist here (D-148). The app's own limits stay.

**Undo:** set `APP_BASE_URL` back to the old address and empty `OLD_SITE_URL`. A later version that fails its check goes back by itself; otherwise
revert the commit, push and approve. Tables that a release changed stay changed.

### 5a. GitHub secrets for the scheduled jobs

**A job without its value skips and still shows green.** `CRON_SECRET`: the hourly deletion and warnings. `OPS_CHECK_TOKEN`: only for Vercel's
firewall, not needed on AWS. `SUPABASE_OPS_KEY` and the variable `SUPABASE_URL`: only the old site's keep-alive and spend alerts, until T050.

## If the live check fails

Undo step 5, then step 2.
