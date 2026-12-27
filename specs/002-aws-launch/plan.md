# Implementation Plan: AWS Launch

**Branch**: `002-aws-launch` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Summary

Terraform builds one small EC2 server, off until a visitor needs it, that runs the existing Docker Compose setup (engine, worker, Caddy for HTTPS), a
private S3 bucket for uploads, the image registry, and CloudWatch for logs, dashboard and
alerts. Terraform changes AWS only from GitHub Actions, after the owner clicks Approve. A small separate stack holds the state file, the deployer and GitHub roles, the Region lock and the budget stop; it is built first and
never removed. The $20 budget and the anomaly alert already exist, made by hand. The web
app moves to AWS Amplify (D-148); it gets an S3 adapter behind the existing storage interfaces and reaches S3 with the short-lived
access of its own role. GitHub Actions scans, builds and publishes images and deploys after the
owner's approval. Commands and undo steps come from [runbook.md](./runbook.md).

## Technical Context

**Language/Version**: Terraform 1.10 or later (needed for state locking in S3), Bash, TypeScript 5 (`web/`), Python 3.12
(`engine/`)

**Primary Dependencies**: **New in `infra/`**: Terraform provider `hashicorp/aws`. **New in `web/`**: `@aws-sdk/client-s3`, `@aws-sdk/client-ec2` (start the
server, read its state),
`@aws-sdk/s3-request-presigner`, `@aws-amplifygen3/adapter-nextjs` (build only, D-148; it replaced `@vercel/oidc-aws-credentials-provider`). Nothing new in `engine/`. Exact versions are
pinned when added (T003, T014). **New in CI**: `pip-audit`, `npm audit`, Trivy (image scan), all pinned.

**Storage**: Postgres in AWS Amplify (D-149; was Supabase) · S3 for PDFs and the sample (**owner of PDF bytes changes from Supabase Storage
to S3**, approved by the owner 2026-12-21) · a disk volume on the server for the engine's spending records

**Testing**: `terraform fmt/validate/plan`; the storage contract suite run against both adapters; existing Vitest, pytest
and Playwright; the live-site checklist

**Target Platform**: AWS us-east-2 (D-148, D-149)

**Project Type**: infrastructure plus a storage adapter

**Performance Goals**: an SBC read in about the time measured today (157 s); asleep to ready in under 3 minutes (to be measured)

**Constraints**: ports 443 and 80 only; no SSH; no long-lived AWS keys; no EKS, RDS, NAT gateway or GPU; at most $30 a
month in total ($15 AWS, $15 AI, D-157); us-east-2 only, except Bedrock's `us.` Regions; AWS changes only through the approved GitHub workflow, never from the Mac, never admin

**Scale/Scope**: one server, at most 6 hours a day, at least 50 AI-read documents a month under the $15 cap

## Constitution Check

*GATE: passed before research and again after design.*

| Principle | How this plan meets it |
|---|---|
| I–II. Verification, false verified zero | The engine code does not change. SC-002 checks the live site shows the same confirmed values. |
| III. Measured | Each task names its proof; destroy and rebuild, port scan, rollback and alert email are really done, not assumed. |
| IV. Session scope, untrusted input | The S3 adapter sits behind the existing session checks and key rules. One-time upload addresses cover one key for a short time. |
| V. Private | Bucket private and encrypted; sweep unchanged; bucket rule as a second net; old store emptied; logs hold no content and last 14 days. |
| VI. Spending | The budget alert exists before any other resource. The server sleeps when unused, is limited to 6 hours a day, and is stopped at $14. AI: $15 a month, $2 a day (lifted while testing, D-157), $0.30 a document. |
| VII. Small changes | Compose file, Caddy, deploy script and storage interfaces are reused. No new service of our own. |
| Fixed boundaries | Web, engine and database on AWS (D-148, D-149); Starkwolf is switched off. |
| Approvals | `terraform apply` waits for the owner's click on Approve in GitHub. Every apply, migration, deploy, tag and push is its own task that waits for the owner's yes. |

**Rules in `docs/` that this feature changes** (T002 records them first): `docs/architecture.md` §1 and §3 (owner of PDF
bytes), `docs/operations.md` §2–4 (storage, hosting, alerts).

## Project Structure

### Documentation (this feature)

```text
specs/002-aws-launch/
├── spec.md · plan.md · research.md · data-model.md · quickstart.md (the live-site checklist) · runbook.md (commands and undo)
├── contracts/   aws-resources.md, deployer-role.md, storage.md, alerts.md
├── checklists/requirements.md
└── tasks.md     the board: tasks, Log, Spend, Parked
```

### Source Code (repository root)

```text
infra/
├── terraform/bootstrap/               NEW  state bucket, deployer and GitHub roles, Region lock, budget stop, identities, key names; never destroyed
├── terraform/modules/engine-aws/      NEW  network, firewall, server, role, address, registry
├── terraform/modules/uploads-s3/      NEW  bucket, deletion rule, CORS, role for the website
├── terraform/modules/monitoring/      NEW  log groups, metrics, dashboard, alarms, email topic
├── terraform/modules/engine-host/     REMOVED (it only recorded the old server)
├── terraform/{main,variables,outputs,versions}.tf  EDIT
├── engine-vps/docker-compose.yml, deploy.sh, Caddyfile  EDIT pull from the registry, CloudWatch logs, secrets
├── engine-vps/boot.sh, idle-stop.sh  NEW  fetch keys and start after each wake; stop when idle or at the daily limit
├── ops/infra.sh, aws-proof.sh         NEW  steps of the approved workflow; proof that the limits hold
└── ops/live-check.sh                  NEW  automatic part of the checklist
web/
├── app/lib/storage/s3-objects.ts      NEW  the three storage interfaces on S3
├── app/lib/storage/{objects,sample-objects}.ts, app/lib/ops/session-objects.ts  EDIT choose the store by setting
└── tests/unit/storage-contract.test.ts  NEW  one suite, every adapter
web/app/lib/engine/wake.ts, web/app/api/engine/wake/route.ts  NEW  start the server, report its state
engine/app/core/metrics.py             NEW  one log line shape that CloudWatch turns into numbers
.github/workflows/{ci,infra,engine-release}.yml  EDIT / NEW / NEW
```

**Structure Decision**: keep the folder name `infra/engine-vps/` (tests and scripts name it); its content becomes the AWS
setup. Two Terraform stacks, so that a destroy can never remove the budget stop, the deployer role or the state.

## Complexity Tracking

No constitution violation. Nothing to justify.
