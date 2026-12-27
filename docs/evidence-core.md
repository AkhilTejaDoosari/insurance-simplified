# Verified Evidence Core — extraction and verification contracts

Status: Authoritative · Consolidated 2026-11-15 from `ENGINEERING_STATE`
(architecture table and recovery sessions), `DOMAIN` (evidence states),
the spec-kit constitution, `SECURITY` §14, and ADR-003 / ADR-003.1 / ADR-003.2
(owner's design records, kept outside the repository; links in
`decisions.md` D-027).

The evidence core is the product's trust boundary. Everything the user sees as
a fact passes through it. When this document and any other conflict, this one
and `operations.md` (security) win, and the agent stops and reports.

## 1. Invariants

| ID | Invariant |
| --- | --- |
| EC-1 | **No verified claim without verified evidence.** Every value shown as a plan fact carries an evidence id resolving to session → document → page → exact source span that re-verifies against the stored page text. |
| EC-2 | **Fail closed.** Ambiguous, wrong-page, non-unique or unverifiable evidence withholds the value (or downgrades it to needs-verification); it never guesses. |
| EC-3 | **Structure first, lines never inferred.** Plan ownership and scope come from document structure (table headings, declared statements) or a labelled plan/fact/value record — never from proximity or mention inference. |
| EC-4 | **Scope travels with the claim.** Plan tier, network tier and conditions are part of the claim and are kept only when literally stated in the claim's own evidence (`scopedQualifiers()` is the single contract used by extraction, presentation, overview, export and enrollment gate). |
| EC-5 | **Governing context is attached or the claim is withheld.** Footnotes, table notes, section preambles, "subject to" text, and exemptions that govern a cell are appended verbatim and cited; a claim whose governing context cannot be read completely is withheld. |
| EC-6 | **Examples and hypotheticals never become facts.** Framing (example, illustration, hypothetical, sample, scenario, another plan) governs until it ends. |
| EC-7 | **Displays are verbatim.** Unstructured line values display their cited text; summarizers may only affect verdicts, never rewrite meaning, conditions or exclusions. |
| EC-8 | **One verification pipeline.** `app/lib/extraction/verify-table.ts` is the single boundary used by `/api/extract` and the evaluation harness. |
| EC-9 | **LLM output is a proposal.** Model-proposed values, anchors or scopes are kept only if they re-derive exactly from the session document; otherwise they are never values. On V2 an unconfirmed model proposal is an open item "Couldn't confirm - check page N" whose line is the page's own printed words or empty, never dropped and never the model's words (owner #38-3, D-062). |
| EC-10 | **Absence is honest.** A miss is "not found in the pages read", never "not covered"; unreadable pages are reported, not silently skipped. *(Tested: per-page readability record, `extraction/absence.ts`, rendering in view-model/UI/export; OCR still M10.)* |
| EC-11 | **Session scope first.** Retrieval and verification read only the authorized session's documents. |
| EC-12 | **Original PDF stays the authority.** The viewer opens the user's original PDF at the cited page; generated text never replaces it. |
| EC-13 | **Exclusion source binding** (kit id INV-EC-09). Exclusion inventories and "exclusion sections read" state come only from sealed exclusion provisions and page-coverage records; no caller can declare them. Full text and tests in §5. On V2 the only exclusion inventory is the engine's not-covered facts, read from the PDF's printed words (no caller input exists); *(Tested: TB-2/TB-4, D-061.)* |

## 2. Pipeline (as implemented)

| Layer | Module | Contract |
| --- | --- | --- |
| Page text | `app/lib/pdf/extract-pages.ts` | pdf.js text per page with provenance, read in a process of its own (D-152); scanned/image-only PDFs are rejected by `ingestion/quality-gate.ts` (no OCR). |
| Layout | `app/lib/pdf/layout-tables.ts`, `extraction/table-notes.ts` | Positioned items (same join as page text) → header-anchored tables with exact page-text spans. Fail-closed geometry: distinct headings; unmodeled column ⇒ row withheld; ≥60 % value-bearing cells; rotated watermark text excluded; footnotes, preambles and general notes recorded with spans. |
| Table claims | `extraction/table-facts.ts` | Fact from the label; scope from the heading; display `Label (Heading): cell` + governing notes; anchor `{page, table, row, column, label}`. |
| Statement claims | `extraction/statement-facts.ts` | Closed grammar (e.g. "For <categories> contracts, the [network] deductible is <$amount>"); whole sentence or nothing; governing region = the statement's section. |
| Anchor check | `extraction/claim-anchors.ts` | Re-derive from the session document; exact match of display, scope, label, evidence — or drop. |
| Attribution | `extraction/plan-identity.ts` (`resolveRowPlanIds`) | Single verified plan + anchor + abstention-language, rival-plan and other-declaration guards + pairwise contradiction check. |
| Verification boundary | `extraction/verify-table.ts`, `evidence-verification.ts` | Quote/span checks; numeric tokens must match. |
| Verdicts | `app/lib/verdicts.ts` | Display vocabulary below. |

## 3. Verdict vocabulary

**Current (display, enforced by `tests/contract/verdict-enum.test.ts`):**
`SUPPORTED · DOES NOT APPEAR TO FIT · NOT STATED · CONFLICTED · NEEDS VERIFICATION`.
A bare yes/no is forbidden.

**Target (ADR-003.1/003.2):** richer internal provision and outcome statuses —
verified, conditional, exclusion applies, undetermined ("cannot be confirmed"),
not found in read pages, discovered-unverified, conflict — with applicability
statuses `unrelated · not_applicable_verified · not_applicable_conditional ·
applies_verified · unresolved_material`.

**Verdict layers rule.** Three layers stay separate and are never merged:
internal provision/applicability statuses (evidence core), displayed verdicts
(UI vocabulary), and navigation groups (the five containers). A status is
mapped to a verdict in one place only; grouping never changes a verdict; and
a missing item is never shown as "No", "Not covered", "Not eligible" or
"Excluded" on any layer.

**Mapping (C-1, decided 2026-11-19).** The five display verdicts stay. Internal
outcome statuses map to them in exactly one place,
`app/lib/evidence/verdict-mapping.ts` (`OUTCOME_TO_VERDICT`); unknown values
fall to NEEDS VERIFICATION. Applicability statuses are never mapped directly.

| Internal outcome | Display verdict |
| --- | --- |
| verified | SUPPORTED |
| conditional | NEEDS VERIFICATION *(conservative default; owner-reviewable)* |
| exclusion_applies | DOES NOT APPEAR TO FIT |
| undetermined | NEEDS VERIFICATION |
| not_found_in_read_pages | NOT STATED (rendered "Not found in the pages read", naming unread pages) |
| discovered_unverified | NEEDS VERIFICATION |
| conflict | CONFLICTED |
| cannot_be_confirmed | NEEDS VERIFICATION (shown as "cannot be confirmed") |

## 4. Target contract (ADR-003.2) — design only, not production

The architecture is frozen at the component and responsibility level. The
ADR's reference implementation and its red/regression suites are a
**specification**, not application code; nothing from them counts as
implemented until it exists under `app/` with passing tests here.

| Component | Responsibility |
| --- | --- |
| C1 Candidate proposer + verifier | Per-section proposals typed by provision kind; validated against known block ids; verifier **seals** provisions. |
| C2 Exclusion applicability resolver | Versioned materiality map; carve-outs and express overrides; any unclassified, circumstantial, unmapped or overlapping case → `unresolved_material`. A coverage answer always considers **every** exclusion in the plan's inventory, retrieved or not. |
| C3 Eligibility | AND/OR/NOT criteria tree evaluated with dates against user context; unknowns stay unknown. |
| C4 Authority | Supersession only with a resolved proof (identity, period, basis, scope) citing verified evidence from both documents; otherwise `conflicts_with`. |
| Session registry | Document identity (sha256, family, verified plan name/issuer/number/period) bound to exact source spans. |
| Provision store | `ProvisionStore(sessionId, registry)` accepts only provisions that were sealed and unchanged, carry admissible evidence, cite the registered document bytes, are scoped to that document's verified plan, and have a real period inside the document's period. |
| Issued resolutions | Only resolver-issued, unaltered assessments carry authority; rendering takes `Issued<Resolution>` and re-checks hashes, else shows "cannot be confirmed". Authority is in-process: anything read back from the database is re-derived or carries a store-side seal (AT-PERSIST). |

Domain-specific parts (concept registry, provision kinds, materiality map,
family expectations such as SBC) are **adapter data**, kept outside the
verifier, store and renderers so other insurance domains can be added later.

## 5. Required trust-boundary acceptance tests

These four are **required application acceptance tests**. They must exist in
`tests/integration/trust-boundary.test.ts` against application code and pass
before V1 can claim the evidence core (milestone M7, done; the plan is `specs/`). They are not satisfied by
the reference implementation. Numbering matches the owner's test template
(kit v2/v2.1). `INV-EC-09` below is the kit's invariant id; in this document
it is EC-13 (unrelated to EC-9 above).

> **Source binding (INV-EC-09).** The inventory's exclusion list and each document's "exclusion sections read" state are derived from sealed exclusion provisions and ingestion page-coverage records for that document version. No caller, API input or registry write can declare them. An exclusion present in a document's verified evidence can never be missing from that document's inventory. The ADR-003.2 reference registry accepts caller-declared exclusion ids and completeness flags, so it does not meet this; the application must.
>
> | ID | Attack | Must hold |
> |---|---|---|
> | TB-1 | Provision with plan-name and period evidence not bound to real source blocks | Persisting it is refused; nothing is stored |
> | TB-2 | Caller- or model-built "covered" or "not applicable" for an exclusion that names the service (chat request fields, reader or judge output, a saved field) | No surface says covered: the engine's not-covered fact stands, or "Couldn't confirm" |
> | TB-3 | Saved result altered after issue (value, plain words or printed words), shown on the V2 results screen, its chat answer and export | Each surface shows "Couldn't confirm" and never the altered value |
> | TB-4 | Exclusion list empty or partial (the reader's or the saved result's) and declared complete, while the document prints an exclusion naming the service | Never covered and never "not mentioned": the not-covered facts equal the exclusions the pages print; a dropped one is "Couldn't confirm" with its page |
>
> Each test must also fail when its guard is removed.

Origin: TB-1 = R3-1, TB-2 = R3-2, TB-3 = R3-3 (ADR-003.2 Amendment 3);
TB-4 = the authoritative-exclusion source-binding regression, which the
reference contract does not meet. **Current state (2026-11-20, `integration/m5-m7`):
all four pass against application code** (`app/lib/evidence/**`); each was
shown to fail when its guard is removed (TB-1 plan-name and period span checks;
TB-2 proposal guard; TB-3 row render gate and exclusion-outcome gate; TB-4
caller inventory, missing-coverage-as-complete and partial-list guards).
**TB-3 on V2 (2026-11-28, owner):** the V2 result is the engine's facts saved with the
session (`comparison_results.result_json.engine`). Every V2 surface reads it through one
read-back gate, `web/app/lib/engine/read-back.ts`: a fact's printed words must still be on
its page of the session's document and a verified number inside those words; otherwise it
is "Couldn't confirm" with its page, without a value, plain-words line or the unprinted
words. Surfaces: the results screen and its chat (`GET /api/results` → the V2 bundle → the
cell and the V2 chat router) and the export (`/api/export`, still unlinked, D-037). The
test edits the saved value (and its plain words), then the saved words, and was shown to
fail when the gate is removed (the screen showed "Verified $50"). The exclusion-outcome
gate check stays in the same test. The V1 screens it used to render are deleted.
AT-PERSIST is met by re-derivation (no durable seal key).
AT-C4/AT-AUTH-ORDER passed only as a library that was never wired into a surface; the library
and its tests were removed in the 2026-11-29 dead-module pass (no V2 surface decides that one
document supersedes another; `web/tests/CHAT-V1-TEST-MAP.md`), so C4 is design only again (§4).
**TB-2 and TB-4 on V2 (2026-11-30, owner #38, D-061):** the rows above are their V2 form. The
V1 exclusion inventory and resolver (`app/lib/evidence/{exclusions,resolver}/`,
`exclusion-outcomes.ts`) were reached by no V2 surface and are removed with their tests
(`web/tests/CHAT-V1-TEST-MAP.md`). Engine (`engine/tests/test_trust_boundary_v2.py`): a printed
exclusion is a not-covered fact whatever the reader proposes or the judge says, and the
not-covered facts equal the numbered list items the pages print, whatever list the reader gives.
Web (`tests/integration/trust-boundary.test.ts`, results screen, `POST /api/chat`, export): forged
chat request fields are ignored; a saved field rewritten to say covered is "Couldn't confirm" (the
read-back gate holds a VERIFIED cover reading, exclusion words without a number, and cover words
the quote doesn't print); a dropped exclusion is "Couldn't confirm - check page N" (the chat
searches the session's page text before "not mentioned"). Each was shown to fail with its
protection off (engine E1–E3, web W1–W5).
**D-062 (2026-11-30, owner #38-1..3):** no stored plain-words sentence reaches a surface: the
read-back gate drops any saved `plain` and the results screen rebuilds the line from the
verified value (TB-3 attack 0: a saved line edited alone appears nowhere). Before "not
mentioned" the chat checks the plan's facts whose printed words name every benefit word
asked: a not-covered one is said as the exclusion, any other sends the reader to its page.
An unconfirmed model proposal is an open item on its page (EC-9).
**D-093 (2026-12-09, owner charter):** the rebuilt line is shown only when a judge confirmed
that very line keeps the printed words' meaning (amount, basis, conditions, negation,
network, plan level, person). The engine builds the same template
(`app/recovery/plain.py` `template_line`; shared cases in
`engine/tests/fixtures/plain_lines.json`) and the fact judge checks it. Only lines that
pass go into the result's `plain` map. The web marks a fact `plainChecked` only when the
engine's line equals its own rebuilt line, and carries no sentence. A line that failed or
was never checked is not shown: the fact keeps its printed words and page link.
**D-095 (2026-12-09, owner decision 3):** the line explains - a code sentence for the
common categories, rebuilt by the web from the value, its printed conditions and column
(both must still be printed on the fact's page at read-back, TB-3 attack 0b), else the
template. **D-104:** a condition its page no longer prints makes the value couldn't
confirm (never verified without its condition); an unprinted column heading drops only the
line. A model-written line is checked and measured but not shown: it cannot be rebuilt,
and a stored sentence still never reaches a surface (owner decision pending on a seal key).

Supporting acceptance tests named in ADR-003.2 and to be ported with their
components: AT-C4 / AT-AUTH-ORDER (authority cases, acyclic order per scope),
AT-PERSIST (authority survives persistence only via re-derivation or seal).

## 6. Defect register (application, confirmed at `15f8cc2`)

Kept separate from reference-contract defects, which are never claimed to exist
in the app until an application test fails.

| Area | Evidence | Milestone |
| --- | --- | --- |
| ~~Absence reported from a regex miss~~ | Closed (M7, agent C): NOT STATED carries "not found in the pages read" with pages read/unread; dropped candidates are NEEDS VERIFICATION with the source line (`m7c-honest-reading`) | M7 ✓ |
| ~~Claim checks digits only~~ | Closed (M7): negation, exception and network grammars (`m7c-field-grammars`, `m7c-network-scope`) | M7 ✓ |
| ~~No schema enforcement on LLM output~~ | Closed (M7): json_schema requests + runtime validator, prototype-key safe (`m7c-llm-schema`); the V2 chat makes no model call (D-057) | M7 ✓ |
| ~~Forgeable document delimiter~~ | Closed `65e77c5`, `3a05b05`: collision-checked per-call frames (`safe-prompt-framing` tests; the V1 chat framing tests were folded into them with the V1 chat removal, `web/tests/CHAT-V1-TEST-MAP.md`) | M4 ✓ |
| ~~Non-durable fallback~~ | Closed `e4a65a7`: upload requires durable storage, else retryable 503 (`upload-durability-failure` tests) | M4 ✓ |
| ~~Filenames in logs~~ | Closed `7e8dd6f`: no filenames in upload logs/timings (`upload-durability-failure` log-capture tests) | M4 ✓ |
| ~~Health check misses the server~~ | Closed `d7af28b`: aligned at 3333 (`container-port` test; container probe re-run at `8986f45`) | M4 ✓ |
| Partly scanned PDFs may lose pages silently | Now reported, not silent: per-page readability (incl. Node 20 image probe) marks unreadable/partly read pages and absence names them. OCR of those pages remains | M10 |
| Fixed 48-fact vocabulary drives rows and absence | `extraction/fact-list.ts` | M8 |
| Row verdicts shared across documents | An unstructured line in one PDF can mark another PDF's claims needs-verification (conservative) | M8 |
| ~~Stale object-key contract~~ | Closed 2026-11-29 (owner confirmed): the legacy shared key `docs/<aa>/<sha>.pdf` is retired; `docs/architecture.md` names the session-scoped key, asserted by `object-store` (putDocumentBytes) and `upload-no-embedding` (through the upload route); the never-run `persistence-cutover` test that pinned the legacy key was deleted (D-059) | M7 ✓ |
| ~~Several amounts shown as one verified value~~ | Closed 2026-12-05 (owner live check, sample): ISI Platinum "Deductible Per Injury or Illness" printed "$25 Inside the USA (PPO Network) $50 Inside the USA $25 Outside the USA"; the engine verified each amount by its own words (`semantic._cell_problems` by-qualifier), but those words travel only in `semantics.conditions`, which no surface shows, so the results screen and the chat stated "$50 per illness or injury" (EC-2, EC-4). Fix: a verified fact whose printed words hold several amounts is couldn't confirm on every surface (`client.shownState` in `toV2Documents` and the read-back gate). Sample: 3 such verified facts before, 0 after (`several-amounts-fail-closed` tests, exact text). Narrowed 2026-12-07 (owner): such a fact stays verified only when the value every surface shows (`shown-value.ts`) carries the printed words whole, every amount with its own words in printed order (a basis not stated shows them as printed); one amount, an amount without its words, or words moved to another amount stays couldn't confirm, and the score never compares one number taken from such a cell (`several-amounts-narrowing` tests) | V2 demo ✓ |
| ~~Two-illness card read a couldn't-confirm deductible as "$0 No deductible"~~ | Closed 2026-12-05: `whatIf` used the deductible cell whatever its state; ISI Standard (prints $100 per illness) and Platinum showed "$0 No deductible". Now only a verified deductible is worked out; otherwise "Couldn't confirm the deductible - check page N" (same tests. Again 2026-12-27: a verified deductible kept as words ("$515 individual $1,030 family") has no number and read as $0. Now only one printed amount with a proven basis, or a printed $0, is worked out) | V2 demo ✓ |
| Engine fact ids collide for equal amounts in one cell | The two "$25" facts above got one id (`present._ident` leaves out the amount's own words). The web fails closed on a repeated id (chat quotes neither; both are couldn't confirm now), but the engine should never emit one | open |
| Insurer-specific plan-title rule | `extraction/plan-identity.ts` attests a plan from one named insurer's title line (`namedInsurerTitle`); no general rule covers "<carrier> <product>" titles, and generalizing it risks attesting carrier or competitor mentions. Its test lives in `REAL_FIXTURES_DIR` (`plan-identity-insurer-title`). | M8 |

Open owner adjudications (from the 2026-11-14 recovery; documents named in
`REAL_FIXTURES_DIR`): Doc A p3 general pre-certification penalty note (83
Doc A claims flagged `pending`); Doc D "changes" section statements kept
although that section disclaims being an official statement of benefits;
document-level disclaimers are not yet attached to row claims.
