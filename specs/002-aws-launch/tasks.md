# Tasks: AWS Launch

**Input**: Design documents from `specs/002-aws-launch/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**This feature is active (D-142): this file is the only progress board.** Tick a task when it is proven, then add one Log
line. Tasks starting with **Owner yes** change something outside this computer: ask first, each time.

**Format**: `[ID] [P?] [Story] Description`. [P] = can run at the same time as its neighbours (different files).

## What needs the owner, in order (saved 2026-12-26)

The code that needs no owner step is on `main` and in PR 6. T005 and T006 are done; start at the first row that is not. Commands: [runbook.md](./runbook.md). The checkboxes below stay the status; this
table only says who does what next.

| # | Task | What the owner does |
|---|---|---|
| 1 | T001 | Done 2026-12-27: `insurance-simplified-engine.duckdns.org`. The owner wants no paid domain |
| 2 | T048 | After PR 6 is merged: the second bootstrap apply, runbook 0b |
| 4 | T044 | **Done 2026-12-23**, before row 2: limits set, terms accepted, the two AI keys made and waiting for step 1a |
| 5 | T042 | Look at the **14 screenshots** in `.local/review/002-t042/` (7 states, desktop and phone) |
| 6 | T025 | Done 2026-12-27: the text of `/privacy` is approved |
| 7 | T026 | Approve the AWS apply, click the confirmation email, check that no key is still the placeholder, point the domain at the fixed address, set the GitHub variable `ENGINE_PUBLIC_HOST` |
| 8 | T027 | Approve the Engine release run |
| 9 | T028 | Say yes to the new database's first tables (they are created by the website's release, row 11) |
| 10 | T029 | Say yes to seeding the sample, set the GitHub variable `SUPABASE_STORAGE_BUCKET`, approve Copy samples. Not confirmed yet: that the existing Supabase key can read those files |
| 11 | T030 | After T046 to T048: approve the website's release to AWS Amplify, then add the GitHub secrets for the scheduled jobs (step 5a) |
| 12 | T031 | Try the site on a laptop and a phone; Claude runs the rest of the checklist |
| 13 | T032 | 24 hours after row 11, say yes to deleting the old uploads in Supabase |
| 14 | T033 | Say when the test alert email arrives |
| 15 | T034, T035 | Approve the release that fails on purpose, then the destroy and the rebuild |
| 16 | T043 | Run the budget stop in the AWS console, then undo it |
| 17 | T036 | Switch off the Starkwolf server, only after T031 passes |
| 18 | T037–T039 | Claude finishes the README and the final checks; the owner says yes to the `v2.0.0` tag |

**What the providers' public pages say** (read 2026-12-23, accepted by the owner the same day): Anthropic does not train on the content and deletes it
within 30 days; flagged content up to 2 years, its safety scores up to 7. Google's paid Gemini does not use it to improve products and keeps it 55 days
to detect abuse, where Google employees may review flagged content. Both longer if the law requires it.

**Smaller decisions, each with a recommendation:**

- **Gemini price:** keep the higher price that starts January 1 in `live.settings`, so spending is never undercounted. Reads did reach the $0.20 limit and lost checks; it is $0.30 now (D-153).
- **`transformers` security fix:** wait. The flaw is in a command that is never run, the package is not in the live image, and the fix adds two packages.
- **Alarm after the $14 stop:** leave it. The health job fails every 15 minutes until the stop is lifted.

---

## Phase 1: Setup

- [x] T001 Owner: answers for the start:
  - yes to start this feature: **given** 2026-12-22
  - the site is non-commercial: **confirmed** 2026-12-22; no longer a condition: the site leaves Vercel's non-commercial plan (D-148)
  - who changes AWS: **decided** 2026-12-22 (D-145): only the approved GitHub workflow; `aws-view` only looks
  - the engine's domain name: **decided** 2026-12-26, a new DuckDNS name; **made** 2026-12-27: `insurance-simplified-engine.duckdns.org`, on a placeholder address. Before that, the owner's DuckDNS account had 5 of 5 names in use on
    2026-12-21, so one must be freed first (never the old engine's before T031 passes). Blocks T026
- [x] T002 Record the changes before any code: PDF bytes owned by S3 in `docs/architecture.md` §1 and §3; storage, hosting and alerts in `docs/operations.md` §2–4; sleeping server, Parameter Store and the $5 monthly AI cap in `docs/operations.md` §3–4; confirm the open points of `specs/002-aws-launch/research.md` §1 (prices, CPU credits)
- [x] T003 Raise Terraform to 1.10 or later and add the AWS provider, pinned, in `infra/terraform/versions.tf`; update `infra/README.md`

---

## Phase 2: Foundational (blocks every story)

- [x] T004 Create the bootstrap stack (state bucket, `terraform-deployer` role and boundary as in `contracts/deployer-role.md`, GitHub roles for plan, apply and release, GitHub and Vercel identities, budget stop at $14) in `infra/terraform/bootstrap/main.tf` as in `contracts/aws-resources.md`; `terraform-deployer` trusts only the apply role, never `aws-view`. Create `.github/workflows/infra.yml` (plan on `main` with the read-only role; `apply`, `destroy`, `stop` and `proof` only in the `production` environment; skipped with a notice until it is configured) and test its text in `web/tests/ops/infra-workflow.test.ts` (no stored AWS key, no job outside `production` can use the apply role, plan file never an artifact, pinned actions); the $20 budget and $5 anomaly alert are read, never created or imported; settle the "To confirm (T004)" points; `fmt`, `validate`, `plan` clean (FR-001, FR-025, FR-027)
- [x] T005 **Owner yes**: show the existing budget and anomaly alert; the owner applies `infra/terraform/bootstrap/` once, signed in as `akhil-admin`, and signs out at the end; the owner creates the GitHub environment `production` with the settings in `contracts/deployer-role.md`; owner pastes the three keys (runbook step 1a); after pasting, refresh the state and search it for each key's real value with `infra/ops/state-key-check.sh`: none may be there (names only in the report); show that no AWS login on the Mac can change anything; run the refusals under "Proof" in `contracts/deployer-role.md`; show there is still one budget (FR-001, FR-003, FR-027)
  - done 2026-12-23: bootstrap applied (22 added), state moved to the private bucket, local copies removed
- [x] T006 Move the main stack's state to the state bucket in `infra/terraform/versions.tf`; the first plan runs in GitHub, for the AWS part only (Vercel and Supabase stay switched off there)

From here on Terraform changes AWS only through `.github/workflows/infra.yml`, after the owner clicks Approve.

**Checkpoint**: the budget stop and the Region lock exist and nothing that runs does.

---

## Phase 3: User Story 2 - Costs can't surprise the owner (P1)

**Goal**: everything is code, limited, removable.

**Independent test**: budget stop shown; `terraform plan` lists only what `contracts/aws-resources.md` allows.

- [x] T007 [US2] Create network, firewall, server, role, fixed address and registry, all removable by one command as in `specs/002-aws-launch/research.md` §9, in `infra/terraform/modules/engine-aws/`; remove `infra/terraform/modules/engine-host/` and its use in `infra/terraform/main.tf`, `variables.tf` and `outputs.tf`; add the $14 action that stops this server, with the role `insurance-boot-budget-stop`; the server's name tag is `insurance-app-engine` (FR-002, FR-003, FR-005, FR-006, FR-007)
- [x] T008 [US2] Add a test that reads the plan and fails on any resource type not in `contracts/aws-resources.md`, in `web/tests/ops/aws-plan.test.ts` (FR-003, FR-006)
- [x] T009 [US2] Make `infra/engine-vps/docker-compose.yml` and `infra/engine-vps/deploy.sh` pull the image by commit from the registry, read keys from Parameter Store into a memory-only file, keep spending records on the disk volume and send logs to CloudWatch; update `web/tests/ops/engine-vps.test.ts` for the new behaviour without loosening a rule (FR-005, FR-007, FR-008)
- [x] T040 [US2] Write `infra/engine-vps/boot.sh` (keys and Compose after every wake; it refuses to start while a key is still the placeholder) and `infra/engine-vps/idle-stop.sh` (20 minutes idle, 6 hours a day, never during a job) as in `specs/002-aws-launch/research.md` §10; test both with a fake clock and fake Docker in `web/tests/ops/engine-sleep.test.ts` (FR-005, FR-026)
- [x] T041 [US2] Start the server and report `EngineState` in `web/app/lib/engine/wake.ts` and `web/app/api/engine/wake/route.ts`, with the rate limits and the 40 wakes a day; call it from upload and comparison; pinned `@aws-sdk/client-ec2` in `web/package.json`; tests: opening a page never wakes, a refused start says unavailable (FR-025, FR-026)
- [x] T042 [US2] Make a sleeping engine normal: `web/app/lib/engine/meta.ts` (AI consent appears once awake), `web/app/api/compare/route.ts` (wait and repeat), `web/app/api/ready/route.ts` and `infra/ops/health-alert.mjs` (asleep is healthy, a failed wake is not); show the "reader is starting" line in the upload and comparison screens; desktop and phone screenshots for the owner (FR-023, FR-026)
- [x] T010 [US2] Set the owner's limits in `infra/web-vercel/production.env.example` and `infra/engine-vps/providers/direct.env.example`; test the values in `web/tests/ops/vercel-env.test.ts` (FR-004)
- [x] T044 [US2] Owner: set monthly spend limits at both AI companies, as a backstop behind the app's own $5 (FR-004). Use a separate Anthropic workspace and a separate Google project for the live site, so paid test runs don't use up its limit. Start with $3 and $2 (together $5) and change the split after the first month. Note "set" and the date in the Log, no account details:
  - **Anthropic, $3**: open `platform.claude.com/spending/spend-limits` → "Workspace limits" → choose the live site's workspace → next to "Monthly spend limit" click **Set limit** → `3`. (The organization's own limit on the same page would stop your test runs too.) When it is reached, calls are refused.
  - **Google, $2** ($14 since D-157: Google was 88% of the AI cost in the paid test): `aistudio.google.com/spend` → choose the live site's project → "Monthly spend cap" → **Edit spend cap** → `14`. Google calls it experimental and about 10 minutes late, so it can go slightly over.
- [x] T045 [US2] Add the $5 monthly AI cap to the daily and per-document ones, as in `data-model.md`: `OPS_MONTHLY_SPEND_CAP_USD` in `web/app/lib/ops/spend-cap.ts`, `ENGINE_MONTHLY_SPEND_CAP_USD` in `engine/app/recovery/budget.py`, 80% alert in `infra/ops/spend-alert.sh`; tests: missing cap = no paid call, daily above monthly = no paid call, a full day does not use up the month, a new month opens again, the visitor gets the existing "busy" answer (FR-004, FR-023)

**Checkpoint**: the plan is ready to review. Nothing applied yet beyond bootstrap.

---

## Phase 4: User Story 3 - Uploads are private and really deleted (P1)

**Goal**: S3 holds PDFs; deletion works as before.

**Independent test**: the storage suite passes on every adapter; the deletion suites pass with S3 chosen.

- [x] T011 [P] [US3] Write the shared storage suite from `contracts/storage.md` in `web/tests/unit/storage-contract.test.ts` and run it on the local and Supabase adapters first
- [x] T012 [P] [US3] Create the bucket, deletion rule, CORS for the site's address and the website's role (`insurance-app-web`) in `infra/terraform/modules/uploads-s3/`, with the $14 action that attaches `insurance-boot-no-wake` to it (FR-009, FR-011, FR-012)
- [x] T013 [US3] Confirm that Vercel's free plan issues identity tokens for AWS; record the source in `specs/002-aws-launch/research.md` §4; if not, stop and ask the owner (FR-012)
- [x] T014 [US3] Create the S3 adapter for the three interfaces in `web/app/lib/storage/s3-objects.ts`, with the rules of `data-model.md` (`StoredObject.key`, `StoredObject.type`, `StoredObject.size`, `StoredObject.age`) and the pinned packages in `web/package.json`; the suite of T011 passes (FR-009, FR-010, FR-013)
- [x] T015 [US3] Choose the store by `OBJECT_STORE_PROVIDER` with no silent change to another store in `web/app/lib/storage/objects.ts`, `web/app/lib/storage/sample-objects.ts` and `web/app/lib/ops/session-objects.ts`; `/api/ready` checks the chosen store in `web/app/api/ready/route.ts` (FR-010)
- [x] T016 [US3] Run the deletion, failed-upload and sweep tests with S3 chosen: extend `web/tests/ops/session-deletion.test.ts`, `web/tests/ops/session-expiry.test.ts`, `web/tests/ops/session-objects.test.ts` and `web/tests/ops/upload-failure-cleanup.test.ts` (FR-010)
- [x] T017 [US3] Add the S3 names to `infra/web-vercel/production.env.example` and `web/.env.example`, and a way to seed the sample without AWS access on the Mac: `web/scripts/seed-demo/seed.ts` writes it to the Supabase bucket as today, and an approved workflow run copies `samples/` from there to S3

**Checkpoint**: everything passes locally with either store.

---

## Phase 5: User Story 5 - The owner can see how it is doing (P2)

Built before the launch, so the first live day is visible.

**Goal**: one dashboard, emails for problems.

**Independent test**: `validate` passes; sample log lines give the expected numbers.

- [x] T018 [P] [US5] Write the metric line for requests and documents in `engine/app/core/metrics.py` with the fields of `data-model.md` (`MetricLine.metric`, `MetricLine.route`, `MetricLine.status`, `MetricLine.duration_ms`, `MetricLine.cost_usd`, `MetricLine.count`); call it from `engine/app/main.py` and `engine/app/jobs/worker.py`; tests, including "no personal content", in `engine/tests/ops/test_metrics.py` (FR-022, FR-024)
- [x] T019 [P] [US5] Create log groups (14 days), metric filters, dashboard, alarms and the email topic of `contracts/alerts.md` in `infra/terraform/modules/monitoring/` (FR-022, FR-023, FR-024)
- T020 moved to 001 with the paused Plan Finder (D-142).

---

## Phase 6: User Story 4 - Every change is tested before it goes live (P2)

**Goal**: scan, publish, approve, deploy, roll back.

**Independent test**: the workflows pass on a branch without publishing.

- [x] T021 [P] [US4] Add `pip-audit` and `npm audit` (high and critical) to `.github/workflows/ci.yml`; fix or record what they find (FR-019)
- [x] T022 [US4] Create `.github/workflows/engine-release.yml`: build on `main`, Trivy scan, wait for approval in the `production` environment, publish through GitHub's identity, wake the server, deploy through SSM, with the fields of `data-model.md` (`Release.commit`, `Release.image_digest`, `Release.state`) (FR-020, FR-021)
- [x] T023 [US4] Test the workflow text (no stored AWS key, approval needed, pinned actions) in `web/tests/ops/engine-release.test.ts` (FR-020, FR-021)

---

## Phase 7: User Story 1 - Anyone can use the live site (P1) 🎯 launch

**Goal**: the public address works end to end.

**Independent test**: `specs/002-aws-launch/quickstart.md` passes on a laptop and a phone.

- [x] T024 [US1] Create `infra/ops/live-check.sh` for the lines marked (auto) in `specs/002-aws-launch/quickstart.md`; test it against a fake site in `web/tests/ops/live-check.test.ts`
- [x] T025 [US1] Bring `docs/privacy-notice-draft.md` up to date with every receiver of data and S3; the owner approves the text; publish it as a page in `web/app/privacy/page.tsx` linked from every page (FR-016)
- [x] T026 [US1] **Owner yes**: review the plan in GitHub, then click Approve to apply the main stack; owner checks that no key is still the placeholder (runbook step 1a) and points the domain at the fixed address (FR-002, FR-007)
- [x] T027 [US1] **Owner yes**: push, then approve `.github/workflows/engine-release.yml`, which publishes the first image, wakes the server and deploys with `infra/engine-vps/deploy.sh`; lines 1–4 of the checklist that concern the engine pass
- [x] T028 [US1] **Owner yes**: the first tables of the AWS database, `web/migrations/20261226233000_first_tables.sql`; the release of T030 applies them (FR-015, D-149). Replaces migration 0011 on Supabase
- [x] T029 [US1] **Owner yes**: seed the sample with `web/scripts/seed-demo/seed.ts`, then approve the run that copies it to S3 (commands in `specs/002-aws-launch/runbook.md` step 4)
- [x] T045a [US1] Website on AWS, code half (D-148): access through its own role, visitor limits by the last forwarded address, privacy page without Vercel
- [x] T046 [US1] **Owner yes** (downloads and runs AWS's build tool): build the website with `@aws-amplifygen3/adapter-nextjs`, pinned; check `after()`, the middleware and the size. If it fails, stop: undo D-148
- [x] T049 [US1] Database on AWS, code half (D-149): signed access, tables, hourly job with the site's warnings, privacy page, rule and documents
- [x] T047 [US1] `.github/workflows/web-release.yml`: build, wait for approval in `production`, `aws amplifygen3 deploy --env production --prebuilt`; test its text like the engine release
- [x] T048 [US1] **Owner yes**: second bootstrap apply as `akhil-admin`: a release role for the website, the right to hand `insurance-app-web` to Amplify only, the database in both (the release role may create the backend and apply its tables; `boundary.json.tftpl` already lets the website connect to it), and Vercel's identity provider removed. The code is written; the owner's steps are runbook 0b, after PR 6 is merged
- [x] T051 [US1] Fix what the audit before the launch found and the owner allowed (D-150)
- [x] T052 [US3] AWS's hourly timer for the deletion, as code (D-151); it is created by T048 and T030 and seen working in T031
- [x] T053 [US1] A PDF is opened in a process of its own (D-152); T030 uploads one real SBC to show that AWS allows it
- [x] T030 [US1] **Owner yes**: the first approved run of `web-release.yml` and the steps after it (runbook 5), check that a made-up `x-forwarded-for` gives no fresh allowance and that the middleware reaches the database, and note the time of the switch in the Log (FR-015)
- [x] T031 [US1] Run all of `specs/002-aws-launch/quickstart.md`; compare the two sample SBCs with the local result; time 5 wakes and one read (SC-001, SC-002, SC-004, SC-008, SC-009); on a failure follow the undo steps in `specs/002-aws-launch/runbook.md` (FR-017, FR-018)

**Checkpoint**: live.

---

## Phase 8: Prove the promises on the live site

- [ ] T032 [US3] **Owner yes**: 24 hours after T030, delete what is left under `sessions/` in the old Supabase bucket and show it is empty; check both stores on 3 days in a row for files older than 26 hours; note the counts in the Log of `specs/002-aws-launch/tasks.md` (FR-014, SC-005)
- [ ] T033 [US5] Cause one test alert and note when the email arrives; screenshot of the dashboard in `.local/review/` (SC-006)
- [x] T034 [US4] **Owner yes**: deploy a version that fails its health check, with `.github/workflows/engine-release.yml`; time the return to the previous one (SC-007)
- [ ] T035 [US2] **Owner yes**: destroy and rebuild the main stack with approved runs of `.github/workflows/infra.yml`, following the rebuild list in `specs/002-aws-launch/research.md` §9 (address, image, sample), time it, run the checklist again; the budget and its stop stayed (FR-002, SC-003)
- [ ] T043 [US2] **Owner yes**: test the budget stop: the owner runs its actions in the AWS console as `akhil-admin` (it belongs to bootstrap) and signs out, show that a wake is refused and the server is stopped, then undo; check whether AWS lifts the block in the new month, otherwise use `resume`; note the first full month's total (AWS, Anthropic, Google) in Spend (FR-025, SC-010)
- [ ] T050 [US1] **Owner yes**: after T031 passes, switch off the old site and Supabase; then remove their code and texts: `infra/web-vercel/` (its list of names moves), `infra/terraform/modules/web-vercel/`, `infra/terraform/modules/supabase-prod/`, the "old site" step of `expire-sessions.yml`, the Supabase paths in `web/app/lib/db/rest.ts` and `storage/objects.ts`, `db/migrations/`, `spend-alert.yml`, `supabase-keepalive.yml`, their scripts and tests (CI then needs another local stack), and the `chunks` tests
  - the older Supabase project goes too (owner, 2026-12-27), and not before this point. First compare its files with the owner's own copies by
    checksum, and show the owner the list of files that exist nowhere else; the deletion then needs its own yes
- [ ] T036 [US1] Owner: switch off the Starkwolf server after T031 passes; remove its steps from `infra/README.md` and `docs/operations.md`

---

## Phase 9: Finish

- [x] T037 [P] Update `README.md` (live address, hosting picture, S3) and `docs/v2/demo-script.md`
- [ ] T038 Run every check in `AGENTS.md`, including `infra/`
- [x] T039 **Owner yes**: tag `v2.0.0`; write the 5-line "what we built and why" in this file's Log (FR-017)

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 → the rest. The budget exists already; T005 comes before every other AWS resource. T044 and T045 are done before AI reading is on (T027).
- US2 (T007–T010, T040–T042, T045), US3 (T011–T017), US5 (T018–T020) and US4 (T021–T023) can overlap; all finish before US1's T026.
- US1: T024 and T025 any time; merge of PR 6 → T048 → T026 → T027 → T028 → T029 → T030 → T031 strictly in this order. T028 is the yes; T030's release creates the tables.
- Phase 8 needs T031. T035 comes after T032, because a rebuild empties the bucket.

### Parallel examples

- T011 with T012; T018 with T019; T021 beside any of them.

## Implementation Strategy

Build and test everything locally (Phases 3–6), then launch in one sitting (Phase 7) with an undo step for each task.
Phase 8 takes a few calendar days only because it waits for deletion times.

## Log (newest first: date · task · proof)

- 2026-12-29 · T039 · Version 2.0.0. The code is e722e5e, live with the owner's yes (website run 52620051043, engine run 52620051085, CI 52620051316 green; site, storage and engine answer at 22:07 UTC). Not done at this version: day 3 of the deletion check (due December 30), T033's screenshot, T035, T036, T038's local `terraform plan`, T043's first full month, T050; the version text inside the app still says 2.0.0-alpha.1.
  **What we built and why:**
  1. A website that reads US health plan summaries (SBCs) and shows costs and coverage side by side, because these forms are hard to compare by hand.
  2. An AI (Claude) only suggests a value, a second AI from another company (Gemini) checks its meaning, and code proves that it is printed on the page. A model can sound right and be wrong.
  3. Without that proof the app says "Couldn't confirm": 399 of 454 known values are confirmed, 0 wrong among them. No blind test on unseen plans with answer keys has been run.
  4. It all runs on AWS, described as code. The reading server sleeps when unused, which keeps the cost low, and nothing goes live without the owner's approval.
  5. Uploads are deleted after 24 hours, and AI spending has a hard stop, because plans are private and a public page can be drained.
- 2026-12-29 · T032 · Day 2 of 3 (21:16 UTC): 30 session files in the AWS store, the oldest 22.0 hours, 0 over 24 and 0 over 26 hours. The files of the 03:31 look that had passed 24 hours are gone (by the deletion or because their session was closed; the list can't tell which). The `expire-sessions` runs of 01:04, 08:17 and 17:12 UTC answered 200 for both sites with 0 failed, and "Nothing to warn about"
- 2026-12-29 · correction to D-169, LIVE with the owner's yes (engine run 52620051085, engine healthy) · The name above a carried cell is looked up once; a cell that repeats its column's name can't confirm a value. New test fails without the change; ruff, mypy, licenses and all engine tests pass. Free replays with saved answers, with and without the fix: no value differs on the 17 + 15 SBCs (3 runs, $0)
- 2026-12-29 · the live retest's findings and the accuracy page (D-169, LIVE with the owner's yes: website run 52551872904, engine run 52551873063) · chat order, column name, reason log, upload note; page and README at 87.9% (400 and 398 of 454, 0 wrong on keyed values). Free replays: 17 + 15 SBCs unchanged. Engine checks green; web 2,496 unit tests, types and build green; e2e 95 passed, 11 skipped, 1 failed (`live.spec.ts:437`, a known local failure; green in CI). After the releases: site and engine healthy, the page shows 87.9%, the 10 questions and "I have chest pain" pass on the live samples at laptop and phone size. Not checked live: Molina's chat order and column name (a paid read).
- 2026-12-29 · the second surgeon-fee row (D-170) and the deductible beside a price (D-171), LIVE with the owner's yes (website run 52615474511, engine run 52615474374; site and engine healthy; the 10 questions, "What do I pay before the plan helps?" and "I have chest pain" pass on the live samples at laptop and phone size; D-170 not checked with a live upload, a paid read) · 17 SBCs on screen 400 and 405 of 454,
  0 false verified; the sample plans' own data at laptop and phone size; web and engine checks in the commit message.
- 2026-12-29 · the note beside the yearly limit (D-172), LIVE with the owner's yes (website run 52620051043; both notes show on the live samples and the 10 questions pass at laptop and phone size) · 2,532 unit tests, types and build pass; laptop and phone screenshots of both samples; `live.spec.ts:437` still fails locally as before.
- 2026-12-29 · live site after website release 52525106349 (932f405) · the 10 questions and "I have chest pain" pass on the samples, laptop and phone size (question 10 with requests blocked in the page).
- 2026-12-29 · D-168 measured: the three plans that had lost their price table, read from scratch: 168 of 231 values confirmed (24 before), 0 wrong against the printed pages. Website fixes D-166/D-167 merged and released.
- 2026-12-29 · live test, third part (engine) · D-168: a link underline no longer cuts a table header (a lost price table is read again on 3 plans); an excluded "Prescription drugs" line is no longer "Generic prescriptions". Free replays: 402 of 454, 0 false verified, no fact of the 17 changed.
- 2026-12-29 · live test, second part · D-167: an exclusions list's "Not covered" no longer hides an unconfirmed table price; a PDF link of an ended session shows a plain sentence. On the Northwestern PDF the cause was another one (D-168).
- 2026-12-29 · live test with six public SBCs · D-166: an Indian Health Care Provider price is no longer the headline (11 wrong headlines on 3 of 17 SBCs, now 0), a second upload in the same tab no longer crashes, "Waiting…" no longer shows beside read documents; new unit and browser tests (the crash test fails on the old code).
- 2026-12-29 · security review of D-164 · its visit-limit pattern could hang on a crafted word (40 letters: 8 s); fixed before any release, 5,000 letters now about 1 ms, the 406 real limit clauses read the same; timing test added.
- 2026-12-29 · the owner's first live upload (public Purdue Global SBC) · D-165: quotes keep "+", "/" and "&" (144 quotes on 32 SBCs), web addresses split over two lines are quoted whole; free replays 402 of 454, false verified 0. Its 6 maternity rows pass every code check, so the judge step held them; the reason was not readable (log access denied).
- 2026-12-29 · accuracy (owner's order; not a task of this feature) · D-164 built on `claude/project-thread-048yb6`, not on `main`: a visit or day limit no longer hides the price; 395 → 402 of 454 confirmed, false verified 0; 15 other SBCs 620 → 656; the 105 released values match their pages. The owner said yes to the merge (05:27 UTC).
- 2026-12-29 · accuracy (owner's order; not a task of this feature) · D-163 checked with fresh votes on `claude/project-thread-048yb6`, not on `main`: read from scratch 395 of 454 confirmed, 393 on screen, false verified 0; 15 other SBCs 588 → 611 replayed the same way, none lost, the new values match their pages. Merged to `main` with the owner's yes; live since 05:12 UTC (runs 52453001689 and 52453001711, approved by the owner): site, engine and storage answer, the 10 questions and the 911 reply pass on the live samples, laptop and phone size. Skipped: a new paid reading on the live site.
- 2026-12-28 · accuracy (owner's order; not a task of this feature) · D-163 built on `claude/project-thread-048yb6`, not on `main`: engine and web checks pass; saved answers replayed for $0, 333 → 343 of 454 keyed values, false verified 0. Waits for the owner: fresh judge votes, then the release.
- 2026-12-29 · T031 done · The two sample plans on the live site against the saved reading on the owner's Mac (03:29 UTC, today's code): 79 of 79 and 60 of 60 facts identical, all other fields too, and both PDFs are the same bytes. Line 13: the server had stopped by itself at 03:31 UTC. Line 3 stays proven by AWS's firewall rules, not by an outside scan. T032: 12 session files, the oldest 9.9 hours, none over 26 hours (03:31 UTC; day 2 is checked again later on December 29). T035 (destroy and rebuild) is planned after 2.0.0; the owner may still change that
- 2026-12-29 · T034 · Rollback on the live server, approved by the owner (run 52439523111, red as intended): an engine whose command only sleeps replaced the working one, did not become healthy within 120 s, and the server went back to 639d590 by itself. The engine's `/health` was away from 03:24:34 to 03:27:07 UTC: 2 min 33 s (SC-007: under 5 minutes). The switch for it (103c291) is out of the workflow again; no broken code was in the repository
- 2026-12-29 · T030, T031, T038 · Visitor limits by address work on the live site (D-162, runs 52431141223 and 52433133466, 03:08 UTC): of 70 empty chat requests from one connection 60 passed and 10 were refused; 12 of 12 with a made-up `x-forwarded-for` and 3 of 3 with a made-up `cloudfront-viewer-address` refused. Until then the address counted was one of AWS's own servers, so this limit did not hold; the one per session did. Fifth wake 56 s: 58, 58, 59, 53, 56 s (SC-009). Local checks at 2f3836d: engine format, lint, types, licenses and tests pass; web types, lint, build and unit tests pass (one timed out while everything ran at once, passes alone); Terraform format and validate pass (no plan); browser tests 94 passed, 11 skipped, 1 fails on this Mac as before (`live.spec.ts:437`), GitHub's CI is green. **Left for T031:** the two samples compared with the local result; T038: `docker build engine`
- 2026-12-29 · T033, T031 · Test alert: 330 small refused requests to the engine at 02:11:54 to 02:12:04 UTC; the alarm "More than 300 requests in 5 minutes" went off at 02:13:05 and the email reached the owner at 02:13 (SC-006: under 10 minutes). Left for T033: the dashboard's screenshot. T032: the old Supabase bucket holds only the 3 sample files, nothing under `sessions/` (01:33 UTC). Line 7 again on the faster engine (D-161, runs 52427122420 and 52426356362 green): the public Cigna SBC in 125 s instead of 199 s, the same 28 Verified values as the reading compared with the PDF, no warning, closed · live site, the owner's email
- 2026-12-28 · speed (owner request, D-161; owner's yes to merge, release waits for the Approve click) · up to 4 of a document's AI calls run at once: 17 keyed SBCs, fresh calls, mean 135 → 63 s, slowest 206 → 85 s, $0.079 → $0.080 a document, false verified 0 and 0, keyed values shown 337 → 336 of 454; plain lines: 628 of 630 judged faithful, the other 2 are the D-114 pair the owner ruled faithful; two documents the sleeping Mac interrupted were read again and only the re-reads count
- 2026-12-29 · T043, T031 · The spending stop, tried on purpose with the owner. AWS refuses to run a budget action before its $14 (`ResourceLockedException`, Standby). Instead: its role may do all three steps (`budget-stop-test.sh rights`, 3 of 3, by the owner as admin); GitHub's `stop` (run 52419288895) put the same block on the website's role, a wake was refused, the site stayed up, and a visitor who chose a PDF read "The reading service is unavailable right now. Please try again later." within 5 seconds; `resume` (run 52424384784, 01:24 UTC) took it off. After a refused start the site tries again only after 5 minutes; then awake in 53 s. One AI reading of the Cigna SBC afterwards: 199 s, 91 benefits, no warning, closed. **Not shown:** AWS starting the stop by itself at $14; stopping a running server (it was already asleep). Line 13 passes: asleep by itself, `/api/ready` 200. Wakes so far: 58, 58, 59, 53 s (4 of 5) · AWS view only, live site
- 2026-12-28 · T031, T043 · Checklist line 12 passes: the owner ran `infra/ops/log-check.sh` as admin at 23:30 UTC, 27 of 27 lines (9 logs, 3 phrases) found nothing. T043 prepared, not started: at 23:35 UTC both budget actions `STANDBY`, no block on the website's role. Next, with the owner back and signed in as admin: `infra/ops/budget-stop-test.sh block`, then `stop`, `unblock`, `rearm`, one at a time, `status` after each. AWS's guide does not say whether an action can run before its $14 is reached, and it ignores an undone action for the rest of the month until `rearm` · AWS, view only; the script was tried with stand-ins
- 2026-12-28 · T031 · Runs 52353882110 (94d009e) and 52350070228 (4b34bd5) ended green, D-158 to D-160 live. On the live site at 23:14 to 23:18 UTC, laptop and phone size: pages open without errors; the suggested questions close and come back; the 10 questions pass on the samples; the saved Cigna reading shows the after-deductible sentence, no "not fully confirmed" and no page 6 lines. Checklist lines 0 to 2, 4 and 5 pass (awake in 58 s, 2 of 5); line 3 by AWS's own firewall rules: 80 and 443 only. Line 9: a closed upload has 0 files left and its results and chat answer 404. No session file older than 6 hours, although several were uploaded the day before (day 1 of 3 for T032, new store). **Left:** line 12, the owner runs `infra/ops/log-check.sh` as admin (`aws-view` may not read logs; tried with stand-ins only); line 13; 3 more wakes · live site and AWS
- 2026-12-28 · T031 · A second live reading of the same public Cigna SBC kept in full and compared by eye with the PDF's pages 1 to 5: 28 of 28 Verified and 28 of 28 Not covered values right (row, column, limits); 41 say couldn't confirm. Missing: the table's "after your deductible" sentence, now shown (D-160). Ports seen from the owner's home are no proof: its router answers for any address; the firewall in code opens 80 and 443 only · two readings, about $0.28 by the usual cost, not yet read from the metric
- 2026-12-28 · T031, T037 · One real Cigna SBC on the live site (17:43 UTC): read in 200 s, no warning; the generic drugs' two halves are no longer joined, but showed "Found, not fully confirmed", which must stay off. Fixed: plain "Couldn't confirm" (D-159). README and demo script name the live site · web tests, `yellow.spec.ts`
- 2026-12-28 · T031 · Runs 52177097895 and 52177097786 ended green (D-155 to D-157 live, 17:38 UTC). Live in a clean browser, desktop and phone size: home, accuracy, privacy, demo and the sample open with no page error; browsers now ask for a fresh page. Written, waiting for the owner's Approve: 12 server hours a day and 35 starts per visitor for the test period (D-158) · web 2,478 passed
- 2026-12-27 · Checkpoint 22:01 UTC, the owner's laptop is closed · The website release 52177097895 and the engine release 52177097786 (D-155 to D-157, the old-page fix, Privacy at the top) passed all checks; at 22:01 GitHub still showed both waiting for the owner's Approve click. Next: (1) check that both ended green, then the live site; (2) one live upload of the Cigna SBC: no warning, generic drugs "Couldn't confirm"; (3) prepare for the test period only: the server 12 hours a day instead of 6, 40 starts per visitor instead of 8; (4) T044: the owner raises Google's monthly limit from $2 to $14 (Google was 88% of the AI cost in the paid test), not confirmed yet; Anthropic's $3 stays
- 2026-12-27 · T031 · AI for the live site: $15 a month; the day may use all of it while testing (D-157). **Before the public release: the day back to $2** in `infra/ops/web.settings`, `infra/engine-vps/live.settings`, the GitHub variable `OPS_DAILY_SPEND_CAP_USD` and two tests (`web-release.test.ts`, `vercel-env.test.ts`) · web and engine checks
- 2026-12-27 · T031 · After a release, a page the browser had kept showed only "Application error": seen by the owner, repeated with the old build against the live site. Pages are now asked for fresh, an old one loads itself again once, and a page that cannot start says so in plain words (D-156). "Privacy" stands at the top beside "How accurate is this?"; the bottom bar is gone (owner) · `old-page.spec.ts`, `privacy.spec.ts`, a production build with each file missing
- 2026-12-27 · T031 · The limit of 5 AI documents per visitor is lifted while testing (D-155). **Before the public release: set it back to 5** in `infra/ops/web.settings` and its test in `web/tests/ops/web-release.test.ts` · web tests
- 2026-12-27 · T031 · A condition cut by a page break no longer counts as whole (D-154); $0.30 a document (D-153); the two tests of the owner's limit now expect $0.30. Not live until both releases are approved · engine and web checks, 22 plans compared for free
- 2026-12-27 · T031 · The engine fell asleep by itself after its last use; the home page does not wake it; choosing a PDF with AI on did, awake in 58 seconds (1 of the 5 measurements of SC-009) · live site and AWS
- 2026-12-27 · T031 · "Some checks couldn't run right now" in at least 3 of 5 AI reads on AWS (one of the five not seen), two causes. **(1) The $0.20 limit per document:** each call reserves its worst price first, so near $0.14 the next one is refused (`document_cost_cap_reservation`). AWS's own numbers: a public Cigna SBC ended at $0.139 and $0.137. A free replay with stand-in models refuses at the same place; at $0.30 none of 4 plans loses a check, and one larger plan has 74 instead of 30 verified. Raising it needs the owner. **(2) A reader's answer cut off at its length limit:** the public Standard plan lost one in 3 of 3 paid runs of B1; on AWS likely, not seen (the look-only sign-in may not read logs); the lost pages are now asked again one at a time (measured, D-153)
- 2026-12-27 · T030, T031 · release 52161500559 put 538991b live (page, files and database checked), then its last step failed: AWS refused to store the timer's password a second time. The first one stays in use. Fixed: the password is stored once. On the live site the two-illness box and the chat no longer say "$0" for the sample, desktop and phone size. The owner's phone: the sample, its PDF box and the refusal to recommend a plan are right. Also fixed: the sample's PDF said "Your uploaded document"
- 2026-12-27 · T026 to T029 done, T048 applied, T030 first release · bootstrap 5 added, 1 changed, 1 destroyed; main stack 44 added (run 52054176476); engine 80bf8b2 answers over HTTPS (runs 52054176455, 52158877585); samples copied, pdf=2 template=1 (52155274713); website and its empty database at https://insurance-simplified.amplify.app (52155347916, address switched 19:20 UTC); the browser may upload from there (52158873984). **T031 so far:** automatic lines pass, except the port scan (no `nmap`; the security group opens 80 and 443 only); free test upload, cleanup of both sites and the 10 questions pass; two public SBCs uploaded with AI, 134 and 143 seconds, one closed and gone. AWS lets the site start the PDF process (T053). One of the two reads said "Some checks couldn't run", cause not seen: the look-only sign-in may not read logs. **Found and fixed:** the two-illness box showed "$0 No deductible" for a deductible printed as an individual and a family amount, on the sample and on uploads, on the old site too; it needs the next website release. Still open: T048's `proof` run, T030's made-up `x-forwarded-for`, sleep and 5 wakes, logs, a phone
- 2026-12-27 · T053, T025 · D-152 · crafted files end only the reading process (0.7 s, the site's own memory grows by less than 200 MB), 165 of 165 local PDFs read as before, largest 388 MB; the trial Amplify build holds and runs it. Owner approved the privacy text without changes and the two corrections in `AGENTS.md`
- 2026-12-27 · T052 · D-151 · the release script sets the timer with stand-ins for AWS (made, then updated; the password only in a file); bootstrap validates and now plans 5 to add. The size check before a PDF is opened also covers odd headers, damaged data and streams that call themselves pictures. **Not shown, for T030/T031:** a real call from AWS, and how many tries it needs while the database wakes
- 2026-12-27 · T051 · fixes after the audit, D-150 · web: 2,461 tests passed, 52 skipped, and 2 release-script tests timed out while everything ran at once, then passed alone; types, lint and build pass; browser tests 91 passed, 11 skipped, 1 needs a database. Engine: 1,359 passed, 1 skipped; format, lint, types, licenses and image pass. Covered text: none of the 17 plans behind the accuracy number has any, so it is unchanged; no paid call. PDF reader, old against new on 165 local PDFs: same result. Headers seen on a running build. Assertions changed on purpose in `rate-limit.test.ts`: the export is limited now, and chat is not refused when the day's AI money is used. **Not passing, not from this change:** `docker build web` (`npm ci` fails in its Node 20 image; nothing deploys it)
- 2026-12-26 · T047 done, code half of T048 written; nothing run, applied or merged · `web-release.yml`, `infra/ops/web-release.sh`, `web.settings`, the role `insurance-boot-github-web`. 17 new tests with stand-ins for AWS; bootstrap validates. The hourly deletion also covers the old site once `OLD_SITE_URL` is set. One assertion follows the narrower role: the website signs in to its own app's production database only. The build tool is pinned in `web/package.json` (8 moderate audit findings, no high). **Not shown, for T048/T030:** that AWS accepts these permissions and settings, and the real plan's numbers
- 2026-12-26 · Launch work compared with PR 5 (owner's question) · the 12 principles are unchanged. Open for the owner: Amazon's one-day database backups against "deleted after 24 hours", and the migrations line in `AGENTS.md`

- 2026-12-26 · T049 · **D-149, the database goes to AWS Amplify's own** (owner 23:04 UTC, before the launch; $0, nothing created or merged). 2,437 web tests pass, 46 skipped; types and lint pass; the app's own database code runs against `web/migrations/` on a throwaway Postgres 17 and PostgREST (6 tests: 2.5 MB upload in parts, jobs, counters, deletion, everybody else shut out); the signature equals AWS's own signer. AWS's build tool still builds the site (46 MB), and in its emulator the middleware signs its requests. Main Terraform validates; bootstrap: SKIPPED here (its provider is not in this copy). Assertions changed on purpose: the privacy page names no Supabase; the two AWS access names may be read by the signature file only, which refuses a stored key. **Not shown, for T030/T031:** AWS's real sign-in, waking time and monthly hours
- 2026-12-26 · T046 done, on the owner's Mac in a throwaway copy of 0421b76, nothing published · `@aws-amplifygen3/adapter-nextjs` 1.1.1 (signature checked) builds the site in 26 s; server part 40 MB, limit 512 MB. Started in AWS's own local emulator with a stand-in database, engine and EC2: pages, PDF and scripts answer 200; the middleware runs; 13 sample requests from one address with a made-up first `x-forwarded-for` entry each time: 10 let through, 3 refused (429); counters down: refused (503); one wake starts the server once, and `after()` notes the engine's answer 10 s later. **Not shown here, for T030/T031:** that AWS keeps `after()` running after the reply, and what AWS really puts in `x-forwarded-for`
- 2026-12-26 · T006 · first plan in GitHub, from `main` at fa87709: 44 to create, 0 to change or delete, every type on the allowed list; run 52020265026 cancelled unapproved, nothing built. It plans the website's role for Vercel, as `main` still has it, not D-148's
- 2026-12-26 · T005 done · three keys pasted, none in the refreshed state (`state-key-check.sh`); `AWS_INFRA_READY` = `true`; `proof` run 52018951908: 11 of 11 (plan role) and 9 of 9 (deployer) refused; `aws-view` 13 of 13 refused; one budget, $20 a month. The $5 anomaly alert was not seen: `aws-view` may not read it. Admin signed out in the Terminal
- 2026-12-26 · **Closed, owner: where everything runs.** 22:52 UTC: Vercel is out, the website and the engine go to AWS (D-148 stands). 22:59 UTC: "database too everything into AWS full", so Supabase leaves the plan (which AWS database: D-149, 23:04 UTC). No T026 and no merge of PR 6 until that is settled
- 2026-12-26 · **D-148, the website goes to AWS Amplify** · owner: everything on AWS, up to $25 a month is fine, contact address given. T045a done: 2,408 web tests pass, 46 skipped; types, lint and build pass; browser tests 91 passed, 11 skipped, 1 needs a database. Assertions changed on purpose: the visitor address is the last forwarded entry, not `x-real-ip`; the S3 access and the web role are for AWS, not Vercel. Not run: Terraform (not installed here), AWS's build tool (T046, needs the owner's yes)
- 2026-12-26 · T005 checked in the owner's browser, nothing changed · **confirmed:** `production` exists with the owner as reviewer, self-review not blocked, admin bypass off, `main` only; secrets `ALERT_EMAIL`, `AWS_ACCOUNT_ID`, `CRON_SECRET`, `SUPABASE_OPS_KEY`; six variables with the right values; `AWS_INFRA_READY` not set, as it should be. **Not found:** a Gemini key for `insurance-live` in the owner's Google AI Studio list (only the two older projects show). **Not checked:** the three stored keys and the key check, because AWS was signed out
- 2026-12-26 · T025 · owner said yes to "adults, 18 and over" and "outside the United States". Open: the exact contact address. The owner wants to leave Vercel and use one server and one link; until that is decided, T005 stops here and PR 6 is not merged, because the page names the hosts

- 2026-12-26 · T025 page half: `/privacy` with a link under every page, and marked as a draft until the owner's answers are in `web/app/privacy/notice.ts`. Two statements in the old draft were wrong and are corrected: Google gets the text of every page (the hidden-instruction check), not only the values, and visitors have no way to close a session early. The consent box said the same about Google; corrected too. **Open, owner:** contact address, Vercel opt-out, yes to "adults 18 and over" and "outside the United States", approval date. Web: 2,411 tests, tsc, lint and build pass; e2e 91 passed, 11 skipped, 1 needs a database
- 2026-12-26 · T025 checked a second time against the code · four corrections: the scrambled IP code is kept about 3 days, file names are stored, no AI writes the plain-English lines (D-112), and the consent box links to the page. Web tests, types, lint and build pass
- 2026-12-26 · T001 engine's domain: owner chose DuckDNS; a new name, not the old Starkwolf one, still to be picked. Checked: `duckdns.org` is on the public suffix list, so Let's Encrypt's limits count per name; the host name passes the checks in `release.sh` and `deploy.sh`; the fixed address goes into the name's IP field
- 2026-12-26 · Audit before the launch (owner's yes, D-147) · error texts, 911 reply, everyday wordings, the 10 questions as a test, five rules, old hosting text archived. Web: 2,406 tests passed, then the 2 failures (demo parity: the approved demo's script still said "not mentioned") fixed and passed; 46 skipped; types, lint and build pass; browser tests 87 passed, 11 skipped, 1 failed for lack of a local database, on the old code too. Terraform: `fmt` passes; the AWS part alone passes `validate` and a mock plan, which is refused without the address; no real plan. Engine unchanged, not rerun
- 2026-12-26 · **T006 bug fixed**, its first plan not run yet: the alert address comes from the secret `ALERT_EMAIL`. Second bug found and fixed: the dashboard's name was outside `insurance-app-*`, so AWS would have refused it. Two new tests in `aws-plan.test.ts`
- 2026-12-26 · Assertions changed on purpose (D-147): the old error texts in `api-errors-phase1.test.ts`; "Not mentioned" → "Not stated" in `p7b-compare.test.ts`, `p7b.spec.ts` and the demo script `docs/v2/demo/`; `ALERT_EMAIL` beside `AWS_ACCOUNT_ID` in the workflow's allowed secrets (`infra-workflow.test.ts`)
- 2026-12-26 · Failed safety check worded as ours (rule VIII) · when the hidden-instruction check could not finish, the reason under a value said the document contained AI instructions; it now says a check failed on our side, and the "Some checks couldn't run" notice says so too. Web: 2,408 tests, tsc, lint, build pass; `live.spec.ts` 19 passed, 1 needs a database.
- 2026-12-23 · T005: the first bootstrap plan failed safely, nothing created: the AWS provider never fills in `time_unit` for a budget lookup (6.75.0 and `main`, read in its source). That one check moved to runbook step 0 as an AWS command; one limit, $20 and USD are still checked. Mock run: old code fails the same way, new code passes and refuses $25, EUR and no limit
- 2026-12-23 · **T006 open bug**: the same lookup never fills in `notification`, and the main stack takes the alert address from it (`infra/terraform/main.tf`), so its first plan would fail. To fix before T006
- 2026-12-23 · T005 before its first apply: KMS narrowed at the owner's request. The server may decrypt only its three keys, named one by one, in its role and in the boundary; the web role lost the right to make new disk keys. A test holds both. Not tried on AWS: proven at the first deploy (T027)
- 2026-12-23 · T044 · owner: separate Anthropic workspace ($3 a month) and Google project ($2 a month, billing on), both limits set; one live key in each; retention terms accepted (Anthropic 30 days, Google 55) and `ENGINE_CLOUD_RETENTION_REVIEWED` filled in. **Google logs every request of a new project for 55 days by default: switched off**, also in the test project. Google's prepaid balance is shared with test runs: check it before a big run. Proof: the owner's screenshots and statement
- 2026-12-23 · T042 · asleep and waking are healthy, a wake without an answer for 10 minutes is not; upload, reading and comparison wait and go on by themselves; 8 browser tests. 14 screenshots wait for the owner in `.local/review/002-t042/`
- 2026-12-23 · T041 · POST `/api/engine/wake` starts the server, GET only looks; one start per sleep, 40 a day, 8 of them per visitor; a counter that fails means no wake. Fake AWS only: the real start is proven at the launch. `rate-limit.test.ts`: the new route was added to the list of limited routes
- 2026-12-23 · T019 · log groups, filters, dashboard, 3 alarms, email topic; a test ties every filter to a field the engine really writes. The month's AI spend comes from the engine's own ledger (`app.recovery.month_spend`), sent by `idle-stop.sh`. Not tried against CloudWatch (`aws-view` may not test filters)
- 2026-12-23 · T010 · the owner's limits stand beside their names in the env lists, with a test
- 2026-12-23 · T040 · starts by itself after a wake; stops after 20 idle minutes or 360 minutes a day; a broken counter leads to stopping, never to staying on. Tried in an Amazon Linux 2023 container with real locks and Docker, no AWS
- 2026-12-23 · T009 · image by digest, keys from Parameter Store into memory only, rollback also restores files and units. `deploy.sh` was tried against fakes only. Hop limit now 1: no container can use the server's AWS role
- 2026-12-23 · T018 · one line of numbers per request and document; the raw path and exception texts are no longer logged
- 2026-12-23 · T021 · new CI job "Dependency audit"; web 0 high or critical (next, sharp, postcss, vite, tinypool, cross-spawn patched; 8 moderate, development only); engine 2 accepted with date and reason in `engine/audit-ignore.txt` (pillow: no fix exists; transformers: evaluation only, its fix adds two packages, the owner's call)
- 2026-12-23 · T045 · monthly cap next to the daily one, web and engine; a missing or unreadable monthly cap means no paid call; no migration. One assertion in `spend-cap.test.ts` changed on purpose: the exact list of counter calls is now month read, day, month
- 2026-12-23 · T025 text half: `docs/privacy-notice-draft.md` names Anthropic, Google, AWS, Supabase and Vercel, with their published terms read today; KodeKey, OpenAI and the old server removed. Open: the owner approves the text and settles its three "to confirm" points, then the page is built
- 2026-12-23 · T017 · S3 names in both env lists; `copy-samples.sh` and the approved workflow `copy-samples.yml`; fake Supabase and S3 only
- 2026-12-23 · T016 · deletion, sweep and failed-upload suites also pass with S3 chosen (fake S3 server through the real AWS SDK); the `.db` suites run in CI
- 2026-12-23 · T015 · a store that is named but not usable answers 503, never another store; `/api/ready` checks the chosen one
- 2026-12-23 · T014 · S3 adapter; the signed address fixes key, type, size, write-once and 10 minutes. `@aws-sdk/*` 3.1189.0; the Vercel package stays at 3.3.25 because 4.x needs Node 22
- 2026-12-23 · T013 · yes: Vercel's documentation says identity tokens for AWS are "available on all plans" (research §4)
- 2026-12-23 · T011 · one suite for all adapters. One rule is skipped for Supabase: its signed address cannot fix size or 10 minutes; "finish" checks the bytes
- 2026-12-23 · T024 · `live-check.sh`, 10 tests against a fake site; the real engine image answers 401 without its token. The full port scan needs `nmap` on the Mac
- 2026-12-23 · T022, T023 · `engine-release.yml` and `release.sh`; 12 tests. Local Trivy scan of today's engine image: 0 high or critical weaknesses with a fix. Publishing stays off until `AWS_INFRA_READY` and `ENGINE_PUBLIC_HOST` are set
- 2026-12-23 · T006 code half: S3 backend in `versions.tf`; the first plan in GitHub waits for T005. Found by a scratch plan: the switched-off Vercel and Supabase providers still ask for a token and would have failed that first plan; `infra.sh` now gives placeholders
- 2026-12-23 · T008 · `allowed-resources.txt`; `infra.sh` refuses any other type before anything can be approved; `aws-plan.test.ts` 14 tests pass, with NAT gateway, RDS and EKS refused
- 2026-12-23 · T007, T012 · `engine-aws`, `uploads-s3` (and `monitoring`, T019, open until its log lines exist); `engine-host` removed. `fmt`, `validate` pass; scratch `plan` as `aws-view`: 44 to add, 0 to change, types equal the allowed list (budget and image lookups replaced, because `aws-view` may not read them). **Bootstrap policy changed before its first apply:** the boundary now names KMS (`contracts/deployer-role.md`)
- 2026-12-23 · T005 part · bootstrap applied by the owner (22 added), state moved to the private bucket (24 entries), local copies removed. Public logs checked: `infra.sh` could have printed the alert email if AWS repeated it in an error; it now removes email addresses as well as account numbers (2 tests failed before, pass now)
- 2026-12-22 · T005 prepared: `state-key-check.sh` added to its proof. Terraform versions checked: bootstrap needs 1.11 (write-only values) and says so; the main stack uses none, 1.10 stays
- 2026-12-22 · T004 · bootstrap stack, `infra.yml`, `infra.sh`, `aws-proof.sh`; code only, nothing applied. `plan` as `aws-view`: 22 to create, 0 to change (the budget lookup replaced in a scratch copy, because `aws-view` may not read its tags); AWS's policy checker: no errors; 18 new tests; `aws-view` is refused every change, key and role
- 2026-12-22 · Keys: created by bootstrap with a write-only placeholder, pasted by the owner in the console; no GitHub route, no `put-key.sh` · D-146
- 2026-12-22 · T001, T004, T005 rewritten: AWS changes only through the approved GitHub workflow; `aws-view` trusted by no role; no MFA code; nothing applied · D-145
- 2026-12-22 · T003 · Terraform `>= 1.10`, `hashicorp/aws ~> 6.75` (6.75.0 in the lock file), us-east-2; `fmt` and `validate` pass; `plan` SKIPPED: no AWS resource yet and it needs the owner's Vercel and Supabase credentials
- 2026-12-22 · T002 · rules recorded before any code: `docs/architecture.md` §1 and §3, `docs/operations.md` §2–4; prices and CPU credits confirmed from AWS's price files and EC2 guide (research §1)
- 2026-12-22 · T001 · started; non-commercial confirmed; domain name still open
- 2026-12-22 · Demo video and explain checkpoint moved to later; they no longer belong to this feature · D-144
- 2026-12-22 · Active feature; $20 is now the total with $5 for AI; keys in Parameter Store; waiting about 2 minutes accepted; Plan Finder parts moved to 001; nothing applied · D-142, D-143
- 2026-12-22 · Hosting revised before the start: us-east-2, sleeping server, $20 a month, deployer role, Region lock; nothing applied · this folder, D-141
- 2026-12-21 · Feature specified, planned and analysed; nothing applied or deployed · this folder, D-139

## Spend (every paid run)

| Date | Provider | Cap | Amount | Note |
|---|---|---|---|---|
| — | AWS | $15 a month (stop at $14) | not read yet | bootstrap since 2026-12-23; server, disk, address and storage since 2026-12-27 |
| 2026-12-27 | Live-site AI: Anthropic + Google | $15 a month together (D-157) | $0.65 by 20:26 UTC | T031: two public SBCs ($0.24) and the owner's own uploads |
| 2026-12-29 | Accuracy check from the owner's Mac: Anthropic + Google | $4 | $3.66 at the engine's prices (Anthropic $0.41, Google $3.25) | D-163: votes on two saved runs, a from-scratch read of the 17 keyed SBCs, and 15 other SBCs ($3.31); D-164: votes for the visit-limit rule ($0.34) |
| 2026-12-29 | Recovered price tables (D-168) from the owner's Mac: Anthropic + Google | $0.50 (owner yes; $4.15 in all) | $0.21 (Anthropic $0.02, Google $0.19); accuracy work $3.86 in all | three plans read from scratch |
| 2026-12-29 | Surgeon fee rows (D-170) from the owner's Mac: Anthropic + Google | $1.75 (owner yes) | $0.45 (Anthropic $0.06, Google $0.40); accuracy work $4.32 in all | the 17 keyed SBCs, both runs |
| 2026-12-29 | Live-site AI: Anthropic + Google | $15 a month together (D-157) | $0.15 by 01:32 UTC, from the metric | one Cigna reading after the practice stop |
| 2026-12-28 | Live-site AI: Anthropic + Google | $15 a month together (D-157) | $0.45 by 23:15 UTC, from the metric | T031: three live readings of the Cigna SBC, two by Claude and one by the owner |
| 2026-12-27 | Paid test from the owner's Mac: Anthropic + Google | $0.60 | $0.44 at the engine's prices (Google bills about half until January) | five reads of the Standard SBC (D-153) |
| 2026-12-28 | Speed test from the owner's Mac: Anthropic + Google | $4 | $2.91 at the engine's prices (Google bills about half until January) | the 17 keyed SBCs read one AI call at a time and again with 4 at once, plus two re-reads after the Mac slept |
| 2026-12-29 | Two plain lines judged for the speed test: OpenAI | $0.05 | $0.02 | public SBC lines only, 3 votes each |

## Parked (not in scope; one line each with a verdict)

- Join the two halves of a condition cut by a page break (D-154), a coverage example's amount quoted for coinsurance, words with a space inside ("cha rge") · worth doing, with the accuracy work.
- A second upload in another tab ends the first session (one capability cookie per browser) · worth doing, needs the owner's yes: it changes the session-auth model.
- Name the network level (Tier 1, preferred) beside a headline price when a plan prints two in-network levels · worth doing, needs the owner's wording (D-166).
- Read more of the Columbia Hawaii PPO layout, and warn when most of a plan wasn't read · worth doing: the live test found 29 of about 90 benefits.
- A condition from the notes column keeps its lone marks ("&", "/") · worth doing, small: it changes the judge's question, so it needs a paid check (D-165).
- Rename `infra/engine-vps/` · not worth it now: tests and scripts name it.
- Engine on AWS Lambda instead of a sleeping server · parked until after 004 (owner, 2026-12-22): it might need no wake-up, address or disk, but the spending records and the PDF sandbox would have to move. Not checked.
- Demo video of the live site (`docs/v2/demo-script.md`) · worth doing, later (owner, D-144).
- Owner's explain checkpoint, "why false verified stays 0" · worth doing, later (owner, D-144); the 5-line summaries in each Log are the material for it.
- A staging copy · not at this size: rollback and approval cover the risk.
- "Not  covered" printed with two spaces is shown as Verified instead of "Not covered" (11 cells of one SBC, one run) · worth doing: small, wrong label, right meaning (D-170).
