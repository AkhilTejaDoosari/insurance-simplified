# Tasks: AWS Launch

**Input**: Design documents from `specs/002-aws-launch/`

**Prerequisites**: feature 001 finished; plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**This file becomes the only progress board when this feature is active.** Tick a task when it is proven, then add one Log
line. Tasks starting with **Owner yes** change something outside this computer: ask first, each time.

**Format**: `[ID] [P?] [Story] Description`. [P] = can run at the same time as its neighbours (different files).

## Phase 1: Setup

- [ ] T001 Owner: say yes to starting this feature; name the AWS account and alert email (typed into the shell, not into a file in git); choose the engine's domain name; confirm the site is non-commercial; note the answers without private details in the Log of `specs/002-aws-launch/tasks.md`
- [ ] T002 Record the changes before any code: PDF bytes owned by S3 in `docs/architecture.md` §1 and §3; storage, hosting and alerts in `docs/operations.md` §2–4; one entry in `docs/decisions.md` with today's monthly AWS price for `specs/002-aws-launch/research.md` §1 and the owner's choice of server size
- [ ] T003 Raise Terraform to 1.10 or later and add the AWS provider, pinned, in `infra/terraform/versions.tf`; update `infra/README.md`

---

## Phase 2: Foundational (blocks every story)

- [ ] T004 Create the bootstrap stack (budget with 80% actual and 100% forecast emails, state bucket, GitHub identity) in `infra/terraform/bootstrap/main.tf` as in `contracts/aws-resources.md`; `fmt`, `validate`, `plan` clean (FR-001)
- [ ] T005 **Owner yes**: apply only the budget from `infra/terraform/bootstrap/`; show the alert in the AWS console; then apply the rest of the bootstrap stack (FR-001)
- [ ] T006 Move the main stack's state to the state bucket in `infra/terraform/versions.tf`

**Checkpoint**: the budget alert exists and nothing that runs does.

---

## Phase 3: User Story 2 - Costs can't surprise the owner (P1)

**Goal**: everything is code, limited, removable.

**Independent test**: budget alert shown; `terraform plan` lists only what `contracts/aws-resources.md` allows.

- [ ] T007 [US2] Create network, firewall, server, role, fixed address, registry and empty secret, all removable by one command as in `specs/002-aws-launch/research.md` §9, in `infra/terraform/modules/engine-aws/`; remove `infra/terraform/modules/engine-host/` and its use in `infra/terraform/main.tf`, `variables.tf` and `outputs.tf` (FR-002, FR-003, FR-005, FR-006, FR-007)
- [ ] T008 [US2] Add a test that reads the plan and fails on any resource type not in `contracts/aws-resources.md`, in `web/tests/ops/aws-plan.test.ts` (FR-003, FR-006)
- [ ] T009 [US2] Make `infra/engine-vps/docker-compose.yml` and `infra/engine-vps/deploy.sh` pull the image by commit from the registry, read keys from the secret store into a memory-only file, keep spending records on the disk volume and send logs to CloudWatch; update `web/tests/ops/engine-vps.test.ts` for the new behaviour without loosening a rule (FR-005, FR-007, FR-008)
- [ ] T010 [US2] Set the owner's limits in `infra/web-vercel/production.env.example` and `infra/engine-vps/providers/direct.env.example`; test the values in `web/tests/ops/vercel-env.test.ts` (FR-004)

**Checkpoint**: the plan is ready to review. Nothing applied yet beyond bootstrap.

---

## Phase 4: User Story 3 - Uploads are private and really deleted (P1)

**Goal**: S3 holds PDFs; deletion works as before.

**Independent test**: the storage suite passes on every adapter; the deletion suites pass with S3 chosen.

- [ ] T011 [P] [US3] Write the shared storage suite from `contracts/storage.md` in `web/tests/unit/storage-contract.test.ts` and run it on the local and Supabase adapters first
- [ ] T012 [P] [US3] Create the bucket, deletion rule, CORS for the site's address and the Vercel role in `infra/terraform/modules/uploads-s3/` (FR-009, FR-011, FR-012)
- [ ] T013 [US3] Confirm that Vercel's free plan issues identity tokens for AWS; record the source in `specs/002-aws-launch/research.md` §4; if not, stop and ask the owner (FR-012)
- [ ] T014 [US3] Create the S3 adapter for the three interfaces in `web/app/lib/storage/s3-objects.ts`, with the rules of `data-model.md` (`StoredObject.key`, `StoredObject.type`, `StoredObject.size`, `StoredObject.age`) and the pinned packages in `web/package.json`; the suite of T011 passes (FR-009, FR-010, FR-013)
- [ ] T015 [US3] Choose the store by `OBJECT_STORE_PROVIDER` with no silent change to another store in `web/app/lib/storage/objects.ts`, `web/app/lib/storage/sample-objects.ts` and `web/app/lib/ops/session-objects.ts`; `/api/ready` checks the chosen store in `web/app/api/ready/route.ts` (FR-010)
- [ ] T016 [US3] Run the deletion, failed-upload and sweep tests with S3 chosen: extend `web/tests/ops/session-deletion.test.ts`, `web/tests/ops/session-expiry.test.ts`, `web/tests/ops/session-objects.test.ts` and `web/tests/ops/upload-failure-cleanup.test.ts` (FR-010)
- [ ] T017 [US3] Add the S3 names to `infra/web-vercel/production.env.example` and `web/.env.example`, and the sample seeding option to `web/scripts/seed-demo/seed.ts`

**Checkpoint**: everything passes locally with either store.

---

## Phase 5: User Story 5 - The owner can see how it is doing (P2)

Built before the launch, so the first live day is visible.

**Goal**: one dashboard, emails for problems.

**Independent test**: `validate` passes; sample log lines give the expected numbers.

- [ ] T018 [P] [US5] Write the metric line for requests, documents, agent runs and refused HealthCare.gov calls in `engine/app/core/metrics.py` with the fields of `data-model.md` (`MetricLine.metric`, `MetricLine.route`, `MetricLine.status`, `MetricLine.duration_ms`, `MetricLine.cost_usd`, `MetricLine.count`); call it from `engine/app/main.py`, `engine/app/jobs/worker.py` and `engine/app/finder/agent.py`; tests, including "no personal content", in `engine/tests/ops/test_metrics.py` (FR-022, FR-024)
- [ ] T019 [P] [US5] Create log groups (14 days), metric filters, dashboard, alarms and the email topic of `contracts/alerts.md` in `infra/terraform/modules/monitoring/` (FR-022, FR-023, FR-024)
- [ ] T020 [US5] Write the key-replacement steps for HealthCare.gov (every 60 days) in `infra/README.md` (FR-023)

---

## Phase 6: User Story 4 - Every change is tested before it goes live (P2)

**Goal**: scan, publish, approve, deploy, roll back.

**Independent test**: the workflows pass on a branch without publishing.

- [ ] T021 [P] [US4] Add `pip-audit` and `npm audit` (high and critical) to `.github/workflows/ci.yml`; fix or record what they find (FR-019)
- [ ] T022 [US4] Create `.github/workflows/engine-release.yml`: build on `main`, Trivy scan, publish through GitHub's identity, wait for approval in the `production` environment, deploy through SSM, with the fields of `data-model.md` (`Release.commit`, `Release.image_digest`, `Release.state`) (FR-020, FR-021)
- [ ] T023 [US4] Test the workflow text (no stored AWS key, approval needed, pinned actions) in `web/tests/ops/engine-release.test.ts` (FR-020, FR-021)

---

## Phase 7: User Story 1 - Anyone can use the live site (P1) 🎯 launch

**Goal**: the public address works end to end.

**Independent test**: `specs/002-aws-launch/quickstart.md` passes on a laptop and a phone.

- [ ] T024 [US1] Create `infra/ops/live-check.sh` for the lines marked (auto) in `specs/002-aws-launch/quickstart.md`; test it against a fake site in `web/tests/ops/live-check.test.ts`
- [ ] T025 [US1] Bring `docs/privacy-notice-draft.md` up to date with every receiver of data and S3; the owner approves the text; publish it as a page in `web/app/privacy/page.tsx` linked from the footer (FR-016)
- [ ] T026 [US1] **Owner yes**: review `terraform plan`, then apply the main stack from `infra/terraform/`; owner types the keys into the secret store and points the domain at the fixed address (FR-002, FR-007)
- [ ] T027 [US1] **Owner yes**: push, publish the first image and deploy the engine with `infra/engine-vps/deploy.sh`; lines 1–4 of the checklist that concern the engine pass
- [ ] T028 [US1] **Owner yes**: apply `db/migrations/0011_value_reports.sql` to the hosted database, before the web (FR-015)
- [ ] T029 [US1] **Owner yes**: seed the sample into S3 with `web/scripts/seed-demo/seed.ts` (commands in `specs/002-aws-launch/runbook.md` step 4)
- [ ] T030 [US1] **Owner yes**: set the names of `infra/web-vercel/production.env.example` in Vercel, deploy the web app and note the time of the switch in the Log (FR-015)
- [ ] T031 [US1] Run all of `specs/002-aws-launch/quickstart.md`; compare the two sample SBCs with the local result (SC-001, SC-002, SC-004, SC-008); on a failure follow the undo steps in `specs/002-aws-launch/runbook.md` (FR-017, FR-018)

**Checkpoint**: live.

---

## Phase 8: Prove the promises on the live site

- [ ] T032 [US3] **Owner yes**: 24 hours after T030, delete what is left under `sessions/` in the old Supabase bucket and show it is empty; check both stores on 3 days in a row for files older than 26 hours; note the counts in the Log of `specs/002-aws-launch/tasks.md` (FR-014, SC-005)
- [ ] T033 [US5] Cause one test alert and note when the email arrives; screenshot of the dashboard in `.local/review/` (SC-006)
- [ ] T034 [US4] **Owner yes**: deploy a version that fails its health check, with `.github/workflows/engine-release.yml`; time the return to the previous one (SC-007)
- [ ] T035 [US2] **Owner yes**: destroy and rebuild the main stack from `infra/terraform/`, following the rebuild list in `specs/002-aws-launch/research.md` §9 (keys, address, image, sample), time it, run the checklist again; the budget alert stayed (FR-002, SC-003)
- [ ] T036 [US1] Owner: switch off the Starkwolf server after T031 passes; remove its steps from `infra/README.md` and `docs/operations.md`

---

## Phase 9: Finish

- [ ] T037 [P] Update `README.md` (live address, hosting picture, S3) and `docs/v2/demo-script.md`
- [ ] T038 Run every check in `AGENTS.md`, including `infra/`
- [ ] T039 **Owner yes**: merge to `main` and tag `v2.0.0`; write "what we built and why" in the report (FR-017)

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 → the rest. T005 (budget) comes before every other AWS resource.
- US2 (T007–T010), US3 (T011–T017), US5 (T018–T020) and US4 (T021–T023) can overlap; all finish before US1's T026.
- US1: T024 and T025 any time; T026 → T027 → T028 → T029 → T030 → T031 strictly in this order.
- Phase 8 needs T031. T035 comes after T032, because a rebuild empties the bucket.

### Parallel examples

- T011 with T012; T018 with T019; T021 beside any of them.

## Implementation Strategy

Build and test everything locally (Phases 3–6), then launch in one sitting (Phase 7) with an undo step for each task.
Phase 8 takes a few calendar days only because it waits for deletion times.

## Log (newest first: date · task · proof)

- 2026-12-21 · Feature specified, planned and analysed; nothing applied or deployed · this folder, D-139

## Spend (every paid run)

| Date | Provider | Cap | Amount | Note |
|---|---|---|---|---|
| — | AWS | $10 a month alert (T005) | $0.00 | nothing exists yet |

## Parked (not in scope; one line each with a verdict)

- Rename `infra/engine-vps/` · not worth it now: tests and scripts name it.
- A staging copy · not at this size: rollback and approval cover the risk.
