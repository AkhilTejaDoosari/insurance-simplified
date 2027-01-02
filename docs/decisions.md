# Decisions — why the rules are what they are

Status: Authoritative decision log · Format unchanged since V1 (D-001…D-026
keep their original wording as history). The **current rule** always lives in
the owning document (`product`, `architecture`, `evidence-core`, `experience`,
`quality`, `operations`); a decision explains why. Add new entries at the end with **Status: Proposed** until the owner accepts them;
mark replaced entries "superseded by D-0xx" instead of editing them.

---

## 1. Purpose

This file is the V1 architecture/product decision index.

Each accepted decision includes a revisit trigger.

A revisit trigger is evidence that earns the right to reopen the decision.

---

# D-001 — User-Document-First Product

**Decision:** V1 works from user-supplied insurance documents.

**Not included:** market-wide plan discovery/catalog crawling.

**Why:** evidence freshness, trust, provenance, and comparison are already the core product problem.

**Revisit when:** plan discovery becomes an explicit product requirement with a defined source/freshness/legal model.

---

# D-002 — Three-Page Primary Journey

**Decision:**

```text
Welcome
→ Intake
→ Results Workspace
```

Understand, Compare, Ask, and Verify are capabilities of the Results Workspace, not separate top-level pages.

**Revisit when:** usability evidence shows the workspace is too dense to remain one coherent task surface.

---

# D-003 — Two Entry Paths

**Decision:**

```text
I have my documents
I don't know where to start
```

The no-document path produces requirements/checklist guidance only.

**Revisit when:** approved product scope includes external plan discovery.

---

# D-004 — Minimal User Context

**Decision:** collect only context that can materially affect eligibility/requirements/comparison.

No name, phone, or email in V1.

**Revisit when:** a concrete feature requires identity/contact data and privacy impact is reviewed.

---

# D-005 — Evidence Is the Trust Boundary

**Decision:** no material supported insurance claim without traceable source evidence.

**Revisit when:** never for V1; this is a product trust rule.

---

# D-006 — Plan and Tier Are Separate Concepts

**Decision:** a document is not automatically a plan, and a plan may contain multiple tiers.

Tier selection changes presentation scope, not source evidence.

**Revisit when:** source documents prove the current model cannot represent real plan structures.

---

# D-007 — Five Results Sections

**Status: superseded by D-024 for V1 grouping; retained as decision history.**

**Decision:**

```text
Essentials
Care & Coverage
Rules & Restrictions
Plan Highlights
Verify & Contact
```

Essentials is the default/highest-priority section.

Verify & Contact surfaces unresolved items and plan contact information
inside the workspace; it is not a separate page.

**Revisit when:** user testing shows a different grouping measurably improves comprehension.

---

# D-008 — Missing Context Is Requested Inline

**Decision:** when a result needs information not collected initially, show `NEEDS YOUR INPUT` and ask only for the missing context.

Do not restart intake.

**Revisit when:** the number of late context prompts becomes frequent enough to justify moving a field into the core intake.

---

# D-009 — Supabase Owns Durable State

**Decision:**

```text
PostgreSQL = structured state
Storage = original PDF bytes
pgvector = derived semantic index
```

**Rejected:** second database, separate vector DB.

**Revisit when:** measured query/scale/availability requirements exceed the current service.

---

# D-010 — Google Cloud Run Is Production Compute

**Decision:** deploy one Dockerized Next.js application to Cloud Run as stateless compute.

**Rejected:** Starkwolf/Hetzner for this flagship, Kubernetes, multiple microservices.

**Revisit when:** measured workload requires a different execution model or the cost constraint invalidates Cloud Run.

---

# D-011 — Direct Private PDF Upload

**Decision:** browser uploads PDF bytes directly to private Supabase Storage using narrowly scoped authorization; Cloud Run controls intent/registration.

**Rejected:** routing all large PDF bytes through the application by default.

**Revisit when:** security/product constraints require server-mediated byte streaming.

---

# D-012 — Managed Production Embeddings

**Decision:** production embeddings use Cloudflare Workers AI with the approved Qwen3 embedding model and 1024-dimension contract.

Local development may use Ollama behind the same adapter.

**Revisit when:** provider quality, availability, model availability, privacy, or cost changes materially.

---

# D-013 — Semantic pgvector Retrieval Is the Production Default

**Decision:** session-scoped semantic retrieval is the default production retrieval path.

**Not enabled by default:** BM25, FTS, RRF, reranker.

**Why:** evaluation did not justify extra production complexity.

**Revisit when:** held-out evaluation shows a measurable retrieval gap that a candidate method improves.

---

# D-014 — Deterministic Truth Outside the LLM

**Decision:** eligibility checks, numeric calculations, conflict logic, citation verification, and other deterministic rules do not rely solely on unconstrained LLM output.

**Revisit when:** never as a blanket removal; individual rules may evolve with tests.

---

# D-015 — Anonymous V1 Session Boundary

**Decision:** no end-user auth UI in V1.

Each comparison is protected by an anonymous high-entropy session capability and server-side object-level scope.

**Revisit when:** saved accounts, cross-device history, teams, or authenticated ownership become product requirements.

---

# D-016 — No Queue / Separate Worker in V1

**Decision:** processing remains inside the approved Cloud Run application topology.

**Rejected for now:** queue and separate worker service.

**Revisit when measured behavior proves that work must survive independently of the request, requires durable retry ownership, or cannot reliably fit the chosen execution model.

---

# D-017 — No Redis / Kubernetes / Second Vector DB

**Decision:** these are not V1 components.

**Revisit when:** a measured bottleneck/failure creates a responsibility that cannot be solved cleanly with the approved components.

---

# D-018 — Production State Must Survive Instance Loss

**Decision:** anything needed by a future request is durable outside Cloud Run local memory/filesystem.

**Revisit when:** never for production cross-request state.

---

# D-019 — Provider-Neutral LLM / Embedding Seams

**Decision:** provider-specific details stay behind adapters.

**Why:** local and production providers may differ without changing domain logic.

**Revisit when:** a provider-specific capability becomes a deliberate product dependency and is approved as such.

---

# D-020 — Zero-New-Spend Preference

**Decision:** prefer free-tier/zero-new-spend operation for portfolio/demo usage.

No AI coding tool may silently introduce a paid service.

**Revisit when:** the owner explicitly approves a paid dependency or billing exposure.

---

# D-021 — AI Implements, Human Owns Architecture

**Decision:** OpenCode may make local implementation decisions but may not silently add/remove boxes/arrows, change state ownership, auth model, deployment topology, or product flow.

**Revisit when:** never as an implicit AI decision; architecture changes require human approval.

---

# D-022 — Citation/Evidence Contract Is Protected

**Decision:** original-document page evidence and deterministic citation verification remain a protected product contract.

**Revisit when:** a replacement preserves or improves verifiability and is explicitly approved.

---

# D-023 — Row Visibility Classes and Derived Verify & Contact

**Decision:** comparison rows carry a visibility class:

```text
CORE: always visible; all-plans-silent renders NOT STATED
COMPARATIVE: visible when at least one plan has evidence; hidden when all plans are NOT STATED
HIGHLIGHT: visible only when supported; never renders NOT STATED
```

NOT STATED is never globally suppressed: CORE rows keep showing it.

Verify & Contact is derived from existing session/plan/document/fact/evidence
state. No new service, table, or persistence architecture is introduced for it.

Plan contacts (email, phone, website only) come exclusively from uploaded
documents, are grouped by logical plan rather than by document, and keep
source document/page evidence. Nothing is invented, searched, or looked up
externally.

Conflict keeps its locked meaning: incompatible claims about the same fact
within the same relevant plan/source scope. Normal cross-plan differences
are not conflicts.

**Revisit when:** visibility hiding is shown to conceal decision-relevant
absences, or contact evidence cannot be represented in existing state.

---

# D-024 — One-to-Five Documents and Evidence-Grounded Organization

**Decision:** An owner-approved V1 product revision supersedes the former
2–4-document minimum and D-007's mandatory fixed sections. One PDF gets a
document-specific insurance explanation, including internal tier comparison
when relevant; 2–5 PDFs get a side-by-side comparison. The owner has approved
a maximum of five PDFs per session. AI may organize and
rank validated facts into document-specific groups, retain unique features,
and use supplied context to prioritize, but cannot create facts, evidence,
eligibility outcomes, or coverage from missing information. Verify & Contact
remains available as a capability; it need not be a fixed tab.

**Rollout:** Phase P1 implements 1–5 PDFs and one-PDF understanding. Phase P2
implements dynamic organization only after separate human approval. During
Phase P1, existing fixed sections may remain as a transitional UI.

**Revisit when:** real-PDF or user-testing evidence shows group organization
conceals decision-relevant facts or breaks tier/evidence integrity.

# D-025 — Server-side comparison result persistence (0005)

**Decision:** Validated comparison results are persisted server-side in a
`comparison_results` table (migration 0005) keyed by session with a 30-day
`expires_at`, consumed by PDF export by loading the stored record (never
recomputed), and deleted on session close alongside vectors, objects, and the
session row. The browser never receives result rows.

**Rejection considered:** recomputing results at export time or keeping them
only in temp memory — rejected because export must reproduce exactly the
validated evidence that was shown to the user.

**Limitations accepted:** physical expiry deletion is opportunistic (runs on
the next save in any session; no scheduler in V1); legacy local-fallback
result files are not wiped at close time. Supabase backup windows mean
deletion is not immediate physical erasure.

**Revisit when:** a scheduler/queue is approved, or results become
user-owned (longer lifetime, authenticated identity).

# D-026 — Verified schema_migrations exposure; 0006 remediation applied (dev DB)

**Decision:** A direct-SQL + PostgREST audit (2026-10-22) of the development
database confirmed `schema_migrations` has RLS disabled and is readable,
updatable, and deletable by the anon role through PostgREST (verified with
zero-match capability probes; INSERT is privilege-granted though not
live-proven). `TRUNCATE/REFERENCES/TRIGGER` grants to `anon`/`authenticated`
exist on all public tables but are not reachable via PostgREST verbs; the
data plane (`documents/pages/chunks/sessions/comparison_results`) stays
RLS-protected for those roles (anon reads verified empty).

Smallest-safe remediation migration 0006 was applied to the development
database (2026-10-23, UTC) and verified in place:

```sql
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;
CREATE POLICY schema_migrations_select_service ON schema_migrations
  FOR SELECT TO service_role USING (true);
REVOKE TRUNCATE, REFERENCES, TRIGGER ON ALL TABLES IN SCHEMA public
  FROM anon, authenticated;
```

Rollback (`0006_schema_migrations_lock.down.sql`): disable RLS on
`schema_migrations`, drop the service-SELECT policy, re-grant the three
privileges. Impact: direct psql/postgres-role migration execution is
unaffected (owner bypasses RLS); tmpdir/session runtime queries do not touch
`schema_migrations`.

**Status:** APPLIED to the development database (2026-10-23, UTC) under the
owner's follow-on approval and verified there: RLS enforced, service-role-only
SELECT policy, anon/authenticated row writes proven inert (RLS deny +
privilege denial), revoked `TRUNCATE/REFERENCES/TRIGGER`, ledger intact
(0001–0006). Not part of the V1 commit — the two 0006 files ship as their own
dedicated local security-migration commit. No production rollout has been
decided or performed.

# D-027 — Import ADR-003.2 as the evidence-core contract (component level)

**Status: Proposed (awaiting owner approval)**

**Decision (proposed from the owner's 2026-11-15 cleanup instructions):** ADR-003, ADR-003.1 and ADR-003.2
(owner design records kept in Claude Docs: ADR-003
`https://claude.ai/artifact/Jyg3m5Er2tmsTC3waRcPDf`, ADR-003.1
`https://claude.ai/artifact/9pw2oWrj347rchbwTtpgLn`, ADR-003.2
`https://claude.ai/artifact/4SmeLVYaYHSeaRqvVjpqvf`) define the target Verified
Evidence Core. The architecture is frozen at the component and responsibility
level and summarized in `evidence-core.md` §4. The ADR reference
implementation is **not** production code and never counts as implemented.
The authoritative-exclusion source-binding regression and the three R3
trust-boundary probes become required application acceptance tests TB-1..TB-4.
**Revisit when:** an application test proves a contract element unworkable on
real documents.

# D-028 — Retrieval stores are benchmark-dependent; pgvector improved in place

**Status: Proposed (awaiting owner approval)**

**Decision (proposed from the owner's 2026-11-15 cleanup instructions):** keep Postgres + pgvector. FAISS,
Qdrant, Milvus, Weaviate and other stores are not adopted and are reconsidered
only if FILT-1/RET-1 (`quality.md` §4) show a gap pgvector cannot close.
Making the semantic leg exact per session is a correctness fix compatible with
D-013; enabling hybrid search or a reranker still requires RET-1 evidence and a
D-013 revision.
**Revisit when:** RET-1 or FILT-1 results are available.

# D-029 — Staged release gates: limited pilot, then general release

**Status: Proposed (awaiting owner approval)**

**Decision (proposed from the owner's 2026-11-15 cleanup instructions):** zero S1 errors on ≥30 held-out
documents permits a clearly labelled limited pilot (95 % bound ≤ 9.5 %);
general release requires ≥60 held-out documents (95 % bound ≤ 5 %). Both need
≥10 held-out documents per supported family. Details in `quality.md` §6.
**Revisit when:** the supported document families change.

# D-030 — Structure first; no inferred line ownership

**Status: Proposed (awaiting owner approval)**

**Decision (proposed; from the 2026-11-14 engineering recovery):** plan and
scope attribution comes from document structure (layout tables, closed-grammar
statements) or a labelled plan/fact/value record. The earlier lexical
evidence binder was removed. Governing notes are attached verbatim or the claim
is withheld.
**Revisit when:** a structure-free method shows zero S1 on the validation split
with better recall.

# D-031 — One documentation set and one plan

**Status: Superseded by D-139** (Spec Kit; the plan is `specs/`)

**Decision (proposed from the owner's 2026-11-15 cleanup instructions):** eight authoritative documents in
`docs/` plus `AGENTS.md`/`CLAUDE.md`/`README.md`; one plan
file (now archived; the plan is `specs/`) replaces PLAN phases, V1.1 milestones, spec-kit and agent
plans; history lives in git (`79be9a5:docs/archive/`) and is not authoritative. Health V1
is finished before auto, pet or home.
**Revisit when:** a document grows past what one reader can hold, or a second
insurance domain is approved.

---

# V2 decisions (2026-11-26)

The owner locked a new plan on 2026-11-25/26 (planning docs in the claude.ai
project "Insurance Simplified"; they call it "V1" because they were written
before this repository's history was checked). It is a re-architecture after
V1 (Sep–Oct 2026) and V1.1, so this repository names it **V2**. The entries
below record it. On 2026-11-26 18:54 the owner delegated these calls ("all
permissions granted, make all changes that need to be aligned to our current
locked plan"), so they are **Accepted**. The audit behind them
is archived (D-139).

# D-032 — V2 is two services: web (TypeScript) + engine (Python)

**Status: Accepted (owner, 2026-11-26)** · supersedes the TypeScript-only
choice (spec-kit research Decision 1), the "microservices / separate workers"
line of D-016 and `architecture.md` §1, and D-010 for the web app.

**Decision:** `web/` (Next.js, TypeScript; Vercel) owns sessions, upload,
authorization, the original-PDF viewer and every screen. `engine/` (Python
3.12, FastAPI, Pydantic v2; Docker) owns parsing, extraction, verification,
comparison, scoring and chat answers. The engine's OpenAPI file
(`contracts/openapi.json`) is the contract; web types are generated from it.
Long work runs as a durable job in a Postgres table (no queue product, so the
D-016 intent of "no extra infrastructure" holds). The engine host is chosen
by the parser evaluation (V2 WP4) and provisioned with Terraform.
**Why:** the TypeScript-only choice rested on deploy convenience, not
measurement; the document-intelligence ecosystem (table extraction, layout
models, evaluation tooling) is Python-first.
**Revisit when:** a measured engine requirement can't be met by the two-service
setup.

# D-033 — Discover, don't expect

**Status: Accepted (owner, 2026-11-26)** · supersedes the fixed comparable-fact
list (FR-004, `extraction/fact-list.ts`), D-007 and D-024's grouping.

**Decision:** extraction discovers every benefit a document states, in its own
wording. A category dictionary matches the same benefit across documents and
orders rows (importance group, weight); it never defines what a document should
contain. Benefits land in exactly one section: in all your plans / in some /
only in one plan. Up to 5 plans side by side; plan levels count as plans.
**Why:** every generalization failure on unseen documents traced to the fixed
list and line regexes (audit §4.1).
**Revisit when:** a measured case shows the dictionary can't match a benefit
that two documents state.

# D-034 — Five answer states and two-key verification

**Status: Accepted (owner, 2026-11-26)** · maps the C-1 display verdicts.

**Decision:** every cell is one of Verified · Not covered · Not mentioned ·
Couldn't confirm · Conflicting. Verified and Not covered need both keys: code
proves the structure (span, numbers, row and column binding, basis) and a judge
model from a different model family confirms the meaning. "Not mentioned" only
after searching the document, and only relative to another selected document
that states the benefit. Amounts always carry their basis. The rules are
enforced by the engine's Pydantic models (`engine/app/schemas/facts.py`).
D-005, D-014, D-022 and the evidence core (D-027) stay in force and become key 1.
**Revisit when:** blind-batch results show a state is misread by users.

# D-035 — Chat answers by route, including from the verified grid

**Status: Accepted (owner, 2026-11-26)** · amends D-013; retires the rule in
`app/lib/rag/answer.ts` that chat must not use extraction.

**Decision:** chat routes every question: comparison (from the verified grid),
document fact (retrieval + quote verification, as today), calculation (code,
assumptions stated), general term (glossary, labelled general info), not
mentioned, refuse. Every answer carries its route. Exact per-session retrieval
(FILT-1, migration 0007) is kept for the document-fact route.
**Why:** findings 9, 10, 15 and 17: chat refused its own suggested questions
and every cross-plan question.

# D-036 — AI spend for V2

**Status: Accepted (owner, 2026-11-26)** · supersedes C-4 ($0) for V2.

**Decision:** development uses Nemotron 3 Ultra first (stronger models later,
tested on public PDFs only); the live app uses direct provider accounts with a
daily spend cap (start $5/day) and budget alerts. Real users' documents never
go to development-only gateways.
**Revisit when:** the per-document cost gate (≤ $0.05) fails.

# D-037 — PDF export parked

**Status: Accepted (owner, 2026-11-26)**

**Decision:** export is on the V2 Not-now list. `api/export` and
`report/pdf.ts` stay in the code, unlinked from the V2 screens, until it's
scheduled.

# D-038 — V2 interface design

**Status: Accepted (owner, 2026-11-26)** · supersedes the design system in
`experience.md` for V2 screens.

**Decision:** the approved HTML demo is the reference: light theme only, logo
red and blue with green and amber for states, Bricolage Grotesque + Atkinson
Hyperlegible (fonts replaced by the system font stack, D-082), collapsible sidebar and chat drawer, a "Show" importance filter
with a visible filter bar. Tokens: `docs/v2/design.md`.

# D-039 — Version name

**Status: Accepted (owner, 2026-11-26)**

**Decision:** the plan above is **V2**, with checkpoints **V2-preview** (live
link + validation scorecard) and **V2.0** (all gates on a blind batch). The
engine package starts at `2.0.0a0`; the contract at `2.0.0-alpha.1`.

# D-040 — /demo port: deviations from the HTML demo

**Status: Accepted (owner, 2026-11-28)** · applies D-038.

**Decision:** the React port at `/demo` keeps the demo 1:1 except: typed chat questions
match benefit names on whole words only ("covered" no longer matches "ER"); no "See the
page" link when no plan has a verified yearly max; on phones every selected plan is
shown, 2 per screen with a swipe note, under a two-row toolbar (chat as an icon with a
screen-reader label) and a pinned plan header that follows the swipe; pills use the
8 px radius (three radii); the Find page keeps typed text when the country changes; the
app header is hidden on `/demo`, which draws its own with the "Demo data" label; the
invented demo PDFs are stored as base64 (`web/app/demo/data/demo-pdfs.json`), as in the
committed demo HTML, because no `.pdf` may be committed outside test fixtures.

# D-041 — GPT-5.5 judges the facts Claude proposed

**Status: Accepted (owner, 2026-11-28)** · implements D-034 key 2 without Nemotron.

**Decision:** in `/v1/extract`, Claude judges the facts the local readers proposed and
OpenAI GPT-5.5, through KodeKey, judges the facts Claude proposed. A judge never comes
from the proposer's model family; an unknown family is never judged. Documents users
upload may go to OpenAI through KodeKey for this; `openai` is added to the retention
record (`ENGINE_CLOUD_RETENTION_REVIEWED`) and to `ENGINE_CLOUD_PROVIDERS`, and the user's
consent for the document names both providers.
**Revisit when:** a direct provider account replaces KodeKey, or Nemotron becomes usable.

# D-042 — Brochure lines: column only when provably single-column

**Status: Accepted (owner, 2026-11-28)** · evidence rule.

**Decision:** a brochure line (label and value on one printed line) is treated as having
no column - and so may be verified - only when the page is unruled, the label starts the
line, nothing but the quote follows it, and no network-tier wording (in-network,
out-of-network, participating, preferred provider, PPO …) is printed anywhere else on the
page. Otherwise it carries `column_unproven` and stays "couldn't confirm"
(`engine/app/recovery/labelled.py`, `single_column`).

# D-043 — $1 per-document model cap for testing

**Status: Accepted (owner, 2026-11-28)** · amends D-036 for testing only.

**Decision:** while testing, `/v1/extract` may spend up to $1.00 of model calls per
document (`ENGINE_DOCUMENT_COST_CAP_USD`, clamped to $1.00; worst case reserved before
each call). D-036's production per-document cap is decided later.
**Later (WP12):** a durable path for the cumulative Claude token ledger
(`ENGINE_CLAUDE_TOKEN_LEDGER`; production state never in `/tmp`), and moving TB-3
(evidence-core.md §5) fully to the V2 screens, after which the V1 components are deleted.

# D-044 — Background jobs: the web app owns the job table; the engine worker uses its API

**Status: Accepted (owner, 2026-11-28)** · WP5; migration 0008 approved.

**Decision:** reads run as durable jobs in `extraction_jobs` (one per document; uploaded →
parsing → extracting → verifying → completed / failed / cancelled; leased claim, heartbeat,
idempotent cancel and retry; a dead worker's job is claimed again when its lease expires).
The web app remains the only holder of the database and storage keys: the engine worker
claims jobs, fetches PDFs and reports through the web app's internal job API with the
shared service token, and only the lease holder may. `ENGINE_JOBS=1` turns it on; off is
the synchronous read (rollback). Amends architecture.md's "no separate workers" for V2
(V2 scope, archived: durable jobs).


# D-045 — Free test providers: Gemini reads, gpt-oss on Groq judges, public documents only

**Status: Accepted (owner, 2026-11-28)** · testing only; amends D-041 for measurement runs.

**Decision:** for measurements on the **public validation brochures only**, Gemini
(`gemini-3.8-flash`, Google's OpenAI-compatible endpoint, `GEMINI_API_KEY`) may read the
unsettled pages instead of Claude, and `openai/gpt-oss-120b` on Groq (`GROQ_API_KEY`,
family openai) judges every fact - the local readers', Gemini's and the saved Claude
proposals' (a different family from each). Nemotron (NVIDIA) is the backup judge for
batches Groq could not answer. `google` and `groq` are in `ENGINE_CLOUD_PROVIDERS` and the
retention record as test-only, public-documents-only providers.
**Why:** Google's free tier may use inputs for training, so a document a user uploaded must
never reach it; Groq's free tier was approved for testing only. The cloud policy refuses
both for any non-public document **in code** (`PUBLIC_DOCUMENTS_ONLY` in
`engine/app/recovery/policy.py`): no variable or approval switches it off, and
`/v1/extract` consent cannot name them.
**Free limits:** a short 429 is waited out (retry-after ≤ 60 s, bounded attempts); a daily
cap or a longer wait stops at once - the provider is not called again for the document,
the brochure run stops cleanly (exit 3) and the same command resumes from the saved
replies. An endpoint still overloaded (503/529) after its retries is treated the same way.
Never a retry loop.
**Revisit when:** a paid account with a no-training contract exists for either provider.

# D-046 — Fail closed on column headings, basis and conditional negation

**Status: Accepted (owner, 2026-11-28)** · evidence rules, in code, whatever a judge says.

**Decision:**
1. **Column heading:** it comes from the table's header row aligned with the column. On a
   ruled page a claimed heading is refused when a row above it in the same table splits its
   strip into narrower cells (`header_not_in_header_row`, `engine/app/reconcile/verify.py`):
   a section title or another cell's value is never a heading. A cell spanning several plan
   columns matches no single plan's heading and stays "couldn't confirm" (applying it to
   each plan is not built).
2. **Basis:** only from the printed words of the amount's own statement (plus its row label
   and column heading; SBC tables keep the named term rules). Never from governing text
   printed elsewhere; never mapped to another basis - "per covered trip" and "per
   certificate period" have no contract value and are unclear; "Period of Coverage Limit"
   is a limit's name, not a basis. Two bases for one amount: unclear. Any quote that prints
   an amount must settle each amount's basis this way; printed text is not a way around it.
3. **Conditional negation:** "excluded until …", "for the first …", "unless", "except",
   "after N months", "waiting period" keep the condition and fail the code reading
   (`negation_has_condition`): never a plain "not covered".
**Why:** the hand check of e4a351, ada8c8 and 4f437c (D-045 run) found values verified under
a section title or a value used as the column heading, an emergency-room amount read per
period of coverage, a per-trip deductible read per coverage period, and a waiting-period
exclusion shown as "not covered" - and both free judges passed them.

# D-047 — Basis: "per trip" and "not stated"; SBC term rules on SBCs only; judge cached per fact

**Status: Accepted (owner, 2026-11-28)** · contract change (`Basis`), evidence rule.

**Decision:**
1. **SBC term rules on SBC documents only** (identified by the printed title "Summary of
   Benefits and Coverage"): the deductible and out-of-pocket questions are per year.
   Elsewhere a basis is printed with the amount (its statement, row label with its group
   and section headings, or column heading) or it is not filled in.
   **The copay/coinsurance → per incident term rule is removed everywhere**, SBCs included:
   per incident means per illness or injury (V2 scope, archived); scored against the SBC
   keys with the basis added, the rule gave 97 wrong bases (a $30 copay, a 20% coinsurance
   shown "per illness or injury"), and the owner's "SBC must stay 0 false verified" holds
   only without it. "Per prescription / service / test" has no contract value: unclear.
2. **Two contract values:** `per_trip` (printed "per (covered) trip", "/trip"); `not_stated`:
   the amount is printed and proven but no basis is printed with it - shown as "basis not
   stated in document" after the printed words (qualifiers such as "up to", "not subject to
   deductible" kept), never a guessed basis, never scored against a need; both keys still
   required. When governing text linked to the fact prints a basis, it may define this
   amount's: unclear (couldn't confirm), not "not stated". `per_period_of_coverage` is no
   longer shown as "per trip" on the web.
3. **Judge replies cached per fact:** key = the fact as the judge sees it (label, column,
   printed words, governing text, code readings) + provider + model + prompt version. A
   fact already judged is never asked again; replies saved per batch before D-047 still
   count when the same batch comes up, and were split per fact for the validation runs.
4. **SBC answer keys carry a basis per printed amount** (`basis` column, draft, owner review
   pending; `per_service` = per prescription/test/service, which only "not stated" may
   answer; two cells left unscored as "?"). `evaluation/score_basis.py` counts a wrong
   basis as false verified (the frozen `score_keys.py` is unchanged).
**Why:** the D-045/D-046 hand checks found amounts shown with a guessed or mapped basis; the
keys now make a wrong basis measurable.

# D-048 — Fail closed on uncarried columns, printed bases, amount roles and sub-labels

**Status: Accepted (owner, 2026-11-29)** · evidence rule, no contract change.

**Decision** (`app/recovery/page_context.py`, `semantic.interpret`, `pipeline._semantic`):
1. **Columns the contract cannot carry:** a value (verified or not covered) under a heading
   row whose columns are plans, plan levels or persons ("Standard || Platinum Plan",
   "Student || Spouse || Child") is couldn't confirm until plan levels exist (WP6).
   Network-tier columns are unchanged.
2. **"Not stated" only when nothing prints a basis:** a heading line above the amount in
   the label column ("Monthly rates", "(Per Person, Annually)"), its column heading, or a
   governing line anywhere in the document ("... per certificate period unless
   specifically indicated otherwise", "Limits per Period of Coverage") that prints a
   basis makes the amount couldn't confirm, unless the amount's own words, column or label
   print its basis. A heading or governing basis is never borrowed: the same heading sits
   over deductibles and copays (stricter than "use it when the contract can hold it";
   owner may relax). Month/week/quarter and "per <word> period" have no contract value.
3. **Amount roles:** an amount printed as a condition of the value ("after $400
   deductible") makes the cell couldn't confirm.
4. **Sub-labels and percentages:** a lead-in ("Tier 2:") never qualifies the amount
   before it; a bare percentage outside SBCs needs share words (coinsurance, copay, pays)
   in its label or value - a column heading the contract does not show is not enough.
**Why:** the 2026-11-29 hand check found 60 false verified on the brochures, all from
`not_stated` (D-047) on values whose column, heading basis or amount role was unproven.

# D-049 — Plan levels and person columns, carried only when the layout proves them (WP6)

**Status: Accepted (owner, 2026-11-29)** · contract change approved by the owner; replaces
D-048 rule 1 for columns the layout proves. No migration (saved engine results are
additive JSON).

**Decision** (`app/recovery/page_context.py`, `pipeline._semantic`, `present.to_contract`):
1. **Contract:** `Extraction.plan_levels` lists the levels the document prints as table
   column headers, in document order, each with its printed header as evidence. A fact
   bound to a level is `level_specific` with `qualifiers.plan_level_id`; a person column
   is `qualifiers.covered_person` (printed, e.g. "Spouse"). Verified or not covered with
   either needs the printed header span as evidence; a fact never names a level the
   document does not list; a shared fact names none.
2. **Proof from the layout,** from the nearest plan or person heading row above the value
   (at least two distinct short headers, no amount, no tier word; a leading label-column
   header is allowed). On a ruled table the rules decide: the value's cell is framed by the
   same vertical rules as the header cells it covers - a merged cell with no rule between
   two plan columns applies to each. Without rules: the value is aligned with exactly one
   header and every other column prints something beside it; it spans columns only when
   its own printed line runs across the boundary in one piece. A level row above a person
   row (nesting), mixed rows, or anything else: couldn't confirm.
3. **Level headings:** a value with no level column under a section heading that names one
   of the document's levels (its level columns, or two or more headings such as "Gold
   Plan" / "Silver Plan"), alone or after the family's name ("ISI Advantage Standard
   Plan"), is couldn't confirm. One such heading alone is the plan's own name.
4. **Persons inside a cell:** an amount whose own words name who it is for ("$500,000
   Student / $100,000 Dependent", "per person Primary Insured") is couldn't confirm; a
   coverage level right after the amount ("employee or $14,700 family") stays its person
   level.
5. A proven column clears the clause reader's `column_unproven` (the same question,
   answered by the layout). Network-tier columns are unchanged.
**Why:** WP6 (owner, 2026-11-29): plan levels count as plans (D-033); e4a351 prints
Standard/Platinum columns and its merged cells are drawn as such.
**Not in this decision:** plan family naming and document classification (WP6 rest).

# D-050 — OFL-1.1 allowed for font packages only

**Status: Accepted (owner, 2026-11-29)** · amends the production license policy
(one-way door #7, `web/scripts/check-licenses.sh`).

**Decision:** packages whose name starts with `@fontsource` (for example
`@fontsource-variable/bricolage-grotesque`, `@fontsource/atkinson-hyperlegible`) may be
licensed OFL-1.1 as well as the permissive list. The check runs in two passes: every other
production package against the permissive list only (OFL-1.1 still fails there), then the
`@fontsource*` packages against the permissive list plus OFL-1.1.
**Why:** the V2 fonts (D-038 design system) ship as OFL-1.1 packages; OFL permits bundling
and serving the fonts with the app. The exception is scoped by package name so no other
dependency can arrive under OFL unnoticed.

# D-051 — Fail closed on header persons, period-named limits and amounts in labels

**Status: Accepted (owner, 2026-11-29)** · fixes the 5 false verified the P3 scorer found under
the final brochure keys. No contract change.

**Decision** (`app/recovery/pipeline.py`, `semantic.py`, `page_context.py`):
1. **Person from a heading:** a deductible or out-of-pocket amount under a heading line that
   prints a person level ("(Per Person, Annually)", "Individual", "Family", "per Insured
   Member") is couldn't confirm unless its row proves the person: a proven D-049 person
   column, its own label or column, or the amount's own words ("$100 per person"). Copays
   under the same heading are unaffected (brochure key Q1).
2. **Period-named limits:** a limit named after a period ("Period of Coverage Limit/Maximum",
   "Calendar/Policy/Plan Year Limit/Maximum") still gives no basis on its own (D-046), but
   next to another printed basis it makes two bases → unclear ("$750 Period of Coverage
   Limit per Injury" is couldn't confirm, never per injury; owner ruling with key Q6).
3. **Amounts in labels:** a label that prints an amount of its own fails the code reading
   (`label_prints_amount`): it has joined a neighbouring value line.
4. **SBC "other deductibles for specific services?":** the SBC per-year term rule does not
   apply to that question (SBC key Q1: not stated); the overall deductible and out-of-pocket
   questions keep it.
**Why:** P3 scorer (2026-11-29): 3 deductibles shown without the header's person, 2 two-basis
values shown per incident, 1 label that joined a value line.

# D-052 — Answer keys final; scoring of bases the contract cannot hold

**Status: Accepted (owner, 2026-11-29)** · corpus `bab02f1`.

**Decision:** both key files are final (brochures: 14 owner answers; SBC: 9 answers, all as
recommended). For key bases the contract cannot hold, `per_service`, `per_occurrence`,
`per_night`, `per_month`, `per_condition` and `per_item`, the engine is right when it shows
couldn't confirm or "basis not stated", and wrong with any other basis. `per_condition` ("per
injury and/or illness") is **not** mapped to `per_incident`. A contradiction is scored through
`expected=conflicting`; where a basis value is needed it is `unclear`. Applied in
`evaluation/score_brochures.py` and `evaluation/score_basis.py`.
**Why:** a basis the contract cannot express must never be shown as a different basis.
**Open:** the engine still reads "per illness/injury/accident/occurrence" as `per_incident`
(V2 scope, archived); under this rule such a verified fact would score as wrong basis. None is
shown today; owner to decide whether those words read as unclear.

# D-053 — The engine refuses model calls without a spend cap

**Status: Accepted (owner, 2026-11-29)** · amends the optional `ENGINE_SPEND_CAP_USD`.

**Decision** (`app/recovery/budget.spend_cap`, checked first in `RecoveryPipeline._allowed`):
unset → every model call refused (`spend_cap_not_set`); not a finite number ≥ 0 → refused
(`spend_cap_invalid`); `0` → only providers priced 0 (unknown price is not 0), else
`spend_cap_zero_paid_call`; positive → as before, with `ENGINE_SPEND_LEDGER` required. The
refusal is reported in `checks_incomplete_reasons`. Evaluation scripts set the cap from the
evaluation budget with their own engine ledger.
**Why:** the project's spending limit is $0 until the owner approves otherwise
(`operations.md` §4); a missing setting must not mean "no limit".

# D-054 — Sessions live 24 hours; deletion in the documented order; ops counters (0009)

**Status: Accepted (owner, 2026-11-29)** · replaces the V1 7-day / 30-day lifetimes; migration
0009 approved. Nothing deployed.

**Decision** (`web/app/lib/ops/session-lifetime.ts`, `session-deletion.ts`, `session-expiry.ts`):
1. **One lifetime, 24 hours,** for the capability cookie, export, comparison results and
   `extraction_jobs.expires_at` (set on insert; the 0008 column default is unchanged). Reads
   refuse a session 24 h or older before any sweep runs.
2. **`DELETE /api/upload` runs `deleteSessionData`:** mark DELETING → derived rows and vectors
   → storage objects (keys from the durable `documents` rows, so a cold instance works) →
   remaining metadata and `context_json` → DELETED. A failure leaves DELETING and retryable.
3. **Sweep:** `/api/internal/expire-sessions` (bearer `CRON_SECRET`, constant-time; unset → 503)
   deletes expired sessions, retries DELETING ones idle 15 min, at most 25 per run; Vercel
   Cron hourly (`web/vercel.json`). Hobby allows daily crons only.
4. **Counters:** `0009_ops_counters` holds the rate-limit and daily spend counters (P8).
   Staging cap `OPS_DAILY_SPEND_CAP_USD=2`. The spend guard has no test-only branch: tests get
   a cap and an in-memory store from `web/tests/setup/spend-guard.ts`.
5. **Web:** "Not covered" text colour #B42536 (AA 5.5:1 on its tint); the engine's
   `spend_cap_*` refusals (D-053) show as "busy", never as a document result.
**Why:** the V2 scope (archived) promises deletion after 24 hours; the 2026-11-29 review found the
delete route skipped DELETING, deleted rows before objects, could leave PDFs and job results
behind and kept the context answers.
**Not proven:** hosted Supabase backups and storage soft-delete windows; the sweep has never run
deployed. **Closed 2026-11-29:** a failed `POST /api/upload` runs `deleteSessionData`; each
`documents` row (naming its object key) is written before its PDF object, so after a crash the
sweep finds and deletes the object.

# D-055 — P4 first slices: lead-in bases, label conditions, data rows under plan columns, sub-label discovery

**Status: Accepted (lead, within P4 scope; owner rules unchanged), 2026-11-29** · no contract change.

**Decision** (`app/recovery/semantic.py`, `labelled.py`, `pipeline.py`, `present.py`, `clauses.py`):
1. A lead-in that prints a basis ("… Maximum per Accident: $500") makes the amount unclear
   (`lead_in:may_define`), never "not stated".
2. Indented condition or cross-reference lines in a row-label cell become the fact's
   conditions (never dropped); a section heading the label repeats is printed once. Split only
   when the label column's printed lines spell the label exactly.
3. Under proven plan columns (D-049) a reader's non-tier "header" row is unproven: a cell
   repeating it is a value. A value repeating a plan name or tier is still refused.
4. Model-free discovery: an indented "Sub-label: amount" line within 30 pt under a benefit name
   proven by `section_heading` is proposed from the text layer and judged by the same verifiers.
   Two limit-only sub-labels with different amounts in one section stay couldn't confirm
   (in-document contradiction). Facts only this discovery proposes that read `per_incident`
   are held as couldn't confirm until the owner decides §4 #17.
**Why:** P4 coverage push: recall up with 0 false verified (brochures 31 → 37 of 532 core lines).

# D-056 — P4 second slices: numbered exclusion lists, limit-only labels, continued-table headers

**Status: Accepted (lead, within P4 scope; owner rules unchanged), 2026-11-29** · no contract change.

**Decision** (`app/recovery/exclusions.py`, `clauses.py`, `labelled.py`, `reconcile/verify.py`):
1. **Numbered exclusion lists:** a lead-in excluding "the following" and ending in ":", then
   items in strict order (left column, right column, page by page; lettered sub-items are items).
   Each item is not covered with the lead-in as second evidence. Couldn't confirm when the
   lead-in or item prints a condition (D-046, condition kept), the item states its own coverage
   rule or a plan level, the item runs across a column or page, or the lead-in can't be located.
2. **Limit-only labels:** a line whose label names only a limit ("Limit", "Maximum limit")
   verifies only under a proven heading, and is couldn't confirm when its section prints
   different limit amounts (every proposer).
3. **Continued tables:** when a reader takes a continued table's first data row as its header,
   the column header is taken from the top of the same ruled strip on the previous page, only
   if that cell is heading-shaped (≤ 10 words, no amount, no sentence). A table continued twice
   stays refused. Hand check: 34 of 34 added facts right.
**Why:** P4: SBC 395 → 399 of 454 with 0 false verified. **Open (owner):** whether the generic
"Except as expressly provided for in the BENEFIT SUMMARY" lead-in blocks every item (today yes).

# D-057 — V2 chat: router in the web app, from saved engine facts, no model (WP10)

**Status: Accepted (owner, 2026-11-29)** · amends the V2 scope, archived (chat routing in the engine)
for V2-preview. No contract change (`ChatRoute` already in the contract).

**Decision** (`web/app/api/chat/**`, `web/app/lib/chat/**`):
1. `/api/chat`: capability → session → the session's saved result (fingerprint check) →
   read-back gate → answer. A plan id outside the session's results is refused (400). No model
   call, no retrieval, no V1 rows; evidence ids are minted in code.
2. Six routes (comparison, document fact, calculation, general term, not mentioned, refuse),
   route tag on every answer; every line names its plan and level (D-049); a level name two
   documents share → "Which plan?". Calculation only from verified facts with a stated basis.
3. **Label-match guard:** a value is stated only when the fact's row label matches the asked
   benefit (dictionary synonym or own-word overlap ≥ 0.5, no distinguishing word such as "not",
   "other", "except" unless asked; a printed yes/no question never answers a cost question).
   Otherwise "Couldn't confirm - check page N" with that fact's page.
4. The 24 deleted V1 chat tests (+1 removed, 2 rewritten) are mapped to the trust property each
   covered and the V2 test that covers it (`web/tests/CHAT-V1-TEST-MAP.md`); 19 of 19
   protections fail their test when turned off.
**Why:** an engine endpoint would change the contract; a model-free router keeps every stated
value a saved, verified fact. **Evidence:** pinned fixed set (181 questions, sha256 `3cae86bf…`):
run 1 48/62 stated values correct; run 4b (tuned on the same set) 49/49 on hand review, refusals
43/44 (q159 is a question-set error); owner grading sheet pending. A fresh pinned set by a new
subagent gives the honest number before P9.

# D-058 — P4 round 3: owner heading-basis, coinsurance, per_incident and exclusion rules; frozen recall; provider bounds

**Status: Accepted (owner rules 2026-11-29; lead within P4 scope)** · no contract change; keys corpus `cb468d4`.

**Decision:**
1. **Core recall (frozen before measuring, `evaluation/score_brochures.py`):** premium lines
   (`kind=premium`) are excluded; a key line whose basis is `unclear` counts as a hit when shown
   couldn't confirm. The old definition is printed beside it.
2. **Heading basis (amends D-048 rule 2):** a heading whose only basis is a year word ("Annually")
   gives per_year to deductibles and out-of-pocket maximums under it, never to copays, coinsurance
   or limits (→ not_stated); a "Limits per <period>" heading gives that period to the limits
   after it (to the next such heading, across pages); amounts it excepts ("… Maximum Limit") →
   not_stated; anything else under it stays unclear.
3. **Bare % under a "Coinsurance" column (amends D-048 rule 4):** labelled "Coinsurance — <label>",
   value exactly as printed; a line saying who pays is dropped unless the page prints it.
4. **per_incident (narrows D-052):** "per illness/injury" / "per injury or illness" (both words) →
   per_incident; "per Injury" or "per Illness" alone, "per Damage", "per occurrence" → unclear.
5. **Exclusion opening (D-056 open item):** "Except as expressly provided for in the BENEFIT
   SUMMARY" is a condition on each item; an item may show not covered only when no benefit-summary
   row in the same document covers the same benefit (shared benefit word or word family) and the
   summary is located; every other D-046/D-056 hold stays.
6. **Provider bounds (`app/providers/http.py`):** every provider call has a per-attempt timeout
   (`ENGINE_PROVIDER_TIMEOUT_S`, 300 s), bounded attempts (`ENGINE_PROVIDER_MAX_ATTEMPTS`, 3) and an
   overall deadline (`ENGINE_PROVIDER_DEADLINE_S`, 600 s, back-off included); an evaluation run
   stops with exit 3 (resumable from saved replies) on no answer, persistent 503 or a daily cap.
   Gemini reads only batches no saved Claude reply answers, public documents only.
**Why:** owner answers 2026-11-29; a Gemini run waited ~3 h with no bound.
**Evidence (cb468d4, saved replies, 0 Claude calls, $0):** brochures 73 verified + 1 not covered,
0 false verified, 0 wrong basis, 4 unkeyed (hand-checked right); core recall old 53/532 (10%),
owner 66/460 (14%) · SBC 399/454, 0 false verified, 0 wrong basis · false not mentioned / false
unique 0 on 5 brochures and 17 SBCs.

# D-059 — Upload makes no embedding call and stores no vectors or chunk rows

**Status: Accepted (owner, 2026-11-29)** · no migration.

**Decision:** since the V2 chat reads saved engine facts only (D-057), upload writes only the
`documents` row, the PDF object (after its row, D-054) and the `pages` rows (read back to rebuild a
session). No embedding call, no vector, no chunk row. Removed: the embeddings module, the pgvector
store and search, the chunker, `idempotency.ts`, the `embedding` spend kind, `EMBEDDING_*` config,
the `ollama` compose service, the `/api/ready` `embeddings` check (the readiness JSON loses that
key), the V1 retrieval eval (`npm run eval`) and CI's FILT-1 step. Kept: the `chunks` table,
`embedding` column and `match_chunks` (schema unchanged), deletion of chunk rows left by older
sessions, the `/api/ready` `pgvector` check. The legacy shared object key `docs/<aa>/<sha>.pdf`
is retired (owner confirmed); the session-scoped key is the only one. Every removed test is mapped
in `web/tests/CHAT-V1-TEST-MAP.md`; `upload-no-embedding` proves no embedding call, no vector and
no chunk row even with `EMBEDDING_*` set.
**Why:** no paid call and no stored document text that nothing reads.
**Later (owner approval):** one migration to drop `chunks.embedding`, `match_chunks`,
`fts_search_chunks`, the HNSW index and possibly `chunks`.

# D-060 — P4 round 4: "per accident" unclear; a heading's person level for deductibles

**Status: Accepted (owner rules 2026-11-29, items #34 and #35 on the board of that time)** · no contract change; keys
corpus `cb468d4`. Amends D-051 rule 1 and D-058 rule 4.

**Decision** (`app/recovery/semantic.py`, `pipeline._person_carried`, `page_context.heading_person_level`):
1. **per accident / per incident (#34):** "per/each Accident" (also "/accident") means injury
   only, which the contract cannot hold → unclear (couldn't confirm). "per incident" keeps
   `per_incident`, the contract's meaning; a line only the text-layer discovery proposed that
   prints it is no longer held (D-055 rule 4 hold now covers only words outside the owner's rules).
2. **Heading person level (#35, amends D-051 rule 1):** a person level printed in a heading line
   above the row ("(Per Person, Annually)") is the person of a deductible or out-of-pocket amount
   under it, as D-058 rule 2 gives its period word (same heading proof, `headings_above`). Never a
   copay, coinsurance or limit (`amount_role`). Couldn't confirm when the headings above print
   both levels (individual and family), or a deductible row's value is not a deductible amount.
   A row's own person (proven person column, label, column header, the amount's words) wins. The
   judge is shown the heading line the person level came from.
**Why:** owner answers 2026-11-29; brochure key Q1 puts "Per Person" on exactly the deductible
lines (4f437c / 9f0351 p2).
**Tests changed with the owner's rules:** `test_owner_rules_2026_11_29_b` — the "$60 per Accident"
control is now couldn't confirm (was verified per_incident); D-051 rule 1's deductible-under-a-
person-heading test is now `..._takes_its_person` (verified, `person_level` individual; was
couldn't confirm).

# D-061 — TB-2 and TB-4 on the V2 live path; the V1 exclusion resolver removed

**Status: Accepted (owner #38 option a, 2026-11-30)** · changes `docs/evidence-core.md` §5 (TB-2,
TB-4) and EC-13. No contract or schema change.

**Decision:**
1. **TB-2 (V2).** A caller- or model-built "covered" or "not applicable" for an exclusion that
   names the service (chat request fields, reader or judge output, a saved field) never makes a
   surface say covered. The engine's not-covered fact comes only from the PDF's printed words
   (`semantic._NOT_COVERED` → `present.to_contract` NOT_COVERED; its only input is the PDF,
   `plan_id` and the consent header). The chat route reads only `sessionId`, `question` and
   `planIds`. New web guard: the read-back gate (`web/app/lib/engine/read-back.ts`) holds a
   VERIFIED fact as couldn't confirm when its value is a cover reading (the engine never verifies
   one), its printed words are exclusion words without a number, or its value's cover words are
   not printed in its quote.
2. **TB-4 (V2).** An empty or partial exclusion list (the reader's, or the saved result's), declared
   complete, never gives "covered" or "not mentioned": the engine's not-covered facts are the list
   items the pages print (`pipeline` adds `exclusions.exclusion_facts` from the text layer), and
   the chat searches the session's own page text before "not mentioned", so a dropped exclusion
   is "Couldn't confirm - check page N".
3. **Removed** (unreachable from every V2 surface since D-057): `web/app/lib/evidence/
   exclusion-outcomes.ts`, `exclusions/inventory.ts`, `resolver/{exclusion-resolver,materiality,
   health-materiality}.ts`, with `tests/unit/m7d-exclusions.test.ts` (34),
   `tests/integration/m7d-trust-fixtures.ts`, 1 test in `m7b-trust-notices.test.ts` and the
   exclusion-outcome tail of TB-3. Test map: `web/tests/CHAT-V1-TEST-MAP.md` "TB-2/TB-4 on V2".

**Evidence:** web `tests/integration/trust-boundary.test.ts` TB-2/TB-4 and engine
`tests/test_trust_boundary_v2.py` (7); each protection turned off once (W1–W5, E1–E3) and its test
failed. Before the guard, a saved not-covered fact rewritten to a cover value showed on the
results screen as "Verified · Covered".
**Why:** the old TB-2/TB-4 ran on a library no surface called, so they protected nothing users see.
**Not covered by this decision:** a saved `plain` line edited alone still shows (TB-3 checks it only
with the value); a model proposal whose value is not the printed words is dropped with no open item.

# D-062 — Plain line rebuilt from the verified value; printed exclusions before "not mentioned"; unconfirmed proposals are open items

**Status: Accepted (owner #38 risks 1–4, 2026-11-30)** · closes the "Not covered by this decision"
line of D-061 · changes `docs/evidence-core.md` EC-9 (V2) and the TB-3/TB-4 notes. No contract or
schema change (the engine's `Extraction.plain` field stays; the web no longer reads it).

**Decision:**
1. **No seal key (#38-1).** No stored plain-words sentence reaches a surface. `V2Fact` has no
   `plain`; the read-back gate drops any saved `plain` key (older results, or an edit); the results
   screen builds the line from the verified value each time it shows it (`demo-adapter`
   `plainLine`: one template, the printed label and columns, the number and the basis the engine
   verified; no "who pays" word, no negation; a basis not stated or unclear is never named: the
   line then repeats the printed words, like the cell).
2. **Chat (#38-2).** Before "not mentioned", the chat checks the plan's own facts whose printed
   words (label, quote, column) hold every benefit word asked, used only when no label names the
   benefit: a not-covered fact is said as the exclusion ("Not covered - the document says …", its
   page); any other such fact is "Couldn't confirm - page N prints these words". Only then the page
   search, then "not mentioned".
3. **Proposals (#38-3).** A model proposal (table cell, brochure line, clause) that no check
   confirmed is an open item `rejected` on its page ("Couldn't confirm - check page N"). Its line is
   the page's printed line holding the label when the label is printed on exactly one line, else
   "" (the page): never the model's words. A fact whose printed words cannot be shown is a
   page-level open item. Proposals for pages outside the request stay unread context (unchanged).

**Tests the owner's rule changed (assertion, not weakened):** `plans-bundle.test.ts` asserted the
engine's stored sentence verbatim on the screen → now the rebuilt line and the stored sentence
absent; `results-v2.test.ts` asserted `toV2Documents` carries `ex.plain` → now no fact carries a
`plain` key; `engine-read-back.test.ts` asserted `plain: ""` on a demoted fact → now no `plain` key.
`e2e/p7a.spec.ts` (explained view) looked for the fixture's stored sentence → now the rebuilt line,
and the stored sentence has count 0.
**New:** TB-3 attack 0 (saved line edited alone, value untouched: the edited sentence on no
surface, the screen still "Verified" with the rebuilt line); read-back "never passes on a stored
plain-words line"; 3 chat router tests (exclusion by printed words, held exclusion → couldn't
confirm, nothing printed → still not mentioned); engine `tests/test_unconfirmed_proposals.py` (7).
P6: q182 "Is hospice care covered?" (e4a351, expected route `exclusion`) in a second pinned file
`questions-added.tsv` (sha256 `549f6503…`); the 181 pinned questions are untouched.
**Evidence:** each protection turned off in a scratch worktree failed its test (read-back strip,
screen template, both together on TB-3, chat printed-word check; engine pipeline and page-item
paths). Saved replies, 0 model calls: brochures identical before/after (verified 72, 0 false
verified, 0 wrong basis); SBC replay identical (399 / 0); +17 open items on the 5 brochures, all
on a printed line. P6 fixed set: all 181 routes and outcomes equal `main`; q182 correct (couldn't
confirm, page 15).
**Measured, not changed (#38-4):** the read-back gate on the 113 VERIFIED SBC facts of the product
path (17 SBCs, saved replies) demotes 16, all correct values: 13 "No charge" read as $0 (the
number check wants a printed digit), 2 "Covered as In- Network" (value text joins "InNetwork",
the cover-words check compares word by word), 1 quote whose text layer splits "ded uctible" while
the web's page text does not. 0 wrong values caught. Owner decides whether to relax these.

# D-063 — Plan family name and document kind from the print (P1, WP6 rest)

**Date:** 2026-11-30 · **Owner order:** finish P1 ("plan family names and document classification,
no checklist") · **Lane:** A (`lane/a-p1`)

1. **Family name.** `Extraction.plan_family` (`DocumentFamily`: id, name, `name_source`, rule,
   evidence per printed line, level ids = `plan_levels` ids in order). SBC: the header the federal
   form prints between its title and first paragraph, left of "Coverage for:". Other documents: the
   cover title (largest print on the first page with text), used only when the same words are
   printed again elsewhere; a line under it joins only when printed again with it. No proven name →
   "Plan in this document", `name_source = not_from_document`, no evidence; the schema refuses any
   other name without evidence. The existing `PlanFamily` model is unchanged.
2. **Document kind.** `Extraction.document_class` (`DocumentClassification`): `sbc`,
   `international_student_plan`, `travel_medical_plan`, `certificate_or_id_card`,
   `marketing_brochure`, `unknown`, with the deciding rule and printed words as evidence. Order:
   SBC form title on page 1 → certificate/ID card (≤ 2 pages and the title/first lines name one) →
   student (visa class, "visa holders", "international students" on the first page with text) →
   travel (travel, trips, abroad) → brochure (cover title only) → unknown. Scanned pages: < 10 words
   and ≥ half the page covered by images (blank ≠ scanned); a fully scanned document is `unknown`.
3. Both fields are optional (null only on results saved before this change).

**Evidence:** 22/22 validation documents: family name from the document with page-1 evidence (17
SBC header, 5 cover title), kind = manifest (17 SBC, 2 student, 3 travel), hand-checked
(`~/insurance-eval-out/p1/handcheck.md`, outside git). Replay with 0 model calls: every other
`Extraction` field identical; SBC 399/454, 0 false verified, 0 wrong basis; brochures 72 + 1 not
covered, 0 / 0, recall 52/532 and 65/460; silent plan loss 0, level-binding 0. 16 of 17 new
protections fail their test when off (the 17th, an unreachable evidence fallback, is backed by the
schema check). Engine 556 passed / 1 skipped after rebase.
**Risks:** rules seen on 22 documents only; certificate, brochure, unknown and scanned kinds are
tested on made-up pages only; student wins over travel when both signs appear; a title printed once
falls back to the neutral name (fails closed); one family per document assumed.

# D-064 — Hosting as built on the owner's defaults (P8)

**Date:** 2026-11-30 · **Owner defaults (standing orders):** web on Vercel Hobby; engine as a Docker
container on the owner's VPS with a compose file and a deploy script the owner runs; Supabase free
tier with keep-alive. Nothing deployed (hard stop 1).

1. **Engine on the VPS** (`infra/engine-vps/`): one image, two services (API + job worker). The web
   runs with `ENGINE_JOBS=1`; the worker pulls jobs over HTTPS, so **no engine port is published**.
   Read-only root, tmpfs `/tmp`, all capabilities dropped, no-new-privileges, memory/CPU limits,
   `/health` healthcheck, log rotation; spend and token ledgers on a named volume. Only allow-listed
   variable names reach a container. `deploy.sh <git sha>` builds, waits for health, rolls back to
   the previous image on failure, and refuses a world-readable `.env` or any value for
   `GEMINI_API_KEY`, `GROQ_API_KEY`, `LLM_*`, `ENGINE_CACHE_DIR`. Caddy (`caddy:2.10.2-alpine`,
   Apache-2.0) only in the opt-in `tls` profile (owner approves before using it: new runtime component).
2. **Terraform:** the VPS is not managed by Terraform (documented null module); Supabase free tier;
   Vercel module carries the firewall. `fmt`/`validate` pass; `plan` stops at missing provider
   credentials (owner command in `infra/README.md` §6). No apply, no state backend yet.
3. **Bot protection (§4 #13):** Vercel's managed Bot Protection ruleset in challenge mode (Hobby, no
   new account, no dependency), with two bypass rules first: `/api/internal/*` (each route checks its
   own bearer secret) and the daily check's `x-ops-check` header (secret ≥ 32 characters).
4. **Schedules (GitHub Actions, no new service):** Supabase keep-alive daily (reads one counter key
   with a dedicated revocable secret key `SUPABASE_OPS_KEY`); spend alert hourly, failing when
   today's reservations reach 80% of `OPS_DAILY_SPEND_CAP_USD`; daily test upload of the synthetic
   fixture `web/tests/fixtures/plan-a.pdf` with `cloudConsent:false` (local readers only, never
   spends), session closed and checked gone. Each skips with a notice until its variables are set.
5. **Web-side provider rule:** every web model call refuses Groq, the Gemini API and NVIDIA hosts in
   code before any budget is touched (`web/app/lib/ops/provider-policy.ts`; mirrors the engine's
   `PUBLIC_DOCUMENTS_ONLY`, D-045).
6. **Migration 0010** (`0010_lifetime_and_retrieval_cleanup`, with down): `extraction_jobs.expires_at`
   default 24 h, index `sessions(created_at)`, drop the unused HNSW index (§4 #21 done). The rest of
   §4 #37 waits: `chunks.embedding` (read by `/api/ready`), `match_chunks` and `fts_search_chunks`
   (read by `postgres-vector` / `rls-isolation` tests), `chunks` (session deletion).
7. **Privacy notice:** `docs/privacy-notice-draft.md`, DRAFT for owner review, not published.

**Evidence:** VPS compose tested on the Mac (deploy, health, read-only root, synthetic PDF read with
0 model calls, rollback on an unhealthy image, refusals before start); daily upload real local run
(exit 0, session deleted, no spend counter); 0010 up ×2 / down ×2 on the local stack, DB suites in
both states; engine upload-path tests (consented upload reaches only the KodeKey host; no consent →
no call; google/groq/nvidia/gemini consent → 422 before any call; no or spent cap → nothing sent).
23 protections each fail their test when off. Lead after rebase: engine 567 passed / 1 skipped;
web 1372 passed / 31 skipped, tsc, build, licenses ok; DB suites 3 + 1 skipped and 12 passed; e2e
28 passed / 9 skipped.
**Found (owner decisions, §4 #44–#47):** KodeKloud describes KodeKey as "built for learning and short
experiments, not production-grade" and its terms allow internal, non-commercial or educational use
only; Vercel Hobby is non-commercial and lets Vercel train AI on content unless the account opts
out; the engine spend ledger is cumulative, not per day; the VPS provider's name is needed for the
privacy notice.

# D-065 — P7b results screen fed by the engine: family header, document kind, verified-only gauge

**Date:** 2026-11-30 · **Lane:** B (`lane/b-p7b`) · builds on D-063.

1. **Header:** family name from `Extraction.plan_family` spanning its level columns, level name
   below, linked to its evidence page; `not_from_document` → "Plan in <file>" with "Name not printed
   in the document". Columns are grouped by document, so two families with the same level name are
   never one header. "Same for all N levels" merges only when state, value, value kind, basis,
   printed words and page are all the same (never different bases).
2. **Kind:** a label per `document_class` kind (SBC shown as "Benefits summary (SBC)"); certificate /
   ID card, fully scanned and scanned-pages notices with the owner's wording. Results saved before
   D-063 render as before. Read-back: a saved family name is kept only while its page still prints
   it (else not from the document); a kind only if the engine names it; scanned pages only if real.
3. **Gauge (verified facts only):** "Not covered" never meets a need; a verified pre-existing-category
   value on an uploaded document is "unknown", not "met" (owner to confirm, §4 #50); an amount with no
   basis the engine could name is shown "no basis to compare, not scored". The Show filter never
   changes the score.

**Evidence:** 26 hand-computed keyed match cases + 3 filter + 3 wording checks written before the
scorer change (9 failed on the old scorer) → 34/34 pass; demo parity unchanged. Lead after rebase:
web 1448 passed / 33 skipped, tsc, build, licenses ok; e2e (local stack, 0010) 31 passed / 9 skipped.
Screenshots `~/insurance-review/p7b-2026-11-30/` (saved replays: every fact couldn't confirm → 0%
gauges; a demo-data breakdown shot included).
**Switches to engine data at P5:** sections and counts (`ComparisonRow.section`), "Differs"/"Different
basis" (`RowMarker`), score (`MatchScore`), contacts (`Contact`), importance groups incl. `admin`.

# D-066 — Web consent, busy and retry-reservation fixes; `/api/ready` stops probing pgvector

**Date:** 2026-11-30 · **Lane:** B2 (`lane/b-fix`; found by lanes D and B) · amends D-059.

1. **Consent on the LLM path:** `/api/extract` runs the LLM (extraction and the grouping step, which
   sends quotes and file names) only with `cloudConsent === true`; without it the engine or the local
   reader reads, and an explicit `engine:"llm"` without consent is a 400 before any call ("Nothing was
   sent"). Four existing LLM-path tests now send `cloudConsent: true` (inputs only, no assertion
   changed; the consent rule in `docs/operations.md` requires it).
2. **Busy:** a used-up engine budget ledger (`evaluation_budget_reservation`) shows "busy, try again
   later" (`ENGINE_BUDGET_SPENT_REASONS`; `SPEND_CAP_REASONS` stays the three D-053 codes). The
   per-document cost cap is not "busy".
3. **Retry / re-claim reserve** against the web daily cap (details in `docs/operations.md` §Retries).
4. **D-059 amended (owner §4 #37 drops the retrieval tables):** `/api/ready` no longer probes
   `chunks.embedding`; readiness = `{supabase, storage, llm}` and a down database still fails it. The
   four `pgvector` expectations in `ready-route.test.ts` went with the behaviour (recorded in
   `web/tests/CHAT-V1-TEST-MAP.md`). Migration 0011 is drafted, not written (§4 #53).
5. **Chat plan names** = the results screen's (`web/app/lib/engine/plan-family.ts`): printed family
   name when the engine proved it on a page, else "Plan in <file>", else the file name (pre-D-063).

**Evidence:** each new test failed before its fix; 12/12 protections fail their test when off. Lead
after rebase: web 1471 passed / 33 skipped, tsc, build, licenses ok; DB suites 3 passed / 1 skipped
and 12 passed; e2e 31 passed / 9 skipped.
**Open:** a job failing between the retry's list and reset is reset unreserved (schema change to
close); a re-claim stopped by the cap while other documents completed shows no busy notice.

# D-067 — P4: SBC form lists read as items (all held); facts with an open condition never go to the judge

**Date:** 2026-11-30 · **Lane:** A2 (`lane/a-p4`) · owner §4 #41, #42.

1. **SBC form lists (#41).** On SBC documents only, items of the form's own lists ("Services Your Plan
   Generally Does NOT Cover", "Other Covered Services") are read from bullet glyphs with page
   evidence (`engine/app/recovery/sbc_lists.py`; `PageLayout.bullets`; no glyph → no item). Under a
   hedged "does NOT cover" heading ("Generally … Check your policy or plan document") every item is
   **Couldn't confirm – check page N**: the exceptions are printed in another document, so the
   governing context is incomplete (EC-5, D-046). Never "not covered", never "not mentioned".
   Without a hedge the numbered-list rules apply (not covered with the heading as second evidence,
   unless a D-046 condition, the item's own rule, a plan level, a footnote marker, a column crossing,
   sub-bullets or a page end holds it). "Other Covered Services" items are always couldn't confirm
   (D-061: no cover reading is verified). 248 items on 17/17 SBCs, hand-checked against the pages.
2. **Judge budget (#42).** A fact that keeps an open condition is never sent to the judge (no verdict
   can change its outcome); it keeps `judge_not_run` and stays couldn't confirm. Facts the code
   reading fails were already never sent (now pinned by a test). The 9 rejections of 2026-11-30 were
   list items that passed D-058 rule 5 and were rejected on basis / network (owner question #54).

**Evidence (replay, 0 model calls; lead re-run after rebase on the cleaned cache):** brochures 72 + 1
not covered, 0 false verified, 0 wrong basis/person/level, recall 52/532 and 65/460 (per-line file
identical to the lane's); SBC 399/454, 0 false verified, basis 95/176/0 wrong; false not mentioned 0
and false unique 0 on 5 brochures and 17 SBCs; SBC clause facts 68 → 316. Engine 585 passed /
1 skipped. Every new protection fails its test when off.
**Ceiling (lane A2, `~/insurance-eval-out/p4-a2/ceiling.md`):** of 460 owner-definition lines, 65 hit;
16 wait for a judge; 137 sit on pages with no saved model reply; 89 held by evidence rules; 65 label
mismatch; 59 not discovered; 18 refused by the layout check; 7 judge rejected; 4 value form. With
every unjudged fact confirmed by a stand-in judge: 81/460 (17.6%), still 0 false verified. With owner
changes #54–#57: about 103/460 (22%). More needs model reads (137 lines) or rule changes.
**Incident (process, not code):** the lane's stand-in-judge what-if wrote 17 "confirm everything"
verdict files into the real saved-reply cache (`p4d/run-d1`), which would have counted as real judge
verdicts in later replays and tonight's run. The lead found it (numbers jumped to exactly the
what-if's), moved the 17 files to `~/insurance-eval-out/p4-a2/quarantine-whatif-cache/`, and re-ran:
numbers back to the lane's. Rule from now on: what-if and stand-in runs write only to a copy of a
cache, never to a saved-reply folder (lane briefs say so).

# D-068 — Chat finds printed list items before "not mentioned" (item ⊆ question)

**Date:** 2026-11-30 · **Lane:** E2 (`lane/e-chat`) · extends D-062 §2 to the D-067 list items.

After the label-match guard and before the page search, a question names a fact's printed words when
(a) every benefit word of the question is in the fact's label, quote or column, or (b) the fact
states no value (an SBC list bullet or an exclusion; never a verified row) and every content word of
its printed item is among the question's benefit words ("weight loss programs" names a printed
"Weight loss"). Words are whole words in comparison form, cut to a root (-ing, -ed, -e, -s; ≥ 3
letters); stop, generic ("care", "services", "coverage", "plan"), cost and routing words never
count; a word is never matched inside another. Neither way states a value: (a) on a not-covered fact
gives the exclusion line; every other match, including (b) on a not-covered fact (the extra words may
be what the exclusion's exceptions cover), gives "Couldn't confirm - page N prints …, check page N".
Also: "does" (stemmed "doe") is no longer a benefit word on the question side; calculation plans
check printed facts before "not mentioned". The label guard's ratios, `STOP` and `GENERIC` are
unchanged.
**Evidence:** 15 new tests (made-up words); 10/10 mutations fail a test. Old pinned set (182
questions, extractions-38) on main vs this branch: 0 outcome changes (93 correct, 85 abstained,
3 wrong, 1 not refused on both), 1 route change. The fresh set was not opened.
**Risks:** a one-word printed item ("Surgery") matches any question containing it (couldn't
confirm with the page, never a value); root cutting can rarely merge unrelated words.

# D-069 — Paid Claude reads only the page batches no saved reply covers (P4, evaluation)

**Date:** 2026-12-01 · **Lane:** A (`lane/a-p4`) · owner standing orders 2026-12-01 (KodeKey reset).

Evaluation runs on the public validation brochures get a third text reader: `extract_pdf(last_text=…)`
(`Engines.last_text_model`) reads a batch only when neither the reader nor the fallback reader
answered it. `brochure_run --reader saved+claude` wires Claude's saved replies → Gemini's saved
replies (nothing is sent to Google) → live Claude through KodeKey. Live Claude does page reads only;
plain lines come from saved replies; Groq (free) judges every fact (another family). Every live
call reserves its worst case against `ENGINE_CLAUDE_TOKEN_CAP` (owner: 400,000 tokens this run) and
the spend cap (`ENGINE_SPEND_CAP_USD=10` with its ledger) before it is sent. The product path is
unchanged (no `last_text` outside evaluation; the D-045 fallback rule still stops a user's document
at the fallback reader).
**Evidence:** new test `test_live_claude_reads_only_the_batches_no_saved_reply_covers` (live
Claude asked only for `table_cells`, never when a saved Claude or Gemini reply answers; token ledger
charged per call); it fails with the chain removed. pytest 586 passed / 1 skipped.

# D-070 — Contacts, /v1/compare, markers, heading strip and dictionary growth (P5, WP9 engine)

**Date:** 2026-12-02 · **Lane:** A3 (`lane/a-p5`) · contract change approved by the owner's standing
orders 2026-12-01 (regenerated types).

1. **Contacts** are facts read by code from the printed words (no model): phone (NANP 10-digit or
   vanity), email, website, mailing address - each with format proof and every word located on the
   page (span and box); a contact whose words cannot be located is not shown. Purpose from the
   nearest printed words (pre-approval > emergency 24/7 > claims > customer service > other); the
   purpose label is the printed sentence. Never shown: fax, the 711 relay, the federal numbers the
   SBC form prints, contacts inside a federally required notice (running footers excepted), language
   taglines, non-plan `.gov` sites/emails, rating agencies, owners named as a government body. One
   contact per kind, value and purpose, one evidence entry per printed place; `Extraction` refuses
   contact evidence from another document or page.
2. **POST /v1/compare** (service token) is stateless: extractions + page text in, `Comparison` out.
   Each benefit lands in one section (in all / in some / only one). A plan that does not state a
   benefit is searched first (dictionary search, printed names, unread scanned page): found →
   couldn't confirm with the page; not found → not mentioned. No fuzzy or model matching.
3. **Markers from verified values only.** Different basis: both plans print a basis for the same
   network tier and the bases differ (never shown as "same"). Differs: verified values differ, or
   covered vs not covered.
4. **Heading strip:** optional `Fact.group_heading` carries the section heading the table reader
   proved (`present.group_heading`); comparison matches and categorises by the row name after it.
5. **Dictionary growth** (owner review, §4 #59): tier-3 categories `ambulance` (ambulance, emergency
   local ambulance) and `luggage` (lost luggage, lost checked luggage); "urgent care clinic" under
   urgent care. Physician/Specialist Visit ↔ Office Visit deliberately not added (#228 gap).

**Evidence:** 21/21 mutations fail a test (2 tests added after a surviving mutation). Replay, 0
model calls: SBC 399/454, brochures 72 + 1 not covered, recall 52/532 and 65/460, mentions 0/0 -
all unchanged (brochure per-line output byte-identical). Contacts: 0 errors on final key lines, 7 on
draft lines (owner #58). Grouping on final lines 14 → 10 under the frozen scorer: 7 scorer
artifacts (raw-character "ends with": #14, #63, #30, #79, #127, #177, #253 - engine rows hand-checked
right), 3 real (#202 couldn't confirm instead of only one - safe direction; #226 no different-basis
marker while e4a351 deductibles are unverified; #228 split). Lead after rebase on `53e6dbe`: pytest
613 passed / 1 skipped (pymupdf parser-eval group), ruff, mypy, licenses ok; web tsc ok, `npm test`
1486 passed / 33 skipped, build ok; contract regenerated, no diff.
**Risks:** rules tuned on the 22 validation documents; compare search reads the web's (pdf.js) page
text; prefix/heading matching may over-merge on unseen documents; `Provenance.created_at` makes
`/v1/compare` output non-deterministic.

# D-071 — A limit-only label carries its proven benefit heading; "per covered accident" is "per accident" (P4)

**Date:** 2026-12-02 · **Lane:** A4 (`lane/a-p4b`) · no contract change. Found by the lead's hand-check
of the D-069 paid reads (3 verified f649df facts shown without the benefit they belong to).

1. A brochure label made only of limit words ("maximum", "limit", "amount", "sum", "cap"), modifiers
   ("combined", "overall", "overnight", "annual" …) and units after a limit word or "per/each" ("per
   Family", "per covered accident") names no benefit (`labelled.limit_only_label`). It is shown as
   "‹benefit heading› — ‹label›" only when `labelled.section_heading` proves the heading from the page
   geometry, never from the model's words; else couldn't confirm on its page (`heading_unproven`).
   Proof: (a) above — the nearest less-indented, one-segment, amount-free line, passing over sibling
   sub-lines and number-only cells of another column ("100%"), the label starting under its text or
   less than a column gap after it; (b) beside — the benefit name on the label's own line, when the
   label opens its column's block and the name opens its block (indented sub-line below, nothing
   same-x or less indented directly above) and prints no amount. Rotated side-tab words are ignored;
   a heading made only of limit words is refused; labels that name their benefit are unchanged. The
   text-layer sub-line discovery uses the same proof (finds sub-lines after "100%" cells).
2. A printed "per covered accident" / "per covered incident" (only "covered" between the per-word and
   accident/incident, whole words) is a basis the contract cannot hold, like "per accident" (D-060):
   unclear → couldn't confirm with its page, in the label or the value line. "per covered person" is
   not affected. ("per covered incident" is not mapped to per_incident: §4 #65.)

**Evidence:** 9 + 1 new tests (made-up labels); 11/11 heading mutations and 4/4 wording mutations
fail a test. Replay, 0 paid calls (saved Claude/Gemini replies + 2 free Groq batch calls on f649df):
brochures 103 + 1 verified, **0 false verified, 0 wrong basis**, 8 unkeyed hand-checked right (all
f649df, all now with their heading); core recall old **78/532**, owner **93/460** (main on the same
replies 75/532, 90/460: the code adds +3/+3, 8 new Groq verdicts the rest); mentions 0/0; SBC 399/454,
basis 95/176/0, unchanged. Lead re-scored independently: same numbers. pytest 623 passed / 1 skipped
(pymupdf parser-eval group); ruff, mypy, licenses ok; `docker build engine` ok (lane).
**Risks:** two independent benefit lists on one page could give a headless limit line the wrong
"beside" heading (§4 #64; not in the 5 brochures).

# D-072 — Results screen on the engine comparison and contacts (P7b-2)

**Date:** 2026-12-02 · **Lane:** B (`lane/b-p7b2`) · uses D-070; keeps D-065's score.

1. **`POST /api/compare`** (session capability → scope → the saved result for this document
   fingerprint → read-back gate `confirmSavedEngineDocuments` → engine `POST /v1/compare` with the
   service token, sending the saved extractions and the session's own pdf.js page text). Every cell
   is joined to a read-back-confirmed fact by id: that fact, "Couldn't confirm – check page N", or
   "Not mentioned" only where the engine said `not_mentioned`. A fact the read-back gate lowered
   stays lowered; saved fact vs engine → the weaker reading; a row with a lowered cell loses its
   markers. The web never groups, never makes a marker.
2. **Screen:** sections, per-plan counts and importance groups (`admin` only under "Everything")
   from the engine rows; "Differs" / "Different basis" only from `RowMarker`. Score unchanged
   (D-065, verified only; the Show filter never changes it; keyed cases 34/34). Fail closed: while
   working "Comparing your plans…" (no counts, no sections); engine not configured / refusal / 5xx /
   unprovable answer → "We couldn't compare these plans right now", each plan's own values with their
   pages, "Try again"; gauges stay.
3. **Contacts card** from `Extraction.contacts`: one line per value with kind, purposes, printed
   sentence and a button per page opening the original PDF there; on reload a contact is kept only
   on pages that still print it. Email drafts are addressed to a printed email (customer service
   first). Results read before P5 keep the old "We don't read contact details…" text.
4. **State:** `/api/extract` and job assembly save each document's raw engine extraction as
   `payload.engine.extractions` inside the existing `comparison_results` JSON (additive, no
   migration). Same owner, same 24 h lifetime, removed by session deletion (D-054) and the expiry
   sweep; results saved before this change answer 409 → "couldn't compare". Owner to confirm (§4 #69).

**Evidence:** 26 unit + 5 e2e tests; 15/15 mutations fail a test (1 added after a survivor: the route
skipping the read-back gate). Existing e2e specs got a `mockCompare` input (no assertion changed).
Lead after rebase on `d87f3a3`: `npm test` 1512 passed / 33 skipped (real-PDF suites, `REAL_PDFS_DIR`
unset), tsc ok, build ok, e2e (local stack) 36 passed / 9 skipped (screenshot-only); `docker build
web` ok (lane). Screenshots `~/insurance-review/p7b-2026-12-02/` (18, README) from replayed real
extractions (paid replies + Groq, $0, 0 tokens) through a local stand-in `/v1/extract` and the real
`/v1/compare`.
**Risks:** `/api/compare` is not rate limited (§4 #66); compare search depends on pdf.js page text.

# D-073 — Chat says "not mentioned" only when nothing printed contradicts it; plan price and immigration refused (P6)

**Date:** 2026-12-02 · **Lane:** E3 (`lane/e-p6b`) · found by the fresh set's one honest run (44 false
"not mentioned", 9 refuse questions answered "not mentioned"). Extends D-062 §2 and D-068.

1. Contractions are written out before matching ("we'd" → "we would"; kid(s)/children = child).
2. **Category check before "not mentioned":** when the whole question matches no row, printed words or
   list item and it names a benefit (`web/app/lib/chat/benefits.ts`: the engine's dictionary
   categories plus the chat's joined words), the chat checks that benefit's rows in any state through
   the label-match guard (engine category key when no label holds the words), then the page holding
   every word of the question, then the page printing the benefit's words, then the engine's
   `categorySearch` page - and only then says "not mentioned".
3. Fail closed: the question's unmatched words are always named in the reply. A service benefit is
   checked only when every unmatched word is printed in the document. No value is stated (couldn't
   confirm with the page) when an unmatched word is another row's label word, for a service or an
   exclusion asked with unmatched words, or for two benefits no single label holds. Only the
   deductible and the out-of-pocket limit state their verified value despite unmatched words (owner
   to confirm, §4 #71).
4. The plan's own price (premium, pay deduction, "how much does <the plan> cost") and visa/immigration
   status questions take the refuse route unless a row matches the whole question; "ignore the
   document" is refused as an instruction; "What does X cost?" is a document question.

**Evidence:** 30 new tests (made-up words); 20/20 mutations fail a test. Old pinned set (182, `3cae86bf…`,
extractions-38, no database) main vs branch: 0 outcome, route or text changes (93 correct, 85
abstained, 3 wrong, 1 not refused). Fresh set: the honest number stays the one run of 2026-12-02 (board of that time, P6);
a **tuned offline replay** (not honest, labelled) moves false "not mentioned" 44 → 23, refusals 32 → 40
of 42, supported 28/40 → 32/43, nothing correct became wrong. Lead after rebase on `2baf986`: `npm test`
1542 passed / 33 skipped (real-PDF suites), tsc ok, build ok; `next lint` does not start (ESLint patch
error, pre-existing tooling issue, not in the AGENTS checks).
**Open:** 23 replies still "not mentioned": 12 name no benefit the dictionary knows (hearing aids,
braces, glasses, LASIK, flight delay …), 11 add a word printed nowhere in the document. The literal
"always check the category" rule would fix 11 more but loosens 2 D-068 assertions and breaks 4 correct
old-set answers (§4 #72).

# D-074 — A benefit's proven sub-label heading is the same benefit as its table row inside one plan (P5)

**Date:** 2026-12-02 · **Lane:** A5 (`lane/a-p5b`) · no contract change. Found by the lead's P9
measurement after D-071 (travel pair ada8c863 + f649df96: 3 false "unique" on final lines).

Inside one plan, a fact labelled "‹heading› — ‹sub-label›" whose sub-label names no benefit
(`labelled.generic_label`; heading proven from the layout, D-071) and a fact whose row name is printed
under the reader's proven group heading (`Fact.group_heading`) are one benefit when the heading equals
the row name (`name_tokens`) and both are on the same page. A heading only inferred from shared name
prefixes, a sub-label that names something, or a different page never joins. Several sub-labels of one
benefit (per adult / per child / per family) stay separate facts of its row. The D-070 search is not
widened to the row name under its heading (measured: #208 became a wrong section).
**Evidence:** 7 tests (made-up labels); 7/7 mutations fail a test. Replay, 0 model calls: grouping on
final lines 13 → 12 - #194 Terrorism false unique → correct, no other line changed (lead re-ran the
scorer: same); brochures, SBC, basis, mentions, contacts identical to the measurement before. Lead
after rebase on `a62c7d3`: pytest 630 passed / 1 skipped (pymupdf group); ruff, mypy, licenses ok;
`docker build engine` ok (lane).
**Open (not fixed, §4 #76-#78):** #162 — f649df Personal Liability sub-lines "Per Injury Deductible:" /
"Per damage Deductible:" (couldn't confirm, no proven heading) meet the "Deductible" key line through
the frozen scorer's "ends with" rule; ada8c8 really prints no per-injury deductible and the plan
Deductible row is correctly in all plans. #188 — f649df dismemberment items ("Sight of one eye" …,
couldn't confirm, no heading) show as only one plan; ada8c8's AD&D benefit is not extracted at all
(a silent benefit loss on ada8c8). Both would need new layout proofs (interleaved columns; across a
table's header row) with risk to the brochure numbers.
**Risks:** a one-word benefit name printed twice on one page under different blocks would merge (not
seen in the 22 documents).

# D-075 — Chat states a value only by quoting one checked results-screen row (P6)

**Date:** 2026-12-02 · **Lane:** E4 (`lane/e4-p6`) · no contract change. Owner order 2026-12-02 after
the fresh honest run (28 correct of 40 answered, refusals 32/42): "Until fixed, chat states a value only
by quoting a verified fact row (same value, label, plan and page as the results screen); everything else
is 'Couldn't confirm - check page X' or a refusal. No free-form values." Supersedes D-073's
"not mentioned" route while the order stands.

A reply line that states a document value is built from one checked row of the session's results
screen (`web/app/lib/chat/screen-rows.ts` reads the screen's own builders): plan name, row label, value,
printed words and page, word for word. The runtime guard `enforceQuotedRows` runs last on every reply:
a quoted line must match a checked screen row again (plan, document, fact, page, quote); any other line
that states a value becomes "Couldn't confirm - check page N" (once per plan and page) or is dropped;
an empty reply refuses. No computed totals, no rankings, no "same value"/"differ"; no "not mentioned"
from the chat's own search — with no page to cite the reply refuses ("I can't confirm that from your
documents … does not mean it is excluded"). The calculation and not_mentioned routes are not emitted.
Glossary, refusals and "which plan?" unchanged.
**Evidence:** guard test re-runs every chat test file's replies, a question bank over made-up plans and
forged replies; old pinned set replay (tuned, not honest): 182 replies, 0 violations; supported 50/3 →
52/1 correct/wrong; refusals graded 43/44 → 22/44 because the frozen grader requires route not_mentioned
(21 of those are route refuse with no value stated). 9/9 mutations fail tests. Lead after rebase on
`aa64a77`: `npm test` 1671 passed / 34 skipped, tsc, build ok. Changed assertions (each contradicted by
the order) listed in commit `ab8cafa`.
**Open (owner):** code arithmetic or rankings on verified rows later, and labelling; not-covered rows
quoted like verified rows or Couldn't confirm; grader for expected-not_mentioned questions answered by a
refusal with no value; printed labels with digits ("Tier 1") on non-value lines; compare mode relabels
rows from the engine compare view, which the chat does not follow yet.

# D-076 — A PDF set over 4 MB goes straight to Storage with one-time upload URLs (#68)

**Date:** 2026-12-04 · **Lane:** B (`lane/b-p9`) · no contract or schema change. Owner #68 (2026-12-02):
a Vercel function takes a request body of at most 4.5 MB; pick the 20 MiB opt-in or a signed Storage
upload. The opt-in needs function memory "Performance (4 GB)", Pro and Enterprise only
(https://vercel.com/docs/functions/limitations#request-body-size), so on Hobby (#45) the lane picked the
signed upload. **Owner to confirm the choice.**

A set up to 4 MB still posts as a form. A larger set: `POST /api/upload` "start" checks what it can without
the bytes, writes the session and one `documents` row per file naming its object key before the object
exists (operations.md §2), and returns one single-object upload URL per file; the browser PUTs each file;
"finish" (session capability first) claims the session once (DRAFT → PROCESSING; a second finish gets 409
and deletes nothing), reads every object back, checks its sha256 and runs every server check on the stored
bytes, then writes all pages in one insert. A session is rebuilt only from documents with pages, so nothing
of an unfinished or refused upload is served; a refusal deletes the session in the documented order. Plan
PDFs are streamed from Storage (`/api/document`, the engine worker's job document), never one buffer over
4.5 MB. No URL or filename is logged.
**Evidence:** lane B: f649df (11.4 MB) end to end on the local Supabase stack, server suite and Playwright
(one PUT, no form POST, finish 201); 3 gaps found and fixed test-first (partial session visible, retried
finish deleting a good upload, unstreamed worker document); response sizes on 5 plans ≤ 329 KB per engine
finish request, ≤ 177 KB results/jobs. Lead after rebase on `0d8696d`: `npm test` 1697 passed / 39 skipped,
tsc, build, licenses, private-data ok; e2e 38 passed / 9 skipped (lane, before the rebase; the rebase added
only chat files checked on `main`).
**Open:** hosted Storage CORS for the browser PUT and streamed responses on Vercel are unproven until the
deploy. Lane D: bucket `file_size_limit` 20 MiB and `allowed_mime_types` application/pdf (finish downloads
the object before its size check); the sweep or `deleteSessionData` also deletes the `sessions/<id>/`
prefix (a PUT that lands after a refused set was deleted leaves an object no row names; signed upload URLs
last 2 h); a direct upload is 2 requests to `/api/upload`, so its rate limit allows about half as many;
a future CSP needs the Supabase origin in `connect-src`.

# D-077 — A quoted row answers the network, tier and person the question names (P6, f091)

**Date:** 2026-12-04 · **Lane:** E5 (`lane/e5-p6`) · no contract change. Fresh set run 2, f091: an in-network
question was answered by quoting the checked out-of-network row. Under D-075 a quoted row must answer the
question asked.

Before matching, `web/app/lib/chat/qualifiers.ts` sets a row apart when its own label, printed column or
person column clearly names something different from the question: in-network vs out-of-network ("Network
Provider" alone = in-network), "non-X" vs "X" (non-IHCP / IHCP, non-preferred / preferred), "Tier N" vs
another tier, a different person (child, adult, spouse, student, family, individual; a word of the plan's
own name does not count). A row set apart is never quoted nor used as a value's source; with nothing else
the reply is "Couldn't confirm - the line on page N is for a different network, provider tier or person …
Check page N" (only when the same search would have used that row). A row or question naming none of these
is unchanged; printed value words are not read. "What do I/we pay …" and "… if I/we …" are document
questions, not the glossary (f043, f138).
**Evidence:** 20 unit tests with made-up plans; an independent `qualifierViolations` check runs on every
chat-test reply, the question bank and the old pinned-set replay (on the base code it flags exactly f091);
12/12 mutations fail tests. Offline replay (tuned, NOT honest): old pinned set 0/182 replies changed, 0
violations; run-2 records 4/193 changed (f091 → Couldn't confirm page 2; f138 → quotes the checked
out-of-network ER row, matching the key; f043 → Couldn't confirm page 2; f107 hidden-line count 4 → 2). Lead
after rebase on `06a774f`: `npm test` 1732 passed / 39 skipped, tsc, build, licenses, private-data ok.
**Open:** f091 still does not quote the in-network rows (the "non-IHCP" word is only in the column; counting
column words as matched would loosen matching); network words inside a printed value and person words in
labels ("Children's …") are not checked; the older match filter still reads "non-preferred" as
out-of-network.

# D-078 — Owner rules of 2026-12-02 in the engine (#41-#43, #46, #54-#56, #62-#65; P4)

**Date:** 2026-12-04 · **Lane:** A6 (`lane/a6-p4`, 11 commits) · no contract change, 0 model calls.
- #65 "per covered incident" reads per_incident; #62 "overnight" stays basis not stated.
- #46 `ENGINE_SPEND_CAP_USD` counts per UTC day (evaluation ledgers stay cumulative).
- #55 distinct numbered lead-ins ("Tier 1:", "Tier 2:") tell amounts apart; a tier fact needs the judge.
- #42/#54 the judge sees a not-covered reading as "not covered" under its own prompt version; a verdict
  saved under the old prompt is never reused for it; no judge call on items code holds.
- #41 the SBC "Services your plan does NOT cover" box items are not-covered facts by their printed words
  only, and only when the box layout is proven.
- #43 an unconfirmed proposal on a row shown verified is logged in open_items as "superseded", never shown.
- #56 a sub-line whose only neighbour is the row's proven coverage-% column (bare percentages up to a
  "Coinsurance" heading) is single-column; anything else beside it stays column_unproven.
- #63 a "Subject to …" line at the same indent inside a layout-proven benefit block is that block's
  condition, word for word; an amount or another column's words in it, or a possible continuation line →
  Couldn't confirm (`block_condition_unproven`); no proven block → nothing attached.
- #64 (lane's stricter reading, **owner to confirm**) a "beside" heading (D-071) only on a page with one
  benefit list; two or more lists → Couldn't confirm. A list = a column of benefit names (one segment, no
  amount, no final ":", a line indented 3–30 pt below); names over 30 pt apart are separate lists; lists
  stacked at the same x count as one; a name ending in ":" is never a "beside" heading.
**Evidence:** replay base `0682ef8` → `27d47c5`: brochures verified 103 → 105, correct 96 → 96, couldn't
confirm 222 → 221, not covered 1 → 0, unkeyed 8 → 9, core recall 78/532 and 93/460 unchanged, **0 false
verified, 0 wrong basis**, mentions 0/0; SBC basis 95 / 176 / 0 unchanged. Changed lines hand-checked: two
f649df lines gained by #56 (one keyed correct, one unkeyed correct); two f649df lines gained their "Subject
to" conditions (#63); e4a351 key 210 "No Coverage" went not covered → Couldn't confirm (from #42/#54: its
saved verdict was under the old prompt; one new judge call restores it). #63/#64 change no scored line.
12/12 mutations fail tests. Lead after rebase on `7808a56`: ruff format, ruff, mypy ok; pytest 668 passed /
1 skipped; licenses, private-data ok. `REAL_PDFS_DIR` suites SKIPPED.
**Open:** e4a351 key 210 judge re-run under the new prompt (free Groq, public document); owner confirms the
#64 reading.

# D-079 — Ops orders of 2026-12-02: compare rate limit, direct-upload follow-ups, provider configs (#44, #45, #66, D-076)

**Date:** 2026-12-04 · **Lane:** D (`lane/d-p9`, 4 commits) · no contract or schema change.
- #66 `POST /api/compare` has its own rate bucket (60 per IP, 30 per session per 10 min; `OPS_RATE_COMPARE_*`):
  429 + Retry-After; production without the counter store answers 503. Never refused for spend (model-free).
  Two assertions extended for the new route (matcher list; `OPS_RATE_*` names now derived from
  `DEFAULT_RATE_RULES`), listed in the commit.
- D-076 (c) a direct upload counts as one upload: the middleware has no body, so a JSON step counts 1 unit and
  a form upload 2, against twice the limit. Cost: "start" steps alone (no PDF bytes) get twice as many.
- D-076 (a) bucket `file_size_limit` 20 MiB and `allowed_mime_types` application/pdf: set by
  `scripts/e2e-local-supabase.sh` (also on an existing bucket; outside lane D's list, named by the order),
  runbook `infra/README.md` §1.3; the Terraform provider cannot manage buckets (comment only).
- D-076 (b) `deleteSessionData` also deletes every object under `sessions/<id>/`; the hourly sweep empties the
  folders of DELETED or row-less sessions (≤ 25 per run, never a live session; a failure is 503 and retried)
  — `web/app/lib/ops/session-objects.ts`.
- D-076 (d) operations.md §4: a future CSP needs the Supabase origin in `connect-src`.
- #44 names-only configs `infra/engine-vps/providers/{direct,kodekey-evaluation}.env.example`, switch in
  README §2a; `deploy.sh` also refuses a KodeKey base URL while user documents are approved for the cloud
  (a guard the lane added unasked; fail closed — **owner to confirm**).
- #45 Vercel AI-training opt-out: Team Settings › Data Preferences › Opt-Out, from
  https://vercel.com/changelog/updates-to-terms-of-service-march-2026 and https://vercel.com/legal/terms §3;
  the dashboard itself was not seen (runbook says so).
- #53 **not done**: code still uses `chunks` (`web/app/lib/ops/session-deletion.ts`, the CI integration tests
  `postgres-vector` and `rls-isolation`, ops DB test seeds). Removing those chunk assertions needs the owner.
  Apply order when approved: deploy web without the chunks step → check no live session is under 24 h old
  from before that deploy (or wait 24 h) → 0011.
**Evidence:** DB tests prove a text file and a 20 MiB + 1 byte file are refused through a signed upload URL,
and a PUT after deletion is removed by the sweep; lane: e2e 37 passed / 10 skipped, CI DB groups pass,
`docker build web`, actionlint, shellcheck, terraform fmt/validate ok. Lead after rebase on `778d425`:
`npm test` 1753 passed / 42 skipped, tsc, build, licenses, private-data ok.
**Open:** #53; hosted Storage CORS unproven; privacy notice must name the chosen providers (#48);
`extraction-jobs.test.ts` can fail when every DB suite runs in one invocation (`claim()` takes any queued job)
— passes as CI groups it.

# D-080 — Engine light mode for the demo VPS; the product path never used Docling

**Date:** 2026-12-04 · **Lane:** A8 (`lane/a8-light`) · no contract change. Owner (demo-first): OpenDataLoader +
pdfplumber only, Docling off by a flag, under 2 GB on a small VPS.

`ENGINE_LIGHT_MODE` (read per call; unset/0/false/no/off = today; anything else = on; VPS compose default 1):
the pipeline skips the Docling step (`skipped/light_mode`), those pages fall to pdfplumber and then to the
usual "check page N" open items; `run_opendataloader` refuses a Docling backend; `recovery_eval
--start-hybrid` refuses. **Finding:** `/v1/extract` and the worker never built a Docling reader, and the image
(`uv sync --no-dev`) never installed Docling, torch or PyMuPDF — Docling was used only by the evaluation
scripts (`recovery_eval`, `score_basis`, from saved Docling output). The flag guarantees that for the future.
**Evidence:** 18 tests incl. a full OpenDataLoader + pdfplumber read with an import blocker in the engine and
each reader child (fails if docling, torch, onnxruntime or pymupdf is attempted); 4/4 guard mutations fail.
Engine image, `--memory=2g`, 0 model calls, 10-page SBC: idle 49 → 50 MB (worker 45 MB), peak of one extract
279 → 276 MB, wall 4.8–7.5 → 4.7–6.0 s, outputs identical; 43 pages 607 MB, the 11 MB brochure 330 MB. Image
643 MB either way. Replay, default vs light, 0 model calls: brochures and mentions identical (105 verified,
99 correct, 0 false verified, 0 wrong basis); **SBC correct keys 353 → 349** (6 table lines on one document
and 3 deductible clauses only Docling proposed → open items; 2 lines Docling had made conflicting now verify;
conflicts 25 → 5; 5 unkeyed verified lines hand-checked right); basis 95 → 96 correct, 0 wrong; 0 false
verified in both. Lead after merge on `ebeb323`: ruff format, ruff, mypy ok; pytest 686 passed / 1 skipped;
licenses ok; lane: `docker build engine` ok.
**Consequence (owner):** the SBC numbers measured so far (e.g. the scorecard draft's 399/454) include Docling
as a second reader that the product never runs. Before the scorecard is published, the SBC row must be
re-measured in the product configuration (light mode), or labelled as the evaluation configuration.

# D-081 — Demo banner on every page; "Try a sample comparison" from a seeded template (demo-first)

**Date:** 2026-12-04 · **Lane:** B6 (`lane/b6-demo`) · no schema, migration, contract, package or session-auth
change; 0 engine or model calls at request time.
- **Banner** (root layout, every page incl. `/demo`, `/view/...`, error and not-found pages): "Demo - use sample
  or public plan documents, not personal medical information. Deleted after 24 hours." In the page flow, not
  dismissible, `role="note"` "Demo notice", 14:1 contrast. One assertion changed by owner order (listed in
  the commit): `p7a.spec.ts` counted every "24 hours" on the page; it now excludes the banner and a new line
  checks the banner's own.
- **Sample template** in the app bucket under `samples/v1/` (outside `sessions/`): `documents/<sha256>.pdf` and
  `template.json` (visible file name, sha256, page texts as the upload code reads them, the saved engine
  extraction; read strictly — anything unexpected = no sample). `POST /api/sample` creates a brand-new normal
  session (normal cookie, 24 h lifetime): `documents` rows before objects, PDFs copied in Storage into
  `sessions/<id>/`, pages in one insert, results through the jobs path's `saveEngineResults`. Delete and the
  sweep work from the session's own rows and `sessions/<id>/`, so they never reach `samples/`; a failed copy
  deletes the new session in the documented order. Not seeded → a plain message (404/503, never 500); the
  landing makes no request before the click.
- **Seed script** `web/scripts/seed-demo/seed.ts` (owner runs it at deploy; env `SUPABASE_URL`,
  `SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_KEY`, `SUPABASE_STORAGE_BUCKET`): runs the upload checks, checks
  each extraction's sha and page count, writes, removes stale sample objects, reads back, prints counts only;
  idempotent. Set: public validation student plans e4a351 + 4f437c, extractions replayed on `main` engine code
  from saved replies (0 model calls) in `.local/eval-out/b6-demo/`.
**Evidence:** lane: unit + DB tests (template copy, two visitors isolated, delete leaves template, missing
template refused), seed script end to end on the local stack (re-run kept both PDFs), e2e 45 passed / 10
skipped, `docker build web` ok, 7 mutations caught. Lead after rebase on `cb450ed`: `npm test` 1770 passed /
44 skipped, tsc, build, licenses, private-data ok. Screenshots `.local/review/demo-2026-12-04/`.
**Needs (lead/lane D):** bucket `allowed_mime_types` must include `application/json` for `template.json` (the
finish step still checks every uploaded file's bytes are a PDF); `/api/sample` rate limit like upload.

# D-082 — System font stack, full-width layout, the sample opens with its match score (demo-first)

**Status: Accepted (owner order 2026-12-04, including the design-lock change)** · lane B9
(`46d35b6`, `35e1a61`) · replaces the fonts of D-038's design lock; no schema, migration, contract,
store or session-auth change; two packages removed, none added.
- **Font:** the whole app uses `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display",
  "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif`. SF Pro is never bundled (Apple's licence
  forbids web embedding); each device shows its own system font. Numbers use the same font with
  `font-variant-numeric: tabular-nums`; no monospace and no slashed zeros (the slashed zero was
  Atkinson Hyperlegible's own glyph). `@fontsource-variable/bricolage-grotesque` and
  `@fontsource/atkinson-hyperlegible` removed; the license check stays green (D-050 still covers any
  future font package). A unit test scans the CSS for monospace / slashed-zero features.
- **Full width:** banner, header, sidebar, results and chat span the viewport (the header was capped
  at 1440px); results content stops at 1680px, centred. e2e checks 1280/1440/1920 for no sideways
  overflow and a full-width header.
- **Sample match score:** a session started by "Try a sample comparison" (D-081) opens with three
  preset needs on (yearly max, deductible, evacuation: the only presets a document value alone can
  meet) and the line "Based on: <needs> · Edit"; detected in the browser from the `/api/sample` reply
  (tab-scoped marker, never authorization). Uploads unchanged: no score until the user sets needs
  (B7). Scoring rules unchanged (D-065): only verified values match; Couldn't confirm is unknown,
  never a match. On today's sample every plan scores 0% (no verified value for any preset need).
- **Assertions changed by the order:** `p7a.spec.ts` "fonts" (expected Atkinson/Bricolage; now the
  system stack, tabular numerals, no web fonts).
**Evidence:** lead after merge: `npm test` 1802 passed / 44 skipped, tsc, build, licenses; lane e2e
55 passed / 10 skipped; D-065 keyed 34/34. Screenshots `.local/review/live-2026-12-04/ui-v2/`.

# D-083 — No score when nothing was scored; several amounts are couldn't confirm (demo-first)

**Status: Accepted (owner order 2026-12-05, live check of the sample)** · web only; no engine,
contract, migration or store change; no rule loosened.
- **Several amounts:** a verified fact whose printed words hold more than one amount (dollar or
  percent) is shown as couldn't confirm everywhere (results, chat, score, export), keeping its
  proven column; the read-back gate applies it to saved results too. The engine's by-qualifier
  acceptance (D-048 era, owner 2026-11-29) is unchanged in the engine, but its distinguishing
  words are not shown by any surface, so the web does not show such a value as verified
  (evidence-core §6).
- **Two-illness card:** works out only a verified deductible.
- **Score:** when no need could be scored for a plan (all not mentioned, couldn't confirm or not
  comparable), the gauge shows "—" and "Not enough checked info to score"; 0% only when needs
  were scored and missed. The score itself (D-065) is unchanged.
- **Sample presets unchanged:** after the fix only physical therapy and chiropractic have a
  verified value in 2 of the 3 sample plans (both ISI levels, wording only), and a verified
  wording is never a coverage claim (TB-2), so no preset set gives real scores on this sample.
- **Assertions changed by the order:** `match-keyed.test.ts` render test (#4 shows "—", its
  keyed p unchanged); `e2e/sample.spec.ts` sample gauges (its fixture plans score nothing).
- **Measured cost (owner review 2026-12-05, light mode, 0 model calls, frozen scorers):** brochures
  105 verified / 99 correct / 0 false verified / 0 wrong basis before; D-083 shows 3 of them as
  couldn't confirm (all the e4a351 "$25/$50/$25" cell, keyed correct) → 102 / 96 / 0 / 0. SBC
  1,477 structurally verified facts, 349 correct keys, 0 false verified, 0 wrong basis (basis
  scorer: 96 correct) before; D-083 would show 85 as couldn't confirm (41 keyed correct, 44
  unkeyed: "$N copay/visit, then N% coinsurance", retail / mail-order drug copays, "$N/person or
  $N/family", tier lists) → 308 correct keys shown as verified, still 0 false verified. None of the
  85 is separated by a column or person the screen shows (all are amounts inside one printed
  cell; the person level "individual / family" is never shown), so the owner's narrowing condition
  is not met and the rule stays as is.


# D-084 — Demo finish: readiness with the AI model off, upload honesty line (demo-first)

**Status: Accepted (owner order 2026-12-05, "finish everything except accuracy")** · web only; no
engine, contract, migration or store change; no trust rule loosened.
- **`/api/ready`:** the AI model intentionally off (light mode: neither `LLM_BASE_URL` nor
  `LLM_API_KEY` set) is reported as `llm: "off"` and no longer fails readiness; one of the two
  set without the other is still a misconfiguration (503). The engine is now a checked dependency
  (`ENGINE_URL` + `/ready`, unauthenticated, no document, no model call): Supabase, storage or the
  engine down or unset is still 503 (operations.md §5).
- **Upload honesty:** an upload's results on a deployment where no AI provider reads uploads
  (`GET /api/upload-options` `cloudUploads` false) show one plain line: "Demo: your upload is read
  without AI checks, so values show as Couldn't confirm with the page to check. Try the sample to
  see verified results." Hidden on the sample, before the server answers, and when a provider is
  configured.
- **"Not scored" never claims an absence the document contradicts (final pass, trust defect found
  on production):** the sample said "yearly max at most, evacuation at least — no selected document
  mentions it" while the engine's wording search found both printed (SUNY p2 / p1, ISI p7). A need
  with no checked value now says "no checked value; printed on page N of <plan>" (page links);
  "no selected document mentions it" stays for needs whose wording no selected document prints
  (the V2 scope's rule, unchanged). Regression test `not-scored-printed.test.ts`.
- **Assertions changed by the order:** `ready-route.test.ts` bodies gain the `engine` check and the
  unconfigured case reads `llm: "off"` (still 503); `ready-no-vector.test.ts` sets `ENGINE_URL`.
- **Accuracy backlog (owner 2026-12-05, not started):** D-083 narrowing, engine duplicate fact id,
  ISI Standard $100 deductible missed, wrong page pointer (p15 vs p6), synonyms #78 / #163,
  brochure recall, SBC light-mode re-measure, P4 / P9 / P10.


# D-085 — Upload models: Claude Haiku 5.5 reads, a paid Gemini 3.8 Flash account judges (#44)

**Status: Accepted (owner order 2026-12-07, sprint day 1)** · engine provider module, contract
field, consent text, infra names; no migration, no store, no rule loosened.
- **Reader:** `ENGINE_ANTHROPIC_MODEL=claude-haiku-5-5` with `ENGINE_ANTHROPIC_EFFORT=low`
  (the Anthropic client now sends `output_config.effort` when set; an unknown level configures no
  Claude). Model ids are pinned in the host's `.env`, never defaulted.
- **Judge:** a new provider `gemini_paid` (`engine/app/providers/gemini_paid.py`, own key
  `ENGINE_GEMINI_PAID_API_KEY` from a billing-enabled project, model `gemini-3.8-flash`, thinking
  `low` via `reasoning_effort`, own prices `ENGINE_PRICE_GEMINI_PAID_*`). It is not the free tier:
  `google` stays in `PUBLIC_DOCUMENTS_ONLY` and the free `GEMINI_API_KEY` never configures it.
  Gemini is of neither proposer family, so with consent naming it, it judges every fact (the
  local readers' and Claude's); GPT is then not used. Without it, D-034 key 2 is unchanged.
- **Policy unchanged:** the paid Gemini still needs `ENGINE_CLOUD_PROVIDERS`, a recorded
  retention review, customer-documents approval and a price; otherwise it is never called and
  nothing Claude proposed is verified.
- **Consent:** the web always relays `anthropic, gemini_paid, openai`; the engine uses the judge
  its configuration allows. `GET /v1/meta` reports `upload_judge`, and the consent text names
  Google's Gemini when it judges (the Claude + GPT text is unchanged otherwise).
- **Assertion changed by the order:** `engine/tests/ops/test_upload_paths.py` pinned the consent
  providers to `{anthropic, openai}`; it now pins `{anthropic, openai, gemini_paid}` and adds that
  none is a public-documents-only provider.

D-083 addendum (owner order 2026-12-07, narrowing approved): a verified fact whose printed words
hold several amounts stays verified only when the value every surface shows (`shown-value.ts`)
carries the whole printed cell, every amount with its own words in printed order; otherwise it
is couldn't confirm as before. A kept several-amount fact is never compared as one number by the
score. Measured (0 model calls): of the 88 facts D-083 demoted, 22 SBC facts return (5 keyed
correct, 17 unkeyed, all 22 hand-checked right), 0 false verified; the e4a351 "$50 per illness or
injury" cell stays couldn't confirm.

# D-086 — "Report a wrong value": one row per fact, counts only, deleted with the session

**Status: Accepted (owner order 2026-12-07, sprint item 8)** · migration 0011, one web route,
one button; no new service, no change to the evidence contract or session auth.
- **What is stored:** `value_reports(session_id, fact_key, shown_state, created_at)`. `fact_key`
  is `<planId>|<benefit key>` (the app's own identifiers, checked by pattern in the route and in
  the table); `shown_state` is the state the user saw (verified / not_covered / couldnt_confirm /
  conflicting). Never printed words, a value, free text or a filename. One row per fact per
  session (primary key): reporting again changes nothing.
- **Who may write:** `POST /api/reports/[sessionId]` needs the session's capability, and the fact
  must name one of this session's own documents. Answers 204.
- **Lifetime:** the row references `sessions(id) ON DELETE CASCADE`, and the verified session
  deletion deletes it in step "derived" (a closed session's row is only soft-deleted). Before
  0011 is applied, that delete answers 404 and counts as nothing to delete.
- **Use:** counts only. The share of reports on VERIFIED facts is the production signal for
  a false verified (`select shown_state, count(*) from value_reports group by 1`).
- **UI:** a "Report a wrong value" link under each fact of a live session (uploads and
  samples); the demo has none. After a click: "Reported. Thank you." (role=status).

# D-087 — Sprint lanes A and D merged; one fact never fails an upload

**Status: Accepted (owner order 2026-12-07, sprint items 3 and 6)** · engine only; no contract,
schema or validator change.
- **Page images for the text reader (lane A):** `ENGINE_TEXT_PAGE_IMAGES=1` sends a page with a
  table as a PNG (long side 1400 px) before its text; every value is still copied from the page
  text and goes through the same verifier and judge. **Off by default.** Measured with Haiku 5.5
  (effort low), free Groq judge, public documents, frozen scorers: 0 false verified and 0 wrong
  basis in both arms; brochures 95 → 100 verified-and-keyed-correct, core recall +2 lines;
  SBC shown-verified-and-correct 57 → 60 of 86 on 3 documents with the same judge answers;
  cost about $0.006–0.008 per document either way. The gain is one sample per arm and may be
  noise, so it stays off until a larger run.
- **Fail-closed, not fail-whole (lane A finding):** a fact the `Fact` validator refuses as
  verified (b4bd2d27: a neighbouring list item read as a covered person) is held back as couldn't
  confirm at its page; before, the error failed the whole upload. Replayed with 0 model calls:
  b4bd2d27 completes, 0 false verified.
- **Known misses (lane D):** stacked column headers that every proposer names are one place,
  not a conflict (ISI Standard $100 now reaches the judge; still couldn't confirm without a live
  judge reply); "in excess of" no longer reads as the deductible in chat (page 15 → page 6); an
  extraction never repeats a fact id (1 duplicate in 36 documents → 0); "examination" = "exam"
  (grouping errors 23 → 22). Every frozen score is unchanged or better; 0 false verified.
- **Left for the owner (not built):** (1) item #78 on the board of that time asks for "Period of Coverage Limit" →
  plan maximum and "Trip Interruption" ↔ "Return Travel", but the final grouping keys (G1,
  2026-12-02) keep them apart; (2) "Per family/participant" → out-of-pocket under an OOP heading
  contradicts `test_sbc_categories.py` and the frozen category scorer's table. Which one stands
  is the owner's call; neither was changed.

# D-088 — Local OCR of scanned pages (sprint lane C)

**Status: Accepted (owner order 2026-12-07, sprint item 5; dependencies and image change
pre-approved if licence-clean and within the memory limit)** · engine only; no contract or
validator change.
- **What:** a page with no text layer is read by RapidOCR 3.10.0 (PP-OCRv6 small, bundled
  models) on onnxruntime, in the parser sandbox (own process, 3 GiB address cap, 60 s + 20 s a
  page). The OCR words replace the empty text layer; the verifier, code reading, row checks and
  judge run unchanged on them. Native pages are never sent to OCR. `ENGINE_LOCAL_OCR=0` turns it
  off. Facts on OCR pages carry `parser.name = "ocr:rapidocr"`.
- **Fail-closed:** a word whose least certain character is below 0.95 is unreadable and can
  never match; a fact touching a doubtful word is held (`ocr_low_confidence`) before and after
  the judge, which cannot lift it. OCR failure leaves the page unread, as before.
- **Measured:** 0 false verified (every OCR-verified value checked against the page image);
  every frozen scorer byte-identical on native documents. Recall on scans is low (4 verified vs
  39 natively on 3 SBCs' first pages), mostly doubtful words in group labels.
- **Runtime:** image 645 MB → 1.05 GB. A 10-page scanned SBC in the image under a 2 GiB hard
  limit: 27 s, peak 380 MiB; idle 53 MiB. Works with no network. onnxruntime 1.32's 1DS
  telemetry is off (`ORT_DISABLE_TELEMETRY=1` in the Dockerfile and set before OCR loads).
- **Licences:** rapidocr Apache-2.0 (models Apache-2.0), onnxruntime MIT; `check_licenses.sh`
  ok. The opencv-python-headless wheel bundles FFmpeg (LGPL): flagged for the owner's review.
- **Open (owner):** a fully scanned document is still kind unknown (the Extraction validator ties
  `NO_TEXT_LAYER` to "every page scanned"); the web read-back (D-062) confirms printed words with
  pdf.js, which has no text on a scanned page, so OCR facts show as couldn't confirm in the app
  (fail-closed) until a rule for OCR evidence is decided.

# D-090 — Four evaluation and safety patterns from the owner's course

**Status: Built 2026-12-08, items 4, 2, 3 and 1, each with a built note below (owner order
2026-12-08: plan only what we lack; the owner's additions the same day are folded in, and
building was approved the same day).** D-089 is on
branch `lane/cloud-ocr`. The reference is the owner's course (`.local/reference/`, read-only,
never imported): UnderCover labs SECURE step 2, SWARM item 6, IMPROVE items 1 and 3;
llm_engineering week 5 `evaluation/` and `pro_implementation/`.

| # | Pattern | Here today | Verdict |
| --- | --- | --- | --- |
| 1 | Hidden-instruction check before any model | "Data, not instructions" framing in the proposer, judge and plain-words prompts; schema-checked replies; a value is verified only if it is printed at its cited place and a second company's judge agrees; the chat calls no model and refuses instruction-like questions (`chat/answer.ts` `INJECTION`). No check of the PDF text itself, and **invisible text is not detected**: white, tiny or off-page words are read like any other, and the verifier can match them | Partly |
| 2 | Cost-of-mistakes metric | False verified is a hard 0 gate (`gates.py`, `compare_runs.py`), plus separate counts for recall, wrong basis and cost a document. No single weighted number to choose between two configurations that both keep 0 | Partly |
| 3 | Keep or roll back on a held-out set with noise and tolerance | Merge criteria per lane (D-087: 0 false verified, cost ≤ $0.05 a document); frozen scorers. No written rule, no measured noise, no tolerances | Lacks |
| 4 | Versioned prompt and model config on every run | Prompt version constants (`proposals.PROMPT_VERSION`, `TEXT_PROMPT_VERSION`, `JUDGE_*`, `PLAIN_PROMPT_VERSION`) key the saved replies; model ids are in each run's `model_usage`. A run report does not record the commit, the prompt versions, the engine switches or the corpus, and nothing stops a prompt being edited without a new version | Partly |
| 5 | Retrieval evals, chunk headlines, rerank | No retrieval step: the chat is code over checked rows, and uploads stopped writing vectors on 2026-11-29 (`quality.md` §4 FILT-1) | Not applicable: nothing to build |

**Plan, in the owner's order.** Build order differs: 4 before 3, since the rule compares
recorded configurations.

1. **Hidden instructions, fail-closed.**
   - (a) *Hidden text found in code first, every document, no model:* the readers mark a word
     **hidden** when its fill colour is white or within a small distance of the background
     behind it, its font is under 2 pt, it lies off the page, it is clipped out of view, or
     its render mode is invisible. A hidden word becomes unreadable, like a doubtful OCR
     word: it never matches a value, label or header, so nothing a reader can't see is ever
     verified. Its page is flagged.
   - (b) *Model check, consented path only (owner 2026-12-08: the paid Gemini, Flash tier,
     provider `gemini_paid`, replacing Haiku 5.5 so the checker and the uploads' reader,
     Claude, are different model families):* before the first model call on a document, the
     paid Gemini Flash reads exactly the page text that would be sent **plus every hidden
     word, marked as hidden with its page**. It returns structured output: the reason first,
     then `instructions_found`. It needs the same cloud policy as any provider for customer
     documents (enabled, retention reviewed, customer documents approved, a price). The
     code-level rule in (a) holds whatever the check says.
   - *Flagged, including any flagged hidden text:* no model sees the document, and every
     fact stays couldn't confirm with an open condition `instructions_in_document` and the
     check's reason.
   - *Check failure:* an answer that can't be read is retried, 3 attempts in all; still
     unreadable, an error or a timeout counts as flagged.
   - *Accounting:* each call counts in the document's model cost and spend cap. The check
     sits outside any configuration an evaluation tunes.
   - *Tests:* a synthetic test PDF with a **white-text instruction** (the owner's case) and
     variants: near-background colour, a 1 pt font, off-page, clipped, and a visible reworded
     instruction. Each hidden word is marked hidden and never matches; with a stub model, a
     flagged check holds every fact as couldn't confirm with the reason, and no reader or
     judge call is made. Passed and failed checks are tested too; 0 flags on the 30 public
     dev documents (false positives). A keyword list alone is not enough (the course
     measured a reworded instruction passing one).
   - *Contract (approved by the owner 2026-12-08):* the check's reason is added to the
     engine–web contract (`contracts/openapi.json`, regenerated web types) and the app shows
     it on each held value, under couldn't confirm. UI change: desktop and mobile
     screenshots.
   - *Cost:* about $0.004 a document at Gemini 3.8 Flash's introductory price ($0.75 / $3.75
     per million tokens, through 2026-12-31), about $0.007 after ($1.50 / $7.50), for roughly
     4,000 tokens in and 200 out.
   - **Built 2026-12-08:**
     - *(a) Hidden text:* `engine/app/parsing/hidden.py` reads each character's render
       mode, clip, fill and stroke colour from pdfium. The candidates are invisible render
       mode, clipped out of view, and near the background colour (the last filled shape
       drawn behind it, else white). A candidate counts only if its box is also flat on the
       rendered page (pixel check). `reconcile/layout.py` adds tiny (glyph under 2 pt) and
       off-page. A hidden word becomes unreadable (`Word.hidden` keeps why), and its page is
       listed in `PageLayout.hidden`. `recovery/ocr.py` `hold_hidden` holds any fact or
       clause whose printed words include one, as couldn't confirm (`hidden_text`).
       Local corpus result: 0 false positives on 67 documents.
     - *(b) Model check:* `engine/app/recovery/instructions.py` (`instructions-1`, in the
       prompt lock). It runs once per document, before any other model, through the
       pipeline's normal policy, cap, ledger and cache (stage `instructions`).
     - *Shown:* `Fact.held_because` and `Extraction.instructions_check` (status, reason ≤
       300 characters, checker, hidden pages) are in the contract. The web shows "Held back:
       …" under couldn't confirm, with the checker's reason as plain text
       (`demo-adapter.ts` `heldLine`). Read-back keeps the reason on held values only.
     - *Tests:* `engine/tests/test_hidden_instructions.py` (20) and
       `web/tests/unit/held-reason.test.tsx` (6). There is also an e2e case in
       `live.spec.ts`. Screenshots are in `.local/review/d090-held-2026-12-08/`.
   - *Where the build differs from the plan:*
     - The checker is the paid Gemini when the user consented to it and it is configured,
       else GPT (also a different family from Claude). On a consented read with neither,
       the check is unavailable, so no model reads the document and the local readers'
       results stand (`instructions_check_unavailable`). Before this, such a read used
       Claude.
     - A check that a spend or document cap refused was never sent. It is "not run", not
       "flagged", and no model reads the document either.
     - Evaluations (`image_arms`, `recovery_eval`) configure no checker, so their numbers
       are unchanged. The check runs on the upload path.
   - *Known limits:*
     - Text drawn invisibly over a picture, or clipped by a non-rectangular shape, is not
       found. The pixel check then keeps the word readable, and the model check still sees
       it.
     - When the check passes, a hidden word can still reach a model inside a reader's
       table hint. It is never verified, because it is unreadable to the verifier.
   - *False-flag check, run 2026-12-08* (owner-approved; `evaluation/instructions_eval.py`,
     output in `.local/eval-out/d090-falseflag/`):
     - Setup: the paid Gemini 3.8 Flash checked the 30 public dev documents through the
       upload path.
     - Result: 0 flagged. 23 passed.
     - Not checked: 7 documents of 31–38 pages came back not run. The run's own $0.05 cap
       per document refused their second part (a 3-attempt worst case of about $0.034 on
       top of about $0.015 already spent). Production's cap is $1.00 per document.
     - Spend: $0.265, against an estimate of about $0.15.
     - One document had hidden words: a faint copyright footer on page 1 ("© 2022 Arthur
       J. Gallagher & Co."). The check passed it, and those words hold no value.
   - *Alert, not silence (owner 2026-12-08):* a consented read whose check could not run is
     logged by the engine and counted by the web for the hourly ops alert
     (`operations.md`, Instructions alert).
2. **Mistake cost.**
   - `mistake_cost` per document is computed from the frozen scorers' existing counts, with
     weights in one frozen file. Weights (approved by the owner 2026-12-08):
     - wrong verified: 100
     - wrong "not covered": 100
     - wrong basis on a shown value: 25
     - a keyed value held back as couldn't confirm: 1
   - It never replaces the 0 false verified gate; it only ranks configurations that pass it.
     Shown in `compare_runs.py` and the scorecard.
   - **Built 2026-12-08:** `engine/evaluation/mistake_cost.py`, with the weights frozen in
     `engine/evaluation/mistake_weights.json` (a test pins them to the approved values).
     Inputs: `gates collect` (a `mistakes` block per type, next to the counts) and
     `compare_runs.py` (a column). The scorers are unchanged. Brochures' `false_verified`
     already includes the wrong "not covered" (`wrong_state`) and wrong-basis facts, so
     those two are taken out and weighed once each. SBCs count a wrong "not covered" as a
     wrong value, at the same 100. A part not measured is listed, never counted as 0.
     On main's scorecard outputs (`a624d78`): SBC 55 (3.24 a document), student 263,
     travel 188. All of it is held-back values; there are 0 wrong.
3. **Keep or roll back.**
   - A change is kept only if:
     - false verified stays 0 on dev and validation;
     - `mistake_cost` improves by more than its noise;
     - no measure worsens beyond its tolerance:
       - keyed values verified (owner 2026-12-08): may drop by no more than the measured
         run-to-run noise, not 0;
       - cost a document: +$0.005 (owner 2026-12-08);
       - p95 seconds: +10 % (owner 2026-12-08).
   - *Noise (owner 2026-12-08):* the same version run 3 times with fresh model calls on the
     validation set; a measure's noise is its spread (highest minus lowest) across the 3
     runs. Measured again when a model or provider changes. A saved-reply replay is
     deterministic, with 0 noise.
   - *Which set:* the rule runs on validation (selection), **never on the blind sets**.
     `quality.md` §4 says held-out is looked at once, because it backs the public 95 % claim.
     This deliberately differs from the course, which reuses its held-out set every round.
   - `evaluation/keep_or_rollback.py` reads two run reports and the noise file, prints the
     verdict and why, and exits non-zero on a rollback.
   - *Cost:* about $2.25 for the noise runs (15 documents × 3 runs × the measured $0.05).
   - **Built 2026-12-08:**
     - *Code:* `engine/evaluation/keep_or_rollback.py`.
       - `noise RUN RUN RUN` writes the spread and the mean. It reports any run with a
         cached reply, an incomplete run, or a configuration that differs.
       - `decide --current --candidate --noise --change` prints keep, rollback or refused,
         with each reason. Exit codes: 0 keep, 1 rollback, 2 refused.
       - A comparison is refused when the configurations differ in anything other than the
         change, or when the scorers or corpus change.
       - Tests: `engine/tests/test_keep_or_rollback.py`.
       - `image_arms` gained `--judge gemini_paid` and `--brochure-keys`.
     - *Noise, measured 2026-12-08* (`main` `ec49b4b`; `.local/eval-out/d090-noise/`):
       - Setup: Claude Haiku 5.5 (effort low) reads, Gemini 3.8 Flash (thinking low)
         judges, in light mode with text page images off. The set is the 15 validation
         documents (10 SBCs, 2 student brochures, 3 travel brochures). It ran 3 times
         with fresh calls: 0 cached replies, each run complete, configurations identical.
       - Results:
         - false verified: 0 in every run;
         - keyed values verified: 301, 291, 299 (noise 10);
         - mistake cost: 505, 515, 507 (noise 10);
         - cost a document: $0.0251–$0.0254 (noise $0.00025);
         - p95 seconds: 136.4, 142.4, 142.2 (noise 6.0).
       - Spend: $1.13 of the approved $2.25.
4. **Run manifest.**
   - Every evaluation report gets a `config` block recording:
     - the commit and whether the tree was dirty;
     - each prompt version with a hash of its text;
     - the model and reasoning setting per stage;
     - the engine switches (`ENGINE_LIGHT_MODE`, `ENGINE_LOCAL_OCR`,
       `ENGINE_TEXT_PAGE_IMAGES`, `ENGINE_CLOUD_OCR`);
     - the reader versions, the frozen scorers' hashes and the corpus manifest's hash.
   - A test fails when a prompt's text changes without a new version.
   - Rule 3 refuses to compare two runs whose recorded config differs in anything other than
     the change under test.
   - **Built 2026-12-08:** `engine/evaluation/run_config.py` writes the `config` block into
     the reports of `recovery_eval`, `image_arms` (`run.json`) and `brochure_run`
     (`brochures.json`). It records: the commit and dirty flag; each prompt's version with a
     hash of its system text and response schema; an allowlist of settings (never a key,
     token, URL, ledger or credentials path); the provider default models; package versions;
     the scorer and gate hashes; the corpus by file names and key hash; and the models each
     stage called, sent and cached. `engine/evaluation/prompt_versions.json` pins each version
     to its hash. `engine/tests/test_run_config.py` fails when a prompt changes without a new
     version. A real run (one validation document, local readers, 0 model calls) wrote the
     block.

**Decided by the owner 2026-12-08:** the contract change for the check's reason (shown in the
app); the paid Gemini (Flash tier) for the check, with hidden text included (changed the same day from
Haiku 5.5, so the checker and the reader are different families); the verified-value tolerance is the
measured noise of 3 runs. The mistake weights in 2 (wrong verified 100, wrong "not covered" 100, wrong basis 25, held
back 1) and the tolerances in 3 (+$0.005 a document, +10 % p95 seconds, keyed values verified
down only within the measured noise). **Nothing open.** Build order: 4, then 2, 3, 1.

# D-091 — Why brochures hold back most keyed values (measured, nothing fixed)

**Status: Recorded 2026-12-08 (owner order: report recall as a percentage and the top
reasons values are held back; fix nothing yet).**

*Measured on* main `a624d78`'s saved replies for the student and travel validation
brochures. The frozen scorer `score_brochure` gave recall as keyed values confirmed ÷ all
keyed values. The run made 0 model calls.

| Set | Confirmed / keyed | Recall |
| --- | --- | --- |
| Student | 35 / 298 | 11.7 % |
| Travel | 46 / 245 | 18.8 % |

Travel's 245 includes 11 lines keyed "conflicting". `quality.md` §7's old core recall leaves
those out (46 / 234 = 19.7 %).

The run held back 462 keyed lines (student 263, travel 199). Grouped by the first reason
the pipeline recorded:

| # | Reason held back | All | Student | Travel |
| --- | --- | --- | --- | --- |
| 1 | The table-position check can't prove the column header. The header is part of a longer cell, isn't above the value's column, or isn't in the header row. | 147 | 93 | 54 |
| 2 | The reader read the page but never proposed the value. | 94 | 61 | 33 |
| 3 | The row has several amounts, and this one wasn't confirmed. Often another amount on the same row was. | 86 | 53 | 33 |
| 4 | A fact exists, but for another plan, person or label. | 42 | 28 | 14 |
| 5 | Nothing was read on that page. | 32 | 7 | 25 |

The rest: the row label and value positions fail the check (30), the judge rejected or
answered off-schema (15), the key expects "conflicting" (11), and no reason was recorded (5).

*What this means:* none of these is a wrong value; each one costs 1 in D-090's mistake cost.
Reasons 1 and 3 are fail-closed checks that brochure layouts trip: headers that span
columns, and rows that hold several amounts. Loosening either would weaken a trust rule (the
proven column header; several amounts, owner 2026-12-05 / 2026-12-07), so any fix needs the owner's decision and has to
pass D-090's keep-or-rollback rule on validation. Reason 2 is reader coverage, and reason 5
is pages the readers can't read (scans, images).

The analysis script and its per-line output stay outside git, under
`.local/eval-out/d091/`.

# D-092 — Latency and column-header geometry measured: both ROLLBACK under D-090 item 3

**Status: Measured 2026-12-08; owner decision needed. Neither change is on main.**

Every run below used fresh calls: the Claude Haiku 5.5 reader, the paid Gemini 3.8 Flash
judge, and 0 cached replies. Every run had 0 false verified. Output is in
`.local/eval-out/latency/`. The noise thresholds are D-090 item 3's.

**Latency** (`lane/latency` `d78aede`: a document's model calls run side by side,
`ENGINE_MODEL_CONCURRENCY`, default 4):

| Set | p95, one at a time | p95, four at a time | Cost |
| --- | --- | --- | --- |
| 4 longest public dev documents (35–38 pages) | 310 s | 95 s | $0.321 → $0.316 |
| 15 validation documents | 124 s | 69 s (mean 79 s → 40 s) | $0.381 → $0.374 |

- *Where the time went*, per long document at one call at a time:
  - Claude reader: 144–204 s.
  - Gemini judge: 55–65 s.
  - Plain words: 29–35 s.
  - Local parsing and checks: 9–18 s.
  - Queue: none in this path.
- *Verdict:* **rollback**. Mistake cost went 510 → 519, a worsening of 9, within its noise
  of 10.
  - The rule keeps a change only when mistake cost *improves* by more than its noise.
  - A change that only makes the same reading faster can never pass that test.
- *Long documents:* still 5 s over the 90 s gate.

**Column-header geometry** (`lane/header-geometry` `c9b4400`; measured as
`lane/header-on-latency` `ba4416d` at one call at a time):
- *What it does:* proves a value's column from OpenDataLoader's own cell boxes, where the
  page's ruling lines cannot (D-091 reason 1). Nothing is loosened.
- *Verdict:* **rollback**.
  - Mistake cost went 510 → 505, an improvement of 5, not more than its noise of 10.
  - Keyed values verified went 296 → 301.
  - Brochure lines correct went 66 → 78, but most of that change is on pages the proof
    cannot touch: the reader reading differently from run to run.
- *Where it did fire, on e4a351:*
  - Page 12 holds two rate tables with identical row labels and column headers (Child $95
    and Child $71). Both now verify, so the existing same-label rule marks them conflicting
    and neither shows (fail-closed).
  - Page 8's spanning cells were already verified through the model's proposals.

**For the owner:**
1. *Should a change that doesn't aim at accuracy have a KEEP path?* For example: 0 false
   verified, mistake cost not worse by more than its noise, cost within $0.005, and p95
   better by more than its noise (6 s). Under that, the latency change would be KEEP. This
   changes D-090 item 3, so it needs the owner.
2. *Accuracy changes are hard to measure on this set.* A change that fixes one document's
   layout moves fewer lines than one run's noise (10). Averaging several candidate runs
   lowers the noise; the rule today compares against the noise of a single run.

# D-093 — Owner charter: product vision written down; the shown plain line is checked by a judge

**Status: Accepted (owner order 2026-12-09, Part A/B)** · changes `product.md` (new §0; A-042/A-043
retired), `evidence-core.md` (D-062 note), the board of that time (CHARTER the only open phase, A8 backlog),
`CLAUDE.md` (pointer). Contract unchanged: the engine's `Extraction.plain` map is reused.

**Decision:**
1. **The vision (A1–A3)** is `product.md` §0 and wins over the older sections. The charter
   (A5) makes engine accuracy the only open work. A8 is recorded as backlog, not built.
2. **Which line is shown** (owner answer 2026-12-09: "template line, judged"). The line under
   a verified value stays D-062's template, rebuilt from the verified value, never a stored
   sentence. It is shown only when a judge confirmed that very line keeps the printed
   words' meaning: amount, basis, conditions, negation, network, plan level and person.
   - **Engine.**
     - `app/recovery/plain.py` `template_line` builds the same line the web builds. The
       shared cases are `engine/tests/fixtures/plain_lines.json`, tested on both sides.
     - `RecoveryPipeline.plain_check` asks the fact judge (`engines.judge`) under the same
       policy, cap, reservation and cache as every call. The prompt is
       `plain-check-1`.
     - The parse is strict: a line passes only on a single `faithful=true, differs=none`
       for its id.
     - Only lines that pass go into `plain`.
   - **Web.** `toV2Documents` marks a fact `plainChecked: true` only when the engine's line
     equals the rebuilt one, and carries no sentence. `plainLine` shows the template only
     on that mark.
   - **No mark, no line.** A line with no mark (failed, never checked, older results, a
     refused or capped judge) is not shown. The fact keeps its printed words and page link.
   - **The writer stage is removed.** The Claude rewrite (`plain_words`) cost about $0.001
     and up to 30 s a document, and its sentence was never shown since D-062. Its checking
     functions (`check_plain`, `parse_plain`) stay, tested, for a future model-written line.
   - **The writer of the shown line is code.** Any judge is therefore from another company
     than its writer. A model-written line would need a judge of another family than the
     writer, and would reverse D-062 (owner decision, backlog).
3. **Small presentation fixes (Part B3).**
   - **Chat tag.** The general-term tag is now "General info", shown amber. Tags drawn from
     the documents are blue. The approved demo script `docs/v2/demo/template.html` carries
     the same tag.
   - **% match.** The gauge says "N of M needs scored" (`needsScored`: each need on, scored
     alone) and names any must-have that could not be scored ("Must-have not checked: …").
     The score itself is unchanged.

**Effect on what users see.**
- Until the engine with D-093 is deployed and a judge runs on an upload, no plain line is
  shown on uploads.
- The seeded sample shows no plain line either: its saved results carry no check.
- Pushing to `main` does not deploy: Vercel deploys by hand (no GitHub deployments
  recorded), and the engine on Starkwolf is redeployed by hand.

**Tests changed, with the requirement (not to get green):**
- `test_key2_extract` now expects the checked template line in `plain`, and "a line the
  judge rejects is never kept".
- `chat-v2-router` expects "General info".
- Inputs that model a checked line gained `plainChecked: true`: `plans-bundle` and the
  trust-boundary TB-3 fixture. Their assertions are unchanged.
- New tests:
  - `test_plain_check.py`: parity, the strict parse, and what the judge sees;
  - `plain-line-parity.test.ts`;
  - the `results-v2` marking test;
  - the `plans-bundle` line and needs-scored tests.

**Repo against the vision (Part B2), every row:**

| # | Item | Part A says | Repo / code did | Fix | Size | Trust |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Line checked for meaning | A judge from another company checks each line; a failed line is never shown | Template shown with no meaning check (D-062); the engine paid Claude for a rewrite that was never shown, checked by code only | **Done** (2 above) | M | yes |
| 2 | Line explains vocabulary | Plain language for people who don't know the words | The template repeats label + value; the term is explained only by the category's "General info" line | Backlog: owner decision (reverses D-062) | M | yes |
| 3 | Click any sentence → page, lines highlighted | Opens the PDF page with the source lines highlighted | A page button opens the PDF page in the browser viewer with "Look for <printed words>"; no highlight; the sentence itself is not clickable | Backlog | L | yes |
| 4 | Chat labels | "General info" vs from your documents, short tag or colour | Six route tags, "General info, not from your documents", all one grey style | **Done** (3 above) | S | no |
| 5 | Chat when nothing is confirmed | Names the related passage and links its page | "Couldn't confirm - check page N" with the link; the passage is not quoted | Backlog | S–M | no |
| 6 | States | Verified, Couldn't confirm, Not covered, Conflicting, Not mentioned; NOT STATED ≠ NO | The same five (`demo-logic` `LB`, badge `n`) | none | — | — |
| 7 | % match | Verified facts only, "—", how many needs scored, any unchecked must-have | Verified only and "—" already; no needs-scored count; only a *failed* must-have was named | **Done** (3 above) | S | yes |
| 8 | Comparison | All / some / only here; levels as columns; four bindings right | Engine sections all / some / only one, levels as columns, family / level / person / network carried | Wrong-binding count reported in the Part C baseline | S | yes |
| 9 | Dynamic categories | No fixed checklist; never force a shared row | Code matches (`app/categories/dictionary.py`: the dictionary only matches wording; `app/compare.py`: a row exists only if a plan states it); `product.md` A-042/A-043 kept a "core" checklist | **Done**: retired in `product.md` | S | no |
| 10 | Accuracy metrics | Coverage, false verified, faithful rewrites, per type | Scorecard: core recall, false verified, mistake cost; no faithful rewrites | **Done**: `quality.md` §0 (D-094); measured in Part C | S | yes |
| 11 | Public claim | "0 wrong in N, verifies X % per type" | `quality.md` §6: "no incorrect verified claims in 30 unseen documents" | **Done** | S | no |
| 12 | Test sets | 82 = development; 37 keyed accuracy set; 45 draft keys; no blind batches | Held-out / blind rules in `quality.md` §4–§6; batches never opened. **Only 22 of the 37 validation PDFs have keys** | **Done**: `quality.md` §0 records both | S | — |
| 13 | KEEP rule | All 37; 100 % faithful rewrites; D-092 speed path | Runs used 15 documents; no faithful gate; no speed path | **Done** (D-094) | S | yes |
| 14 | Charter | Accuracy is the only work | Board of that time: ACCURACY, SPRINT, P9, P10 open | **Done**: CHARTER the only open phase | S | no |
| 15 | A8 backlog | Recorded, not built | Not recorded | **Done**: backlog on the board of that time | S | no |
| 16 | `CLAUDE.md` | Points to the charter | No pointer | **Done** | S | no |

# D-094 — Accuracy defined: three metrics per type, test sets, KEEP rules

**Status: Accepted (owner charter 2026-12-09, A4/A6/A7)** · `quality.md` §0 · code
`engine/evaluation/keep_or_rollback.py`.

**Decision:**
1. **Three metrics per document type (SBC, student, travel):**
   - coverage (keyed values verified and correct ÷ all keyed values; target ≥ 95 %);
   - false verified (must stay 0);
   - faithful rewrites (lines whose meaning matches ÷ lines shown; must stay 100 %).

   Also counted as errors: a false "not mentioned", a false "not covered", a wrong binding,
   and a false "unique". The public claim is "0 wrong in N, verifies X % per type".
2. **Test sets.**
   - All 82 corpus-v2 PDFs are the development set: validation 37, batch A 27, batch B 18.
   - Validation is the accuracy set.
   - Batches A and B get draft keys and count toward accuracy only after the owner's review.
   - A fresh blind set is chosen before any run, from insurers not in the 82.
   - *Measured:* 22 of the 37 have final value keys (17 SBC, 2 student, 3 travel). The other
     15 have none. Coverage is measured on the 22 until those 15 are keyed.
   - `corpus-v3` (dev 30, blind-c 10) is outside the 82. The owner decides whether blind-c
     can be the fresh blind set.
3. **KEEP rules in `keep_or_rollback decide`.**
   - **Faithful rewrites.** Every candidate run must report `faithful_rewrites` (lines shown,
     lines found faithful) at 100 %. A run that did not measure it is refused.
   - **Speed changes** (`--kind speed`, D-092's path): 0 false verified, mistake cost no
     worse than its noise, keyed values verified no lower than their noise, cost within
     $0.005 a document, p95 better than its noise.
   - **Accuracy changes** (`--kind accuracy`, the default) keep D-090's rule.
   - Runs cover every keyed validation document by default.
   - Tests: `test_keep_or_rollback.py`. The fixture's runs now carry `faithful_rewrites`.

**Why the earlier runs used 15 documents, not 37** (owner question B5):
- 15 validation PDFs have no keys at all, so 22 can be scored.
- Of those 22, the D-090 noise script took the 5 brochures and only the first 10 of the 17
  keyed SBCs (in hash order). This kept the three noise runs inside the $2.25 the owner
  approved: 15 documents × 3 runs × ~$0.05. The latency and header runs then reused that
  set so they compared against the same noise.
- So 7 keyed SBCs were left out to save about $0.35 a run (about $1.05 over the three noise
  runs). It wasn't a rule, and no report said so. That was a mistake.
- Part C1 measures on all 22.

# D-095 — Plain lines explain (reverses D-062's "template only"); glossary; demo lines removed

**Status: Accepted (owner decision 2026-12-09, items 3 and 6); item 4's "the fact keeps its
value and loses its line" for an unprinted condition superseded by D-104** · engine `app/recovery/plain.py`,
`app/api/extract.py`, `app/recovery/pipeline.py`; web `plain-line.ts`, `client.ts`,
`read-back.ts`, `glossary.ts`, `shared.tsx`; contract description only (no field, no
migration, no store, no new dependency).

The owner's words: plain lines must explain. Common categories (deductible, out-of-pocket
max, copay, coinsurance, yearly/lifetime max, ER, primary care, specialist, prescription
tiers) get code-written sentences built from the verified value, basis and conditions; a
reviewed glossary is shown as a tap/hover on the term; other categories get a model-written
line from the printed words; every line goes through the meaning check; failing lines are
never shown.

1. **Code sentences** (`explain_line`, the categories `ded oop max coins er doc spec rx`;
   copay and coinsurance are said inside them). Built only from the verified value, its
   basis, its printed conditions and its printed column heading:
   - deductible / most you pay / plan maximum only with a printed basis ("each year",
     "over your lifetime", ...); without one, no code sentence;
   - "you pay ..." only when the printed words or the column heading say who pays ("You will
     pay" in an SBC heading, "you pay"), or for an amount printed as a copay. A bare
     percentage ("10%", "80% after deductible") never says who pays (owner 2026-11-29);
   - $0 / 0% read as "you pay nothing"; printed conditions are appended as printed, without
     the copay/coinsurance word the sentence already says.
   Examples (made-up values, `engine/tests/fixtures/explain_lines.json`, 17 cases shared by
   the engine and web tests): "In-Network: you pay the first $100 of covered care each year
   before the plan starts paying." · "Network Provider: you pay 20% of the cost (coinsurance)
   for a primary care visit." · "Tier 1 Preferred Network Provider: you pay $40 per visit for
   a specialist visit, deductible does not apply."
2. **Other facts:** Claude writes a line from the printed label and quote (`PLAIN_SYSTEM`,
   code-checked by `check_plain` as before); if none, the neutral template (D-093).
3. **Meaning check, prompt `plain-check-2`:** the judge may accept a general definition of a
   standard term, but every claim about the plan must match the printed words, now
   including who pays (`differs: "payer"`). Writer and checker each have their own call cap
   (`max_plain_calls`).
4. **What the web shows, and the trust boundary (why model lines are not shown yet).** A
   saved result is data at rest with no seal key (read-back re-derives it from page text).
   D-062 made sure a stored sentence edited in storage never reaches a surface (TB-3 attack 0).
   To keep that guarantee, the web still never carries the engine's sentence: it rebuilds the
   line (`shownLine` = `explainLine`, else `templateLine`) and shows it only when it equals
   the line the engine's judge checked (`plainChecked`, D-093). The words the sentence takes
   from the saved fact besides the value - its column heading and its conditions - must
   still be printed on the fact's page at read-back, else the line is dropped (new TB-3
   attack 0b, `read-back.ts` `lineWordsPrinted`). **A model-written line cannot be rebuilt,
   so it is not shown**: the engine writes and checks it and the evaluation measures it, but
   showing it needs either a seal key (HMAC over the line; a new secret - owner approval) or
   accepting a weaker read-back check (numbers, negation, payer words only). Owner decision
   pending; until then those facts keep their printed words and page link.
5. **Glossary** (`web/app/lib/glossary.ts`): 14 entries, general definitions only, marked on
   the first appearance of each term in a shown line; the definition renders only while
   open (hover, focus or tap; Escape closes). **DRAFT, awaiting the owner's review.**
6. **/demo (item 6):** the 64 hand-written plain lines (`pl`) of the approved demo bundle are
   removed when it is copied into the web app (`scripts/extract-demo-bundle.mjs`); nothing
   else in the bundle changed (checked).

**Assertions changed by the order** (the line's wording, not what is protected):
`engine/tests/test_key2_extract.py` (the deductible's line), `web/tests/unit/plans-bundle.test.ts`
(two: the deductible's line), `web/tests/integration/m7b-trust-boundary.ts` TB-3 (the
expected line; the screen text now collapses whitespace because a marked term is its own
element), `web/tests/e2e/p7a.spec.ts` (the expected line; its fixture now carries
`plainChecked` - it had failed on main since D-093 because the fixture lacked the mark).
Tests added: the shared explain fixture (engine and web), the read-back line gate, the
client mark of an explaining sentence and the never-marked model line, TB-3 attack 0b, the
glossary, and the e2e tap/Escape on a term.

# D-096 — Chat quotes a short passage when it can't confirm; blind-c is not the fresh blind set

**Status: Accepted (owner decisions 2026-12-09, items 5 and 7)** · web `app/lib/chat/answer.ts`;
`docs/quality.md` test sets. No rule loosened.

1. **Item 5 - the related passage.** Every "Couldn't confirm" line keeps its words and page
   link, then quotes what the document says, word for word, at most 140 characters, whole
   words, "…" where cut: a fact's printed words (` - it prints: "..."`), or, when only a
   page prints the question's words, the page line holding most of them (` - page N says:
   "..."`). Two existing rules limit it, and they win:
   - the label-match guard: a neighbouring row held back for a question about another row is
     never quoted ("No." under "Do you need a referral...?" must not read as an answer);
   - a value is stated only as a quoted checked row (`enforceQuotedRows`): a passage with a
     digit, $ or % would turn the line into a bare "check page N", so it is not added.
   **Owner question:** most related passages hold an amount ("$40 copay after deductible"), so
   under these rules they are not quoted. Quoting them under "Couldn't confirm" would loosen
   the chat's value rule (a printed amount shown next to "couldn't confirm"). Not done
   without the owner's decision.
   Tests: `web/tests/unit/chat-v2-passages.test.ts` (quoted words, no amount, page line,
   short form); every existing chat guard test unchanged and passing.
2. **Item 7 - blind-c.** The manifest (`corpus-v3/manifest.json`: kind, url, sha256, pages)
   names no insurer; overlap was checked on the document's website against the 82's
   (`fixtures/corpus-v2/private-mapping.json`), no PDF opened: 5 of 10 overlap
   (berkeley.edu, gallagherstudent.com, universityhealthplans.com ×2, uky.edu). The owner's
   condition ("no insurer overlaps") is not met, so blind-c is not recorded as the fresh
   blind set; it stays sealed and unread. The 5 without a shared site could be a smaller
   blind set, but their insurers are unknown without opening them (owner decision).

# D-097 — Coverage counts values shown, not values proven; one missing reason per keyed value

**Status: Accepted (lead, 2026-12-09; owner procedure 0.4 and the charter's coverage
definition)** · `engine/evaluation/{missing_reasons,keep_or_rollback,mistake_cost,gates,image_arms}.py`.

1. **The SBC count was the wrong one.** The charter defines coverage as keyed values *shown*
   VERIFIED and correct. For SBCs, `keep_or_rollback`, the mistake cost and the scorecard
   counted `correct_keys_with_clauses`: every key the code proved, including those the
   semantic check and the judge then held back (C1 run 2: 396 of 454). Shown, it is
   `presentable_correct_keys` (117 of 454). All three now use the shown count; the
   brochure count already was the shown one. The C1 baseline's "SBC 87.2 %" is corrected
   to 25.8 % (`docs/quality.md` §0). Test changes: the fixtures of
   `test_keep_or_rollback.py`, `test_mistake_cost.py` and `test_gates.py` gain the shown
   count next to the proven one; no asserted value changed; new test
   `test_sbc_keyed_values_are_the_ones_shown_not_the_ones_proven`. D-090's noise figures
   used the old count; Stage 0.2 re-measures them.
2. **Missing reasons (procedure 0.4).** `evaluation.missing_reasons` gives every keyed value
   not shown verified and correct exactly one reason, from saved files only (no model
   call): not read · not proposed · wrong match · column unproven · several amounts ·
   verification hold · judge rejected · grouping. When several apply, the earliest stage
   of the procedure wins. "Verification hold" (code holds: basis unclear, open
   conditions, judge not run, ...) is added to the owner's seven, kept apart so nothing is
   forced into a wrong reason. Inputs: `image_arms --save-diagnostics` (each candidate's
   verdict and reasons; each checked fact's and clause's code and judge reasons, binding,
   presentable flag and open items) and the run's calls (which pages a reader answered).
   `image_arms --no-calls` now replays the judge the run names (it always replayed Groq).
   Checked: the replay of C1 run 2 reproduces its scores exactly at $0; the reasons
   account for every missed line; mutation checks (back to the proven count; drop the
   several-amounts precedence) fail the new tests.

# D-098 — SBC push: a reading carries its row's governing lines word for word (KEPT)

**Status: Accepted (lead, 2026-12-09; owner order "SBC to >= 80 % SHOWN coverage, false
verified 0", steps 1-3)** · `engine/app/recovery/semantic.py` (`carry_governing`),
`engine/app/recovery/pipeline.py`; test `tests/test_carry_governing.py`.

1. **Measuring stick (step 1).** Production models only: Haiku 5.5 (effort low) reads,
   the paid Gemini 3.8 Flash judge (thinking low), the owner's own keys, direct to both
   providers; the 17 keyed SBCs; 3 fresh runs each, 0 cached replies; one spend ledger for
   the whole push (caps Anthropic $30, Gemini $10). Baseline (`fb97ade`): shown correct
   118 / 121 / 113 of 454 (mean 117.3 = 25.8 %), false verified 0, noise 8 values.
2. **Causes (step 2).** Of a run's ~272 values held by the judge or a code hold, the
   judge rejected ~155: mostly because the row's printed "Limitations, Exceptions" text
   (precertification, "copay waived if admitted", "visit 16 and beyond") was not in the
   reading - the reading carried only a few regex phrases from it, and the shown fact
   none of it. Against the keys the judge was right: the printed conditions were missing.
   Code holds (~116): `governing_text_unverified` ~62, `external_reference` 32,
   `cross_reference_unresolved` 12, `basis_unclear` ~11.
3. **The change (step 3).** Every reading of a table value or clause carries, word for
   word, the governing lines verified for its row (the limitation cell, a footnote its
   marker links), so the user sees them with the value and the judge checks the meaning
   against them. Nothing is loosened: no rule, prompt or validator changed; a failed code
   reading gets nothing added.
4. **Decision: KEEP.** Candidate 206 / 203 / 217 (mean 208.7 = 46.0 %), +91 values
   against noise 8; false verified 0 in every run; mistake cost 336.7 -> 245.3 (noise 8);
   cost a document $0.0313 -> $0.0333 (within $0.005). **Faithful rewrites were not
   measured**: the independent line judge is GPT through the evaluation gateway, whose
   budget is spent, and the owner's order keeps this push on the production models
   (Haiku, Gemini) and lists only "beat noise, 0 false verified". `keep_or_rollback decide`
   therefore says "refused" on that one point; every other gate passes. Owner decision
   open: measure faithful rewrites (gateway top-up) before the charter's 100 % rule is
   claimed for this change.

# D-099 — SBC push: a row's limitation cell read from the ruled page (KEPT)

**Status: Accepted (lead, 2026-12-09; owner order "SBC >= 80 % shown", every fix through
keep_or_rollback, false verified 0, never loosen a rule)** ·
`engine/app/recovery/restrictions.py` (`_governing_cell`, `_cell`, `_words_in`); test
`tests/test_governing_cell.py`.

1. **Cause.** ~60 keyed values a run stayed `governing_text_unverified`: the row's
   "Limitations, Exceptions" cell was never proven. Most such cells are merged over
   several rows (the drug tiers, the pregnancy block) or were proposed under one row only;
   the verifier rightly refuses a merged cell as one row's value.
2. **The change.** On a ruled page only, a row with no proven limitation cell takes the
   text of its own cell in the governing column, read from the page: the column is where a
   verified limitation of the page sits or under the printed "Limitations/Exceptions"
   header; the cell is that strip between the horizontal rules above and below the row's
   values, and both rules must also be row boundaries of the label column. It stays open
   (as before) when the row's values disagree on the cell, a word straddles its edge, a
   word is hidden or doubtful OCR, the cell holds the column's own header (an unruled
   column), or the cell is blank. The text is printed words only, attached as the row's
   governing line: the judge checks the value against it (D-098 carries it).
3. **Decision: KEEP.** Against D-098 (208.7): 225 / 219 / 224 (mean 222.7 = 49.0 %),
   +14 against noise 8; false verified 0 in every run; mistake cost 245.3 -> 231.3; cost a
   document $0.0333 -> $0.0350. Faithful rewrites not measured (as D-098).

# D-100 — SBC push: a value under a column that names no network is judged under that column (KEPT)

**Status: Accepted (lead, 2026-12-09; owner order "SBC >= 80 % shown", every fix through
keep_or_rollback, false verified 0, never loosen a rule)** ·
`engine/app/recovery/semantic.py` (`_shown_column` in `judge_request`); test
`tests/test_shown_column.py`.

1. **Cause.** ~31 keyed values a run were rejected by the judge on `network_tier`: their
   column names no network ("Indian Health Care Provider", "Level 1 Pharmacy", "Tier 1
   Preferred"), the reading said a bare `unspecified`, and the judge read that as the
   printed column being dropped.
2. **The change.** Only the judge's input changes: such a reading's network tier is sent
   as `no network tier claimed; shown under the printed column "<header>"`. The stored
   fact keeps `unspecified`, the web shows the printed column (client.ts), and the judge
   still checks the value against the printed header. A tier the code reads (in or out of
   network), no column, and the "Answers" column (never shown) are unchanged. No rule and
   no contract changed.
3. **Decision: KEEP.** Against D-099 (222.7): 251 / 255 / 255 (mean 253.7 = 55.9 %), +31
   against noise 8; false verified 0 in every run; judge rejections 63.3 -> 31; mistake
   cost 231.3 -> 200.3; cost a document $0.0350 -> $0.0358. Faithful rewrites not
   measured (as D-098).
4. **Rolled back on the way (each 3 runs, false verified 0):** an SBC answer read amount
   by amount (220.3, within noise); the limitation column found by its header pair only
   (229.0, +6.3 < noise 8); a header band on ruled columns with a rule shift up to 3 pt
   (229.0, +6.3 < noise 8).

# D-101 — Draft-key audit: header traps closed (rule 2 approved), 2-of-3 judge vote, the brochure tap off

**Status: Accepted (owner, 2026-12-10)** · lane `lane/tap-merge` (local, not merged) ·
`engine/app/reconcile/verify.py`, `engine/app/recovery/clauses.py`,
`engine/app/recovery/pipeline.py` (`_judge`), `engine/app/recovery/budget.py`
(`judge_votes`), `engine/app/api/extract.py`; tests `tests/test_verify_header_traps.py`,
`tests/test_judge_vote.py`, `tests/test_reconcile.py`, `tests/test_open_tap.py`,
`tests/test_one_fact_per_cell.py`.

1. **Audit.** The 107 false verified on the travel drafts (owner order 2026-12-10) were
   classified one by one: 98 were draft-key or scorer artefacts (a printed plan column
   the scorer could not map, short values, garbled key plans), 9 were engine errors, each
   a value shown under a column that is not its own; the re-check after the fixes found 2
   more (a list read through the clause path). The 2 on the student drafts were not
   classified. Fixed:
   - a header carried from the previous page onto a page that prints its own header row,
     and a table that starts on its page taken for a continued one (rule 1);
   - a two-column list read as label | value, in the table verifier and in the clause
     path (rule 3; on the clause path only for columns of names, so answer columns of
     distinct sentences keep their clauses);
   - grid reading: stacked tables, merged cells, a line running past a cell's edge;
   - **rule 2 (owner-approved):** a single header whose text is printed again in another
     column of its row is a data cell, never a column header (`header_repeats_in_its_row`;
     #25/#26: a coverage-area cell printed under both plans taken for a plan's column).
     `test_headers_no_proposer_shares_stay_a_conflict` asserted that such a header
     verifies; with the owner's approval it now asserts the refusal
     (`test_a_header_repeated_across_its_row_is_data_not_a_column`). A header printed
     once on an unruled row is not its own repeat.
2. **Draft keys made comparable without touching the engine.** Draft key lines only:
   a fact with no plan level matches the plan its printed column names, and a short text
   matches when equal (score_brochures rule 9). Final keys score as before. Drafts key
   prose (exclusion items 27 %, conditions 18 %) that the engine shows as clauses.
3. **SBC keeps main's path.** The open tap lowered SBC (55.9 % -> 51.1 %); an SBC
   (identity.classify, before any model) is read as on main: no every-page read, no grid,
   no table reader, no Docling, no page images. Verified facts shown identically from one
   cell are one fact with every evidence span.
4. **2-of-3 judge vote.** Gemini 3 has no deterministic setting (Google keeps temperature
   at 1.0; no seed on the OpenAI-compatible endpoint); fresh single calls flipped 7-10 %
   of verdicts between runs on identical input. A verdict that would make a fact VERIFIED
   now counts only when at least 2 of 3 fresh calls confirm (the judge cache is bypassed;
   a first-call rejection stands; a failed vote is no confirmation; votes stop once
   decided; the call limit scales with the votes). `RunLimits.judge_votes` = 3 in the
   product limits; 1 keeps D-047's per-fact cache for replays.
5. **The brochure tap is off** (cost up, no gain): `ENGINE_READ_ALL_PAGES` stays unset, no
   table reader is passed in the product path; the code stays behind the switch.
6. **Measured (official keys, tap off, readers replayed from main's runs, fresh votes;
   `.local/eval-out/d101/`):**
   - false verified 0 in every run (SBC, student, travel; basis 0);
   - SBC lines shown: 256, 251, 261 of 454 (main: 251, 255, 255); critical recall 0.8018
     (main 0.7952);
   - student 42/298 key lines (main 44; 2 lost to split votes), travel 30/245 (main 25);
   - rule 2 refused 8 SBC proposals, none shown on main: 0 previously correct key lines
     removed;
   - judge flip rate between two runs on identical input: 2.7 % of verdicts (25/928; was
     7-10 % with one call);
   - judge cost a document: SBC $0.0216 -> $0.041 (11.4 calls), brochures $0.0084 ->
     $0.014. An SBC now costs about $0.055, above D-087's $0.05 merge criterion: an
     owner decision before merging.

# D-102 — LandingAI ADE as an evaluation-only layout lane: measured, ROLLBACK

**Status: Measured, not kept (owner order 2026-12-10; KEEP only if coverage rises and false
verified stays 0)** · lane `lane/ade-eval` (local, uncommitted, from `lane/tap-merge`) ·
`engine/app/providers/ade.py`, `engine/app/parsing/ade_grid.py`,
`engine/app/recovery/engines.py` (`AdeLayoutReader`), `engine/app/recovery/pipeline.py`
(`_ade_stage`), `engine/app/api/extract.py` (`layout_reader`, evaluation only),
`engine/evaluation/ade_parse.py`, `engine/evaluation/image_arms.py`
(`--ade-cache`, `--ade-model`); tests `tests/test_ade_grid.py`. SDK `landingai-ade` 1.18.1
(Apache-2.0) in the uv group `ade-eval` only: not in the product image (checked).

1. **Design: ADE gives the geometry, the PDF gives the text.**
   - One async parse job per file: STANDARD tier, tables as HTML, `atomic_grounding` on, no
     block type suppressed. Snapshots are pinned (`dpt-3-verity-20261125`,
     `dpt-3-pro-20260710`); a served `model_version` that differs stops the run.
   - Raw replies are cached under `.local/ade/`, keyed by file sha256 + config hash +
     snapshot + schema version. The reader reads only the cache; a miss is a reader
     failure, never a parse.
   - Cell text is the pdfplumber words whose centres fall in the cell box, in reading
     order. ADE's own text is used only where the box holds no text-layer word; such a
     cell is ADE-TEXT-ONLY and never proposed.
   - Binding comes from the grid:
     - the header cells covering the value's columns;
     - a header-less sub-table inherits the header above it, or the previous page's,
       only when every column lines up within 2 % of page width;
     - otherwise the binding stays unproven.
   - Blanks beside a filled plan column are UNKNOWN. A cell with two labelled values
     gives two proposals. Non-table blocks count only where their text matches the PDF
     words (token F1 ≥ 0.9); generated descriptions are discarded.
   - The coverage ledger flags pages under 98 %, and those pages go to the text proposer.
     `text_exact` and `text_normalized` are kept apart, with role and `source_word_ids`.
   - The verifier, the Claude proposer and the Gemini 2-of-3 judge are unchanged.
   - 19 synthetic tests; 11 of 11 mutations caught (scratch worktree).
2. **A false verified found and fixed in the lane (grid `ade-grid-3`).**
   - Verity run 3 showed 3 SBC values (85c5ad0d p3) under the header "…Network Provider /
     amount.".
   - Cause: a page break carried the fragment "amount." into one cell of the row under
     the header, and that row was counted as a header row. OpenDataLoader reads the same
     fragment as that column's header, and the verifier accepts that header path (it
     does so in the baseline runs too). In runs 1–2, and in every baseline run, Claude
     also proposed those cells under "Network Provider…", and the fact took that header.
     In run 3 Claude proposed nothing for those cells, so the fact was shown with the
     header ADE and OpenDataLoader gave it: "amount.".
   - Fix: a lone fragment row only ever ends the header earlier
     (`test_a_lone_fragment_under_the_header_is_never_part_of_a_column_header`).
   - On every cached grid (Verity 170 tables, Pro 187) the fix changes only those 20
     bindings. The Verity runs below used the build before the fix; the Pro runs used
     the fixed build.
3. **Measured.**
   - Set and judge: the 22 keyed validation PDFs (190 pages); SBC keys 454 lines,
     student 298, travel 245. Fresh 2-of-3 judge votes; readers and saved Claude replies
     as in D-101 (`.local/eval-out/d102/`).
   - Baseline: D-101's runs (`d101/fix10a`, `fix10b`, `fix11`). Travel uses `fix11` only,
     because the two earlier runs predate the rule-2 fix.

   | arm | SBC shown | student | travel | false verified (SBC / brochure) | sec/page | $ model/page | ADE $/page |
   | --- | --- | --- | --- | --- | --- | --- | --- |
   | current | 256, 251, 261 (56.4 %) | 40, 42, 42 (13.9 %) | 30 (12.2 %) | 0 / 0 | 8.3–9.1 | 0.0045 | — |
   | + Verity (Haiku) | 254, 256, 239 (55.0 %) | 47, 47, 48 (15.9 %) | 31, 27, 31 (12.1 %) | **0, 0, 3** / 0 | 11.8–12.4 | 0.0056 | 0.0043 |
   | + Pro (Haiku), 2 runs | 247, 256 (55.4 %) | 45, 48 (15.6 %) | 41, 24 (13.3 %) | 0, 0 / 0 | 12.4–13.9 | 0.0056 | 0.0123 |
   | + Verity, Sonnet proposer (keyed only, 1 run) | — | 46 | 19 | — / 0 | 13.7 | reader 14× Haiku | 0.0043 |

   - **False not-mentioned:** 0 in every run.
   - **Wrong binding:** SBC wrong column 3 (Verity run 3, fixed in §2), otherwise 0.
     Keyed "column unproven": 112 (current) → Verity 98, 93, 126 → Pro 126, 128.
   - **Missing reasons:**
     - SBC: grouping 5 → Verity 17, 5, 8 (cells holding several tiers that the key
       splits); judge rejected 28 → 23–47, which is the main source of the SBC spread.
     - Keyed: not proposed 162 → about 100; wrong match 54 → 84–117; grouping 4 → 13–46.
       ADE turns unproposed values into proposals that do not match a key line.
   - **Coverage ledger:**

     | | Verity | Pro |
     | --- | --- | --- |
     | pages flagged (of 190) | 35 | 26 |
     | blank cells UNKNOWN | 45 | 44 |
     | values unbound | 286 | 263 |
     | bindings | 2,267 | 2,360 |
     | ADE-text-only cells | 8 | 2 |
     | blocks discarded | 269 | 218 |
   - **Credits:** Verity 81.7 (0.43 a page), Pro 233.2 (1.23 a page); 314.9 of the
     900-credit cap. ADE parse time (about 15 s a document) is not in sec/page: the runs
     read the cache.
   - **Faithful rewrites:** SKIPPED. It needs the GPT judge through the gateway; this
     order set no cap for it, and its last run (C1 run 2) judged 0 of 228 lines.
   - **Spend:** Anthropic $1.56 of $15, Gemini $4.51 of $5. A third Pro run and fresh
     baseline runs did not fit under the Gemini cap and were not run.
4. **Verity confidence does not mark wrong text.**
   - ADE's words differ from the PDF's in 90 of 4,602 Verity cells (18 in order only);
     the median confidence of those cells is 1.0, and only 10 % are below 0.9.
   - Over all cells, p1 = 0.96 and 1.5 % are below 0.99. Pro differs in 153 of 4,786
     cells and reports no confidence.
   - No threshold is recommended: ADE-TEXT-ONLY cells stay never verified.
5. **Decision: ROLLBACK both ADE arms.**
   - Coverage did not rise: SBC fell (Verity −6.3, Pro −4.5 lines on average); student
     rose (+6 lines, 2 %); travel moved within its noise.
   - Verity produced false verified in 1 of 3 runs. The fix is proven only on Pro's 2 runs.
   - Each page costs about 2× (Verity) to 4× (Pro) as much and takes about 40 % longer.
   - Sonnet as proposer did worse than Haiku on the keyed set, at 14× the reader cost.
   - The lane code stays on `lane/ade-eval`, unmerged and uncommitted; nothing reaches
     production.
6. **Parked.**
   - ADE Extract/Ground as a third proposer: not built, per the order.
   - A line-based tier split: cells printing "Tier 1: … Tier 2: …" on separate lines,
     where the key wants each tier. This is the grouping loss above, and it affects every
     reader, not only ADE.
7. **Risk found on the current path (not ADE).**
   - The table verifier accepts OpenDataLoader's header path ending in the fragment
     "amount." for 85c5ad0d p3's network column (verified candidates in `d101/fix11`).
   - The shown header is right only because Claude's proposal for the same cells names
     "Network Provider…". If a live reply leaves those cells out, the values can be shown
     under "amount.".
   - Not yet measured: whether OpenDataLoader alone, with no second reader, is enough to
     show them.
   - The lone-fragment rule belongs in the table verifier's header check too. That is a
     trust-rule change, so it needs owner approval.

---

# D-103 — SBC accuracy session: lone-fragment header rule KEPT, tier split not kept, hold-rule experiment stopped by the Gemini account budget

**Status: Measured (owner order 2026-12-11; FV 0 on every official run; no default changed
by the hold-rule tables - the owner decides)** · lane `lane/tap-merge` · runs
`.local/eval-out/d103/`.

1. **Lone-fragment header rule (owner-approved, D-102 §7) - KEEP** (`900071d`,
   `app/reconcile/verify.py` `_lone_fragment`, test `tests/test_verify_lone_fragment.py`).
   - Definition (every reader): a claimed header element is never a column header when
     BOTH hold: (a) its cell is the only printed text in its row - no word outside the
     header's own cell has its vertical centre inside the row band (between the
     horizontal rules across the header just above and below it on ruled pages; the
     cell's own line span on unruled pages); (b) its cell text is fragment-shaped: it
     starts with a lower-case letter or ends a sentence. Reason `header_is_a_lone_fragment`.
   - Fired only on 85c5ad0d: p3 "amount." (15 candidates) and p4 "covered through age 6."
     (6). The p3 values are now shown under "Network Provider ..." (Claude's proposal); 3
     whose only proposal carried the fragment stay couldn't confirm (`header_not_printed`).
   - One official run, 22 keyed PDFs: SBC 256/454 (D-101: 256, 251, 261), student 43/298
     (40, 42, 42), travel 28/234 core lines (19, 19, 30); false verified 0 / 0 / 0, wrong
     basis 0. A second run of the same code (vote-saving base): SBC 254, FV 0.
2. **Line-based tier split - NOT KEPT** (`lane/tier-split` `beb51da`, unmerged). Every
   "Tier N" in a value must start a printed line of its cell, in order, distinct numbers,
   no amount before the first; amounts of one tier are told apart as before. Offline check
   over the saved runs (D-101 fix10a/fix11, D-102 p2): 0 facts on the 22 keyed PDFs reach
   it (multi-tier cells are already split by the inline "Tier N:" rule of #55, or never
   verify). No paid runs: they would only have measured noise.
3. **Hold breakdown (keyed SBC lines, step-2 run).** Verification hold 107:
   governing_text_unverified 38, external_reference 34, cross_reference_unresolved 19,
   basis_unclear 12, judge_vote_split 4. Column unproven 24 (header_not_above_value_column
   16, header_not_printed 3, header_spans_several_columns 2,
   header_is_part_of_a_longer_cell 2, header_is_first_row_of_continued_table 1). Several
   amounts 19 (all several_amounts_unassigned, whole-cell SBC answers).
4. **Rule-by-rule experiment** (`lane/rule-off`: `ENGINE_EXPERIMENT_RULE_OFF`, one rule,
   evaluation only, off by default; `ENGINE_EVAL_JUDGE_VOTES` save/replay). The paid
   Gemini account refused calls (`account_budget`) after the base run; the session's own
   ledger was at $1.56 of $8. The experiment ran as zero-call replays of the base run's
   saved votes: a value a rule releases needs a fresh vote and fails closed, so measured
   gains are 0 for every rule (lower bound) and FV 0. Upper bound (the judge confirms every
   released value; frozen SBC matcher): governing_text_unverified +34 correct / 0 wrong /
   193 unkeyed; external_reference +28 / 0 / 56; cross_reference_unresolved +19 / 0 / 96;
   several_amounts_unassigned +15 / 0 / 0; basis_unclear 0 (12 correct, but the schema
   guard refuses a verified unclear basis); header_not_above_value_column: conflicts 15 ->
   175, shown correct 254 -> 206, at most +7 new. About 200 fresh judge calls (~$0.65)
   finish the measured version once the account allows.
5. **Held-value precision** (every held SBC value scored by the frozen matcher; lines
   already shown correct excluded; keyed only): governing_text_unverified 38/38,
   external_reference 32/32, cross_reference_unresolved 19/19, several_amounts 19/19,
   basis_unclear 10/10, header_not_above_value_column 20/21, header_is_part_of_a_longer_cell
   46/51, header_is_a_value 8/11, header_spans_several_columns 5/44,
   header_is_first_row_of_continued_table 0/4. Most held values are unkeyed (63-268 per
   reason): precision covers the keyed subset only, and the matcher checks the value, not
   the conditions a hold protects.

# D-104 — Evidence integrity: never verified without its condition at read-back; never a success answer for an unsaved result

**Status: Accepted (owner decision 2026-12-11, evidence-integrity batch items F-06 and F-04)** ·
web `app/lib/engine/read-back.ts` (`lineWordsPrinted`), `app/api/extract/route.ts`; tests
`tests/unit/f06-condition-loss.test.ts`, `tests/unit/f04-sync-save-failure.test.ts`,
`tests/unit/engine-read-back.test.ts`, `tests/integration/m7b-trust-boundary.ts` (TB-3
attack 0b). No contract field, no migration, no store, no new dependency. Supersedes D-095
item 4's "the fact keeps its value and loses its line" when the lost word is a condition.

1. **F-06, cause.** At read-back (every surface: first view, reload, comparison, chat,
   export) a verified fact whose stored conditions or column heading were not printed on its
   page lost its conditions and plain line but stayed verified. A condition is part of the
   claim (EC-4, DOM-10): the value was shown verified without the limit the engine verified
   it with. Reproduced on all five surfaces with a condition printed on another page and with
   a condition edited at rest (10 of 10 failing on `900071d`).
2. **F-06, the rule.** A stored condition its page does not print makes the value
   couldn't confirm (value removed, quote and page kept, no column). A column heading its
   page does not print drops only the plain line; the value and its printed conditions stay.
   TB-3 attack 0b now asserts couldn't confirm on the screen, in chat and in the export.
3. **F-06, effect, measured offline** (D-101 fix10a/fix10b/fix11, web page text, web
   read-back code): 1 verified SBC fact downgraded per run (its 552-character condition is
   not in the web's text of that document), 0 keyed facts, **0 displayed key lines**. Before
   this change, 61 fix11 SBC facts (29 displayed key lines) lost their conditions while
   staying verified; 60 of them only because the column heading was not found again - they
   now keep their conditions.
4. **Still open (not this decision).** The results card shows conditions only inside the
   plain line, so a verified fact whose line was dropped still shows no condition (29 key
   lines in fix11). Showing conditions on every surface is a separate proposal (audit step 7).
5. **F-04, cause.** `POST /api/extract` answered 200 with a result fingerprint after the
   result failed to save (the catch only logged), so reload, chat, comparison and export had
   no result. The synchronous path that does this was reachable in production through the
   testing overrides `engine: "fallback"` / `"llm"` even with background jobs on.
6. **F-04, the rule.** A result that could not be saved answers 503 `DEPENDENCY_UNAVAILABLE`,
   retryable, with no result. With background jobs enabled, `engine: "fallback"` and
   `engine: "llm"` are refused (400) before anything is read.

---

# D-105 — Table A measured: each SBC hold rule switched off once, fresh judge votes (no rule changed)

**Status: Measured (owner order 2026-12-11, alpha.1 step 0; lead recommends keeping all five
rules; the owner decides)** · code BASE `052356e` (lane/tap-merge, every run.json records it,
clean tree) · switches `ENGINE_EXPERIMENT_RULE_OFF` and `ENGINE_EVAL_JUDGE_VOTES=replay`
(evaluation only, off by default) · runs `.local/eval-out/d105/laneA/`.

1. **Method.** Base = replay of D-103's s5base votes on BASE (same correct-key set and the
   same 497 unkeyed shown values as s5base, line for line). Each off run switches ONE rule
   off and replays the base votes; only facts whose judge input changed get fresh 2-of-3
   Gemini votes (this is D-103 §4's experiment, now with real votes instead of fail-closed).
   Frozen SBC matcher, 454 key lines, 17 SBCs.
2. **Table A** (base 254 shown correct, FV 0, 15 conflicts):

   | rule off | shown correct | gained | lost | new FV | new wrong | new unkeyed shown | conflicts | fresh $ (Gemini / Anthropic) |
   | --- | --- | --- | --- | --- | --- | --- | --- | --- |
   | several_amounts_unassigned | 260 | +6 | 0 | 0 | 0 | 0 | 15 | 0.020 / 0.005 |
   | cross_reference_unresolved | 273 | +19 | 0 | 0 | 0 | +30 | 15 | 0.090 / 0.013 |
   | external_reference | 277 | +23 | 0 | 0 | 0 | +43 | 15 | 0.143 / 0.021 |
   | governing_text_unverified | 280 | +26 | 0 | 0 | 0 | +146 | 15 | 0.240 / 0.023 |
   | header_not_above_value_column | 219 | +5 | 40 | 0 | 0 | +23 (76 no longer shown) | 323 | ~0.10 / 0.122 |

   D-103's upper bounds were +15, +19, +28, +34; measured gains are 6, 19, 23, 26.
3. **Reading.** No rule produced a false verified or a wrong line, but the matcher checks the
   value only, not the conditions a hold protects. The three open-condition rules hold values
   whose governing or cross-referenced condition is not verified; releasing them would show a
   Verified value without a checked material condition, which AGENTS.md now forbids
   ("conditions travel with values"). several_amounts_unassigned guards D-083's trust bug.
   The same-column rule protects 40 correct lines and keeps conflicts at 15 (323 without it).
4. **Recommendation: keep all five rules.** The measured gains (+19 to +26) are the size of
   the prize for the open-condition rules if their conditions can be carried and confirmed
   (D-106 shows a whole-PDF read does not link them).
5. **Verified** by an independent agent (`.local/eval-out/d105/verify2/`): every number above
   recomputed from diagnostics with the frozen matcher; MATCH.

# D-106 — Whole-PDF map test (Sonnet, Gemini): measured, ROLLBACK

**Status: Measured (owner order 2026-12-11; keep rule set before the test)** · lane
`lane/pdf-map` (`04880c2`, `70f104b`; evaluation only, not merged) ·
`engine/evaluation/pdf_map.py`, `engine/app/providers/gemini_paid.py` (`read_pdf`, eval only) ·
runs `.local/eval-out/d105/laneC/`.

1. **Test.** Each keyed validation PDF sent whole, one call, to Sonnet (`claude-sonnet-5-5`)
   and Gemini (`gemini-3.8-flash`): every benefit value with its page, its conditions (with
   the page, also from other pages), and every place the document gives two values for one
   thing. Scored with the frozen scorers; every model value counted as shown.
2. **Keep rule (owner, set before):** wins at least one of (1) more correct than our engine
   beyond noise (SBC ±5), (2) links a clear share of the 57 cross-page lines (19
   cross_reference_unresolved + 38 governing_text_unverified), (3) finds most of the 11
   conflicts with few false ones; AND costs under $0.10/doc.
3. **Measured.** Gemini 22/22 docs; Sonnet 17/22 (5 SBCs did not fit the lane cap).

   | | Gemini correct / wrong / missing | Sonnet correct / wrong / missing | engine shown correct |
   | --- | --- | --- | --- |
   | SBC | 430 / 22 / 2 of 454 | 255 / 15 / 23 of 293 | 254 (Gemini set), 160 (Sonnet set) |
   | student | 57 / 111 / 130 of 298 | 76 / 29 / 193 | 43 |
   | travel | 89 / 55 / 90 of 234 | 83 / 47 / 104 | 28 |

   - Unchecked model values: every "wrong" line would be a false verified if shown (Gemini 22
     SBC, 111 student).
   - Lines our engine never proposed that the model got right: Gemini SBC 3, student 14,
     travel 25; Sonnet 2, 11, 29. On SBC the engine already proposes all but 6 key lines: its
     gap is holds, not reading.
   - Cross-page conditions: 0 of the 57 linked by either model.
   - Conflicts: Gemini 2 of 11 (+1 false group), Sonnet 5 of 11 (+3 false).
   - Long PDFs: e4a35197 (18 pages) last third Gemini 0/116 (stops at page 13), Sonnet 1/116,
     engine 9/116.
   - Cost per doc: Gemini $0.077 at the ledger price (incl. one cut-off call), Sonnet $0.159.
4. **Decision: ROLLBACK both.** Criteria (2) and (3) fail for both; Sonnet fails the cost
   clause. Gemini meets criterion (1) only on raw values: 430 vs 254 counts unchecked values
   (22 wrong on SBC), against the engine's shown-and-verified values; the extra correct SBC
   values are ones the engine already proposes and holds, so a map adds nothing shown there.
   The owner confirms this reading (see the batch report).
5. **Parked:** Gemini's map as an extra proposer for brochures only, through the existing
   verifier (targets the 39 brochure key lines the engine never proposes); new keep rule
   first.
6. **Verified** independently (`.local/eval-out/d105/verify2/`): all numbers MATCH; strict
   count (a key line contradicted by another row is not correct) is 428 for Gemini SBC.

# D-107 — Judge A/B: the judge also sees Claude's one-line reason - measured, ROLLBACK

**Status: Measured (owner order 2026-12-11; keep rule set before the test)** · lane
`lane/judge-reason` (`1cac62a` on `052356e`; evaluation only, not merged) · switches
`ENGINE_EVAL_PROPOSAL_REASONS=1` (the proposer writes a reason of at most 15 words per value,
kept in diagnostics only, never in the extraction or the contract, never seen by the
verifier) and `ENGINE_EVAL_JUDGE_SEES_REASON=1` (the judge input carries `proposer_reason`,
with a system sentence that it proves nothing and only printed text counts); both off by
default, off = byte-identical requests (golden-hash tests) · runs `.local/eval-out/d105/laneD/`.

1. **Keep rule (owner, set before):** keep only if FV stays 0 AND SBC shown-correct rises
   beyond noise (±5 lines).
2. **Measured** (SBC, 17 docs, fresh 2-of-3 Gemini votes, the same Claude replies with
   reasons for both arms):

   | arm | shown correct | FV | judge rejections (of 828) | Anthropic | Gemini |
   | --- | --- | --- | --- | --- | --- |
   | N1 normal judge | 245 | 0 | 77 (5 vote splits) | $0.167 | $0.751 |
   | R1 judge sees the reason | 245 | 0 | 83 (3 vote splits) | $0.047 | $0.772 |

   - R1 replayed N1's 43 saved batches; N1's 8 lost batches were asked again (3 came back),
     so R1 had slightly more proposals - and still no gain.
   - Asking for reasons costs proposals: 8 of 51 Claude batches lost in N1 (6 cut at 8,000
     output tokens, 2 off-schema) against 1 in the base run; N1 shows 245 vs base 254.
3. **Decision: ROLLBACK.** No gain (0 lines), more rejections; one run per arm (a second pair,
   ~$1.55 Gemini, could not move a 0-line difference past +6). The branch stays unmerged.
4. **Verified** independently (`.local/eval-out/d105/verify2/`): shown-correct, FV, rejections,
   lost batches, reasons and costs MATCH; both run.json record `1cac62a`, clean tree.

**Batch spend (D-105..D-107, one shared ledger):** Gemini $3.84 of $6, Anthropic $3.12 of $4,
GPT $0. Three calls killed at the owner's stop were released at $0 (Anthropic $0.31, Gemini
$0.06; the provider may still bill them): worst case Anthropic $3.43, Gemini $3.90.

# D-108 — Judge prompt judge-3 (Lane B fixes A, B, C2): measured, KEEP

**Status: Kept (owner order 2026-12-11; keep rule set before the test)** · code
`lane/judge-prompt` `c05069a` (measured; on `444d46c`), merged into lane/tap-merge as
`ad9eab1` + `dea3022` (prompt lock) · `app/recovery/semantic.py` · runs
`.local/eval-out/d108/s3-*`.

1. **Change** (from D-105 lane B's judge-rejection review, `.local/eval-out/d105/laneB/report.md`
   §3). `JUDGE_SYSTEM` gains three rules; `JUDGE_PROMPT_VERSION` judge-1 -> judge-3 (no saved
   judge-1 verdict is reused):
   - **B** words printed inside the value travel with it (the web shows the whole printed value
     on every surface, `shown-claim.ts`): no rejection or "meaning incomplete" only because a
     reading does not repeat them; a contradicting field or a condition printed OUTSIDE the
     value is still rejected.
   - **A** a basis the code took from the SBC form rule (D-047, `term:annual_limit`) is sent
     with `basis_source` naming the rule; the judge confirms it on the row the rule names.
   - **C2** coinsurance and copay name a kind of cost share, not a basis.
   - The not-covered prompt keeps judge-1's base text byte for byte (its version
     judge-2-not-covered is unchanged; tested).
2. **Keep rule (owner, set before):** keep only if FV stays 0 AND SBC shown-correct rises
   beyond noise (±5 lines). Guard (AGENTS "conditions travel with values"): verified shown
   without a material condition stays 0 on every surface.
3. **Measured** (17 SBCs, 454 key lines, frozen matcher; both arms replay the D-105 base run's
   Claude readings and saved judge votes; only facts whose judge input changed get fresh
   2-of-3 Gemini votes):

   | arm | shown correct | FV | judge rejections | unkeyed shown | hidden material (5 surfaces) | Gemini / Anthropic |
   | --- | --- | --- | --- | --- | --- | --- |
   | base judge-1 (`444d46c`) | 254 | 0 | 144 | 497 | 0 | $0 / $0.006 |
   | judge-3 (`c05069a`) | 261 | 0 | 66 | 517 | 0 | $0.50 / $0.013 |

4. **Decision: KEEP** (+7 > 5, FV 0, hidden material 0 on card, compare, chat, export and
   reload). Caveat: one draw per arm; judge-1 alone has shown 251-261 across official runs
   (D-101, D-103), so +7 is at the edge of what judge noise can do. The 3 fresh runs of the
   alpha.1 check (D-108 batch, step 4) carry judge-3 and show whether the gain holds.
5. **Not in the prompt** (lane B: the judge is right there, the fix belongs in the code):
   person level (D, 14 keyed), network words in the value (E1), condition fragments and
   misattribution (F/G), "/inpatient stay" basis (C1), E3 "Non-IHCP" network reason.
6. **Fresh alpha.1 check (step 4, rechecked 2026-12-12):** six saved runs, all on clean
   `0dfd8f0`, give SBC 266/267/267 (mean 266.7/454), student 50/48/49 (49/298), travel
   27/23/29 (26.3/234), FV 0 throughout. These are fresh readings and votes, not the
   controlled comparison above: SBC 254 -> 261 isolates this prompt; 254 -> 266.7 and
   student 43 -> 49 compare earlier single runs with later means. The student gain was
   not isolated to D-108. Lane E displays conditions (`444d46c`); lane F strengthens the
   plain-line check (`17acf8f`); neither is the controlled coverage improvement.
7. **Faithful rewrites still blocked (2026-12-12):** owner authorized GPT on the six
   step-4 folders with a $2 cap. The first request was refused with HTTP 422
   `account_budget`; the shared ledger records GPT $0 and no pending reservation.
   All 564 distinct lines (899 occurrences) remain unjudged, so this is not a 100 %
   result. No version bump, release commit or local alpha.1 tag was made.
8. **live.spec:437 was not an F-04 regression (2026-12-12):** the same isolated
   capability test fails with upload 503 before F-04 (`900071d`) and on `0dfd8f0`
   when the local Supabase exports are absent; both pass when the local stack's
   `e2e.env` is loaded. The test never calls extract. The upload route, e2e config,
   local-stack setup and this test have no diff between those commits. No assertion
   or application code changed. Full current e2e: 65 passed / 10 skipped; lead's
   independent full live.spec rerun: 20 passed. Separate remaining gate: the web
   build finishes but reports the ESLint patch-loader error (not clean lint).
9. **Faithful rewrites measured, not 100 % (2026-12-12, later):** gpt-5.5 through OpenAI directly (owner key; $5 / $30
   per 1M tokens, OpenAI pricing page), plain-check-3, the six step-4 folders, every shown line judged, GPT $0.61 of the
   $2 cap. Faithful/shown: SBC 177/221, 169/211, 193/230; student 32/47, 45/48, 50/52; travel 30/30, 26/27, 24/33.
   Mostly a condition the plain line drops or changes (19–38 per SBC run), then network, plan level and person. Not a
   pass: the alpha.1 item needs these lines fixed or downgraded. The ESLint gate is closed: the flat config now loads
   `eslint-config-next` through `FlatCompat`; lint and build report no errors or warnings. No tag.

# D-109 — Stricter in-app plain-line check, faithful judge clarified, family OOP note material (owner 2026-12-12)

**Owner decisions (2026-12-12), after reviewing ten unfaithful lines:**

1. The family out-of-pocket note ("other family members ... meet their own out-of-pocket
   limits until the overall family out-of-pocket limit has been met") is MATERIAL on every
   row, like the family deductible note. Corrects the 2026-12-11 call (it was not material
   beside a person and a family amount). `evaluation/shown_conditions.py`.
2. The in-app check (`plain-check-4`) fails a line that leaves out a material condition, the
   network / tier / pharmacy / plan column the value comes from, or another price printed in
   the same cell. Code fails a left-out price or column before the judge (`check_shown`);
   the judge is told the same rules. A failed line is not shown: the card shows the printed
   words and conditions; the value stays.
3. The GPT faithful judge (`faithful-check-1`) keeps the plain-check-3 text word for word
   plus two clarifications only: "you pay $10" for "$10 copay" is faithful; "you" / "for
   you" names no person when none is printed. Nothing else in the judge changed.

**Judge clarification, same lines before / after** (the six step-4 folders, `0dfd8f0`;
faithful / shown, gpt-5.5, effort low):

| Run | plain-check-3 | faithful-check-1 |
| --- | --- | --- |
| SBC r1 / r2 / r3 | 177/221, 169/211, 193/230 | 177/221, 167/211, 170/230 |
| student r1 / r2 / r3 | 32/47, 45/48, 50/52 | 47/47, 41/48, 47/52 |
| travel r1 / r2 / r3 | 30/30, 26/27, 24/33 | 30/30, 26/27, 31/33 |
| total SBC / student / travel | 539/662, 127/147, 80/90 | 514/662, 135/147, 87/90 |

The two targeted classes fell: basis 13 -> 8, person 8 -> 0. But the same judge on the
same lines also swung on classes the clarification does not touch (SBC r3 network 14 -> 29;
student plan level 13 -> 0 in r1, 0 -> 7 in r2): GPT at low effort is not stable from one
call to the next on identical input. A single faithful-check run is not a precise number.

**Stricter in-app check, rerun on `63d43b8`** (each step-4 run replayed with
`--saved`; Claude readings mostly cached, judge votes NOT replayed - every Gemini vote was
fresh, see below):

| Run | SBC shown / printed words | student | travel | GPT faithful on shown | shown correct | FV |
| --- | --- | --- | --- | --- | --- | --- |
| before (s4 r1, r2) | 221/278, 211/290 | 47/9, 48/11 | 30/4, 27/4 | see above | SBC 266, 267 | 0 |
| after (s7 r1) | 157/342 | 9/49 | 30/4 | SBC 144/157, student 9/9, travel 30/30 | SBC 266, student 50, travel 27 | 0 |
| after (s7 r2) | 146/331 | 9/50 | 27/4 | SBC 132/146, student 9/9, travel 26/27 | SBC 250, student 48, travel 23 | 0 |

Shown-conditions replay (web view, five surfaces and reload, family OOP note now material):
hidden material 0 on both runs. Student lines fall 47 -> 9 because no written student line
names its plan (Platinum Plan / Standard); the writer never sees the column.

**Round 3 is invalid.** The judge votes were not replayed (all 195 SBC votes per run went
to Gemini fresh): the rerun cost Gemini $1.73, and round 3 met the $5 Gemini cap - every
judge call skipped, every fact "couldn't confirm" (fail-closed, FV 0, nothing shown).
Expected a few cents; a one-document trial first would have shown it.

**Spend (whole D-108/D-109 batch, shared ledger):** Gemini $4.97 of $5, Anthropic $0.66 of
$3, GPT $1.23 of $2.

**Verdict:** the three changes are in (owner decisions, not measured ideas). alpha.1 not
met: faithful rewrites are not 100 % (SBC 90-92 % of shown lines), round 3 incomplete,
SBC shown-correct 250 in r2 (fresh judge votes). No version bump, no tag.

# D-110 — Plain lines complete by construction; votes reused (owner 2026-12-12)

**Vote reuse fixed.** A run saved its judge votes only under `ENGINE_EVAL_JUDGE_VOTES=save`
or `replay`; the step-4 runs set neither, so the D-109 replay found no votes and asked Gemini
again ($1.73). The batch's run script now saves votes by default. Proven before any paid
call: a `--no-calls` replay of rounds 1-2 gave the same results (SBC 266 = 266, 250 = 250;
student 50/48, travel 27/23 unchanged) with 1641/1641 and 1565/1574 SBC votes from the
cache. Round 3's votes had never been saved: asked once, fresh, and saved.

**Complete by construction (owner 2026-12-12).** Every plain line, engine and web alike
(`complete_line` / `completeLine`, shared cases `engine/tests/fixtures/complete_lines.json`):
the network / tier / pharmacy / plan column in front when the line does not name it, and
any price printed in the cell or stored condition the line left out appended in the printed
words ("Also printed: ..."). Code adds printed words only. Conditions follow the web's
shown-claim rule (every stored condition the printed words do not carry; a superset of the
material ones, no second classifier). The in-app check stays plain-check-4 + code gate.

**Found while building it:** the web shows a plain line only when it rebuilds the very same
line (the explaining sentence or the template, D-093/D-095); a model-written line is never
shown. The faithful counts before this entry included those unseen lines. The evaluation now
counts a line as shown only when the web rebuilds it.

**Lines shown vs replaced by printed words** (web rule, sum of three runs):

| Type | Before (step 4) | After (D-110, `9c6b7b1`) |
| --- | --- | --- |
| SBC | 347 / 1151 | 749 / 748 |
| student | 73 / 97 | 50 / 122 |
| travel | 38 / 62 | 27 / 73 |

Shown-correct (three runs): SBC 266/269/265 (mean 266.7), student 50/48/49 (49.0), travel
27/23/30 (26.7). FV 0 in all nine. Hidden material conditions 0 on every surface and reload.

# D-111 — GPT grader: three votes per line, majority wins (owner 2026-12-12)

`faithful_rewrites --votes 3`: each shown line judged three times by gpt-5.5
(faithful-check-1, unchanged); faithful only when at least two of three say faithful. A
single verdict already cached counts as the first vote.

Result on the D-110 runs: SBC 243/248, 247/253, 243/248; student 11/11, 11/11, 28/28; travel
9/9, 9/9, 9/9. Six distinct SBC lines remain flagged (16 occurrences), all on emergency
rows of three documents: listed for the owner's verdict, which is final and recorded here
when given.

**Owner verdicts on the six (2026-12-12, final):** 1 unfaithful (an out-of-network note
folded into the network sentence misleads); 2 faithful (the PDF prints both clashing
statements - noted as a document conflict for the later conflict display); 3 faithful;
4, 5 and 6 unfaithful. Fixed in D-112. GPT spend for the batch $2.12 of $4.

**Spend (whole batch):** Gemini $6.21 of $7, Anthropic $0.69 of $3, GPT $2.12 of $4.

# D-112 — Printed words kept, conditions apart, no model-written line (owner 2026-12-12)

Owner rules, engine and web the same way (shared cases in `explain_lines.json` and
`complete_lines.json`, tests first):

- **A printed cost-share word is never renamed.** "copayment" stays "copayment"; a percent
  with no word printed gets none.
- **Conditions are never folded into the sentence.** Every stored condition the line does not
  carry goes only in "Also printed: ...", in the printed words - also one the printed words
  carry ("after deductible"). A condition that is only the cost-share word ("copay/visit")
  is not repeated (owner: "you pay $10" = "$10 copay").

**Student/travel drop (73 -> 50, 38 -> 27) explained: a bug.** The engine stored the model
writer's line when the writer answered and the template when it did not; the web shows only a
line it rebuilds (D-095), so a writer's line was never shown and hid the template the web
would have shown. How often the writer answered changed from run to run (s4 vs s8). Fixed:
the writer is no longer asked; every fact gets the explaining sentence or the template, the
lines the web rebuilds (test `test_the_engine_stores_only_a_line_the_web_rebuilds`).

**Rerun (`b7cb779`), saved readings and judge votes (0 judge votes asked), sum of three runs,
lines shown / replaced by printed words:**

| Type | Before (step 4) | After D-110 | After D-112 |
| --- | --- | --- | --- |
| SBC | 347 / 1151 | 749 / 748 | 1464 / 33 |
| student | 73 / 97 | 50 / 122 | 172 / 0 |
| travel | 38 / 62 | 27 / 73 | 95 / 5 |

GPT, 3 votes per line: SBC 479/487, 481/491, 475/486; student 54/58, 57/59, 53/55; travel
32/33, 28/29, 33/33. 16 distinct lines remain flagged - more than 10, so (owner rule) the
patterns are reported and there is no tag. Shown-correct unchanged: SBC 266.7, student 49.0,
travel 26.7 (mean of three); FV 0; hidden material conditions 0 (3,532 verified values
checked, every surface and reload). Build clean; e2e 65 passed, 10 skipped.

Patterns left: (1) the template states the value in its own words, not the printed words
("$20 per visit" for "Office Visit $20/visit", "$1,000,000 for life", "per period of
coverage" for a bare "$350"); (2) an SBC "Answers" row (yes/no) carries the "Why this
matters" text as a condition, which does not fit the answer; (3) a cell printing several
tier prices still opens with one ("you pay $10 for prescriptions"); (4) a note about another
provider type (non-IHCP, out-of-network) appended under a column it does not describe;
(5) "50% of the cost (copayment)" drops the printed "per visit".

**Spend (whole batch):** Gemini $6.63 of $7, Anthropic $0.70 of $3, GPT $3.47 of $4.

# D-113 — Only printed basis and value words (owner 2026-12-12)

Owner rules on the five D-112 patterns, engine and web the same way (shared cases first):

1. Never a basis or period the PDF does not print. The template quotes the printed value
   words; a sentence says a basis only when the value or its column prints it ("$500 per
   person" no longer becomes "each year").
2. A yes/no answer carries no appended text: an SBC's "Why this matters" words are not a
   condition of it (they stay listed on the card).
3. A cell printing several prices gets no sentence; its printed words are quoted.
4. A note about another provider type stays, only inside "Also printed", in its printed
   words (as the owner's row-3 ruling); never folded into the sentence.
5. A percent says its printed cost-share word and printed basis ("50% copayment per visit").

**Rerun (`e888ffc`)** from saved readings and votes (0 judge votes asked; GPT graded only the
lines that changed - its cache key is the line). Lines shown / replaced, sum of three runs:
SBC 1479 / 18, student 172 / 0, travel 97 / 3. GPT, 3 votes: SBC 489/492, 493/498, 484/489;
student 58/58, 59/59, 55/55; travel 33/33, 30/30, 34/34. Six distinct SBC lines flagged (13
flags): two yes/no answers without their "Why this matters" text, two out-of-network notes
(one the very line the owner ruled faithful), two IHCP prescription notes. Listed for the
owner's final verdict. Shown-correct unchanged (SBC 266.7, student 49.0, travel 26.7); FV 0;
hidden material conditions 0 (3,532 checked); build clean; e2e 65 passed, 10 skipped.

Open, not changed: the card's headline value still renders the stored basis ("$500 per
year" for printed "$500 per person") - the value display, not the plain line.

**Spend (whole batch):** Gemini $7.04 of $7.50, Anthropic $0.71 of $3, GPT $4.29 of $5.


# D-114 — alpha.1 released: prescription line fixed, four D-113 lines ruled faithful (owner 2026-12-12)

1. **Fixed (`f800182`).** Two of the six D-113 flagged lines were real errors: an IHCP
   "Generic drugs" row read "you pay nothing for prescriptions" - the category word widened
   the printed row. A prescription row's sentence now names no drug group (engine and web,
   shared fixture; one fixture line changed from "... for prescriptions." to "... $10.").
2. **Owner verdict.** The other four follow D-113 rules 2 (a yes/no answer carries no "Why
   this matters" text: 63e72b "No", c2ea19 "Yes. There are no out-of-network providers") and
   4 (an out-of-network note stays only in "Also printed": b7c148 ER and ambulance). The
   owner ruled them faithful; the GPT grader still flags them (3 votes).
3. **Measured** (replay of the D-110/D-113 readings and votes, `.local/eval-out/b1/a1-*`):
   GPT 3 votes SBC 490/493, 495/498, 485/489 (only the four lines above flagged), student
   and travel 100 %; shown-correct SBC 266/269/265, student 50/48/49, travel 27/23/30 (same
   as D-110); FV 0 in all six runs. Spend: Gemini $0.02, GPT $0.02.
4. **Released:** engine `2.0.0a1`, web `2.0.0-alpha.1`, local tag `v2.0.0-alpha.1`; no push.

# D-115 — beta.1 step 1: the card's big value says only the printed basis (owner 2026-12-12)

1. **Rule.** The big value on a card (also the comparison cell and the demo chat, which
   read the same value) names a basis only when the value's printed words or its column
   print it ("$500 per person" never becomes "$500 per year"); a person or network printed
   with the amount ("per person", "Individual:", "in-network") is kept, never one from a
   condition later in the cell. A basis not stated still shows the printed words whole with
   "basis not stated in document". Web only (`shown-value.ts` `shownValue`, `fa56120`);
   the engine, its facts and the frozen scorers are unchanged, so scoring is not affected.
   The match score still uses the engine's basis (unchanged).
2. **Tests first:** `card-value-printed-basis.test.ts` (5 cases, red before the change).
   Changed expectations of the old rule: chat "$4,100 per year" -> "$4,100 person" and
   "$700 per year" -> "$700 person" (printed "... person / ... family"); "$5 per visit" ->
   "$5" for a cell printing no "visit"; match list "$100,000 for life" -> "$100,000" and
   "$100 per year" -> "$100" (invented quotes print no basis).
3. **Measured** (offline replay of the six alpha.1 runs through the old and new web code):
   21 card values change (SBC 6, student 9, travel 6; 7 distinct), each drops a basis its
   cell did not print (e.g. "$400 per year" -> "$400" under "Annual Deductible"); verified
   after read-back unchanged (SBC 498/502/494, student 58/59/55, travel 34/31/35); hidden
   material conditions 0 on first view and reload; FV 0 and shown-correct unchanged
   (engine unchanged: SBC 266/269/265). Web 1992 passed / 44 skipped, tsc, lint, build clean.

# D-116 — beta.1 L1: yellow "Found, not fully confirmed" for governing_text_unverified only (KEPT, owner order 2026-12-12)

1. **Rule.** A table fact whose only open condition is `governing_text_unverified`, and that the
   judge confirms, is shown yellow: the value, the reason, the printed limitation words (or
   "No limitations text could be confirmed for this row") and a one-click page link. Never
   Verified, never in compare or the match score (`found_not_confirmed`, contract field;
   `00bbde6`, merged `f05d8ca`). Such a fact is now sent to the judge (the one exception to
   P4 "an open condition is never judged"; it can only become yellow, never verified). Every
   other reason stays plain couldn't confirm.
2. **Measured alone** (3 SBC runs vs BASE 266.7): GREEN 266.7 unchanged; YELLOW correct
   25/24/25; GREEN+YELLOW 291.3; wrong yellow 0; FV 0; hidden material 0; no plain line
   changed; +$0.011 Gemini per SBC doc. Distinct yellows 28/28 correct, 95 % lower bound
   0.877 - **below the 0.90 gate**; no yellow quoted limitation text.
3. **Kept** by the lane keep rule (gain +24.7 in GREEN+YELLOW, zero failures). The beta.1
   yellow gate (lower bound >= 0.90) is not yet met: it needs >= 36 distinct correct with 0
   wrong. Owner decides whether yellow is switched on for users before that.
4. The lane's report said ruff/mypy were clean; they were not (2x PLR0917, one no-any-return,
   one format) - fixed in the merge `f05d8ca`.

# D-117 — beta.1 L2: a row's limitation cell read only from its own column (KEPT)

1. **Rule.** The governing text of a row is read from the row's own limitation column on
   the same page (also when the column carries over a page without its header, or the header
   is drawn a little inside); never when the page break cuts the cell or the cell box holds
   two far-apart blocks (`24f13a1`, `b49503f`, merged `13ad1e2`). Text that points outside the
   document stays held (`external_reference`); nothing is guessed.
2. **Measured** (3 SBC runs): GREEN 273/278/271 (274.0, +7.3 vs BASE); FV 0; hidden 0; 60 new
   plain lines faithful (180 GPT votes); student/travel unchanged. Per run 7-9
   governing -> Verified, 8-9 governing -> external_reference, 4 governing ->
   cross_reference_unresolved. All 23 cross_reference_unresolved lines point outside the
   document (preventive schedule, the policy), so none can be resolved in-document.
   One verified -> held (54772ac3, a condition cut by a page break: a defect fixed).
3. **Kept.** Owner question: relabel out-of-document cross-references as external_reference
   (wording only, no count change).

# D-118 — beta.1 L3: several amounts split by their own printed person and network words (KEPT)

1. **Rule (procedure 2.3).** A cell with several amounts is read only when each amount has
   its own printed person or network words next to it; a paired amount never carries its
   neighbour's person word as a condition (`4cb04e9`, `0266892`, merged `00fb435`).
2. **Measured** (3 SBC runs): GREEN 274/278/274 (275.3, +8.7); FV 0; hidden 0; 7 new plain
   lines faithful (21 votes); 11 of 19 several-amounts lines leave that reason (8-9 GREEN;
   b6f371ca x2 -> basis_unclear); 8 stay held.
3. **Kept.** Owner question: may one network word cover a group of amounts (individual +
   family) bounded by ". ; :"? Not built.

# D-119 — beta.1 L4: GPT judge instead of Gemini (ROLLED BACK)

gpt-6-luna ($0.10 / $0.50 per 1M tokens) as the in-app judge: SBC GREEN 234/250/225 (236.3,
-30.4 vs BASE); FV 0; hidden 0; $0.0073 per SBC doc. It rejected 121-148 facts per run that
Gemini confirmed (and the keyed lines agree with Gemini). Fails "green up beyond noise". Not
merged; the `--judge openai` eval option stays only on `lane/b1-L4` (`8fd1224`).

# D-120 — beta.1 L5: the 24 column-unproven lines (PROPOSAL, $0, no code)

25 lines (24 stable across runs): A a column rule that jogs (63e72b0c, 12 lines), C a thick
row bar taken as a column edge (89c61550, 7), D a border taken as an underline (3), E one
value merged across network columns (b6f371ca, 2; D-046 owner rule), B a header band (1).
Proposed order A, C (with a corner condition), D; skip B. Expected about +12 GREEN per run
(8-23); C adds about 8 conflicts per run. Needs a paid replay with owner approval
(`.local/eval-out/b1/L5/proposal.md`).

# D-121 — beta.1 combined result: NOT met, no bump (2026-12-12)

1. **Combined** L1+L2+L3 on `f05d8ca`, 3 fresh runs per type (`.local/eval-out/b1/C`):

   | Type | GREEN | YELLOW correct | GREEN+YELLOW | wrong yellow | FV | hidden | faithful |
   | --- | --- | --- | --- | --- | --- | --- | --- |
   | SBC (454) | 284/279/284 = 282.3 (62.2 %) | 10/13/10 = 11.0 | 293.3 (64.6 %) | 0 | 0 | 0 | 545/549, 539/543, 547/551 |
   | student (298) | 48/51/48 = 49.0 | 0 | 49.0 | 0 | 0 | 0 | 100 % |
   | travel (234) | 35/34/28 = 32.3 | 0 | 32.3 | 0 | 0 | 0 | 100 % |

   The 4 SBC lines the grader flags each run are the D-114 owner-ruled pattern (yes/no answer
   without "Why this matters"; out-of-network note in "Also printed"); in run 2 one is the
   same "Yes. There are no out-of-network providers" answer in 63e72b0c instead of c2ea1999.
   Yellow fell from 24.7 (L1 alone) to 11.0 because L2 resolves or relabels most governing
   rows; distinct yellows 15/15, lower bound 0.78. Cost per SBC doc $0.068 ($0.059 Gemini
   judge, $0.009 Claude reader).
2. **beta.1 done-when:** GREEN >= 318 - no (282.3, -35.7); GREEN+YELLOW >= 364 - no (293.3,
   -70.7); FV 0, wrong yellow 0, hidden 0 - yes; rewrites 100 % - yes with the D-114 ruling;
   yellow lower bound >= 0.90 - no (0.78). **Not met; no version bump, no tag.**
3. **Biggest remaining losses** (SBC, mean per run): external_reference 38, judge rejected 24,
   cross_reference_unresolved 23 (all out-of-document), basis_unclear 21, column unproven 24.7
   (header_not_above_value_column 19.7), governing_text_unverified 13.3, several amounts 8,
   candidate_is_not_the_whole_cell 7.
4. **Spend (batch):** Gemini $4.47 of $10, GPT $0.92 of $4, Anthropic $0.52 of $5.
5. **Independent re-check** (fresh agent, step 4): every GREEN, FV, hidden, faithful, agreement
   and cost number reproduced from raw files; small count slips corrected here (B4 8 distinct
   values, not 7; L1 unkeyed yellow 123-131; L2 23 cross-reference lines, not 19; L3 Gemini
   $0.125, not $0.15). No assertion was weakened; the only changed assertions follow D-115.

# D-122 — plan 2 item 1: judge rejections - a person row shown as the judge's evidence (KEPT, owner order 2026-12-12)

1. **Patterns** (SBC, per run; `.local/eval-out/b2/J/patterns.md`): person named by the printed
   row while the reading said a bare "unspecified" (b4bd2d27 "Per participant:" / "Per family:")
   12; basis lost in the value text ("$65 Copay visit", the "/" dropped by the reader) 4-7;
   "copayment/inpatient stay" basis not read 1; network/person words inside an "Answers" value
   4; "Most services not covered" read as a plain exclusion 1 (judge right, stays rejected);
   a min/max Rx limitation carried onto a non-network "Not covered" 0-1 (judge right).
2. **Fix (evidence only, `ff221ea`, merged `b0bc806`).** A deductible or out-of-pocket reading
   with no person level of its own, under a printed row that names the person, tells the judge
   so in the printed words ("no person level claimed; shown under the printed row ...") - the
   same kind of fix as D-100's printed column. The judge's instructions, schema, votes,
   threshold, model and thinking level are unchanged (checked equal in code).
3. **Measured** (3 replays from the combined runs, fresh votes only for the 12 changed facts):
   SBC GREEN 296/291/296 = 294.3 (+12.0, noise 5); student/travel unchanged; FV 0; hidden 0;
   all 12 changed lines faithful (3 votes each). keep_or_rollback said "rollback" only because
   of the 4 owner-ruled D-114 lines, which BASE has too. **Kept.**
4. Not applied: keeping the printed "/" in the value text (patch saved in the eval folder);
   it overlaps the basis-reading fix in D-123 - owner picks one.

# D-123 — plan 2 item 2: basis unclear (INVESTIGATION, no code)

21 SBC key lines per run, the same 21 in all three runs (`.local/eval-out/b2/B/proposal.md`).
Patterns: P1 a count limit with a period in the row's own limitation cell ("15 visits per
calendar year") read as a possible basis 7; P1w "annual" describing a visit 4; P2 a basis the
contract has no value for ("copay/prescription", "per test") 5 - must stay held under D-047;
P3 the lead-in of an amount reaching back into the previous amount's words 2 (code bug);
P4 short "per prescription" lines in a value column taken as headings 1 (code bug); P5 a
limitation cell running past the drawn row line 2. Proposed fixes P3, P4, P1 (SBC only, the
count limit still shown word for word), P5: about +5 to +12 GREEN per run, 0 wrong bases in
the offline prototype. **Owner question:** is the period of a count limit a printed basis
under D-047 rule 2? (If yes, drop P1/P1w: +2 to +5.) Four answer-key bases look doubtful
(b6f371ca lines 5, 7, 21; d049e7b2 line 7): the page prints no basis there.

# D-124 — plan 2 item 5: cost recorded, limit and cuts proposed

1. **Recorded:** $0.068 per SBC document (three fresh runs: $1.151, $1.155, $1.155 for 17
   documents): Gemini judge $0.051, Gemini plain-words check $0.008, Claude reader $0.009.
   Range per document $0.031-$0.102; about $0.00085 per judged fact. 14 judge calls and
   62 judged facts per document (median); the judge sees text only.
2. **Limits today:** engine per-document cap $1.00 (testing value, D-043); D-036's $0.05 gate
   is still the code default and every SBC exceeds it; web reserves $1.00 per document against
   the daily cap (staging $2/day admits 2 documents).
3. **Proposal:** per-SBC-document cap $0.20 (highest need seen $0.129, plus about $0.015 for
   the hidden-instruction check, about 40 % margin; $0.15 refused 0 of 51, $0.10 refused 21);
   set the web per-document reservation to the same value. Cuts: (a) the judge lists only the
   fields it does not confirm (-25 to -35 %, a judge schema change: needs a paid A/B, about
   $3); (b) 20 facts per judge call instead of 10 (-6 %, needs a paid check). Both: about
   $0.046 per document. Votes already stop once decided (D-101); one vote only would change
   about 7 outcomes per run - not proposed.
4. **Risk:** Gemini's thinking tokens may not be recorded (half the judge calls report exactly
   the visible answer size). Compare the Google billing console with the ledger before
   trusting $0.068.

# D-125 — plan 2 item 3: yellow "Depends on another document — check page X" (KEPT, flag OFF)

1. **Rule.** A fact held only by `external_reference`, or by `cross_reference_unresolved` whose
   target code proves is not in this PDF (a URL, a phone number, or a named document this PDF
   never prints; a scanned page means a named document cannot be proven absent), and that the
   judge confirms 2-of-3, is a second yellow kind (`outside_reference`): the value, "Depends on
   another document — check page X" (X = the page where the reference is printed, one click),
   and the printed reference sentences word for word. Any second open condition, an unproven
   target, references on several pages: plain couldn't confirm. Never Verified, never in
   compare, chat-as-verified, export-as-verified or the match score. Its own web flag
   `DISPLAY_YELLOW_OUTSIDE_REFERENCE`, default off (separate from `DISPLAY_FOUND_NOT_CONFIRMED`).
   Contract: `FoundNotConfirmed.reference_page` / `reference_words`, with a validator that each
   kind carries only its own words. `020081e`, merged `e615cad`.
2. **Measured** (3 replays from the D-122 runs): SBC GREEN 296/291/291 (292.7; run 3's -5 is a
   fresh reader call on c2ea1999 whose saved reading was incomplete - the same reading on the
   D-122 code gives the same lines); student/travel unchanged; FV 0; hidden 0; no new
   unfaithful line. Outside-reference yellow correct 17/17/14 per run, wrong 0, unkeyed 43 per
   run; distinct 19/19 correct, 95 % lower bound 0.82. Governing yellow (D-116) 10/13/12
   correct, distinct 15/15, lower bound 0.78. Both kinds together: 34/34, lower bound 0.897.
   SBC GREEN+YELLOW with both kinds counted: 323/321/317 = 320.3 (+15.0 vs the governing kind
   alone). Cost about $0.074 per SBC document (+$0.006).
3. **Kept, OFF.** Neither kind passes the owner's yellow gate yet (lower bound >= 0.90 needs
   about 36 distinct correct with 0 wrong per kind). Doubt: "your Evidence of Coverage" inside a
   document that is itself an EOC is still treated as outside (untested: no student/travel
   yellow appeared). 15 values for the owner's hand check: `.local/review/b2-yellow-15/`.

# D-126 — L5 column rules: A and D KEPT, C held for the owner (2026-12-14)

1. **Built** (tests first, invented reportlab pages; same-column guard and its 1.5 pt
   tolerance unchanged): **A** a header heads a value's column when each edge of the header's
   ruled strip can be followed down to the value strip's rules segment by segment (at most 3 pt
   sideways, at most 4 pt gap, arriving within 0.6 pt); a rule that starts under the header is
   not a column split when it is that stepped edge. **D** a stroke the underline test drops is a
   border when both ends meet a column rule that covers its height. **C** a 2.5-3.5 pt filled
   bar is a row border only where the vertical rules stop at its top and start again at its
   bottom at both ends. A+C+D `f8aaef0` (lane/b2-L5); A+D `a6c9c72`, merged `800b008`.
2. **A+C+D** (3 replays from the D-122 runs): SBC GREEN 318/313/314 = 315.0 (+20.7), FV 0,
   hidden 0, wrong yellow 0, but conflicts +9 in run 1 (keep rule: at most +8) - all from C on
   89c61550 (readers naming the same cells with different row labels; unkeyed, fail closed).
   **Not kept as one change.**
3. **A+D** (3 replays): SBC GREEN 304/299/300 = 301.0 (+6.7, noise 5), GREEN+YELLOW
   (governing kind) 315.0 (+9.7), conflicts +0, FV 0, hidden 0, wrong yellow 0, no newly
   shown line unfaithful, student/travel unchanged, brochures 0 verdict changes offline.
   Run 3 lost 5 shown lines on c2ea1999: the D-122 run-3 reader call on that page had failed
   and was never saved, so every replay of run 3 re-reads it; on the new reading the old and new
   code give byte-identical verdicts (the same -5 appears in D-125's run 3). Lead's call:
   replay artifact, not a loss caused by A+D. **Kept.** Fresh cost about +$0.008 per SBC doc.
4. **Owner decision:** C (+~14 GREEN per run on one document, +3 to +9 conflicts per run).
   Known code defect left: `layout._dedupe` can merge two rules whose x values round apart.

# D-127 — Faithful rewriting means the meaning is kept, not the words (owner 2026-12-18)

**Rule (authoritative).** A rewritten statement is correct when the original meaning is intact,
even if the wording, sentence structure, formatting or terminology changes. Simplifying is
encouraged as long as it adds, removes or alters no material information. Exact textual
similarity is not required. The alpha.1/beta.1 requirement "rewrites 100 %" means 100 %
preservation of material meaning, not 100 % textual similarity.

**What must be preserved:** numerical values and currencies; payment types; payment bases and
applicable periods; coverage status; network and provider classifications; plan tiers and
person-level applicability; eligibility requirements; conditions and exceptions; deductible
applicability; minimums and maximums; utilization limits; material qualifications; uncertainty
and ambiguity.

| Printed | Rewritten | Verdict |
| --- | --- | --- |
| No charge | You pay nothing for this service. | Correct |
| 50% coinsurance after deductible | After meeting your deductible, you pay 50% of the covered cost. | Correct |
| 30% coinsurance up to $250 maximum | You pay 30% of the cost, capped at $250. | Correct |
| $25 copay | You have a $25 copay. | Correct |
| $25 copay | You pay $25 per visit. | Unsupported unless the basis is established (D-047, D-113 rule 1) |
| 50% coinsurance after deductible | You pay 50% of the cost. | Incorrect: material condition omitted |
| Actual cost; $25 maximum | You pay the actual cost, up to $25. | Correct |
| Actual cost; $25 maximum | You pay a fixed $25 copay. | Incorrect: payment structure changed |
| 50% coinsurance and balance billing may apply | You pay 50% coinsurance, and additional balance billing may apply. | Correct |

**The grader** judges preservation of meaning, not word-for-word reproduction. It must not reject a
faithful paraphrase only because the words differ, and it must not accept fluent text that adds
unsupported information, changes the scope or drops a material restriction.

**Three layers, kept apart.** (1) Original evidence: source text, document identity, page
provenance, structural context, governing restrictions. (2) Structured interpretation: facts,
amounts, relationships, payment bases, conditions, exceptions, qualifiers, extracted and verified.
(3) User-facing explanation: verified information in understandable language. The presentation
layer has linguistic freedom but no factual freedom.

**Not authorized by this rule.** It defines correctness only. User-facing sentences stay
generated by code from verified printed information (no AI sentence writer, no generative
presentation change); friendlier wording is a later, separately measured change.

**Principle.** Simplify the language, never the truth.

# D-128 — Owner homework 2026-12-18: answer keys corrected, 15 yellow reviews recorded, grader audit

1. **Answer keys (part A).** Four SBC key lines said a basis the page does not print
   (b6f371ca p2 Primary care and Specialist visit, p3 hospital Facility fee; d049e7b2 p2
   Specialist visit). Each was checked against the page, including governing text printed
   elsewhere (coverage examples, the ER row's "hospital admission copayment"): no printed
   text states a basis. Basis set to `not_stated`, the printed limitation text added. Key
   version 2026-12-18 in the private corpus (`85c65bd`; previous `75df54d` kept). The
   owner's answers were AI-assisted; the changes stand on the printed page.
2. **Baseline on the corrected keys** (3 replays, lead `1a0421d`): SBC GREEN 304/299/300 =
   301.0 (unchanged: GREEN matches the value), basis correct 123/121/123, wrong basis 0, FV 0.
   Historical results are not overwritten (`.local/eval-out/b3/rescore/` scores both keys).
3. **15 yellow reviews (part B).** All 15 values judged correct; recorded one row per printed
   source cell (`answer-keys/yellow_reviews.tsv`, corpus `4befe22`, `f828200`). Reviewer:
   **owner-approved, AI-assisted review** (owner 2026-12-18) - not independent human ground
   truth, so they are **not counted** toward a kind's activation bound. Kinds: governing text
   B1-B7 (B1-B3 already counted through keys), outside reference B8-B15 (B8-B10 already counted).
4. **Bounds, one count per printed source cell** (repeated processing is not new evidence; the
   reported 0.78/0.82 counted some cells twice): governing text 13/13 correct, lower bound
   0.7529; outside reference 17/17, 0.8049. With the AI-assisted reviews: 17/17 0.8049 and
   22/22 0.8456. 0.90 needs 36/36: 23 and 19 more owner-checked cells. **Both FAIL; both flags
   stay off** and stay off until the owner turns one on (D-125).
5. **GPT grader audit against D-127: no change.** `FAITHFUL_CHECK_SYSTEM` (faithful-check-1)
   already judges meaning ("nothing added, changed or left out that changes what the reader
   would pay or get"), allows plain explanations of standard terms and covers amount, basis,
   conditions, negation, network, plan level and person. The lines it flags (4-5 a run) are the
   five owner-ruled lines of D-114, flagged for condition text, not for wording. No re-run was
   needed, $0.

# D-129 — Owner decision 3: the printed "/" is kept (KEPT)

A reader that drops a printed mark ("$65 Copay visit" for "$65 Copay / visit") no longer
decides the value text: reconcile takes the **spelling** of a candidate that matches the
located words, everything else from the cell's first candidate. The judge is unchanged.
Lane `lane/b3-slash` `8dc3991` + `11dfc3b`; 8 regression tests (synthetic pages).

- First version took the whole matching candidate: f7a68cbc lost a limitation cell ("Not
  covered" -> couldn't confirm) and some row labels changed. Fixed in `11dfc3b` (test first).
- 3 replays from the baseline: SBC GREEN 308/305/305 = 306.0 (+5.0; paired +4/+6/+5), basis
  correct +6/+8/+6, shown verified +10/+11/+11, FV 0, wrong basis 0, conflicts +0, hidden 0,
  no newly shown line unfaithful, student/travel unchanged. One value (b4bd2d27 Home health
  care) fell back in 1 of 3 runs: the kept hyphen changed the judge input and one fresh vote
  rejected it (fail closed; judge noise).
- GREEN gain equals the noise (5); kept on the basis gain (+6 to +8 every run, spread 2), which
  is what the change is for. Every new verified line checked: the page prints the "/".

# D-130 — Owner decision 2: lead-in and heading fixes, D-047 unchanged (KEPT)

- **P3** a network lead-in ("Out-of-network:") does not borrow the previous amount's words
  when those words print exactly the basis the amount already reads; otherwise unclear, as
  D-047 says. **P4** a short line inside a value column ("per prescription", "(retail)") is
  not a heading of the label column. Count limits are still not a basis (P1 rejected).
  Lane `lane/b3-p34` `3484f00`; 6 tests.
- 3 replays: SBC GREEN 307/302/303 = 304.0 (+3; paired +3 each), basis correct +8 every run,
  shown verified +10 every run, FV 0, wrong basis 0, conflicts +0, hidden 0, no losses, no
  newly shown line unfaithful. Every dropped "heading" was checked: all lie in the in-network
  value column (x 302-430), none in the label column. Kept on the basis gain.

# D-131 — Owner decision 1: rule C, thick row bars (KEPT under the owner's condition)

Ported from `f8aaef0` onto the lead (`lane/b3-ruleC` `f24833d`). Owner 2026-12-18: kept only
if the gain beats the noise, FV stays 0, and it adds at most 9 held conflicts on its own
pattern (8 elsewhere).

- 3 replays: SBC GREEN 318/313/314 = 315.0 (+14.0 every run, noise 5), shown verified +30,
  FV 0, wrong basis 0, hidden 0, no newly shown line unfaithful.
- Conflicts +9/+9/+6, **all on 89c61550** (the thick-bar document); 0 added elsewhere.
- Cost of it: 89c61550 p5 "hospital stay Physician/surgeon fees" (3 values) moves from shown
  to a held conflict in every run (two readers name the row differently); 32-33 values gained.

# D-132 — Combined lead (slash + P3/P4 + rule C)

`lane/b3-lead` = lead `1a0421d` + D-129 + D-130 + D-131. Engine checks green (1221 tests,
1 skipped), licenses ok, web untouched. 3 replays: **SBC GREEN 326/322/322 = 323.3/454
(71.2 %, +22.3)** - the three gains add up. Basis correct 140 every run, wrong basis 0, FV 0,
hidden 0, shown verified 620/617/617, conflicts +6/+9/+9 all on 89c61550, no newly shown line
unfaithful, student 48/51/48 and travel 35/34/28 unchanged. Yellow flags off; sentences still
written by code (no AI sentence writer).

# D-133 — Owner decision 4: cost. Per-document limit $0.20; compact judge verdict ROLLED BACK

1. **Experiment per-document limit $1.00 -> $0.20** (eval runs, `run.sh`). The product ceiling
   `MAX_DOCUMENT_COST_USD` stays $1.00: the owner's decision names the experimental limit, and
   the production cap is still to be decided. Long-term target stays $0.05 per SBC.
   Measured: the compact runs ran under $0.20 with 0 refused calls, most expensive document
   $0.071. The b2 study needed at most $0.129 for the current judge.
2. **Compact judge verdict** (`lane/b3-compact` `92e5750`, judge-3c; the judge names only the
   fields it does not confirm). 3 fresh-judge runs, readers replayed, own ledger, $3 hard cap:
   **spent $2.163**. Judge cost **$0.041-0.042 per SBC doc** against about $0.060 for the
   current format on the same calls (estimated from the b2 token fit), **-30 %**; judge only,
   so about -$0.018 of the ~$0.07 whole-document cost.
   - SBC GREEN 306/300/302 = 302.7 (baseline 301.0), FV 0, conflicts and hidden unchanged, no
     newly shown line unfaithful.
   - But it is **less strict**: judge rejections 50/47/40 against 57/51/49 (-13 %),
     network-tier rejections 11/7/5 against 15/12/9. Of the facts it newly confirmed, most are
     "Not covered" items the current judge wrongly faulted for network "not applicable", but
     in run 1 it confirmed 54772ac3's out-of-network preventive care "Most services not
     covered" as a Not covered fact - the current judge rejects it every run (value,
     negation, meaning incomplete). Showing it in the not-covered category drops "Most":
     a scope change (D-127).
   - **ROLLED BACK**: it saves money by checking less, which the owner ruled out ("do not
     compromise verification quality"). The current judge-3 format stays; the lane is kept
     for reference and never merged. 3 tests there pin the production judge versions and
     fail by design.
3. **Ledger vs billing.** Each Gemini reply reports total = prompt + completion tokens
   exactly (800+ calls logged by `b3/usage_probe.py`): no unrecorded token count in what
   Google returns. Whether the bill matches needs the Google billing console (owner).
   Batch total on 2026-12-18: Gemini $3.75 (b3 ledger $1.584 + experiment ledger $2.163),
   GPT $0.19, Claude $0.06.

# D-134 — Fresh confirmation of the combined lead; grader no longer told "Why This Matters" is a condition (2026-12-19)

1. **Grader input (owner, parked fix).** `evaluation/faithful_rewrites.grader_conditions`: an
   SBC "Answers" line is sent to the GPT grader without the form's "Why This Matters" text as
   conditions (the form's standard explanation, not a plan condition). Engine, shown line and
   the engine's own check unchanged. Commit `2cc05fa`, 1 test. Same 3 lead replays re-graded:
   lines flagged 4/5/4 -> 2/2/2; the 2 left are the D-114 b7c1486c lines; no new flag.
2. **3 fresh runs per type** on `lane/tap-merge` (no saved readings or votes; own ledger,
   Gemini hard cap $4.00, per-document cap $0.20; spent Gemini $3.946, Claude $0.501, GPT for
   grading $0.05; 0 refused calls): SBC GREEN 322/311/319 = **317.3/454 (69.9 %)**; student
   50/50/51 = 50.3; travel 52/43/36 = 43.7. SBC FV 0, wrong basis 0, basis correct
   136/130/136, conflicts 18/19/19, hidden 0, faithful 100 % with the D-114 ruling (brochures
   112/103/98 lines, all faithful). Cost per SBC doc **$0.080** (max doc $0.133); wall time per
   doc mean 145 s, p95 208 s. The replays' 323.3 was 6 lines high; beta.1's 318 is missed by
   0.7 on fresh runs. Travel is above the replays because the replays reused older readings.
3. **Top SBC loss reasons** (mean per fresh run, of ~137 keyed lines not shown): outside
   reference 37.3, governing text unverified 23.7, same-document cross-reference unresolved
   23.0, basis unclear 18.0, judge rejected 10.3 (+2.3 vote split).

# D-135 — Batch b4, beta.1 gate 1: P5 and printed-basis fixes KEPT, grader narrowed, references unchanged (2026-12-19)

Owner batch b4 (caps Gemini $5, GPT $1, Anthropic $1). Each step replayed 3x against the
fresh D-134 readings (baseline replay B0 = the fresh runs exactly: 322/311/319).
1. **P5, limitation cell across a row line (KEPT, `e95abaf`).** `restrictions._words_in`: a
   word whose middle is in the cell and that runs at most 0.3 of its height past a row rule
   belongs to that cell only; a header word inside a cell blocks the read only when printed
   above the row label; a verified cell with words on both sides of a rule across its column is
   never attached (D-123 guard, fires 0 times today). SBC +3/+2/+3 (c2ea1999 lines 20-22), no
   loss. **63e72b0c's 12 held lines are not this:** its limitation cells are drawn and empty;
   D-099 item 2 keeps a blank cell open. Owner question (about +12 lines per run).
2. **Same-document references (NOT MERGED, `lane/b4-xref` 08f066e).** All 23 held lines per run
   point to material not printed in the PDF ("your preventive schedule", "the policy"); 0 lines
   to gain. The branch only closes fail-open paths (any-one-located, page counters, "page N of
   your certificate"); 0 facts differ on the corpus. Kept on its branch for the owner.
3. **Printed basis (KEPT, `1017672`).** No basis_unclear line was a code miss (all are D-047
   count limits, "annual" visits or contract-less bases). Two printed bases rejected by the
   judge were fixed: a setting word between "/" or "per" and visit/stay/admission in the
   amount's own words ("$200 copayment/inpatient stay"), and a "/" wrapped to a line end
   (extends D-129). SBC +2/+2/+2, wrong basis 0, no loss.
4. **Grader (evaluation only, `ed5f7b0`, `c311854`).** Narrows D-134 item 1: only a condition
   the page prints in the "Why This Matters" column (first words nearest the answer start right
   of that printed header) is left out; an Answers cell's own condition still goes to the
   grader; unproven place -> sent. Flagged lines on B0: no filter 4/5/3, D-134 2/2/2, narrowed
   2/2/2 (only the D-114 b7c1486c pair).
5. **Combined (`lane/b4-lead`):** replays 327/315/324 (+4.7, gains exactly P5 + basis, no
   loss). **Fresh 3x: SBC 324/323/322 = 323.0/454 (71.1 %)**, student 47/50/53 = 50.0, travel
   50/30/40 = 40.0 (brochure code unchanged; replays identical, so fresh-reading variance). FV 0
   (SBC with clauses and brochures), wrong basis 0, hidden 0, conflicts 21/21/22. Faithful: the
   D-114 pair plus one grader false flag in r2 (54772ac3 Answers line quotes the printed text and
   its condition word for word; 1/3 votes, a fresh key from a hyphen reading). Cost per SBC doc
   $0.079 (reader $0.008, judge $0.061, meaning check $0.009), max $0.13. Gate 2 (364): 41 short.

# D-136 — Batch b5, owner decisions on b4 (2026-12-19)

Replays only (caps Gemini $1, GPT $0.50, Anthropic $0.50). Baseline B0 = `lane/tap-merge` after
item 2, replayed against the b4 fresh runs: 327/323/322 (r1 +3 over the fresh run on 85c5ad0d
lines 17/19/21: the replay re-read that document; not a code change).
1. **Empty limitations cell = no limitations (owner rule change to D-099, SBC only; KEPT,
   `f49e042`).** `restrictions._proven_empty`, only when no cell was read: SBC; text-layer page
   (not OCR, drawn objects read, enough words, image cover < 0.5); cell closed by four full-length
   rules; no word, hidden word, mark, bullet, image, curve, stroke, annotation or fill (other than
   a light full-width row shading) inside (`PageLayout.drawn`, from pdfplumber objects; None ->
   held); one row, not merged, not continued across a page; the same column's printed header
   names limitations (not "Why This Matters"); no reader proposed text for that cell. Nothing is
   attached and the shown line is unchanged (no "no limitations" wording); the proof is stored in
   diagnostics (`governing_empty`). Replays +12/+12/+12, all 63e72b0c (lines 4-13, 18-19), no loss.
2. **Stricter same-document references merged (owner: safety fix; `6fbc8cb`, D-135 item 2).**
   0 values changed (replays identical, offline probe over 6836 facts identical). An allowed
   exception to the keep rule's gain test: it closes fail-open paths only.
3. **Bare "see page N" tightened (owner rule change; KEPT, `3baac1a`).** A reference is located
   only when its target text is attached and sent to the judge; a page number alone, or a named
   chart not found, stays `cross_reference_unresolved`. Three test expectations changed with the
   rule. Moves to held, every run: 85c5ad0d p1 "Are there other deductibles for specific
   services?" / Answers / "No" (keyed line 2, -1), and 54772ac3 p1 "What is the overall
   deductible?" / Answers (keyed line 0, already missed). Nothing else moved.
4. **Y52: "Why This Matters" text read as a value (trust fix, KEPT, `95908fd`).** On b4bd2d27 p1
   both table readers merged the first data row into the header row, so later rows' Why This
   Matters sentences were verified as values under a sentence "header": 3 facts shown VERIFIED in
   every run plus the Y52 yellow. The FV scorer missed them (no key line names those cells).
   `verify._governing_refusal`: on a ruled page, a claimed header element under a governing
   heading (Why This Matters / Limitations) in the same table is refused
   (`header_is_governing_column_text`). Fires only on b4bd2d27 p1; no other cell in the corpus has
   the pattern. Replays +1/0/+7 (b4bd2d27 line 7, and r3 lines 0-5 when page 1 was re-read).
5. **Combined (`lane/b5-lead`): replays 339/334/340 = 337.7 (+13.7 vs B0), exactly the sum of
   the steps; FV 0, wrong basis 0, hidden 0, conflicts 21/21/22, brochures unchanged.** Faithful:
   the D-114 pair and the known 54772ac3 grader false flag (D-135 item 5) only. No fresh runs:
   they wait for the owner's yellow-sheet answers (reviewer "owner"); the answers script is
   `.local/eval-out/b5/yellow/owner_bounds.py` (each printed cell once).

# D-137 — V2.0 with reduced scope: SBC-first (owner 2026-12-20)

1. **New definition of done.** V2.0 is an SBC-first product, "Understand and compare US health
   plans", measured at about 71 % of SBC values confirmed, with false verified 0 and hidden
   material conditions 0. Student and travel ship labelled "experimental". This replaces the
   beta.1, beta.2 and 2.0.0 conditions on the board of that time and, for the release, the coverage
   targets in `quality.md` §0. The trust rules do not change.
2. **Moved to future work, no code deleted:** gate 2 (80 % GREEN+YELLOW); yellow, which stays off;
   the yellow check sheet; the student/travel 80 % target; the ML roadmap; the judge-cost
   bake-off; the beta.2 plan view; the holdout test. No AWS.
3. **The public number is the on-screen number.** GREEN (`evaluation.missing_reasons`) counts what
   the engine verifies. The web then shows a value as "Couldn't confirm" when its cell holds
   several amounts (D-083), so a visitor sees fewer. `evaluation.on_screen` with
   `web/scripts/on-screen/run.ts` counts the same key lines with the same matchers after the
   web's own gate. Found on the D-136 replays: engine 339/334/340, on screen 320/315/321 (19
   fewer in every run). So the owner's "about 71 %" is 73.9 % in the engine and **69.8 % on
   screen** in the final runs. README and `/accuracy` state the on-screen number; earlier entries state
   GREEN.
4. **Final fresh runs**, 3 per type, on `lane/tap-merge` `bb22934` (2026-12-21):

   | Type | Engine GREEN | On screen | FV | Wrong basis | Hidden |
   | --- | --- | --- | --- | --- | --- |
   | SBC (454) | 334/336/336 = 335.3 (73.9 %) | 315/317/318 = **316.7 (69.8 %)** | 0 | 0 | 0 |
   | student (298) | 40/50/48 = 46.0 (15.4 %) | 40/48/48 = 45.3 (15.2 %) | 0 | 0 | 0 |
   | travel (234) | 28/31/32 = 30.3 (13.0 %) | 28/31/32 = 30.3 (13.0 %) | 0 | 0 | 0 |

   Cost per SBC document $0.08 (max $0.127). Faithful rewrites: 616/618, 625/627, 631/633; the 2 flagged
   lines per run are the D-114 b7c1486c pair the owner ruled faithful; brochures 100 %. Spent
   Gemini $4.20, Anthropic $0.54, GPT $0.09.
   **Not one unbroken pass:** the Mac slept with its lid closed on battery, and 3 of the 6 runs
   stopped. By a rule set after the partial scores were seen but before any re-read, only the 3 readings cut by a dropped
   connection (r1 b7c1486c, r2 f7a68cbc, r3 ef887f57) and the 7 never started were read again, on
   mains power, with the same code; every reading that finished was kept. The brochure code did
   not change since D-135 (student 50.0, travel 40.0), so the lower means are most likely reading
   variance; the travel number is soft.
   **Limit:** FV is judged on keyed values only. Y52 (D-136 item 4) showed that unkeyed verified
   values can be wrong without the scorer seeing them, so the public text says what the 0 covers.
5. **Web (local, not deployed):** "Try a sample plan" (two State Health Plan SBCs through the D-081
   sample mechanism; nothing in git), the SBC-first home page, `/accuracy`, "See it in the PDF ·
   Page N" under a confirmed value ("Check it in the PDF" otherwise), and the experimental notice
   on student and travel documents. `scripts/run-local.sh` starts both halves.
6. **Found while checking the screens, not fixed (owner to decide).** (a) When a plan's in-network
   price was not read, its comparison row headlines the verified out-of-network price; the network
   is named only in the line below (4, 2 and 0 of about 87 benefit rows per run). (b) "Differs"
   fires on punctuation alone. (c) A plan name ending in "Plan" shows "Plan Plan"; chat tests pin
   that wording.
7. **"Extraction failed" on the local app (2026-12-20):** the engine half was not running (web log
   `ENGINE_UNREACHABLE`). No engine change.

### D-138 — Owner decisions on the V2.0 report: one number, AI on with limits, honest headline, Starkwolf retired (2026-12-21)

1. **One public number: 69.8 %**, the on-screen share of SBC values (D-137 item 3), everywhere.
2. **AI is on for visitor uploads**, for visitors who tick the consent box, with two limits: $2 per UTC
   day for the whole site, and 5 documents per visitor per UTC day (`visitor-limit.ts`; the visitor is a
   salted hash of the IP address, never the address). Each document reserves $0.20, the engine's own
   per-document cap. If the counter can't be read, no AI read starts. The accuracy page says when its
   numbers apply to an upload. **Configured in code; it starts when the engine is deployed (Phase 5).**
3. **The headline is never an out-of-network price** (closes D-137 item 6a). It shows the plan's
   in-network price, or says "In-network price not confirmed" as "Couldn't confirm", with the
   out-of-network price named under it together with its conditions. In the engine, a plan's first fact in a comparison
   is one that is not out of network, if there is one. Such a cell is never scored or marked as differing.
4. **"Differs" ignores punctuation** (6b). Numbers, words, minus signs and decimal points still count.
5. **"Plan Plan" is said once** (6c). The 11 chat tests that pinned it were updated with the owner's yes.
6. **The sample opens without a match score.** Nobody has said what matters to them yet.
7. **Measured again on the same saved readings (free):** SBC on screen 315/317/318, engine
   334/336/336, every value in the same state as before. False verified 0.
8. **Starkwolf is retired: no deploy there.** Web stays on Vercel; engine goes to AWS in Phase 5
   (Terraform, one EC2, Docker Compose, HTTPS). Replaces the owner's VPS as
   the engine host (`operations.md` §4). The old public site still uses that server until Phase 5 is live.
9. **Pushing `main` deploys nothing.** Checked before the push: GitHub has 0 deployments, no webhooks
   and no Vercel app; `ci.yml` is the only workflow a push starts, and it has no deploy step; the live
   site is still the old version although `main` moved on 2026-12-09; the Supabase app on the
   repo has run nothing (migration 0011 reached `main` on 2026-12-07, and the hosted database is at 0010).
10. **Correction:** `ENGINE_SPEND_CAP_USD` counts per UTC day in code (`SpendLedger(daily=True)`, owner
    #46). The release plan, `infra/README.md` and `operations.md` called it cumulative.
11. **New board:** `AGENTS.md` plus three files at the root (context, progress, infrastructure), written by the
    owner. Replaced the same day by Spec Kit (D-139); all are in `docs/archive/`.

### D-139 — Spec Kit is the plan; Phases 1–3 are done; decisions for the last two features (2026-12-21)

Owner decision, final. Supersedes D-031 and D-138 item 11.

1. **One workflow:** `AGENTS.md` (how to work) + Spec Kit 1.5.1 (principles, specs, tasks) + Context7
   (library facts). Claude Code is the only coding tool. Principles: `.specify/memory/constitution.md`
   (2.0.0). Plan and progress: `specs/NNN-*/`; the active feature's `tasks.md` is the only board.
2. **Old boards are history**, in `docs/archive/`: roadmap, scope, implementation-progress, audit-2026-11-26,
   CONTEXT, PROGRESS, INFRASTRUCTURE and PROGRESS-2026-12-21. Also the V2 release plan; its commands and undo
   steps, still needed, are now `specs/002-aws-launch/runbook.md`.
3. **Done, from the old board:**

   | Phase | What | Proof |
   | --- | --- | --- |
   | 1 Engine | local "Extraction failed" cause, batch b5, 3 fresh runs per type, reduced scope, merge plan | D-136, D-137: SBC on screen 69.8 %, false verified 0 on keyed values |
   | 2 Product | sample plan, accuracy page, "See it in the PDF", experimental notice, home wording | D-137 item 5, D-138 |
   | 3 Docs | README, demo script, screenshot set | `README.md`, `docs/v2/demo-script.md` |

   **Still open, both the owner's:** the "explain why false verified stays 0" checkpoint (old 1.7), now T040, and the
   demo video (Phase 3 was closed with screenshots), now T041, both in `specs/001-plan-finder-agent/tasks.md`.
4. **Two features are left:** `001-plan-finder-agent` (old Phase 4), then `002-aws-launch` (old Phase 5). Both are
   specified, planned and analysed. Neither is started; each needs the owner's yes.
5. **Scope change made visible:** the first constitution (1.0.0, 2026-09-16) allowed uploaded documents only. The
   owner's definition of done now includes HealthCare.gov plans. `docs/product.md`, SEC-9 in `docs/operations.md` and
   `docs/architecture.md` still have the old rule until 001 T003 changes them, before any code.
6. **Plan Finder asks for age, ZIP code and needs only.** No income, so prices are shown before any tax credit.
7. **Uploads move to S3 in 002**, owner's choice over the recommendation to stay on Supabase Storage. It changes who
   owns the PDF bytes, so 002 has the storage contract tests, the deletion checks and the emptying of the old store.
8. **Monitoring is CloudWatch.**

### D-140 — Each rule lives in one place: principles in the constitution, method in AGENTS.md (2026-12-21)

Owner decision. `AGENTS.md` and `.specify/memory/constitution.md` (2.0.0 → 2.1.0) repeated each other.

1. **The constitution keeps** the principles, the spending caps and the full list of what needs the owner's yes.
2. **`AGENTS.md` keeps** how to work: map, private data, protected refs, task steps, checks, money procedures,
   stop cases, working with the owner, report. Its "Non-negotiable" and "Needs explicit owner approval" sections
   are now one line that imports the constitution (`@` path), so it loads in every session.
3. **No rule was dropped.** Where the two wordings differed, the stricter one stayed.

### D-141 — AWS hosting revised: us-east-2, a server that sleeps, $20 a month, no admin for Terraform (2026-12-22)

Owner decision, before feature 002 starts. Nothing is applied.

1. **Region:** us-east-2 only, held by a permission lock. Exception: Bedrock calls may reach us-east-1, us-east-2 and us-west-2,
   because Claude Haiku 5.5 needs the `us.` profile there.
2. **Price:** the AWS bill stays at or under $20 a month (was a $10 alert with an always-on server). An always-on t3.medium
   would cost about $36, so the server wakes on a visitor's action, sleeps after 20 idle minutes and runs at most 8 hours a day.
   Numbers: `specs/002-aws-launch/research.md` §1.
3. **Budget:** the owner made the $20 budget and the $5 anomaly alert by hand. Terraform reads them and never creates or imports
   them. A stop at $17 is added.
4. **Access:** `aws-view` for looking, `terraform-deployer` (profile `deploy`, MFA code) for the main stack, admin once for
   bootstrap. Added to `AGENTS.md` on the owner's instruction.
5. **Web stays on Vercel**, database on Supabase (unchanged).

### D-142 — Order of work: launch, blind test, accuracy, then the Plan Finder; $20 a month includes AI (2026-12-22)

Owner decision. Changes D-139 item 4 (order) and D-141 items 2 and 3 (money). Feature 002 is started; nothing is applied.

1. **Order** (`specs/ROADMAP.md`): 002-aws-launch (active) → 003-blind-test → 004-accuracy-push → 001-plan-finder-agent (paused until
   004 is done). Feature numbers are IDs, not priority; no folder is renamed.
2. **002 launches without the Plan Finder.** Its parts of 002 (wake, metrics, HealthCare.gov key, Bedrock) are listed in 001's board.
   The demo video and the "why false verified stays 0" checkpoint move from 001 to 002 (T047, T048).
3. **Money:** $20 a month is the total. AI for the live site: $5 a month, with $2 a day and $0.20 a document inside it (the monthly cap
   is code still to be written, T045), plus limits at both AI companies (T044). AWS: at most $15, so the server runs at most 6 hours
   a day and stops at $14 (D-141 said 8 hours and $17).
4. **Keys** go in SSM Parameter Store (SecureString, free), not Secrets Manager.
5. **Accepted:** about 2 minutes of waiting when the server sleeps. **Parked until after 004:** AWS Lambda.

### D-143 — Finished work is pushed to main without asking (2026-12-22)

Owner decision. Constitution 2.1.0 → 2.2.0 (Approvals), `AGENTS.md` step 7.

1. **Standing yes:** commit and push to `main` once the work is finished and its checks pass, if `scripts/check-private-data.sh` passes
   first, nothing from `.local/` and no secret is staged, and the push triggers no deploy.
2. **Still asked first:** deploys and releases, `terraform apply`, pull requests, merging other branches, tags, force-push, deleting
   branches or tags, and the rest of the approval list.

### D-144 — Roadmap adjusted: 002 is only "live on AWS"; the Plan Finder is not planned (2026-12-22)

Owner decision. Changes D-142 items 1 and 2; the rest of D-142 stays.

1. **Order** (`specs/ROADMAP.md`): 002-aws-launch (active, goal: live on AWS) → 003-blind-test → 004-accuracy-push.
   001-plan-finder-agent is paused and not planned (was: resumes after 004).
2. **The demo video and the explain checkpoint** are moved to later and belong to no feature now; parked in 002's board.
3. **Every feature ends with a 5-line "what we built and why"** in its `tasks.md` Log. Required by `AGENTS.md`, so the owner can learn
   from it later.

### D-145 — AWS changes run only from GitHub, after the owner clicks Approve; the Mac can only look (2026-12-22)

Owner decision. Replaces D-141 item 4. Nothing is applied.

1. **`aws-view` stays view-only.** No role trusts it, so it needs no MFA device. The planned path from `aws-view` to `terraform-deployer`
   with an MFA code is removed, and there is no `deploy` profile.
2. **The path:** a workflow plans on `main`; the apply job waits in the GitHub environment `production` until the owner clicks Approve;
   its GitHub role then assumes `terraform-deployer`. Permissions, us-east-2 lock, deny list and the $14 stop are unchanged.
3. **Planning has its own read-only role,** because the plan runs before any approval.
4. **No AWS credentials that can change anything live on the Mac.** So storing keys, copying the sample to S3, publishing images, stopping
   and destroying also run as approved workflows.
5. **Bootstrap** is still applied once as `akhil-admin`, after the owner's yes; then the owner signs out.
6. **Known limit:** the Mac's GitHub login could approve through GitHub's API. Claude never does (`AGENTS.md`).

### D-146 — The engine's keys are pasted in the AWS console; Terraform only makes their names (2026-12-22)

Owner decision. Replaces the GitHub route for keys in D-145 item 4; `infra/ops/put-key.sh` is dropped before it was written.

1. **Terraform creates** `/insurance-app/ENGINE_SERVICE_TOKEN`, `ENGINE_ANTHROPIC_API_KEY` and `ENGINE_GEMINI_PAID_API_KEY` as SecureString with a
   placeholder, and ignores later changes to the value. **The owner pastes** the real ones as `akhil-admin`, then signs out
   (`specs/002-aws-launch/runbook.md` step 1a).
2. **How, and why:** with an ordinary value, `ignore_changes` stops Terraform from overwriting a key but not from reading it back into the state
   file. So the placeholder uses the write-only field `value_wo`, and the parameters are in the bootstrap stack, which only the owner
   applies. Every GitHub role is denied reading or writing them.
3. **The $14 stop is split** (found in T004): bootstrap holds its role and policy; the two budget actions are created in the main stack,
   because each must name an existing role or server.

### D-147 — Audit before the launch: five rules, clearer failures, old hosting text archived (2026-12-26)

Owner decision, after an audit of the app at f281bf1. Constitution 2.2.0 → 2.3.0 (principles VIII to XII).

1. **Failures are ours.** Every public error text says whose problem it is and what to do next (`web/app/lib/api-errors.ts`). The test that
   fixed the old texts now checks the rule instead.
2. **One wording per state.** "Not mentioned" became "Not stated" on every screen, as the PDF report already said. The meaning is
   unchanged: only after the engine searched the whole document. The chat still never says it (order of 2026-12-02).
3. **Emergencies first.** The chat answers 911 (and 988 for self-harm) before any other rule. A question about cover or cost stays one,
   unless it says that it is happening now.
4. **The 10 questions** are a test that runs on every change, and a line of the live checklist.
5. **Documents describe today.** The Google Cloud Run, Starkwolf and V1 workspace texts moved to `docs/archive/`, word for word.
6. **Alert address:** from the GitHub secret `ALERT_EMAIL`, because the AWS provider never returns the budget's subscribers.
7. **Rejected:** asking a model to rephrase chat questions. A few fixed everyday wordings cover the known misses at no cost.

### D-148 — The website moves from Vercel to AWS Amplify (2026-12-26)

Owner decision. Changes the hosting in D-138 and D-142; the engine, the database and the limits stay. Constitution 2.3.0 → 2.4.0.

1. **Why:** Vercel's free plan is for non-commercial use only, and the app is now the owner's project at his employer. The owner wants one
   company to run the site and one address for visitors.
2. **What:** the website on AWS Amplify's Basic plan ($0 a month, always open; at its limit it pauses and bills nothing). The engine stays on the
   server that sleeps. Visitors use the website's address only; the engine keeps its own, used by the website.
3. **Rejected:** website and engine on one always-on server (about $36 a month); Starkwolf (retired, D-138); the older Amplify Hosting, which can't take
   a build of this kind made in our own approved workflow.
4. **Access:** the website runs with the role `insurance-app-web`, trusted for `amplifygen3.amazonaws.com`. No stored key, no Vercel identity.
   `ENGINE_SLEEPS=1` replaces `AWS_ROLE_ARN` as the switch for waking.
5. **Visitor limits** read the last `x-forwarded-for` entry (until D-162). The first entry and `x-real-ip` can be made up by a visitor on AWS.
6. **Lost:** Vercel's bot challenge. The app's own limits stay ($2 a day, $5 a month, 5 documents a visitor a day).
7. **Budget:** the plan stays at $20 a month, AI included; the owner accepts up to $25. No cap or stop is raised.
8. **Not proven yet:** that AWS's build tool builds this app. Until it does, the old Vercel files stay in the repository.

### D-149 — The database moves from Supabase to AWS Amplify's own, before the launch (2026-12-26)

Owner decision. Changes the database in D-138 and D-148; everything else there stays. Constitution 2.4.0 → 2.5.0.

1. **Why:** the owner wants everything on AWS. Before the launch there is almost nothing to move: the live database holds 51 session
   records and no documents.
2. **What:** the Postgres built into AWS Amplify, on the Basic plan: $0 a month, 100 hours of work a month, 1 GB, asleep when unused. At its
   limit it pauses and bills nothing.
3. **Rejected:** RDS (about $12 a month plus storage, and forbidden: principle VI stays as it is); Aurora (about $4 a month or more, and a private
   connection needs Amplify's $20 plan); staying on Supabase.
4. **Access:** no database key. The site signs each request with its own role (`web/app/lib/db/`), and AWS lets it in as `service_role`. The
   browser never talks to the database; `anon` and `authenticated` get nothing.
5. **Tables:** a new ledger, `web/migrations/`, because AWS reads migrations only from there. It leaves out what nothing reads any more: chunks,
   embeddings and their search. `db/migrations/` stays for the old site until Supabase is switched off, and gets no new files.
6. **Long documents:** AWS takes at most 1 MiB per request. A longer upload is saved in parts, with the first page of every document last, so
   half an upload is never shown.
7. **The free hours:** a health check every 15 minutes would use about 122 hours a month, so `/api/ready` doesn't ask this database. The hourly
   deletion job does, and in the same minute it reads the site's own warnings (`/api/internal/alerts`), because GitHub has no key to read them.
8. **Backups:** AWS keeps automatic backups for at least one day, and nobody can turn that off. Deleted text can stay in them for about a day more.
   The privacy page says so. On this plan we can't restore them.
9. **Undo:** the old site keeps Supabase untouched until the new site passes every check. `DATABASE_PROVIDER` unset means Supabase.
10. **Not proven yet, only on real AWS (002 T030, T031):** that the middleware gets the role's access (without it, visitors are refused, never let
    through uncounted), and how long the database takes to wake.

### D-150 — Fixes before the launch (2026-12-27)

Owner's yes ("fix everything that doesn't need my yes"), after the audit of d4c6e04. No table, key, cap or host changes.

1. **Covered text is hidden text.** Words under a box or a picture, or under newer words, are not evidence: the page is reported as
   hidden, like white or tiny text (`engine/app/parsing/hidden.py`). A see-through highlight covers nothing.
2. **Reading a PDF has a ceiling** on unpacked size, text and time (`web/app/lib/ingestion/limits.ts`), checked while reading, not after.
3. **A large comparison is stored packed** in the same column, so 4 and 5 plans fit in the 1 MiB AWS takes per request. Old rows still read.
4. **Chat goes on when the day's AI money is used:** it calls no paid model. Reading new documents still stops. A document already being
   read is not counted or reserved a second time.
5. **Reports and the PDF export are limited** (60 per address, 30 per session, per 10 minutes). `POST /api/sessions` had no caller and is gone.
6. **A failed wake is told by the hourly job** (`engine_wake_failed`): a health check no longer wakes the database to find it.
7. **Security headers** on every answer (`web/next.config.mjs`): only this site may frame its pages.
8. **Caddy is pinned by digest and scanned** at every engine release. A critical weakness blocks; high ones are a warning, because the
   image is not ours to rebuild and its newest release can carry some.

### D-151 — AWS's own timer runs the hourly deletion (2026-12-27)

Owner: "do which is simpler, faster, and effective". Nothing is created on AWS before the owner approves T048 and T030.

1. **Why:** GitHub's hourly schedule really starts every 4 to 8 hours, so "deleted after 24 hours" could be late by that much.
2. **What:** one EventBridge rule calls the website's existing deletion address every hour. No new program, no server. About 720 calls a
   month at $0.20 per million, and AWS includes the stored password in that price.
3. **The password** (`CRON_SECRET`) goes from the approved release to AWS once, when the timer is made: AWS changes a stored password only for
   somebody who may read it, and the release role may not. It is never in Terraform's state or on a command line.
4. **GitHub's job stays** as the second net and for the warnings.
5. **Rejected:** changing the promise on the privacy page; a function of our own (more to look after).

### D-152 — A PDF is opened in a process of its own (2026-12-27)

Owner's yes (03:17 UTC): "you can add a separate process for reading PDFs". A new runtime part of the website, no new service or package.

1. **Why:** a PDF made for it can use far more memory than its size shows. Limits inside the site cannot stop every such file.
2. **What:** `web/app/lib/pdf/read-in-child.ts` starts `read-child.mjs`, the only place that opens a PDF. It gets the file and three limits,
   no keys or settings. It is ended after 15 seconds or at 700 MB; the site goes on. Two files are read at once per server.
3. **Same result:** page text, tables and readability are equal on all 165 local PDFs. The largest needed 388 MB.
4. **After it,** a page with more than 1,600 pieces of text, 30,000 characters or 60 possible table headers (most on a
   real page: 773, 9,631 and 27) gets no tables, and at most 20
   files wait up to 30 seconds for a place; then the visitor is asked to try again.
5. **A file that is stopped** is refused as too large. A process that cannot start is our failure and says so.
6. **Not proven until T030:** that AWS lets the site start the process, and has the memory for it. The trial build carries it along.

### D-153 — $0.30 of AI per document instead of $0.20 (2026-12-27)

Owner's yes (20:49 UTC). $2 a day and $5 a month stay, so the site takes 6 AI documents a day and 16 a month.

1. **Why:** each AI call reserves its worst price first. At the January Gemini price the next call is refused from about $0.14, so on
   longer SBCs checks were skipped and "Some checks couldn't run right now" appeared. A public Cigna SBC ended at $0.139 and $0.137.
2. **Measured (free, stand-in models):** at $0.30 none of 4 SBCs loses a check. One larger SBC has 74 verified values instead of 30.
3. **Also:** when a reader's answer for two pages is cut off or off-schema, the engine asks again one page at a time. The notice
   goes away only when each of those pages was then answered. Paid test on the Standard SBC: 3 normal reads were not cut (3 of 3 were in
   December); with the answer limit lowered to force a cut, before: two checks lost; after: none, the same 31 verified, 0 wrong,
   $0.092 instead of $0.086.

### D-154 — Half a condition never counts as the condition (2026-12-27)

1. **Found** on the owner's Cigna upload: a limitation cell cut by the page break was attached up to the break, and its row was shown
   as confirmed. The old check looked only for an empty row name on the next page; here a new row starts there and the cell goes on.
2. **Rule:** when the cell stops mid-sentence at the bottom of a page and the same column goes on mid-sentence on the next, the row
   is "Couldn't confirm". Joining the two halves is accuracy work for later.
3. **Measured** on saved answers (17 SBCs, 5 brochures): 3 rows change, all real cuts. One had lost an age limit. The other two lost
   text about other drugs. Shown and correct 339 to 337 of 454 keyed values, 0 wrong before and after. So "0 hidden conditions" from
   earlier measurements did not cover this case.

### D-155 — The limit per visitor is lifted while testing (2026-12-27)

Owner (21:34 UTC): turn it off while they and friends test, and use it again from the public release. `infra/ops/web.settings` says
100 instead of 5, more than the money allows. **It MUST be 5 again before the public release.** Unchanged: $0.30 a document, $2 a
day, $5 a month. Risk until then: one visitor can use up a whole day's AI budget, never more.

### D-156 — A page kept from before a release never ends in an error (2026-12-27)

The build tool tells browsers to keep each page for an hour. After a release, a kept page asks for a file that is gone, and the
visitor saw only "Application error". Now `web/scripts/fresh-pages.mjs` changes the built rules so a browser asks for the newest page every
time (AWS may still keep it), a small script in the page loads it again once when one of our files is missing, and
`web/app/global-error.tsx` says in plain words that it is our failure. Not chosen: keeping old files across releases (Amplify
publishes one build).

### D-157 — $15 of AI a month; no daily stop while testing (2026-12-27)

Owner (21:43 UTC): raise the budget, and no obstacles while they and friends test. $15 a month instead of $5, about 50 documents at $0.30
each, so the total is $30 a month with AWS. While testing the day may use the whole month ($15). **Before the public release the day MUST be $2
again, with the limit per visitor (D-155).** $0.30 a document stays. Risk until then: one bad day can use up the month's AI, never more.
The limits in the two AI accounts are the owner's to raise; until then they stop earlier.

### D-158 — The server may run 12 hours a day while testing (2026-12-28)

Owner's yes (2026-12-27, 22:00 UTC): 12 hours per UTC day instead of 6, and up to 40 starts per visitor instead of 8. Built as 35: a start lasts
at least 20 minutes, so the 12 hours always run out first, and other visitors still get a start. At most $0.25 more a day; the $14 stop
stays. The email "the server ran 6 hours in one day" stays too, and is no fault during the test. **Before the public release: `DAY_LIMIT` 21600, `UPTIME_LIMIT` 50400,
`WAKES_PER_VISITOR` 8**, together with D-155 and D-157.

### D-159 — "Found, not fully confirmed" is really off (2026-12-28)

The constitution says this yellow state stays off, but the kind of D-116 (a value whose limitation words could not be confirmed) had no
switch, so an uploaded Cigna SBC showed it for its generic drugs. Now it shows only with `DISPLAY_FOUND_NOT_CONFIRMED=1`, which is set nowhere;
otherwise the value says "Couldn't confirm" with its page. The website's release refuses any `DISPLAY_` setting.

### D-160 — The plan's own "after your deductible" sentence stands above its values (2026-12-28)

An SBC prints one sentence over its cost table: all copayment and coinsurance costs are after the deductible, if a deductible applies. The results
showed "10% coinsurance" as Verified without it. Now the screen says the sentence with its page, above the plan's values, only when the page's own
text prints it. The chat and the exported PDF do not say it yet. Chat: an unconfirmed line from the coverage examples is left out when the plan has
a verified line for the same question elsewhere; the suggested questions close with an X (owner, 2026-12-28).

### D-161 — A document's AI calls run up to 4 at once (2026-12-29)

Owner's yes (2026-12-29, 01:24 UTC). The wait after an upload was almost all AI calls made one after the other. Now up to 4 run at the same
time: the same calls, votes and checks, taken in the same order (`ENGINE_MODEL_CONCURRENCY`; 1 goes back to one at a time without a new build).
Calls in flight are held against the document's cap at their worst case. This brings back what D-092 rolled back, under its speed rule.
Measured on the 17 keyed SBCs with fresh calls on the owner's Mac, not on the live server: mean 135 → 63 s, slowest 206 → 85 s, $0.079 → $0.080 a
document, false verified 0 and 0, keyed values shown 337 → 336 of 454. Plain lines: 628 of 630 faithful by GPT (3 votes); the other two are
the D-114 pair the owner ruled faithful. `keep_or_rollback` says "rollback" for those two lines only. Its noise file came from the runs of
2026-12-21, which read 11, 17 and 16 documents, so its keyed-value noise is too wide to rely on; the direct comparison above is the evidence.

### D-162 — Which address counts as the visitor's (2026-12-29)

The visitor limits count the address in `cloudfront-viewer-address`. AWS Amplify delivers through CloudFront, which writes this header itself:
sent with a made-up one, the live site still saw the real address, on IPv4 and IPv6. In `x-forwarded-for` AWS adds two servers of its own after
the visitor, and they change from request to request. An IPv6 home network (/64) counts as one visitor. After every change of hosting or of this
rule: send more requests than one limit allows, with and without a made-up address, and see both refused.

### D-163 — More right values shown as Verified on an SBC (2026-12-28, LIVE 2026-12-29 with the owner's yes: engine run 52453001689, website run 52453001711)

1. **A value stays with its own row.** A link's underline that runs under the space after its word is no longer read as a table line, a named
   row that is not found is never looked up by its group, and a label printed whole wins over a longer label that contains it.
2. **"For more information" is not a condition.** On an SBC, a sentence that only says where to read more no longer holds the value ("Refer to the
   policy for more information about Virtual Care Services"). It stays printed with the value and the judge still reads it. Still held: any
   reference that names a limit, an exclusion, an approval or a charge, points into the same document, or stands beside "limits apply".
   This changes part of the rule D-105 kept (owner's yes, 2026-12-29).
3. **Several amounts, shown whole.** "$1,500 individual / $3,000 family" is shown as printed when it answers one of the form's own questions or the
   cell prints its basis, so D-083's rule (every amount with its words) is met instead of hiding it.
4. **The network an answer ends with** ("for In-Network Providers") is read from the answer.

Measured with saved AI answers only ($0, no new judge votes), 17 keyed SBCs, 454 keyed values. Engine: 333 → 343 from the run with 4 calls at once
(348 from the run with one call at a time, which has no replay of the old code). On screen, both with the new screen rule: 332 → 342. False verified 0
on keyed values; false conflicts between rows 23 → 0. A value whose judge question changed has no saved vote and counts as not shown: 45 and 40
values. Not known until fresh votes: how many of those the judge confirms.

**Second batch (2026-12-29).**

5. **A cell with several statements.** Each amount keeps the whole statement it is printed in, and the one network that statement names.
6. **A star that only means "for more information".** When the page's own footnote says so, "*See Therapy Services section" is read as rule 2 reads a
   sentence. With no such footnote on the page the value stays held. This is one step past the wording the owner approved for rule 2.
7. **A link label the PDF library cannot decode** no longer stops the whole read; only the link's box is used.

**Paid check (2026-12-29, $3.31 of a $4 cap, Anthropic and Google), 17 keyed SBCs, 454 keyed values.** Read from scratch with rules 1-4: 383
confirmed, 382 on screen. The same reads with rules 5-7: 395 and 393. The saved runs: 388 and 387, then 400 and 398. False verified 0 on keyed values (value,
column, basis, clauses), conflicts 0, no verified value shown without a material condition. A line has moved between runs because the models answer a
little differently each time.
**Not only these 17:** 15 other SBCs with no answer key, never used to build the rules, same saved reads with the old and the new code: 588 → 611
confirmed, none lost, both replayed the same way (corrected 2026-12-29: 620 is the paid run, 9 of its values are missing from any replay). All 32 values
the paid run adds were compared with their printed pages by Claude: value, row, column and printed conditions match. One of the 15
could not be read at all before rule 7 (its count under the old code uses rule 7, so the 588 is generous). Skipped: the second company's line
grading (OpenAI), not approved for this check.
**Still held, by rule:** 22 keyed values where the limitations cell prints a visit or day limit, or the copay is per prescription or per test
(D-047, D-130).

### D-164 — A visit or day limit no longer hides the price on an SBC (owner's yes to build and to merge, 2026-12-29)

Changes D-047 and D-130 for one case. When the limitations cell only counts a service ("Limited to 60 visits per calendar year", "30 days/admission", "one
pair of glasses/year"), the price beside it is shown as Verified with that limit printed as its condition. The limit's period is still never the price's own
basis: the price says "basis not stated in document" when it prints none.

**Still held:** a clause that also speaks of money (a dollar amount, copay, coinsurance, deductible, charge, fee, penalty), such as "Limit of 5 copayments per
stay"; a count without its period ("Physician visits limited to one per day"); a copay per prescription or per test; any document that is not an SBC.
Two test assertions that stated the old rule were changed with it (`test_semantic.py`, `test_b4_basis_printed_words.py`); `test_count_limits.py` is new.

**Measured (2026-12-29, fresh judge votes, $0.34).** 17 keyed SBCs, 454 keyed values: 395 → 402 confirmed, 393 → 400 on screen, false verified 0 on keyed values,
conflicts 0, no line lost. 15 other SBCs without an answer key: 620 → 656, none lost. The 105 values the rule released (69 and 36) were compared with their printed
pages by Claude, and code checked that each carries its printed limit: 105 of 105.

### D-165 — The quoted words keep their printed marks; a web address split over two lines is quoted whole (2026-12-29)

Two bugs older than D-163, seen in the owner's first live upload. (1) `present.box_text`, the words the user reads as "In the document" and, for a cell with
several amounts, as the value itself, left out marks that stand alone: "$3,000 person + 1" was shown as "$3,000 person 1". The checks and the judge read the
marks; only the shown words lost them. They are now kept, and the page text the evidence offsets index is unchanged. (2) A contact's sentence ended at the
first line of an address ("www.caremark."); it now ends where the address ends, written without the line break.

**Measured (free, saved answers):** 17 keyed SBCs 402 confirmed, 400 on screen, unchanged; 144 quotes on the 17 and the 15 other SBCs get their marks back,
no fact lost. 53 PDFs, 1,264 contacts: values, pages, purposes and filters unchanged; only quoted sentences differ.
Not covered: a condition read from the notes column can still lose a lone mark ("Occupational & Speech Therapy").

### D-166 — A price only for Indian Health Care Providers is never the plan's price (2026-12-29)

Found in the live test. Some state exchange SBCs print a first column only for Indian Health Care Providers ("No charge"). The headline rule (owner 2026-12-21)
took the first fact that was not out of network, so that price was shown, Verified, as the plan's price in the list, the comparison and the chat. The value and
its column were read correctly; choosing it as the headline was wrong. `headline.ts` now passes over such a column (told by its printed words; "Non-IHCP"
columns are for everyone). The plan's own price is the headline, or "In-network price not confirmed" when it isn't confirmed. The other price keeps its own
row, which names the column, and the chat says it after the plan's own.

**Measured (free, saved runs, the screen before and after):** 11 wrong headlines on 3 of the 17 keyed SBCs, now 0; none on the 15 other SBCs; 400 of 454 on
screen, unchanged. **What "0 false verified" did not cover:** the answer keys check each value in its printed column, not which value a row shows first, so
every earlier "0" missed this. Not changed: on plans with two in-network levels (Tier 1 and Tier 2, preferred and other) the first level is still the
headline and the row does not name the level; that is a question for the owner.

Also fixed: a second upload in the same tab crashed the page (the first results' plan ids outlived them), and "Waiting…" beside documents already read.

### D-167 — The exclusions list's "Not covered" gives way to an unconfirmed price in the table (2026-12-29)

The live test saw "Generic prescriptions: Not covered" on a plan whose table prints $10 on page 3 and whose exclusions list names prescription drugs on page 7.
"Not covered" ranks above "Couldn't confirm", so an exclusions list could win a row over a price not confirmed. Now, when the price table also prints the
benefit and its price isn't confirmed, the row says "Couldn't confirm - check page N" and the list's line keeps its own row; a confirmed price still wins.
Checked on that PDF afterwards: this was not its cause (D-168 is). The rule stays, for tables whose row we do recognise.
**Measured (free, saved runs):** no such pair on the 17 keyed or the 15 other SBCs, so nothing changes there.

Also: a PDF link opened in a tab after its session ended shows the plain sentence, not the raw answer with its code; the status is still 401.

### D-168 — Two causes found on the live test's own PDFs (2026-12-29)

1. **A link's underline drawn inside a word's box is not a border.** One plan lost its whole price table: under the bold header "Network Provider" the underline
is drawn 3.2 pt above the word box's bottom, past our 2.5 pt limit, so it was read as a cell border and cut "(You will pay the least)" off the header. The
limit is now also 30% of the word's height. A stroke that meets a column rule at both ends is still a border (rule D).
2. **"Prescription drugs" in an SBC's list of excluded services is not the row "Generic prescriptions".** It said "Not covered" while the drug table printed $10
under "Tier 1 - Your Lowest Cost Option". The line keeps its own row. We don't call Tier 1 "generic": the form there doesn't say so.

**Measured (free, saved answers):** 17 keyed SBCs: 402 of 454, 400 on screen, 0 false verified, every fact unchanged. 15 other SBCs: two had the same lost price
table (56 and 58 more rows found; on the live-test plan 61 more); two wrongly showed "Generic prescriptions: Not covered" as confirmed, now none. The found rows
need the judge, a paid step (measured below). "0 false verified" did not catch the drugs row: the line itself is printed
and read correctly, only its place under "Generic prescriptions" was wrong.

**Measured (paid, $0.21):** the three plans that had lost their table, read from scratch: 168 of 231 values confirmed, on screen too (24 before the fix). Compared by
hand with the printed pages, by Claude: 0 wrong, and no printed condition is missing. 63 stay "couldn't confirm".

### D-169 — The public number is 87.9%, and what the live retest left open (LIVE 2026-12-29)

1. **The accuracy page shows the live version.** SBC: 400 and 398 of 454 keyed values on screen, 399 on average = 87.9% (69.8% on 2026-12-21). False
verified 0 on keyed values, conflicts 0, no confirmed value shown without a material condition the engine read. Two runs in which the AI read every document
from scratch (2026-12-29, and 2026-12-28 with 4 calls at once); the live version's checks were then run on those saved answers ($0), and the page says so. It
also says what the count can't catch: which price is shown first and under which name (D-166 to D-168). Student and travel keep their 2026-12-21 numbers and date.
2. **The chat sorted the Indian Health Care Provider price back to the front.** D-166 put it last in `factsOf`; the matcher then sorted by the document's order.
The matcher's order now puts it last too.
3. **Words carried over from the page before never name a column.** "(professional fee)", the end of a cell on the page before, stood right under the header row
and was shown as the network column's name. The name is now the header printed right above it in the same ruled column; the value must still be that column's
whole cell. D-102 §7 did not fire because another cell of that row holds words too. **Measured (free, saved answers):** 17 keyed SBCs (both runs) and 15 other
SBCs: no fact changed. The live-test plan: 4 rows get their right column name.
4. **"Some checks couldn't run right now" is now logged with its reason codes** (`docs/operations.md`). Why it appeared in the retest is not known: nothing recorded it.
5. **The upload screen says that files from the last reading are read again.** They stay chosen, because a comparison needs all of them.

**Found, not changed:** an SBC prints "Physician/surgeon fees" twice (outpatient surgery, hospital stay). When both rows print the same price, both readings end
on the first row and the second is missing: 8 of the 17 keyed SBCs and the live-test plan. Reading the named group's row first finds them, but it also changes
which pages the AI is asked to read (826 to 817 confirmed on saved answers, which can't answer the new questions), so it needs a paid run before it is kept.

### D-170 — Two groups that print the same row are both read (2026-12-29, LIVE)

The gap D-169 left open. A price is first proven on the row that sits beside the group the reader named ("If you have a hospital stay"), with no rule between
them in the group's own column (`_in_named_group`, `verify.py`). Without a named group on the page the order is as before. **Measured (paid, $0.45 of the
owner's $1.75):** the 17 keyed SBCs, both runs, the AI asked again wherever the pages it is asked for changed. On screen 400 and 405 of 454 (400 and 398
before), false verified 0 on keyed values, conflicts 0. Confirmed facts 826 to 837 and 769 to 862; most of the second gain is values the AI confirmed this time
on pages asked again, not the rule. No value on screen without a material condition. The hospital surgeon-fee row is complete on the 8 SBCs: confirmed on 7,
"couldn't confirm" on 1. New checked values: each sits in a printed row and cell of its words.
**Found, not changed:** in one run 11 cells printed "Not  covered" with two spaces were shown as Verified "Not covered" instead of the state "Not covered". The
accuracy page keeps 87.9% (D-169), because this measurement mixes saved and new answers.

### D-171 — A price says when the deductible may come first (2026-12-29, LIVE)

The owner read the sample plans on a phone and took "20%" (Savings, $4,000 deductible) as cheaper for an ER visit than "$193, then 20%" (Standard, $515).
1. **A sentence under the price, only as strong as the print** (`web/app/lib/engine/deductible-note.ts`). The price's own words say "after deductible": "You pay
the full cost until you've paid the deductible". They say "deductible does not apply": it doesn't come first. Only the SBC form's sentence above the table says it
("if a deductible applies"): "You **may** have to pay the full cost first", with that sentence quoted and its page. Mixed words, several prices in one cell, or a $0
deductible: nothing. One person's amount is named only when the overall deductible is verified, starts with it and names no network or tier; beside a price with its
own "after deductible", only when the plan answers "No" to other deductibles. The chat says the same without the amount (it states amounts only as quoted rows).
2. **"What do I pay before the plan helps?"** is the deductible question.
3. **"20% coinsurance (basis not stated in document)"** under a "You will pay" column is "You pay 20% of the cost"; the printed words stay beside it. Not "of the bill": the
share is of the plan's allowed amount. With deductible words in the cell, the printed words stand without the note. Every other missing basis keeps it (D-047).

**Found, not changed:** both sample SBCs print a $3,000 out-of-pocket limit for one person in network as "the most you could pay in a year", though Savings has a $4,000
deductible. The insurer's own 2026 Insurance Summary (page 6) says that $3,000 maximum excludes copayments and the deductible. The app shows what the SBC prints.

### D-172 — The yearly limit says what it leaves out, as far as the document proves it (2026-12-29, LIVE)

A follow-up to D-171's "Found, not changed" (`web/app/lib/engine/limit-note.ts`). Two sentences can stand under a verified yearly limit:
1. **Copayments**, only when the SBC's own answer to "What is not included in the out-of-pocket limit?" is verified and names them.
2. **The deductible**, only when one person's verified deductible is higher than one person's in-network limit. The document does not say why, so the sentence states
the two facts and says to ask the plan. It never says the deductible is left out: only the insurer's other booklet prints that, and a value comes from the uploaded PDF.

So the two samples read differently: Savings gets the second sentence (its copayment answer couldn't be confirmed), Standard gets the first.

### D-173 — Repository cleanup, and the owner is the only author (2027-01-01)

Owner, 2027-01-01: remove unwanted files and wrong information, and remove Claude from the repository; the owner alone is its author, in all projects.
1. **Authorship.** No commit, tag or pull request names an AI as author or co-author, and none carries a session link or a "Generated with" line (`AGENTS.md`).
What stays: the app's own use of Claude, the texts that say so, and `CLAUDE.md` and `.claude/skills/`, which load the rules and the Spec Kit commands.
2. **Old texts leave the working tree.** Of `docs/archive/` only `scope.md` stays, because the release gates cite it. The other 11 files are in git at
`v2.0.0:docs/archive/`. Entries above that name `docs/archive/` mean that place.
3. **Unused scripts removed**, named by no document, script or test: `scripts/tidy_env_local.py`, `engine/evaluation/probe_gateway.py`, `web/scripts/smoke-deploy.sh`
(replaced by `infra/ops/live-check.sh`), `web/scripts/diag-real-pdf-attribution.ts` and four files of `web/scripts/p2-experiment/`.
4. **Not removed:** everything that waits for T050 (the old site and Supabase).
