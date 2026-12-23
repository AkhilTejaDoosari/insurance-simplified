# Tasks: Plan Finder Agent

**Input**: Design documents from `specs/001-plan-finder-agent/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/, quickstart.md

**This file is the only progress board while this feature is active.** Tick a task when it is proven, then add one Log
line. Tests are included because the spec asks for them (FR-018, FR-021, FR-023). Within a story, write its tests first and see
them fail. US2's tests attack the code US1 built; T028 fixes what they find.

**Format**: `[ID] [P?] [Story] Description`. [P] = can run at the same time as its neighbours (different files).

**Paused, not planned (D-144)**; see `specs/ROADMAP.md`. The live site launches without the Plan Finder. If this feature ever
resumes, before T001, add tasks for what 002 left to it:

- Bedrock in us-east-2, not us-east-1 (the permission lock allows only that), with the server role's Bedrock permission;
- its AI cost inside the $5 monthly AI cap, and 5 runs per visitor per day;
- waking the sleeping server from the Plan Finder screen, with the "reader is starting" line;
- agent runs, agent time and agent cost on the dashboard; the alert for a refused HealthCare.gov key; the steps to replace that
  key every 60 days;
- HealthCare.gov and Bedrock in the privacy notice; a Plan Finder line in the live-site checklist.

## Phase 1: Setup

- [ ] T001 Owner: say yes to starting this feature; request the HealthCare.gov API key; allow Claude Haiku 5.5 on Bedrock in us-east-1; set the paid caps in the Spend table of `specs/001-plan-finder-agent/tasks.md` (suggested: Bedrock $2, Anthropic $1, Gemini $5)
- [ ] T002 Add the `anthropic[bedrock]` dependency in `engine/pyproject.toml` and `engine/uv.lock`; `bash scripts/check_licenses.sh` passes and `docker build engine` works
- [ ] T003 [P] Record the approved rule changes before any code: SEC-9 controls in `docs/operations.md` §1, the plan-discovery non-goal and Path B in `docs/product.md` §1–2, Bedrock, HealthCare.gov and the new routes in `docs/architecture.md` §1 and §4, and one entry in `docs/decisions.md`
- [ ] T004 Save real HealthCare.gov answers (key removed; one-county, several-county, own-marketplace and unknown ZIP codes, a search, plan details) in `engine/tests/finder/fixtures/`, and at least 5 pairs of HealthCare.gov name and printed SBC name (research §8); confirm the SBC link field, plan year, how own-marketplace states answer, and the Bedrock price; correct `specs/001-plan-finder-agent/research.md` §1–2 where they differ

---

## Phase 2: Foundational (blocks every story)

- [ ] T005 Create the shapes in `engine/app/schemas/finder.py`, each rule as defined in `data-model.md`: `FinderRequest.age`, `FinderRequest.zip`, `FinderRequest.needs`, `FinderRequest.county_fips`, `FinderRequest.ai_consent`; `County.fips`, `County.name`, `County.state`; `PlanCandidate.plan_id`, `PlanCandidate.name`, `PlanCandidate.issuer`, `PlanCandidate.metal_level`, `PlanCandidate.plan_type`, `PlanCandidate.monthly_price_usd`, `PlanCandidate.has_sbc_link`; `Priority.category`, `Priority.rank`; `PickedPlan.reasons`, `PickedPlan.document`; `FinderResult.run_id`, `FinderResult.status`, `FinderResult.year`, `FinderResult.counties`, `FinderResult.plans`, `FinderResult.priorities`, `FinderResult.unmatched_needs`; tests in `engine/tests/finder/test_schemas.py`
- [ ] T006 [P] Create step records with the closed field list of `data-model.md` (`StepTrace.run_id`, `StepTrace.step`, `StepTrace.duration_ms`, `StepTrace.cost_usd`, `StepTrace.outcome`, `StepTrace.count`) in `engine/app/finder/trace.py`; tests in `engine/tests/finder/test_trace.py`
- [ ] T007 [P] Create the HealthCare.gov client (counties, search, details; timeouts; no address, ZIP code or key in any error or log; plan details cached 10 minutes by plan id only) in `engine/app/providers/marketplace.py`; tests on the recorded answers in `engine/tests/finder/test_marketplace.py`
- [ ] T008 [P] Create the Bedrock adapter (Messages API with tools, price from settings, usage reported, refuses without a price) in `engine/app/providers/bedrock.py`; tests with a fake client in `engine/tests/finder/test_bedrock.py`
- [ ] T009 Add the finder settings (names only) to `.env.example`, `infra/engine-vps/providers/direct.env.example` and the allowed names in `infra/engine-vps/docker-compose.yml`; `web/tests/ops/engine-vps.test.ts` still passes

**Checkpoint**: lookups and the adapter work on recorded answers.

---

## Phase 3: User Story 1 - From my situation to a verified comparison (P1) 🎯 MVP

**Goal**: one form → 2–3 real plans → verified comparison.

**Independent test**: with recorded answers and public SBCs, one test user gets a comparison whose confirmed values open their page.

### Tests first

- [ ] T010 [P] [US1] Agent tests (one county, several counties, own-marketplace state, unknown ZIP code, no plans, 65+, unmatched need, fallback without a model answer, 8-lookup limit) in `engine/tests/finder/test_agent.py`
- [ ] T011 [P] [US1] Endpoint tests for every row of `contracts/engine-plan-finder.md` in `engine/tests/finder/test_api.py`
- [ ] T012 [P] [US1] Route tests for every row of `contracts/web-plan-finder.md` in `web/tests/unit/plan-finder-route.test.ts`

### Build

- [ ] T013 [US1] Create the three lookups as in `contracts/agent-tools.md` in `engine/app/finder/tools.py` (FR-003, FR-004, FR-017)
- [ ] T014 [US1] Create the agent loop, answer check, budget reservation and code fallback in `engine/app/finder/agent.py` (FR-004, FR-005, FR-007, FR-020)
- [ ] T015 [US1] Create the document download with all address, type, size and time rules of research §4 in `engine/app/finder/fetch.py` (FR-008, FR-015, FR-016)
- [ ] T016 [US1] Create the plan-name and year check of research §8 in `engine/app/finder/identity.py`; tests with right, wrong-plan and wrong-year documents in `engine/tests/finder/test_identity.py` (FR-010)
- [ ] T017 [US1] Create both endpoints in `engine/app/api/finder.py`, include them in `engine/app/main.py`, regenerate `contracts/openapi.json` and `web/app/lib/engine/contract.gen.ts`
- [ ] T018 [US1] Create the engine calls in `web/app/lib/engine/finder.ts`
- [ ] T019 [US1] Create the session from fetched PDFs (row before object, empty `context_json`, clean-up on failure) in `web/app/lib/finder/create-session.ts`, reusing the upload functions (FR-008, FR-009)
- [ ] T020 [US1] Create the route in `web/app/api/plan-finder/route.ts`: input check including `MEDICARE_AGE`, engine run, 3 documents fetched at the same time and up to 5 tried, 120 s limit, jobs queued (FR-001, FR-002, FR-009, SC-005)
- [ ] T021 [US1] Create the form with the notice of FR-022 and consent, the county question, the messages for each edge case and progress per plan in `web/app/demo/components/PlanFinder.tsx`; add entry points in `web/app/demo/components/Landing.tsx`, `FindDocuments.tsx` and `DemoApp.tsx` (FR-001, FR-003, FR-014, FR-022)
- [ ] T022 [US1] Show the result on the existing results screen: priorities first, the price label of FR-006, HealthCare.gov and document plan names side by side, plans that could not be shown and why, "we compare, we don't recommend"; in `web/app/demo/components/ResultsMain.tsx` (FR-006, FR-009, FR-011, FR-012, FR-013)
- [ ] T023 [US1] End-to-end test (happy path, county question, own-marketplace state, one failed document, opening the first finished plan early) in `web/tests/e2e/plan-finder.spec.ts`; desktop and phone screenshots for the owner in `.local/review/` (SC-001)

**Checkpoint**: the feature works locally. It is not shown to anyone until Phase 4 is done.

---

## Phase 4: User Story 2 - Trust and privacy (P1)

**Goal**: nothing personal is kept, nothing hostile changes the agent, nobody can run up costs.

**Independent test**: the attack and privacy tests pass without the results screen.

- [ ] T024 [P] [US2] Privacy test: run finished, failed and refused requests with marked values and search all engine logs, traces, errors and answers for them, in `engine/tests/finder/test_privacy.py` (FR-021, SC-008)
- [ ] T025 [P] [US2] Privacy test for web logs and every stored row (local database) in `web/tests/integration/plan-finder-privacy.db.test.ts`; add it to the database step of `.github/workflows/ci.yml` (FR-021, SC-008)
- [ ] T026 [P] [US2] Address tests: other host, private and link-local address, name that changes its answer, redirect to a forbidden place, http, HTML page, 21 MB, slow server, in `engine/tests/finder/test_fetch.py` (FR-015, FR-016)
- [ ] T027 [P] [US2] Attack tests: orders in the needs text, a plan name, an insurer name and a PDF, plus a model that asks for unknown lookups or unseen plan ids, in `engine/tests/finder/test_attacks.py` (FR-017, FR-018, SC-007)
- [ ] T028 [US2] Fix whatever T024, T026 and T027 find in `engine/app/finder/` and `engine/app/providers/marketplace.py`
- [ ] T029 [US2] Add the "finder" rate bucket and the 5-runs-a-day limit in `web/app/lib/ops/rate-limit.ts`, `web/app/lib/ops/guard.ts` and `web/app/lib/ops/visitor-limit.ts`, refuse a run when fewer than 2 documents are left for the visitor or the site, count documents in the existing AI limit, and reserve each run at `OPS_COST_FINDER_RUN_USD` (0.05) in the daily cap through `web/app/lib/ops/spend-cap.ts`; no counter store means no run; tests in `web/tests/ops/finder-limits.test.ts` (FR-019, FR-020)
- [ ] T030 [US2] Update `docs/privacy-notice-draft.md`: HealthCare.gov and Amazon Bedrock receive input, the site keeps none; Bedrock invocation logging stays off (FR-022)

**Checkpoint**: safe to show to others.

---

## Phase 5: User Story 3 - Proof of how well it works (P2)

**Goal**: one command, one table.

**Independent test**: the recorded evaluation gives the same table twice.

- [ ] T031 [P] [US3] Write at least 20 made-up test users, at least 5 of them attacks, in `engine/evaluation/finder_users.json` with the fields and rules of `data-model.md` (`TestUser.id`, `TestUser.kind`, `TestUser.request`, `TestUser.expected_lookups`, `TestUser.expected_status`, `TestUser.expected_state`, `TestUser.expected_priorities`)
- [ ] T032 [US3] Create the scorer in `engine/evaluation/finder_eval.py` (`--recorded`, `--live --cap-usd`): lookups, place and age, only-verified-shown, time, cost, attacks; stops at the cap; tests in `engine/tests/finder/test_finder_eval.py` (FR-023, SC-002 to SC-007)
- [ ] T033 [US3] Run the live evaluation with `caffeinate -i` inside the owner's caps; results in `.local/eval-out/finder/`; Spend table updated in `specs/001-plan-finder-agent/tasks.md`
- [ ] T034 [US3] Hand-check at least 30 confirmed values from at least 5 fetched documents against their PDFs; record the count in `docs/decisions.md` (SC-004)
- [ ] T035 [US3] Fix the biggest failures found, no new scope, in `engine/app/finder/`; run T032 and T033 again and keep or roll back each change

---

## Phase 6: User Story 4 - What did this run do (P3)

**Goal**: the owner can read a run step by step.

**Independent test**: one run gives a full step list with nothing personal.

- [ ] T036 [US4] Write each step as one structured log line and add `engine/scripts/finder_trace.py` to print one run by its id; test in `engine/tests/finder/test_trace.py` (FR-024)

---

## Phase 7: Finish

- [ ] T037 [P] Add the evaluation table, a short explanation and the limits to `README.md` (FR-025)
- [ ] T038 [P] Add the Plan Finder to `docs/v2/demo-script.md` (FR-025)
- [ ] T039 Run every check in `AGENTS.md` for `engine/`, `web/` and the contract, then `specs/001-plan-finder-agent/quickstart.md`
- [ ] T040 Owner: explain in your own words how the agent decides, why it can't state facts, and what the evaluation shows; note the date in the Log of `specs/001-plan-finder-agent/tasks.md`
- T041 (demo video) and the "why false verified stays 0" part of T040 are moved to later, outside this feature: Parked in
  `specs/002-aws-launch/tasks.md` (D-144).

---

## Dependencies & Execution Order

- Phase 1 → Phase 2 → everything else. T001 comes first: without the key and the yes, nothing starts.
- T004 needs the key from T001. T007 and T010 need T004's recorded answers. T005 comes before T006–T008.
- US1 (T010–T023): tests, then T013 → T014, T015 → T016 → T017 → T018 → T019 → T020 → T021 → T022 → T023.
- US2 needs US1's code (T013–T020). T024–T027 run together, then T028.
- US3 needs US1 and US2. US4 needs T006 and T014 only.
- Finish needs all stories.

### Parallel examples

- T006, T007 and T008 once T005 is done.
- T010, T011 and T012 (three test files, engine and web).
- T024, T025, T026 and T027.

## Implementation Strategy

MVP = Phases 1–3 on the owner's machine. Nothing is shown to others until Phase 4 passes. The owner's time box for the
whole feature is 4 days; if it runs over, US4 is the first to be cut back, never US2 or US3.

## Log (newest first: date · task · proof)

- 2026-12-22 · Paused by the owner, not planned; nothing was started · D-142, D-144
- 2026-12-21 · Feature specified, planned and analysed; no code written · this folder, D-139

## Spend (every paid run)

| Date | Provider | Cap | Amount | Note |
|---|---|---|---|---|
| — | — | not set yet (T001) | $0.00 | nothing paid has run |

## Parked (not in scope; one line each with a verdict)

Carried over from the old board. All were set aside by the owner on 2026-12-20 (D-137).

- 80% of SBC values, yellow values, the owner check sheet · not now: the measured 69.8% with 0 false verified is the result.
- Student and travel accuracy · not now: these ship as experimental.
- Judge or reader on Bedrock, or a cheaper judge · not now: moving a model means measuring everything again.
- Plan view redesign · not now: nice to have.
- Holdout test on new SBCs · now its own feature: 003-blind-test (`specs/ROADMAP.md`).
- Kubernetes, fine-tuning · not worth it at this size.
- More than one reading worker · worth a look after launch: it would cut the 8-minute wait for three plans.
