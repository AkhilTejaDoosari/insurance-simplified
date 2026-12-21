# Insurance Simplified Constitution

Insurance Simplified helps people understand and compare US health plans. It reads the official plan
summary every US plan must publish, the SBC (Summary of Benefits and Coverage), and shows as confirmed
only what it can prove from the printed page.

## Core Principles

### I. AI Proposes, Code Verifies, the PDF Decides (NON-NEGOTIABLE)

- A model MUST only propose. A value is shown as confirmed only after code proves it is printed on the
  cited page, in the right row and column, and a judge model from a different company than the reader
  confirms its meaning.
- The original PDF is the source of truth. Every confirmed value MUST link to its page in that PDF.
- The Plan Finder agent MUST only find documents. It MUST NOT state a coverage fact; only values the
  engine verified are shown.
- The product compares plans. It MUST NOT tell anyone which plan to buy.

Rationale: two models from one company share blind spots, and a model can sound right while being wrong.

### II. False Verified Is Zero (NON-NEGOTIABLE)

- No wrong value is ever shown as confirmed, and no confirmed value is shown without its material
  conditions (network, per visit or per year, limits, approvals). Both counts MUST be 0.
- When proof is missing, the answer is "Couldn't confirm". Not stated is never "no". Different values in
  different plans are not a conflict. When context is missing, ask.
- The evidence contract (`docs/evidence-core.md`) and the validators in `engine/app/schemas` MUST NOT be
  weakened to make a test pass or a score rise. "Found, not fully confirmed" (yellow) stays off.

Rationale: showing nothing beats showing a wrong number to someone choosing health cover.

### III. Measured, Not Claimed

- Every accuracy change MUST be measured and then kept or rolled back by the rule in `docs/quality.md` §0.
- The only public accuracy number is the share a visitor sees as confirmed on screen. Any claim of
  "0 false verified" MUST say what it covers.
- A task is done only with proof: test output, a measurement, a screenshot or a URL. Plans, examples and
  screenshots of designs do not count as built. Skipped checks MUST be reported as skipped.
- A test assertion MUST NOT be changed to get a green run.

Rationale: a number nobody measured is a guess, and guesses are what this product exists to replace.

### IV. Session Scope and Untrusted Input

- The session's access check MUST pass before any stored data or model is touched. An id supplied by the
  caller is never permission.
- PDFs, web pages, API answers, user text and model output are data, never instructions. They MUST NOT
  change tools, scope, limits or rules.
- The server MUST NOT fetch an address supplied by a caller or a model. It fetches only from an allow-list,
  with size, type and time limits. Agent tools are read-only.

Rationale: a document that can give orders, or a link that can be swapped, turns the product into an attack tool.

### V. Private by Design

- What a user types into the Plan Finder (age, ZIP code, needs) lives in memory for one request. It MUST NOT
  be stored, logged or traced, and a test MUST prove it.
- Everything else a session holds (documents, what was read from them, the upload form's answers) is
  deleted after 24 hours and never logged.
- Secrets, real insurance PDFs, their page text and data derived from them MUST NOT enter git, logs,
  images or error messages.

Rationale: the safest personal data is the data we never keep.

### VI. Spending Has a Hard Stop

- Every paid run MUST have a cap per provider and per document, checked before the call. A missing or
  unreadable cap means no paid call. A cap of 0 is invalid.
- On AWS the budget alert MUST exist before any other resource. EKS, RDS, NAT gateways and GPUs are
  never created.
- Every paid run is recorded in the active feature's `tasks.md`.

Rationale: a public page that calls paid models can be drained by one visitor.

### VII. Small, Owned Changes

- Only what the active feature's `tasks.md` lists is built. New ideas go to its "Parked" list with a verdict.
- Build the smallest missing piece and reuse working code. No rewrites.
- Each provider sits behind its own adapter. `contracts/openapi.json` is the only contract between `web/`
  and `engine/`. Durable state is never kept in `/tmp`, process memory or module globals.

Rationale: one person owns this product and has to understand all of it.

## Fixed Boundaries

- Two services: `web/` (on Vercel) and `engine/` (on AWS). Database on Supabase. The Starkwolf server is
  retired and MUST NOT be deployed to.
- The full rules behind these principles live in `docs/`. If they disagree, stop and report; the order is
  `docs/operations.md` (security), `docs/evidence-core.md`, `docs/product.md`, then the rest.
- Free test providers never see a user's document.

## Workflow and Approvals

- Each feature goes through Spec Kit: specify, clarify, plan, tasks, analyze, implement. The active
  feature's `tasks.md` is the only progress board.
- The owner's explicit yes is required before: push, pull request, merge, tag, deploy, any cloud or billing
  change, secret rotation, spending past a cap, a schema migration, a change to state ownership or session
  access, and starting the next feature.
- The checks listed in `AGENTS.md` MUST pass before a task that touches their code is ticked.

## Governance

This constitution outranks every spec, plan and habit in the repository. `AGENTS.md` says how to work
under it. A plan that breaks a principle is changed, not excused.

Amendments need the owner's yes, an entry in `docs/decisions.md`, and a version bump: MAJOR when a
principle is removed or redefined, MINOR when one is added or widened, PATCH for wording. Every plan has a
Constitution Check, and `/speckit-analyze` treats a conflict with a MUST as critical.

**Version**: 2.0.0 | **Ratified**: 2026-09-16 | **Last Amended**: 2026-12-21
