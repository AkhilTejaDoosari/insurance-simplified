# Implementation Plan: AWS Launch

**Branch**: `002-aws-launch` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Summary

Terraform builds one small EC2 server that runs the existing Docker Compose setup (engine, worker, Caddy for HTTPS), a
private S3 bucket for uploads, the secret store, the image registry, and CloudWatch for logs, dashboard and
alerts. A small separate stack holds the budget alert and the state file and is built first and never removed. The web
app stays on Vercel; it gets an S3 adapter behind the existing storage interfaces and reaches S3 with short-lived
access from Vercel's own identity. GitHub Actions scans, builds and publishes images and deploys after the
owner's approval. Commands and undo steps come from [runbook.md](./runbook.md).

## Technical Context

**Language/Version**: Terraform 1.10 or later (needed for state locking in S3), Bash, TypeScript 5 (`web/`), Python 3.12
(`engine/`)

**Primary Dependencies**: **New in `infra/`**: Terraform provider `hashicorp/aws`. **New in `web/`**: `@aws-sdk/client-s3`,
`@aws-sdk/s3-request-presigner`, `@vercel/oidc-aws-credentials-provider`. Nothing new in `engine/`. Exact versions are
pinned when added (T003, T014). **New in CI**: `pip-audit`, `npm audit`, Trivy (image scan), all pinned.

**Storage**: Supabase Postgres (unchanged) · S3 for PDFs and the sample (**owner of PDF bytes changes from Supabase Storage
to S3**, approved by the owner 2026-12-21) · a disk volume on the server for the engine's spending records

**Testing**: `terraform fmt/validate/plan`; the storage contract suite run against both adapters; existing Vitest, pytest
and Playwright; the live-site checklist

**Target Platform**: AWS us-east-1; Vercel; Supabase

**Project Type**: infrastructure plus a storage adapter

**Performance Goals**: an SBC read in about the time measured today (157 s)

**Constraints**: ports 443 and 80 only; no SSH; no long-lived AWS keys; no EKS, RDS, NAT gateway or GPU; $10 budget alert

**Scale/Scope**: one server, about 10 AI-read documents a day under the $2 cap

## Constitution Check

*GATE: passed before research and again after design.*

| Principle | How this plan meets it |
|---|---|
| I–II. Verification, false verified zero | The engine code does not change. SC-002 checks the live site shows the same confirmed values. |
| III. Measured | Each task names its proof; destroy and rebuild, port scan, rollback and alert email are really done, not assumed. |
| IV. Session scope, untrusted input | The S3 adapter sits behind the existing session checks and key rules. One-time upload addresses cover one key for a short time. |
| V. Private | Bucket private and encrypted; sweep unchanged; bucket rule as a second net; old store emptied; logs hold no content and last 14 days. |
| VI. Spending | Budget alert first, in a stack that is never removed. Same daily and per-document caps. |
| VII. Small changes | Compose file, Caddy, deploy script and storage interfaces are reused. No new service of our own. |
| Fixed boundaries | Web on Vercel, engine on AWS, database on Supabase; Starkwolf is switched off. |
| Approvals | Every `terraform apply`, migration, deploy, tag and push is its own task that waits for the owner's yes. |

**Rules in `docs/` that this feature changes** (T002 records them first): `docs/architecture.md` §1 and §3 (owner of PDF
bytes), `docs/operations.md` §2–4 (storage, hosting, alerts).

## Project Structure

### Documentation (this feature)

```text
specs/002-aws-launch/
├── spec.md · plan.md · research.md · data-model.md · quickstart.md (the live-site checklist) · runbook.md (commands and undo)
├── contracts/   aws-resources.md, storage.md, alerts.md
├── checklists/requirements.md
└── tasks.md     the board: tasks, Log, Spend, Parked
```

### Source Code (repository root)

```text
infra/
├── terraform/bootstrap/               NEW  budget alert, state bucket, GitHub identity; never destroyed
├── terraform/modules/engine-aws/      NEW  network, firewall, server, role, address, registry, secrets
├── terraform/modules/uploads-s3/      NEW  bucket, deletion rule, CORS, role for Vercel
├── terraform/modules/monitoring/      NEW  log groups, metrics, dashboard, alarms, email topic
├── terraform/modules/engine-host/     REMOVED (it only recorded the old server)
├── terraform/{main,variables,outputs,versions}.tf  EDIT
├── engine-vps/docker-compose.yml, deploy.sh, Caddyfile  EDIT pull from the registry, CloudWatch logs, secrets
└── ops/live-check.sh                  NEW  automatic part of the checklist
web/
├── app/lib/storage/s3-objects.ts      NEW  the three storage interfaces on S3
├── app/lib/storage/{objects,sample-objects}.ts, app/lib/ops/session-objects.ts  EDIT choose the store by setting
└── tests/unit/storage-contract.test.ts  NEW  one suite, every adapter
engine/app/core/metrics.py             NEW  one log line shape that CloudWatch turns into numbers
.github/workflows/{ci,engine-release}.yml  EDIT / NEW
```

**Structure Decision**: keep the folder name `infra/engine-vps/` (tests and scripts name it); its content becomes the AWS
setup. Two Terraform stacks, so that a destroy can never remove the budget alert or the state.

## Complexity Tracking

No constitution violation. Nothing to justify.
