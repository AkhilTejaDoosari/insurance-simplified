HISTORY — not a plan; the plan is specs/

# V2 implementation progress — extraction accuracy workstream

Concise running record. One entry per session; newest first. Benchmark numbers come only
from `engine/evaluation/score_keys.py` (frozen, sha256 `f338608f…cce4f37c`) on the private
keys; nothing here is a held-out result.

## Workstream order (owner, 2026-11-27)
1. Reuse the existing reader outputs for the 37 validation PDFs (no re-extraction).
2. Fix known verifier deficiencies.
3. Measure each fix against the answer keys (critical recall up, false verified stays 0).
4. Attribute what is still missed: reading gap vs verifier rule vs semantic gap.
5. Add Nemotron (text) and Claude (page image) recovery one step at a time, only for the
   classes step 4 shows a model can fix; model output is a candidate, the verifier decides.
6. External repos (RAGFlow, Docling, LlamaIndex, OpenContracts, Haystack, SureEV) only as
   targeted source reads for a named unresolved problem.

## Baseline (R6, 2026-11-27, keys v1.1 draft, 17 validation SBCs)
Critical recall 348/454 · false verified 0 · oracle union of readers 437/454 · restrictions
attached 0/141. So: 89 keys are a verifier gap (a reader read them), 17 are a reading gap.

## Session 2026-11-29 (m) — owner answers applied; P6 merged; P4 to 66/460

Lead with subagent lanes. **Privacy:** `DELETE /api/upload` and failed uploads run the ordered
deletion; 24 h lifetime with read-side refusal and an hourly sweep from GitHub Actions (D-054);
migration 0009. **Keys:** SBC final (`bab02f1`), per_incident split (`cb468d4`); scoring of
bases the contract can't hold (D-052). **Engine:** the 5 P3 false verified fixed (D-051); spend
cap required (D-053); P4 slices D-055, D-056, D-058. **Chat:** V2 router in the web app, no
model, label-match guard, V1 retrieval removed (D-057). **Numbers (saved replies, $0):**
brochures 0 false verified, core recall old 53/532, owner 66/460; SBC 399/454, 0 false
verified, 0 wrong basis. **Open:** Gemini/Groq rerun at a quiet hour (e4a351 p6–11, f649df
p8–10); KodeKey reset unconfirmed, so no Claude reads.

## Session 2026-11-29 (l) — lead with subagent lanes: CI green, keys final, P3, P7a, P8

One lead session; lanes ran as subagents in worktrees and the lead merged one at a time.
**P0 done:** web license check allows OFL-1.1 for `@fontsource*` only (D-050); CI green on
`aa9dbad`. **P2:** brochure keys final with the owner's answers (corpus `6962db6`;
disagreement 2/14 questions, 27/102 reviewed lines); SBC basis turned into 9 questions
(`answer-keys/sbc_basis_review.md`), not applied. **P3:** `evaluation/score_brochures.py`
replays the D-049 run (saved replies, 0 model calls): verified 49 + 1 not covered as hand
checked, but **5 false verified under the final keys** (3 deductibles without the header's
"Per Person", 2 Platinum $750 two-basis values shown per incident) - handed to P4. **P7a:**
fonts, upload checks, email drafts, find page, phone panels, 1366 px check; 24-hour notice
not shown (no 24 h deletion exists) and the live 24 h claims removed. **P8 (code only):**
rate limits, daily spend cap (fail closed), deletion in the documented order (not yet wired
into `DELETE /api/upload`, which has a privacy defect), Terraform skeleton; nothing deployed.

## Session 2026-11-29 (k) — WP6 plan levels and person columns (D-049)

Owner approved WP6 with a contract change. **Done:** `Extraction.plan_levels`,
`qualifiers.covered_person`, level-specific facts with their printed header as evidence;
columns proven by ruled cells (merged cells apply to each level) or, without rules, by
alignment and filled neighbours; level headings and persons printed inside a cell stay
couldn't confirm. Web: each printed level is a plan of its own (shared values under every
level), person values on their own labelled row, the read-back gate re-checks level and
person labels. Tests `engine/tests/test_wp6_plan_levels.py` (each rule checked to fail
with it off), web unit + one e2e. **Measured** (saved Claude replies, nothing sent to
Anthropic; Groq 6 calls - 3 answered, 3 failed - only for facts not judged before;
Nemotron 1): SBCs 395/454, 0 false verified, basis 95 correct / 172 not stated / 0 wrong.
Brochures: 4f437c 6 verified / 12 couldn't confirm, e4a351 27 verified + 1 not covered /
83 (14 Standard, 14 Platinum), 9f0351 2 / 7, ada8c8 10 / 18, f649df 4 / 14 (1 basis not
stated) - **every verified value hand-checked against its page (number, label, plan,
person, basis): 0 false verified.** The hand check caught "$500,000 Student / $100,000
Dependent" shown without its person; rule 4 above now holds it. Brochure answer keys not
used. **Open:** plan family names and document classification; "$750 Period of Coverage
Limit per Injury" reads as per injury (a limit's name is not a basis, D-046).

## Session 2026-11-29 (j) — D-048 fail-closed rules; brochures 0 false verified

Owner: fix on top of (i), fail closed, no contract change. **Done (D-048):** values under
plan/plan-level/person columns are couldn't confirm (verified and not covered); a basis
printed in a heading above the amount or in a governing line of the document keeps it
from "not stated" (couldn't confirm unless its own words print one); an amount printed as
a condition ("after $N deductible") fails the cell; lead-ins never qualify the previous
amount; bare percentages need share words in the label or value. Tests
`tests/test_owner_rules_2026_11_29.py`, each checked to fail with its rule off.
**Measured:** SBCs 395/454, 0 false verified, basis 95 correct / 172 not stated / 0 wrong.
Brochures (saved Claude replies, nothing sent to Anthropic; Groq 3 calls, Nemotron 0):
4f437c 6 verified / 12 couldn't confirm, e4a351 0 / 92, 9f0351 2 / 7, ada8c8 10 / 18,
f649df 4 / 14 (1 basis not stated) - **all 22 verified values hand-checked against their
pages (number, label, column, basis): 0 false verified.** **Open:** plan-level columns
(WP6); a heading basis that applies to some rows only is never used (couldn't confirm).

## Session 2026-11-29 (i) — D-047 basis rules measured; brochure hand check

D-047 in code (`per_trip`, `not_stated`, SBC term rules on SBC documents only, no
copay/coinsurance term rule, judge replies cached per fact). **SBCs (no model calls):**
395/454, 0 false verified; basis scored against the draft key column
(`evaluation/score_basis.py`): 95 correct, 173 not stated, **0 wrong basis** (36 values
shown verified with a wrong basis at 96b3e23; 165 code readings with a wrong basis at
b52fb11). **Brochures** (saved Claude replies only - nothing sent to Anthropic; Groq judge,
Nemotron backup; run resumed once from the saved replies): 4f437c 17 verified, e4a351 63,
9f0351 11, ada8c8 24, f649df 15. **Hand check of all 130 against their pages found false
verified (60), all newly verified by `not_stated`** (each was couldn't confirm at b52fb11):
e4a351 53 monthly premium cells shown "basis not stated" under a printed "Monthly rates"
heading, without their Student/Spouse/Child column or plan; e4a351 4 Platinum-column
values shown without a plan (the contract `Fact` carries no column: `present.py`); ada8c8 2
amounts shown "not stated" where a governing line on the page prints a per-certificate-period
basis; 4f437c 1 deductible amount printed inside a copay cell shown as the office-visit
value. **Open:** a printed table heading or
governing basis must make `not_stated` unclear; a plan/person column the contract cannot
carry must not verify; multi-amount cells; Rx tier qualifiers shifted by one (9f0351, all
$0). App push held for owner decision; superseded by (j).

## Session 2026-11-28 (h) — fail-closed column, basis and negation rules (D-046)

Owner: fix the rules so false verified is 0 in code, whatever the judge says; no new model
calls. **Done:** (1) a column heading must sit in the table's header row - a row above it in
the same table that splits its strip refuses it (`header_not_in_header_row`); spanning
plan cells stay unconfirmed; (2) basis from the amount's own statement only (cells split at
full stops, semicolons and "Illness:"-style lead-ins), "each … visit" and "a day" read,
"per trip" / "per certificate period" unclear (no contract value), "Period of Coverage
Limit" not a basis, two bases unclear, no governing-text fallback, and a quote that prints
an amount can no longer pass as printed text; (3) a negation with until / for the first /
unless / except / after N months / waiting period fails the code reading and keeps the
condition. `brochure_run --no-calls` replays saved replies only. Tests on e4a351, ada8c8 and
4f437c geometry with made-up words (`tests/test_owner_rules_2026_11_28.py`); each fails
with its rule turned off (checked one rule at a time). Two existing tests changed with the
owner's rule: per-trip was asserted as per coverage period (now unclear), and the headed
age bands ("$50,000", no printed basis) were asserted verified (now couldn't confirm; the
heading rule is kept by a printed-basis variant that must verify).
**Measured, no model calls (dummy keys; only saved replies):** SBCs 395/454, 0 false
verified (unchanged; 13 more SBC facts now fail the code reading - 5 ambulance cells,
4 of them "$15 copayment/trip" / "$375 Copay / trip" that had read as per period of
coverage, and 8 prose quotes with amounts but no printed basis). Brochures: 4f437c 11
verified, 7 couldn't confirm, **0 false verified** (all 11 checked against page 2, each
under its own network heading); e4a351 0 verified, 33 couldn't confirm (the 12 earlier
values are refused by the header-row rule, the ER line by its basis, Pre-existing Platinum
by its condition); ada8c8 0 verified, 28 couldn't confirm - 17 lines print an amount with
no printed basis ("Up to $300 …", "$1,000,000", the age bands, "per covered trip"); 11
pass key 1 and the code reading but the saved judge replies no longer match their batches
(new judge calls needed). False verified 0 on all three.
**Open:** a per-trip basis in the contract (web labels) if wanted; applying a proven spanning
cell to each plan; the SBC term rules (copay/coinsurance → per incident, deductible → per
year) still apply to every ruled table, including student plans such as 4f437c; judge
replies cached per batch, so a changed batch re-asks every fact in it.

## Session 2026-11-28 (g) — free test providers (Gemini reader, gpt-oss judge on Groq)

Owner: Gemini and Groq for testing on public validation brochures only (D-045).
**Done:** `app/providers/{compat,google,groq}.py` (one Chat Completions call shared with
OpenAI); `google`/`groq` refused by code for any non-public document
(`policy.PUBLIC_DOCUMENTS_ONLY`, not configurable; `/v1/extract` consent cannot name them);
model id checked with one free model-list call (`models/gemini-3.8-flash`); Gemini family
`google-gemini`, a judge of unknown family never confirms a model's fact; 429: short waits
retried within max_attempts, a daily cap or a wait over 60 s stops at once; 503/529 after
the retries = overloaded, not called again for the document; Groq's schema-rejected output
(`json_validate_failed`) is bad output, not a refusal; backup judge (Nemotron) for batches
the judge could not answer; `brochure_run --reader gemini|saved-claude --judge groq
--backup-judge nemotron` (one document at a time, exit 3 at a cap or overload, resumes from
the saved replies). Fix found by hand-checking: the same words printed in two columns
shared one verified fact id, so one cell showed the other's column (now one id per cell).
**Measured (all values checked by hand against their pages):**
* ada8c8, saved Claude replies (no call to Anthropic) + Groq judge: 28 lines → 27 verified,
  1 couldn't confirm (Hospital Indemnity, judge rejected). The 3 heading-fixed age-band lines
  and the earlier 4 are all verified. 26 correct; 1 wrong basis: "Deductible $250 per covered
  trip" is stored as per period of coverage (existing rule maps per-trip to the coverage
  period; on a MultiTrip plan the two differ). Calls: Groq judge 3; Claude 0 sent (2 saved
  text replies read; 2 plain-words requests not in the saved replies, not sent).
* Gemini + Groq on the 5 brochures: **incomplete** - Gemini made no successful call
  (4f437c: timeout; e4a351: 503 "high demand"), the run stopped cleanly with 9f0351, ada8c8,
  f649df not started. The verified values come from the local readers only:
  4f437c 11 verified / 7 couldn't confirm, values all correct (1 column label wrong before
  the id fix, 0 after); e4a351 12 verified / 2 not covered / 30 couldn't confirm - **all 12
  verified carry a wrong column header** (page 7: the section title "Pre-certification/
  Pre-existing Conditions"; page 8: a value, "Up to the Period of Coverage Limit"; the
  printed header row is "Standard | Platinum Plan" and the cells span both), the ER line
  also reads "$250 … for each Emergency Room visit" as $250 per period of coverage, and
  "Pre-existing Conditions — Platinum: excluded until 6 months of continuous coverage" is
  shown as not covered without its waiting-period condition. Groq judged 20 of these
  facts, Nemotron (backup, after a Groq failure) 7. Spend $0.00.
**Open:** a column header must be proven (not a section title, not a value; spanning plan
columns named); a cell with several amounts takes each amount's own basis; a
waiting-period exclusion is not "not covered"; rerun Gemini when it is not overloaded.

## Session 2026-11-28 (f) — WP5 background jobs

Owner: migration 0008 approved; worker through the web's internal API (D-044); no paid
calls. **Done:** `db/migrations/0008_extraction_jobs.sql` (+down, README, schema.sql):
table, leased claim with `FOR UPDATE SKIP LOCKED`, heartbeat, finish, idempotent
cancel/retry, attempts → `too_many_attempts`. Web: job store (Supabase REST), internal job
API for the worker (service token, lease-holder checks, result shape check, 5 MB cap),
`/api/jobs/[sessionId]` (+cancel, +retry; assembles and saves the result when all jobs
ended), `/api/extract` enqueues behind `ENGINE_JOBS=1`; reading screen follows each
document's stage, cancel, resume after reload. Engine: `app/jobs/worker.py` (claim → PDF →
the same read as `/v1/extract` with stage heartbeats → finish; cancellation; lease loss).
**Verified here:** engine worker tests (lifecycle, cancel, retry, kill-mid-job recovery,
attempts, lease loss); SQL against local Postgres (no double claim, lease takeover, late
report refused, idempotent cancel/retry); internal API unit tests; browser tests for
stages, cancel and resume; acceptance on dev fixtures: upload → 202 → worker → 3/3
completed → reload 200 (no model). **Not done:** worker hosting and restart policy (WP12);
a retried read starts the document over (no checkpoint reuse inside the read).

## Session 2026-11-28 (e) — benefit headings for generic row labels

Owner: a value shown without its benefit heading is a label error (the 3 ada8c8 age-band
values count as wrong). **Done (no paid calls):** a row label that doesn't name the
benefit on its own (age bands, person levels, "Each", network/drug tiers, "Death", "Loss
of …", a bare "Maximum", "Student"/"Spouse" …; `labelled.generic_label`) carries the
printed section heading it sits under, proven from the layout like a column header
(`labelled.section_heading`: sibling rows at the label's indent, then a less-indented
line in the label column with no value of its own; wrapped headings joined). Label shown
and judged: "Common Carrier Accidental Death — Ages 18 through 69". No provable heading:
`heading_unproven`, couldn't confirm with its page (brochure lines, and table rows with a
generic label and no printed group row). Test on ada8c8's geometry with synthetic words
(`tests/test_section_headings.py`) fails with the rule removed. **Saved replies only:**
the 3 now carry the heading; they show couldn't confirm because the saved judge replies
were for the old label (re-judging them is about one GPT call). Other brochures unchanged
(4f437c 9 verified, 9f0351 2). SBC local baseline unchanged: 395/454, 0 false verified.

## Session 2026-11-28 (d) — brochure re-measure attempted; gateway still over budget

Owner: model access back, re-measure the 5 brochures under the new rules ($5 hard stop).
**Added:** a cumulative spend cap for testing (`ENGINE_SPEND_CAP_USD` + ledger file;
reserved before every call, a hard stop across documents and runs) and
`brochure_run --sha` to pick documents. **Result:** KodeKey still refuses every call for
the configured key (422 budget exceeded, $15.18 of $15.00; the key in the env files is
unchanged), so only saved replies counted: 4f437c 9 verified / 9 couldn't confirm,
9f0351 2 / 7, ada8c8 7 / 21, e4a351 0 / 106, f649df 0 / 18; $0.00 spent. All 17 verified
values (review list) checked by hand against their pages: 0 false verified; 3 ada8c8 values
("Ages 18 through 69 $50,000" …) are right for their printed rows but the label lacks
the "Common Carrier Accidental Death" heading. Real flow on / not run (measurement
incomplete).

## Session 2026-11-28 (c) — graceful refusals, explicit engine deadline, TB-3 on V2, V1 deleted

Owner: KodeKey budget fixed until its monthly reset — no paid model calls (fakes and saved
replies only).

**Done:** a provider that refuses (budget/402/422, 429, auth, timeout) never fails a read:
the engine stops calling it for that document, charges nothing for a request rejected
before any work, returns the readers' facts (couldn't confirm with their page unless both
keys passed) and `checks_incomplete` with short reason codes; the V2 screen says "Some
checks couldn't run right now" (reading and results), never an error page. The web→engine
call no longer uses fetch (which stops at 300 s): node:http with one deadline = the
engine's 900 s limit + 60 s, and a plain message when it is hit. TB-3 moved to V2: the
results screen, its chat and the export read saved V2 results through the read-back gate;
the test edits the saved value, plain words and printed words, and fails without the gate.
`evidence-core.md` §5 updated. V1 deleted: `app/components/{ClassicApp, UploadDropzone,
AdaptiveResults, ResultsV2, PolicyViewControls, ChatPanel, WelcomePage, ContextInputs,
ChecklistFlow, ComparisonTable, ConditionalValue, VerdictBadge, VerifyContact,
PersonalizedOverview, InsurerQuestions}.tsx`, the 13 skipped V1 browser specs and their
fixture, and the 12 unit test files that only rendered those components.
**Verified here:** engine 272 passed / 1 skipped; web unit 1,416 passed / 22 skipped; e2e
15 passed (local Supabase), 0 skipped; tsc; build; docker build engine and web.

## Session 2026-11-28 (b) — owner decisions recorded, branch pushed

Owner: approved the `/demo` deviations (D-040), GPT-5.5 through KodeKey as the judge of
Claude's proposals with `openai` in the retention record and `ENGINE_CLOUD_PROVIDERS`
(D-041), the stricter single-column rule (D-042), and the $1 per-document cap for testing
only (D-043; D-036's production cap later). Later, WP12: a durable token-ledger path and
moving TB-3 fully to V2 (then V1 is deleted). Work committed in logical commits and
pushed to `origin/integration/recovery-r7` (not merged). `engine/.env.example` lists the
model variables by name.

## Session 2026-11-28 — key 2 in /v1/extract, match score, plain words, saved results

Owner (2026-11-28): judge = Claude for reader facts and GPT-5.5 through KodeKey for
Claude's facts (D-034: never the same family; Nemotron excluded); V1 screens "hide, delete
later" (TB-3's UI leg still renders them). Earlier the same day (one branch, not committed):
the demo ported to `/demo`, Claude text recovery in `/v1/extract` ($1/document cap), the
category dictionary `us-1` (synonyms only), and the V2 screens at `/` on engine results.

**Done:** both judges inside `/v1/extract`; proposer family from the model name (the old
stage rule treated Claude text proposals as Nemotron); plain-words line per VERIFIED fact
(Claude, from label + quote only, code-checked); cumulative Claude token allowance
(`ENGINE_CLAUDE_TOKEN_CAP`) and per-provider token/cost report; fail-closed reading rules
(header-as-value, unclear-basis readings, trip basis, brochure lines from printed basis
words only); single-column brochure lines (`labelled.single_column`). Web: match gauges as
the demo's `score()` with verified values only (a value whose kind isn't an amount, and
"ER with no per-visit cap", are not compared: scored as not met); the engine's plain line
replaces the web templates; results saved with the session (`comparison_results.result_json.engine`,
no migration) and shown again on reload through `GET /api/results/[sessionId]`
(capability-checked) after a read-back gate (quote still printed on its page, value inside
its quote, else couldn't confirm); `/classic` no longer routed (component kept).

**Measured:** SBCs (17, Claude judge): 395/454, 0 false verified, 89 keyed facts pass both
keys, 0 presentable false verified. Brochures (20, both judges, before the reading rules):
460 quotes, 0 off-page, 100 verified, 76 plain lines, $6.40, max $0.86/document. Then the
KodeKey account budget ran out ($15.18 of $15.00): every further call is refused (422).
**Not measured:** brochures under the new reading rules (judge requests changed; refused).

## Session 2026-11-27 (f) — WP5 started: the app calls the engine

Owner: Nemotron free tier measured unusable (in ~2 h: 15 calls, 12 timeouts at 547 s,
1 output cut off, 2 ok); "make it exist first"; go-ahead for WP5.

**Done:** engine `POST /v1/extract` (service token; PDF body ≤ 25 MB; OpenDataLoader +
pdfplumber in the sandbox; no cloud model; nothing stored) returns contract facts plus
the exact printed words and column of each, and open items ("check page N").
Couldn't-confirm facts now carry their evidence span (no value: nothing interpreted);
each printed cell has its own fact id (columns had collided). Web adapter
`app/lib/engine/client.ts`, used by `/api/extract` when `ENGINE_URL` and
`ENGINE_SERVICE_TOKEN` are set; only two-key facts map to SUPPORTED, everything else
to NEEDS VERIFICATION (`not_covered` too, pending an owner decision); the existing
verification/seal/render gates still run on the result.

**Verified:** engine pytest 198 passed / 1 skipped, ruff, mypy; contract regenerated;
web 1,466 passed / 22 skipped (DB suites SKIPPED: no database here), tsc, build. Real
SBCs through the HTTP route: 6 pages in 7 s, 97/97 facts with exact quotes; 64/64 on a
second. **Not done:** jobs table + worker, PDF bytes from durable storage (extract
reads the local copy, so it works in one local process, not across serverless
instances), browser e2e, the judge run (until then every fact shows "needs
verification" with its printed quote and page).

**Then — WP11 step 1 (owner: "start the UI"):** the locked palette as the app's tokens,
light only (`color-scheme: only light`; dark-mode CSS and the theme toggle removed), the
red/blue/green header stripe, the cobalt-underlined marker in the PDF viewer. Finding:
the locked pair signal #CF3043 on #FDE9EB is 4.34:1, below the AA the same doc requires;
"not covered" text uses #B42536 (5.53:1) pending owner confirmation. Two e2e tests that
required a dark page now assert the light-only rule (D-038). e2e on the two touched
specs: 2 passed, 4 failed — the same 4 fail on the commit before (pre-existing: mocked
upload/compare flows). Web unit 1,466 passed / 22 skipped, tsc, build. Screenshots
(desktop, phone) sent to the owner. Fonts and the results layout not started.

**Then — results screen V2 (owner: "this is not our design"):** the V1 render gates drop
every engine fact (they only accept V1 claim proofs), so engine results now reach the
browser beside the table: the route registers each printed quote as session evidence
and returns `engine.documents`; `ResultsV2` renders them (sidebar, ≤5 columns, groups,
badges, printed words, page links into the existing viewer, counts, confirmed gauge,
open lines, contacts). **Evidence fix:** the shown quote for a multi-line cell took in
the neighbouring column's words (page-text span); it is now only the words inside the
cell (`box_text`), or the clause's verified text. Not built: match % (needs WP9), the
importance filter (needs WP7), cross-document label matching (WP7: rows group only on
identical printed label + column), reload keeps only the V1 view (engine facts are not
persisted yet). Engine 199 passed; web 1,469 passed / 22 skipped; build; e2e unchanged.

## Session 2026-11-27 (e) — first real model run, interrupted; runner made faster

Owner's first run on the Mac: setup, probes (NVIDIA and Claude through KodeKey, PDF input
accepted) and the local stage passed (395/454, 0 false verified, $0). The Nemotron text stage
ran one document at a time with no terminal output, about 12 min per document (5/17 after an
hour), and was stopped for travel. Finished replies are in the model cache; nothing charged.

**Added:** per-call progress lines (stage, provider, page numbers, status, seconds, tokens,
cost; never document text), shown in the terminal and the stage log; `--jobs` (script
default `EVAL_JOBS=4`) to run documents concurrently, since model stages wait on the
provider. **Verified here:** `--jobs 1` and `--jobs 4` give identical reports on the 17 SBCs
(395/0) apart from timings; the spend ledger never exceeds its cap under 8 concurrent
reservers. pytest 186 passed, 1 skipped. **Not yet measured:** any model stage result.

**Then (owner: "hard way", KodeKey meters tokens):** a Claude token allowance
(`ENGINE_EVAL_CLAUDE_TOKEN_CAP`, cumulative file-locked ledger, reserve worst case per
attempt, settle to reported usage; Nemotron not metered; Claude stages refuse to run
without it). Script order: local → Nemotron **and** the Claude judge on the local facts
at the same time → Claude page-image pilot on 3 documents → projection of the rest from
measured tokens (stops if it does not fit) → visual → judged. Judge batches put
reader-found facts first, so the final stage reuses the earlier judge replies (test fails
without it). Script control flow dry-run with a stand-in `uv` (no cap / fits / does not
fit). Local baseline unchanged (395/0). pytest 195 passed, 1 skipped.

## Session 2026-11-27 (d) — model and judge measurement, prepared

Owner approved the push (branch only) and real model + judge measurements on the
existing artifacts, $25 cumulative cap. This workspace has no provider keys and no
route to build.nvidia.com, so the run is the owner's: `engine/scripts/run_model_eval_mac.sh`.

**Added:** `evaluation/eval_env.py` (finds the configuration in existing env files;
refuses non-NVIDIA gateways for Nemotron and other models; never prints a value; the
privacy declarations must be given); Claude probe through the Models API (no tokens);
a Nemotron judge for facts Claude proposed (the same-family rule otherwise blocks them);
presentable-fact correctness metrics; `evaluation/compare_runs.py` (before/after table,
exit 1 on any false verified fact). The script pins the 17 public validation SHA-256s,
checks the reader cache fingerprint, requires the baseline (395/0) before any paid call,
and checks the remaining ledger before every stage.

**Verified here:** `--local-only` end to end (baseline 395/454, 0 false verified, 1,144
couldn't confirm, cache byte-identical after a rebuild from the corpus's Docling output);
missing configuration and a failing probe both stop before any stage. pytest 175 passed.

## Session 2026-11-27 (c) — remediation part 2: prose, key 2, visual, governing context

Owner (2026-11-27): part 1 accepted subject to code review; R6 kept. Priorities: prose
clauses, key 2, visual review states, targeted model recovery on existing artifacts,
governing context via the existing RAG approach, incremental measurement.

**Done** (all on `integration/recovery-r7`, local commits)
- **P0-01 prose clauses** (`recovery/clauses.py`): own representation and verifier.
  Failure-driven: 55 of 80 SBC "Important Questions" answers were missed because
  "Answers" sits in a dark header band with no rule under it. Ruled Q&A: whole anchor
  cell → whole adjacent cell, single value cell per row (benefit rows stay table facts),
  column only when printed on the header row; unruled: heading line → whole block.
  Reader table cells never verify as prose on unruled pages.
- **Key 2** (`recovery/semantic.py`): code reading from printed words (kind, number,
  basis, tier, level, negation, conditions; compound cells per qualifier) + a judge of
  another family that can only confirm/reject fields; strict batch parsing; the judge
  alone never confirms. `presentable_as_verified` = key 1 + key 2 + no open conditions.
- **P0-03 scanned pages** (`recovery/visual.py`): visual proposals → `review_required`
  items with page/model/prompt/image-hash provenance; never verified.
- **Model recovery prep**: proposals v2 with prose clauses; opt-in routing of pages
  with unproposed printed amounts; `evaluation/build_reader_cache.py` (existing
  artifacts, byte-identical cache); run script replays `READERS_DIR`; `--judge`.
- **P1-01 governing context** (`recovery/governing.py`): mirrors web RAG chunk/BM25/RRF
  (k=60), structural second leg, no embeddings; in-document references located,
  external ones labelled, exclusion matches go to the judge only (measured over-flagging).
- **Contract output** (`recovery/present.py`): engine facts → `schemas.facts.Fact`;
  the contract validators enforce both keys.

**Measured** (17 validation SBCs, keys v1.1 DRAFT, local stages, no model calls):

| Metric | Part 1 | Now |
|---|---|---|
| Correct keys (table + clause) / false verified | 348 / 0 | **395 / 0** |
| Clause facts: correct / false / unkeyed | — | 47 / 0 / 22 |
| Of the 30 previously unflagged missed keys | — | 12 recovered |
| Verified facts passing the code reading (key 2, layer 1) | — | 1,041 / 1,153 |
| Facts presentable / contract VERIFIED | 0 | 0 (judge not run) |
| Open conditions: governing unverified / xref unresolved / external | 293 / 192 / — | 293 / 94 / 86 |

**Checks:** ruff, format, mypy strict, pytest 168 passed / 1 skipped, licenses ok.
`docker build engine` SKIPPED (no Docker in the build workspace).

**Blocked on the owner:** model measurements (no provider keys here): run
`run_recovery_eval.sh` with `READERS_DIR` (cache from `build_reader_cache`); judge
runs show how many facts become presentable. Student/travel keys still missing (P1-02):
the unruled prose path is tested only on synthetic pages.

## Session 2026-11-27 (b) — independent review remediation, part 1

Review (2026-11-27): architecture approved, production integration not approved; P0-01…05,
P1-01…02 required. Branch `integration/recovery-r7` (base `afa56c5`).

**Done**
- **Consolidated** R7 patch + recovery-engine patch (only overlap: this doc's round 4).
- **R7 measured** on rebuilt reader outputs (Docling from the private-corpus cache,
  OpenDataLoader + pdfplumber run locally; no re-extraction of Docling). R6 reproduced:
  348/454, 0 false verified. R7 348/0, R7b 348/0, R8 170/**36 false verified** - all
  rejected under the pre-set rule; verifier stays R6. Details: `parser-evaluation.md` 4a.
- **P0-05 budget**: CLI cap reaches `RunLimits`; pre-call worst-case reservation against
  the document cap and a cumulative file-locked spend ledger ($25 default); retries and
  post-billing rejections charged; uncapped paid calls refused; no uncapped run in
  `run_recovery_eval.sh`.
- **P0-04 open conditions**: `VerifiedFact.open_conditions` + `semantic_confirmed`
  (key 2, unset); `presentable_as_verified` is false for every fact today.
  "Why This Matters" is governing text; group-label footnote markers linked.
- **P0-02 coverage**: every printed amount is verified / rejected / conflicting /
  not_extracted / unresolved, independent of parsers; `not_stated` only on proven absence.

**Measured** (17 validation SBCs, keys v1.1 DRAFT, local stages only, no model calls):

| Metric | Value |
|---|---|
| Correct keyed facts / false verified (keyed) | 348 / 0 |
| Verified facts with no key (correctness not measured) | 1,145 |
| Restricted correct keys (92): attached+matching / flagged open / attached, not matching key text / silent | 61 / 16 / 13 / 2 (was silent 28) |
| Facts presentable as fully verified | 0 (key 2 not built) |
| Printed amount-lines: verified / rejected / not_extracted / conflicting / unresolved | 731 / 337 / 86 / 8 / 6 |
| Missed keys on a flagged line | 76 / 106 (30 unflagged: mostly text answers without an amount) |

"0 false verified" covers keyed facts only; the 1,145 unkeyed verified facts are not shown
to be correct.

**Checks:** ruff, ruff format, mypy strict, pytest 126 passed / 1 skipped.

**Open (next session, in review order):** P0-01 prose-clause evidence path (also covers
the 30 unflagged text answers); P0-03 visual proposals with visual provenance, kept
review-required; then targeted Nemotron/Claude runs under the ledger; P1-01 governing
context via existing RAG; P1-02 student/travel fixtures. Key-side review: 2 restriction
cells are annotations ("Nested table inside the Answers cell").

## Session 2026-11-27 (a)

**Done**
- `evaluation/attribute_misses.py`: puts every missed key into one class
  (`no_reader_bound`, `verified_not_fact`, or the blocking verifier reason). Separate
  module, so the frozen scorer is untouched. Test: `tests/test_attribute_misses.py`.
- **R7** (`app/reconcile/verify.py::_leads_header_cell`): R6 rejected a header element
  shorter than 60 % of its printed cell. That also rejected the common case of a reader
  keeping only the first line of a two-line header ("Network Provider" of "Network
  Provider (You will pay the least)"). R7 accepts the short element only when it opens a
  ruled cell that holds no amount and is the topmost cell of its column strip; the fact's
  header is still the full printed cell. A word opening a data cell stays rejected.
  Tests: two new cases in `tests/test_reconcile.py`, both fail on the R6 code and pass now.

**Checks:** ruff, mypy strict, pytest 78 passed (75 before).

**Decision:** R7 stays on its branch until scored on the keys. Adopt only if false
verified stays 0 and critical recall rises; otherwise revert and record the result.

**Blocker:** this session could not read `insurance-corpus-private` (access to the repo
was refused), so R7 is not measured yet and nothing was pushed.

**Next task:** run `attribute_misses` and `score_keys` at R6 and at R7 on the stored reader
outputs; record both rows in `parser-evaluation.md` round 4; then fix the largest
remaining verifier class (expected candidates: `verified_not_fact` from the R3
row/column agreement rule, `cell_continues_on_next_page` from R4).
