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
- The evidence contract (`docs/evidence-core.md`) MUST NOT be weakened: page provenance, citation
  verification, evidence ids, the original-PDF viewer, and no value when its source is unclear (fail-closed
  attribution). The validators in `engine/app/schemas` MUST NOT be weakened to make a test pass or a score
  rise. "Found, not fully confirmed" (yellow) stays off.

Rationale: showing nothing beats showing a wrong number to someone choosing health cover.

### III. Measured, Not Claimed

- Every accuracy change MUST be measured and then kept or rolled back by the rule in `docs/quality.md` §0.
- The only public accuracy number is the share a visitor sees as confirmed on screen. Any claim of
  "0 false verified" MUST say what it covers.
- A task is done only with proof: test output, a measurement, a screenshot or a URL. The checks listed in
  `AGENTS.md` MUST pass before a task that touches their code is ticked. Skipped checks MUST be reported as
  skipped.
- Plans, ADR examples and screenshots do not count as implemented (evidence levels: `docs/quality.md` §1).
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
  be stored, logged or traced, and a test MUST prove it. It is not state, so principle VII's rule on
  process memory does not apply to it.
- Everything else a session holds (documents, what was read from them, the upload form's answers) is
  deleted after 24 hours and never logged.
- Secrets, real insurance PDFs, their page text and data derived from them MUST NOT enter git, docs, logs,
  command output, images or error messages. Read the names of secret variables, never their values.

Rationale: the safest personal data is the data we never keep.

### VI. Spending Has a Hard Stop

- Every paid run MUST have a cap per provider and per document, checked before the call. A missing or
  unreadable cap means no paid call.
- On AWS the budget alert MUST exist before any other resource. EKS, RDS, NAT gateways and GPUs are
  never created.

Rationale: a public page that calls paid models can be drained by one visitor.

### VII. Small, Owned Changes

- Scope is frozen: only what the active feature's `tasks.md` lists is built.
- Build the smallest missing piece and reuse working code. No rewrites.
- Provider calls stay behind adapters: `web/app/lib/llm`, `web/app/lib/rag` and `web/app/lib/storage` in the
  web app; one client module per provider in the engine. Bedrock gets its own adapter.
- Production state is never kept in `/tmp`, process memory or module globals.

Rationale: one person owns this product and has to understand all of it.

### VIII. Failures Are Ours

- Every failure message MUST say in plain words that something went wrong on our side, or what the visitor can change, and what to do
  next. It MUST NOT show technical text or a value.
- A failure MUST NOT be shown as something the document says or does not say.

Rationale: "Chat failed." leaves a person guessing whether their plan or our app is the problem.

### IX. One Wording per State

- The states are "Not covered", "Couldn't confirm", "Not stated" and "Something went wrong", each with one wording everywhere.
- "Not stated" MUST be used only after the whole document was searched. The chat MUST NOT say it from its own search.

Rationale: two words for one thing look like two different answers.

### X. Emergencies First

- If a message suggests an emergency, the first line MUST say to call 911. Thoughts of self-harm also get 988.

Rationale: the cost of a visit can wait; the visit cannot.

### XI. The 10 Questions Pass Before Every Release

- `web/tests/unit/ten-questions.test.ts` MUST pass on every change, and the same questions MUST pass on the live site after every
  deploy. One failing question blocks the release.

Rationale: a short fixed list that always runs beats a long one that sometimes does.

### XII. Documents Describe Today

- A document describes the app as it is. History moves to `docs/archive/`.
- Only the active feature's `tasks.md` states status.

Rationale: an agent that reads an old plan as a rule builds the wrong thing.

## Fixed Boundaries

- Hosting: `web/`, `engine/` and the database on AWS; the database is the one built into AWS Amplify, not RDS. The Starkwolf server is retired and
  MUST NOT be deployed to.
- The full rules behind these principles live in `docs/`.
- Free test providers never see a user's document.

## Approvals

The owner's explicit yes is required before:

- a deploy or release, a pull request, merging another branch, a tag, a force-push, or deleting a branch or tag;
- any cloud or billing change, including `terraform apply`;
- secret rotation;
- paid API calls beyond the feature's cap;
- a schema migration;
- a change to state ownership or the session-auth model;
- a change to an authoritative rule, this constitution or `AGENTS.md`;
- a new dependency or runtime component, unless the `plan.md` of the current, owner-approved feature names it;
- starting the next feature.

**Standing yes (owner, 2026-12-22):** finished work is committed and pushed to `main` without asking, only when all of these hold:

- its checks pass;
- `scripts/check-private-data.sh` passes first, and nothing from `.local/` and no secret is staged;
- the push triggers no deploy.

If one does not hold, or it is unclear, ask.

## Governance

This constitution outranks every spec, plan and habit in the repository. `AGENTS.md` says how to work
under it. A plan that breaks a principle is changed, not excused.

An approved amendment also needs an entry in `docs/decisions.md` and a version bump: MAJOR when a
principle is removed or redefined, MINOR when one is added or widened, PATCH for wording. Every plan has a
Constitution Check, and `/speckit-analyze` treats a conflict with a MUST as critical.

**Version**: 2.5.0 | **Ratified**: 2026-09-16 | **Last Amended**: 2026-12-26
