# Implementation Plan: Plan Finder Agent

**Branch**: `001-plan-finder-agent` | **Date**: 2026-12-21 | **Spec**: [spec.md](./spec.md)

## Summary

A visitor's age, ZIP code and needs become 2–3 Marketplace plans whose official SBCs are read by the existing
engine and shown on the existing results screen. The agent runs inside `engine/` (its AI calls go to Amazon
Bedrock through a new adapter) and has three read-only lookups on the HealthCare.gov API. The web app checks the
input and limits, creates a normal session, stores the fetched SBCs in it like uploads, and starts the existing
background reads. Everything from there on (proof links, comparison, chat, 24-hour deletion) already exists.

## Technical Context

**Language/Version**: Python 3.12 (`engine/`), TypeScript 5 on Node 20 (`web/`)

**Primary Dependencies**: existing FastAPI, Pydantic v2, Next.js 15. **New: `anthropic[bedrock]`** in `engine/` only
(brings boto3). Nothing new in `web/`.

**Storage**: none new. Fetched SBCs use the existing session documents, storage and 24-hour deletion. No migration.

**Testing**: pytest with recorded HealthCare.gov answers and a fake Bedrock client; Vitest; Playwright; no live or
paid call in any default test run.

**Target Platform**: the web app on Vercel, the engine in Docker (local now, AWS in feature 002)

**Project Type**: web application with a Python engine

**Performance Goals**: plans within 30 s in 90% of runs; all documents within 10 min in 90% of runs

**Constraints**: at most 8 lookups, 5 documents tried, $0.05 of agent AI per run; $2 a day for the whole site

**Scale/Scope**: about 3 full runs a day under the current budget; one form, one endpoint pair, 20+ test users

## Constitution Check

*GATE: passed before research and again after design.*

| Principle | How this plan meets it |
|---|---|
| I. AI proposes, code verifies | The model returns only plan ids, priority keys and reason codes. Code rejects any id not in this run's search answer. No free text from the model reaches the screen. The engine stays the only source of confirmed values. |
| II. False verified is zero | The engine, its validators and the read-back gate are not changed. A document that is not for the picked plan and year is not compared (FR-010). |
| III. Measured | `evaluation/finder_eval.py` scores 20+ test users; a hand check covers 30+ confirmed values. |
| IV. Session scope, untrusted input | The browser sends no URL and no plan id that is trusted. The engine looks the link up again by plan id, then applies the allow-list. Lookups are GET/search only. |
| V. Private | Input is held in request memory. Nothing keyed on input is cached. Logs and traces take a closed set of fields. A test searches for the input afterwards. |
| VI. Spending | The run reserves against the existing engine ledger and web daily cap before the first call. |
| VII. Small changes | One new package, one adapter, two endpoints, one web route, one screen. Sessions, jobs, results, chat reused. |

**Rules in `docs/` that this feature changes** (they were written before Phase 4; the owner's definition of done
approved the change, and T003 records it before any code):

- `docs/operations.md` SEC-9 "no server-side URL fetch unless a future approved requirement adds controls": this is
  that requirement; the controls are FR-015 to FR-017.
- `docs/product.md` §1 non-goal "plan discovery" and §2 Path B "never discovers plans": now allowed for
  HealthCare.gov plans, still never ranking or recommending.
- `docs/architecture.md` §1 and §4: new provider (Bedrock), new outside service (HealthCare.gov), new routes.

## Project Structure

### Documentation (this feature)

```text
specs/001-plan-finder-agent/
├── spec.md · plan.md · research.md · data-model.md · quickstart.md
├── contracts/   engine-plan-finder.md, web-plan-finder.md, agent-tools.md
├── checklists/requirements.md
└── tasks.md     the board: tasks, Log, Spend, Parked
```

### Source Code (repository root)

```text
engine/
├── app/providers/bedrock.py            NEW  the Bedrock adapter (Messages API with tools)
├── app/providers/marketplace.py        NEW  HealthCare.gov client: counties, plan search, plan details
├── app/finder/__init__.py              NEW
├── app/finder/agent.py                 NEW  the loop: needs → lookups → picks; limits; budget
├── app/finder/tools.py                 NEW  the three lookups the model may call
├── app/finder/fetch.py                 NEW  allow-listed PDF download
├── app/finder/identity.py              NEW  is this document for the picked plan and year?
├── app/finder/trace.py                 NEW  step records with a closed set of fields
├── app/schemas/finder.py               NEW  request, result, candidates, priorities
├── app/api/finder.py                   NEW  the two endpoints
├── app/main.py                         EDIT include the router
├── evaluation/finder_eval.py           NEW  scoring
├── evaluation/finder_users.json        NEW  20+ made-up test users
└── tests/finder/                       NEW  unit, attack and privacy tests; recorded answers in fixtures/
web/
├── app/api/plan-finder/route.ts        NEW  input check, limits, session, documents, jobs
├── app/lib/engine/finder.ts            NEW  calls to the two engine endpoints
├── app/lib/finder/                     NEW  input rules, session creation from fetched PDFs
├── app/lib/ops/{rate-limit,guard}.ts   EDIT a "finder" bucket and a 5-a-day run limit
├── app/demo/components/PlanFinder.tsx  NEW  the form, county question, progress
├── app/demo/components/{DemoApp,Landing,FindDocuments}.tsx  EDIT entry points
└── tests/{unit,ops,integration,e2e}/   NEW  finder tests
contracts/openapi.json, web/app/lib/engine/contract.gen.ts   REGENERATED
```

**Structure Decision**: the agent lives in the engine because the server it will run on in feature 002 has the AWS
role for Bedrock and the secrets. Session, storage and limits stay in the web app, which owns them today.

## Complexity Tracking

No constitution violation. Nothing to justify.
