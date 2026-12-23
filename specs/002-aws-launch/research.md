# Research: AWS Launch

Checked 2026-12-21; §1, §2 and §10 to §12 revised 2026-12-22. Items marked "to confirm" are settled by the named task before anything depends on them.

## 1. Server and price

- **Decision**: one EC2 server, t3.medium (4 GB), Amazon Linux 2023, 20 GB encrypted disk, a fixed public address, Docker
  Compose. **It sleeps when nobody uses it** (§10).
- **Rationale**: a read peaked at 276 MB for 10 pages and 607 MB for 43 pages; engine and worker each have a 2 GB limit.
  4 GB fits both. Running all month costs $36 with t3.medium and $21 with t3.small, so neither fits without sleeping.
- **CPU credits `standard`**: the default, `unlimited`, bills extra for long heavy work and would open the ceiling. **Confirmed 2026-12-22** (EC2 user
  guide, CPU credits): a t3.medium earns 24 credits an hour while it runs, each worth 1 minute of one full CPU, and keeps them for
  7 days after a stop. With `standard` there is never an extra charge; without credits it runs at 20% per CPU. A new T3 gets no
  starting credits, so **the very first start is slow**, and so is one after 7 days off (the daily test upload prevents that).
  **To confirm (T031)**: read time stays near 157 s, measured after the server has run for an hour.

Prices for us-east-2, from AWS's public price files, read 2026-12-22, before tax (**confirmed for T002**):

| Part | Price | A month |
|---|---|---|
| Fixed address (billed asleep or awake) | $0.005 an hour | $3.65 |
| Disk, 20 GB (billed asleep or awake) | $0.08 a GB | $1.60 |
| Keys in Parameter Store, standard tier | free | $0.00 |
| Images, uploads, state, logs (estimate) | about 0.5 GB of images at $0.10; the rest pennies | $0.15 |
| **AWS, asleep all month** | | **$5.40** |
| Server, expected: 1.5 hours a day | $0.0416 an hour | $1.87 |
| **AWS, expected** | | **about $7.30** |
| Server at the daily limit: 6 hours, 31 days | $0.0416 an hour | $7.74 |
| **AWS, at every limit** | | **about $13.10** |
| AI (Claude and Gemini, billed by them), at most | the $5 monthly cap | $5.00 |
| **Total, expected use of AWS and all of the AI cap** | | **about $12.30** |
| **Total, at every limit** | | **about $18.10** |

The owner's $20 is the total, AI included, so AWS may use at most $15. That is why the daily limit is 6 hours and not 8: with 8
the worst month would be $20.70. $5 of AI is at least 25 documents a month at the $0.20 each one reserves; the most a
measured document really cost was $0.127, but reservations are not given back.

- **Alternatives**: always on (over $20); no fixed address (saves $3.65, but the name must be changed at every wake and the
  certificate check can fail); ARM server t4g.medium at $0.0336 (saves pennies at these hours; the PDF readers are untested on it).

## 2. Budget exists; the stop is ours

- **Fact**: the owner made a $20 monthly budget and a $5 anomaly alert by hand on 2026-12-22.
- **Decision**: leave both outside Terraform. Importing would put them at risk in a later destroy for no gain. The `bootstrap`
  stack reads the budget by name and fails if it is missing. Two actions at $14 actual are attached to it by the main stack: one adds a policy that
  refuses `ec2:StartInstances` to the Vercel role, the other stops the server.
- **Limit of this**: AWS updates billing data some hours late, so the stop can be late. One more day costs at most $0.25 for the
  server, plus $0.17 for the fixed parts; $14 leaves $1 below the $15 that AWS may use. The budget itself counts AWS only: it does
  not see Claude or Gemini, whose own limits are T044.
- **Confirmed (T004)**: the action types (`APPLY_IAM_POLICY`, `RUN_SSM_DOCUMENTS` with `STOP_EC2_INSTANCES`); both must name an existing role
  or server. **Not documented**: that a finished action undoes itself in the new month; `resume` in `infra.yml` does it if not (T043).
- **Rationale**: FR-001 and FR-002 together need two stacks. S3 locking needs Terraform 1.10; today's files say 1.9.

## 3. Admin access and keys

- **Decision**: SSM Session Manager for admin, no SSH port. Keys in SSM Parameter Store as SecureString, standard tier
  (free; Secrets Manager costs $0.40 a secret). The bootstrap stack creates each one with a placeholder, and the
  owner pastes the real value in the AWS console as admin (D-146). The server reads them into a memory-only file.
- **Checked in the provider's code (6.75.0)**: a plain `value` with `ignore_changes` is not enough, because every refresh reads the real
  key and saves it in the state file. `value_wo` (write-only) never saves it, but Terraform must still be allowed to read the
  parameter. So the keys are in bootstrap, which only the owner applies, and every GitHub role is denied reading them.
- **T007**: the default AWS key for SecureString costs nothing. AWS's Parameter Store guide says reading needs `kms:Decrypt`, and does not say
  whether its own key grants it by itself under a boundary; so role and boundary name it, only through Parameter Store. Proven at the first deploy (T027).
- **Server role**: read the parameters under `/insurance-app/`, pull images, write logs, SSM. No S3 access: the worker gets PDFs from the web app.
- **Note**: only the server itself uses its identity service (keys, registry, logs), no container does, so the hop limit is 1 and version 2 is required
  (changed 2026-12-23, was 2). A container that reads a visitor's PDF can't get the server's role.

## 4. Uploads on S3

- **Decision**: a third adapter behind the existing `ObjectStore`, `PrefixObjects` and `SampleObjectStore` interfaces, chosen
  by `OBJECT_STORE_PROVIDER=s3`. Create-only writes use S3's "only if absent" condition. Browser uploads use a signed
  PUT that fixes the key, type and exact size.
- **Access from Vercel**: Vercel gives each function an identity token; AWS exchanges it for short-lived access to one role
  (`awsCredentialsProvider` from `@vercel/oidc-aws-credentials-provider`). The role trusts only this project's production
  environment.
- **The free plan includes it (T013, read 2026-12-23)**. vercel.com/docs/oidc/aws and /docs/oidc/reference both say: "Secure backend
  access with OIDC federation is available on all plans", linking to vercel.com/docs/plans, which says: "Vercel offers multiple
  account plans: Hobby, Pro, and Enterprise." The word Hobby is not in the first sentence itself. A real token on this account is
  proven only by the live check.
- **The token in team issuer mode** (vercel.com/docs/oidc/reference): `iss` = `https://oidc.vercel.com/[TEAM_SLUG]`, `aud` =
  `https://vercel.com/[TEAM_SLUG]`, `sub` = `owner:[TEAM_SLUG]:project:[PROJECT_NAME]:environment:production`. A preview says
  `preview` there, so it does not match. Function tokens last 2 hours. Renaming the team or project changes these values and
  locks the web app out until the role is updated. The mode is a setting of the project and must be "Team".
- **`AWS_REGION` must be set in Vercel**: otherwise Vercel fills in the region where the function runs (vercel.com/docs/oidc/aws),
  which is not the bucket's.
- **Deletion**: S3's own rule works in whole days and can lag, so it is only the second net (1 day on `sessions/`). The hourly
  sweep stays the promise. Versioning stays off, so a deleted file is gone.
- **The switch**: the new web version deletes only from S3, so files left in Supabase Storage from before must be removed
  separately 24 hours later (FR-014).
- **Alternatives**: keep Supabase Storage (recommended to the owner; the owner chose S3).
- Source: vercel.com/docs/oidc/aws, vercel.com/docs/oidc/reference.

## 5. HTTPS

- **Decision**: Caddy, already in the Compose file, gets the certificate by itself. The owner points a name (for example
  `engine.<domain>`) at the fixed address. The web calls it for comparisons.
- **Alternatives**: AWS load balancer (monthly cost bigger than the server's).

## 6. Releases

- **Decision**: a push runs today's checks plus `pip-audit` and `npm audit`. On `main`, a second workflow builds the image,
  scans it with Trivy, then waits in the GitHub environment `production` for the owner's approval, pushes it to ECR through
  GitHub's identity and runs `deploy.sh` on the server through SSM. The script's existing health check and rollback stay.
- **Blocking level**: high and critical weaknesses that have a fix. Exceptions need a dated line in the scan's ignore file.

## 7. Monitoring

- **Decision**: container logs go to CloudWatch (14 days). The engine writes one JSON line per request and document
  with numbers only; CloudWatch metric filters turn them into the dashboard and alarms; SNS sends the email.
- **Kept**: the existing GitHub jobs for site health, daily spend and the sweep.
- **Alternatives**: Prometheus and Grafana (the owner chose CloudWatch).

## 8. HealthCare.gov key

Belongs to the Plan Finder, which is paused (D-142); listed in `specs/001-plan-finder-agent/tasks.md`.

## 9. Destroy and rebuild really work

T007 set these in Terraform (`force_destroy`, `force_delete`, `force_detach_policies`); T035 proves them on the real thing.

- A bucket with files and a registry with images refuse to be destroyed unless the setup allows it. **Decision**: allow removal with contents for the uploads bucket and registry (contents live 24
  hours at most, or can be rebuilt). The keys in Parameter Store are not part of the setup and stay.
- **Rebuild list**: apply → owner points the domain at the new fixed address → publish the image
  → deploy → seed the sample → checklist. Visitors' files in the bucket are lost, so do it when nobody is using the site.
- The budget and anomaly alert are outside Terraform; the state bucket, deployer role and identities are in the other stack. All stay.

## 10. Sleep and wake

- **Wake**: the web app starts the server through its short-lived Vercel role when a visitor starts an upload or opens the sample's
  comparison. Opening a page is not enough. `POST /api/engine/wake` uses the existing rate limits,
  plus at most 40 wakes a day counted in `ops_counters`.
- **After a wake**: `boot.sh` runs as a system service: it reads the keys from Parameter Store into a memory-only file (lost at
  every sleep, on purpose) and starts Compose. Upload jobs already wait in the database, and the worker picks them up.
- **Sleep**: `idle-stop.sh` runs every minute on the server. No job in progress and no engine request except health checks for
  20 minutes: it shuts down, and AWS treats that as "stop". Minutes per UTC day are kept on the disk; after 6 hours it stops
  after the current job, and again right after any later wake that day. It needs no AWS permission.
- **What today's code gets wrong when the engine sleeps** (found 2026-12-22):
  - `web/app/lib/engine/meta.ts` hides AI consent when the engine does not answer, so the first visitor would get no AI reading;
  - `web/app/api/compare/route.ts` answers 503 at once;
  - `web/app/api/ready/route.ts` and `infra/ops/health-alert.mjs` report a sleeping engine as a failure every 15 minutes.
- **Kept**: the daily test upload wakes the server once a day, so a broken wake is found within a day. It also gives the
  certificate a daily chance to renew.
- **To confirm (T031)**: the wake time. 2 minutes is an estimate, not a measurement.

## 11. Web on Vercel

- **Decision**: unchanged: `web/` stays on Vercel's free plan. It is always on, so the home page and accuracy page never wait.
- **Distance**: the database stays in us-east-1 with the web functions; the engine and uploads are in us-east-2. Database and web
  stay side by side, which matters most, because the web makes many small database calls and few engine calls.

## 12. Who may change AWS

- **Decision**: [contracts/deployer-role.md](./contracts/deployer-role.md). Looking uses `aws-view`, which no role trusts. Changes run
  only in GitHub Actions after the owner's Approve; admin applies bootstrap once (D-145).
- **Checked 2026-12-22** in GitHub's documentation: required reviewers are free for public repositories; the identity of a job with an
  environment names the environment, not the branch; repositories created after 2026-07-15 use the format with numeric IDs (this one does).
- **Why a boundary**: a role that can create roles could otherwise create a stronger one and escape its own limits.
