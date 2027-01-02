# Product — requirements and user experience

Status: Authoritative · Consolidated 2026-11-15 from `PRODUCT`, `USER_FLOWS`,
`DOMAIN`, `ACCEPTANCE`, `PLAN` (V1 revision) and `V1_1_REVIEW_PACKAGE` (now in
git history `79be9a5:docs/archive/superseded/`). Requirement IDs `A-0xx` and `UX-xx` are unchanged
so existing tests and commits still resolve.

## 0. Owner vision (charter 2026-12-09, D-093) — wins over the older sections below

**Purpose.** Insurance Simplified makes health-plan documents understandable to people
who don't know insurance vocabulary (deductible, out-of-pocket maximum, ...).
Simplification is the core value; trust is what makes it usable. AI proposes, code
validates, the original PDF is the source of truth.

**The connected pieces** (each depends on the others):
- **Plain-language line for every shown fact, keeping the exact meaning.** A judge checks
  each line against the printed words: amount, basis, conditions, negation, network, plan
  level, person. The judge must come from a different company than the line's writer. A
  line that fails, or was never checked, is never shown. The fact then keeps its printed
  words and its page link. (Today: an explaining sentence written by code for the common
  categories, else the neutral template, checked by the fact judge; terms carry a glossary
  definition on tap or hover. Model-written lines are checked but not yet shown - D-093,
  D-095.)
- **Dynamic categories with their own names.** There is no fixed checklist of what a plan
  "should" contain, and benefits are never forced into a shared row. The category
  dictionary only matches wording; any other benefit stays a row in the plan's own words.
- **Click to verify.** Clicking any shown sentence opens the original PDF on that page,
  with the source lines highlighted. This is how users verify the line.
- **Comparison** groups benefits as in all plans, in some plans, or only here. Plan levels
  are columns. Four bindings must be right for every value: family, level (tier), person
  and network/location.
- **% match** is built only from verified facts. It shows "—" when nothing could be
  scored. It also says how many of the needs were scored and names any must-have that
  could not be checked.
- **Chat** labels every answer either "General info" (what a term means) or as coming
  from your documents (what this plan says), set apart by a short tag and colour, not a
  long title. Document answers quote only checked facts. When nothing is confirmed, chat
  says what related passage it found and links the page ("check page N"); it never
  guesses.
- **States:** Verified, Couldn't confirm, Not covered, Conflicting, Not stated. Not
  stated is not "no".

**Document types.** The launch reads SBCs only (owner, 2026-12-26); the other two are later work. SBC (a fixed government form), student plans (free-form) and travel
medical (free-form, with tiers side by side). The same pipeline handles all three. Type
differences exist only where they were measured (e.g. SBC row-name categories).

Accuracy is defined and measured in `quality.md` §0; open work is listed
only in `specs/`. Retired by this section: A-042 and A-043 below (a "core" fact checklist
contradicts "no fixed checklist"), and the five fixed containers of the V1.1 workspace; the V2 screens follow `experience.md` and `docs/v2/`.

## 1. What the product is

An evidence-grounded tool that explains one US health plan, or compares up to five, from the plan summaries (SBCs)
a person uploads. It shows what each document says, what it could not confirm, and the page behind every value.

**Main user:** anyone choosing between US health plans. Not one group, such as students.

**It never** recommends a plan or an insurer, searches the market, sells or enrolls, gives medical or legal advice, or
handles claims. Health insurance only.

## 2. Journey

Upload 1 to 5 PDFs → agree or not to AI checks → results → compare, ask, open the page, export. A visitor without a PDF
gets a short guide on where to find one (`web/app/demo/components/FindDocuments.tsx`); it never claims to have searched plans.
The live upload screen asks for the PDFs and nothing about the person. The older workspace is in
git: `v2.0.0:docs/archive/product-v1-workspace.md`.

**When there is no answer: one wording per state (constitution IX).**

| Case | Words | Used when |
| --- | --- | --- |
| Not covered | Not covered | The document says no |
| Couldn't confirm | Couldn't confirm, check page N | It is on the page, but the value is not proven |
| Not stated | Not stated in this document | The whole document was searched and it is not there |
| Something broke | Something went wrong on our side. Please try again. | Our failure, never the document's |

The chat never says "Not stated" from its own search, because it can miss a reworded question. It says it could not confirm the
answer and that it may still be in the document.

**The 10 questions that must never go wrong (constitution XI)** are in `web/tests/unit/ten-questions.test.ts` and
in the live checklist, `specs/002-aws-launch/quickstart.md`.

## 3. Domain rules

These are the insurance-meaning rules every layer must obey.

| ID | Rule |
| --- | --- |
| DOM-1 | **A document is not a plan.** One PDF may describe several plans or tiers; several PDFs may describe one plan. Plans join only on corroborated identity. |
| DOM-2 | **A plan may have tiers.** Tier selection changes the view, never the evidence. A tier-specific value never appears under another tier. |
| DOM-3 | **NOT STATED ≠ NO.** Absence never becomes "not covered", "not eligible" or "no". |
| DOM-4 | **Different plan values are not a conflict.** CONFLICTED means incompatible claims about the same fact in the same plan/tier/network/condition scope. |
| DOM-5 | **Missing context → ask, never guess.** |
| DOM-6 | **A supported material claim requires verified source evidence** (document, page, quote). |
| DOM-7 | **SUPPORTED ≠ recommended**, and no automatic winner is required. |
| DOM-8 | **Deterministic decisions stay deterministic.** Eligibility, numeric comparison, conflict logic and citation validity never depend solely on free-form LLM output (D-014). |
| DOM-9 | **Selectable is not purchased.** An available deductible or option is not the user's deductible; a maximum is not a guaranteed payout; a network percentage is not the total paid; a brochure is not proof of purchased coverage. |
| DOM-10 | **Qualifiers travel with values.** Network, tier, age band, period and condition qualifiers are never collapsed ("$250 in-network / $500 out-of-network" never becomes "$250"). |
| DOM-11 | **An apparent conflict is not ineligibility.** It is surfaced as a potential conflict to verify. |
| DOM-12 | **Organization is derived, not insurance truth.** AI may group, rank and surface unique features; it may never create coverage, eligibility, qualifiers or evidence. |
| DOM-13 | **Examples are not coverage.** Illustrations, hypotheticals and "coverage examples" never become plan facts. |

Information types kept distinct in every surface: **documented fact** (with
evidence) · **personalized interpretation** (fact + user context via
deterministic logic) · **unresolved question**.

Session lifecycle: `DRAFT → PROCESSING → READY | PARTIAL | FAILED`, and
`DELETING → DELETED`. PARTIAL only when the UI can name exactly what is
incomplete; otherwise FAILED.

## 4. Trust rules (override convenience and polish)

- No material coverage claim is shown as verified without traceable evidence.
- Unknown, insufficient and conflicting states stay visible; never resolved by
  picking the easiest statement.
- A citation resolves to evidence actually present on the cited page of the
  user's document and opens the original PDF there.
- Uploaded documents are untrusted input; their text has no authority over
  instructions, permissions, secrets or other sessions.
- One session's evidence is never exposed to another session or to the model
  during another session's retrieval.
- Without documents, the product never implies it searched or compared plans.
- Paid dependencies are never introduced silently (D-020).

## 5. Acceptance criteria

Each criterion is observable behaviour. Status lives in `specs/`. The IDs never change, so old commits still resolve.
Criteria about intake questions, tiers picked in the five containers and a shortlist of three (A-003, A-005, A-008, A-022, A-023,
UX-08, UX-31 to UX-33, UX-35) were written for the V1 workspace; where they differ from §0 to §2, those win.

**Welcome & intake**
- A-001/A-002 Both entry paths are clearly offered on Welcome.
- A-003 Document upload and core context are one intake flow.
- A-004 0 or >5 PDFs cannot start a comparison; a sixth PDF is rejected without removing the five valid ones (UX-27).
- A-005 Only core context is requested; never name, phone or email.
- A-006 An invalid file is identified; valid selections are kept.
- A-007 Path B returns requirements/criteria/documents guidance and never claims to have searched plans. A-008 Context is reused when the user returns with documents.

**Processing**
- A-009 Progress is shown honestly; no fabricated results.
- A-010 READY implies required document/page/retrieval state is durable.
- A-011 One failed document among several yields PARTIAL naming what is incomplete.

**Results**
- A-012A One PDF: evidenced benefits, costs, eligibility, exclusions, limitations and material unknowns; tier facts on the right tier; citations open the PDF (UX-01, UX-05).
- A-012B 2–5 PDFs: comparable facts side by side across discovered plans/tiers, never assuming one PDF = one plan (UX-02–04, UX-26, UX-28–30).
- A-012 Comparison, tier selection, navigation, chat and evidence live in one workspace.
- A-013A Facts are grouped by meaning and prioritized by importance and context, unique features kept, qualifiers and evidence intact, absence never turned into noncoverage. (A-013/A-014 fixed section names are retired.)
- A-015 A stated premium appears with evidence; a missing premium shows not-stated plus quote-required guidance (UX-13).
- UX-31 Changing the shortlist or replacing a PDF invalidates stale selections and keeps unaffected context. UX-32 Empty groups hidden; repeated missing fields summarized. UX-33 At most three upfront insights. UX-35 Logo returns to intake without destroying valid context.

**Plans and tiers**
- A-016 A multi-tier plan offers one tier or All tiers. A-017 A Pro-only value never shows under Basic. A-018 Tier switching never re-uploads or mutates evidence.
- UX-06 One tier shows its facts plus verified shared facts. UX-07 All tiers keeps every value attributed. UX-08 Selections persist across containers. UX-09 One plan's tier choice never changes another's.
- UX-10 Age-banded maximums explain the applicable band. UX-11 Network percentages show their conditions. UX-12 Purchased deductible is never assumed.

**Evidence states**
- A-019 NOT STATED never becomes No / Not covered / Not eligible.
- A-020 Different plan values are normal differences. A-021 CONFLICTED only for same-scope incompatible claims, with evidence (UX-19, UX-34).
- UX-14 Explicit exclusions are shown as excluded with evidence. UX-15 A residence conflict is prominent. UX-16 No guaranteed eligibility claim on insufficient evidence. UX-17/UX-18 Equivalent concepts align without erasing qualifiers; different currencies or bases are not compared as equal.

**Missing context**
- A-022 A result needing unsupplied context shows NEEDS YOUR INPUT. A-023 Supplying it re-evaluates in place; session and documents stay intact.

**Chat**
- A-024 Grounded answers carry verified citations. A-025 Insufficient evidence gives an explicit refusal (UX-20). A-026 A provider outage is a retryable technical error, never a "documents don't say" refusal. UX-21 Tier-scoped questions stay scoped.

**Citations, isolation, persistence** (enforced per `operations.md`)
- A-027 Citations open the authorized PDF at the cited page. A-028 Unverifiable quotes are never shown as supported.
- A-029 Session A cannot read B's content by naming B's identifiers. A-030 Retrieval is scoped before any evidence reaches the model. A-031 A session ID without its capability returns nothing protected.
- A-032 A READY session survives instance restart without re-upload. A-033 Browser uploads use narrowly scoped private-storage authorization and never see a server secret.
- A-034 Complete deletion → DELETED and access fails. A-035 Partial deletion failure stays DELETING and retryable.
- A-036 `/api/health` is a simple liveness answer. A-037 `/api/ready` returns 503 with a safe failed check when a required dependency is down.
- A-038 No secrets tracked by git. A-039 No server secret reaches the browser bundle.
- A-040 The production smoke flow passes before V1 is frozen (`operations.md` §4).

**Verify & contacts**
- A-041 Verify & Contact is reachable in the workspace (inside Evidence & Actions).
- ~~A-042 A CORE fact silent in every plan stays visible as NOT STATED. A-043 A COMPARATIVE row silent everywhere is hidden.~~ Retired 2026-12-09 (§0: no fixed checklist; a row exists only because a plan states it). A-044 A COMPARATIVE row with any evidence is shown. A-045 Unsupported HIGHLIGHT rows are not rendered (D-023).
- A-046 NOT STATED core facts, NEEDS VERIFICATION and true conflicts become verify-before-enrolling actions.
- A-047 Contacts are grouped by logical plan. A-048 Every contact resolves to uploaded evidence; no postal address; no lookup. A-049 No contact found → "Contact information not verified"; nothing invented.

**Consistency and export**
- For any selection, overview, table, chat and export never contradict each other on the same validated fact. Export is one immutable snapshot of the selection; no second AI interpretation; All-tiers export keeps tier attribution (UX-22).

**Accessibility and comprehension**
- UX-23 Narrow laptop widths stay legible. UX-24 Containers, selectors, details and evidence are keyboard operable.
- UX-25 Comprehension gate: a first-time user correctly answers the five
  questions — can I use this; what might I pay; what is covered or excluded;
  how do the plans differ; what must I confirm — without material false
  assumptions. Recorded as human evidence, never as an automated pass.

**Real-document acceptance case (Doc A, a student travel-medical plan; identity in `REAL_FIXTURES_DIR`):** age 25, F-1 STEM
OPT, US residence, Cleveland OH, 2026-10-23 → 2026-10-31. Expected: residence
conflict prominent; no final eligibility claim; deductibles shown as
selectable; age and network qualifiers kept; missing premium unknown; specific
verification questions; every material statement cited. **Blocked** until an
authorized copy of that PDF is available locally.
