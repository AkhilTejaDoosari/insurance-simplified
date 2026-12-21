# PROGRESS — the one board

**Updated:** 2026-12-21 · **Goal now:** ship V2.0 with reduced scope (D-137, next section).
This file is the only plan and status board. Every coding agent reads it first and updates
**only its own phase block**. History of finished sessions lives in
`docs/v2/implementation-progress.md`; rules live in `docs/`. `docs/roadmap.md` §0 points here.

---

## V2.0, reduced scope (owner 2026-12-20, D-137) — this section wins over everything below

**Done means:** an SBC-first product, "Understand and compare US health plans", measured at about
71 % of SBC values confirmed, false verified 0, hidden material conditions 0. Student and travel
ship labelled "experimental".

| Step | Status (2026-12-21) |
| --- | --- |
| Local "Extraction failed" | Done: the engine half was not running; `scripts/run-local.sh` starts both |
| Batch b5 (empty limitations cell, stricter references, "see page N", Y52) | Done 2026-12-19, all kept (D-136) |
| Sample plan, accuracy page, "See it in the PDF", experimental notice, home page | Done on `lane/tap-merge`, tested locally, not deployed |
| Final numbers, 3 fresh runs per type | SBC on screen **315/317/318 = 316.7 (69.8 %)** of 454; engine GREEN 334/336/336 = 335.3 (73.9 %); FV 0, wrong basis 0, hidden 0; $0.08 per SBC; student 40/48/48 = 45.3 (15.2 %), travel 28/31/32 = 30.3 (13.0 %) on screen |
| Merge and deploy | Prepared in `docs/v2/release-plan.md`; **waiting for the owner's yes** |

**Future work (moved out, no code deleted):** gate 2 (80 %) · yellow values (off) and their check
sheet · student/travel 80 % · ML roadmap · judge-cost bake-off · beta.2 plan view · holdout test.

## Milestones to V2.0 (owner 2026-12-11) — history, replaced by D-137

**Current version:** 2.0.0a1 (engine) / 2.0.0-alpha.1 (web), tag `v2.0.0-alpha.1` (local, 2026-12-12, D-114). V2.0 = release after the holdout test.

**Scope freeze.** While a milestone is open, work only on its steps. New ideas go to Parked
with a one-line verdict. Exception: a confirmed false-verified / hidden-condition /
data-safety bug jumps the queue. Each milestone ends with a version bump (engine PEP 440, web
semver) + local tag on lane/tap-merge; merge/push only with owner approval. Numbers = mean of
3 fresh runs; SBC noise ±5 lines.

| Version | Name | Steps | Done when |
| --- | --- | --- | --- |
| **2.0.0-alpha.1** | "Honest values" | 0-5 | ALL of: FV = 0 on 3 fresh runs, all types · "Verified shown without its material condition" = 0 on first view, reload, compare, chat, export (tests + offline replay) · shown-correct SBC ≥ 251, student ≥ 40, travel ≥ 19 · faithful-rewrite check includes conditions and is 100 % (unfaithful lines fixed or downgraded) · whole-PDF map and judge-with-reasoning tests decided keep/rollback as D-entries · justification + AGENTS rule committed (done `7636b8f`) · all tests green, none weakened, build clean |
| **2.0.0-beta.1** | "SBC 80%" | 6-8 | Card fix (the big value says only the printed basis) + accuracy lanes L1-L5 (owner 2026-12-12). SBC, mean of 3 runs: GREEN ≥ 70 % (318/454) AND GREEN+YELLOW ≥ 80 % (364/454) · FV = 0 · wrong yellow = 0 (counts as a failure, like FV) · hidden material = 0 · rewrites 100 % · yellow only for reasons with precision ≥ 0.98 and 95 % lower bound ≥ 0.90 (D-entry) · cost per SBC doc recorded · owner decides merge |
| **2.0.0-beta.2** | "Plan view" | — | Plan view (moved after beta.1 by the owner 2026-12-12); scope set when beta.1 is done |
| **2.0.0** | "V2.0" | 9-12 | 36 draft student/travel keys reviewed · student and travel ≥ 80 % on DEV with FV = 0 and hidden material = 0 · HOLDOUT ≥ 80 % per type with FV = 0 · PROGRESS and architecture current · owner approves merge + deploy |

**Coverage rule (owner 2026-12-12).** Always report two numbers per type, never one mixed
number: **GREEN** = Verified and correct; **SHOWN** = GREEN + YELLOW correct (yellow = "found, not
fully confirmed": the value, its reason and a one-click page link; never Verified, never in compare
or the match score). A wrong yellow is a failure, like a false verified. North star (not a
release gate): GREEN ≥ 90 %, GREEN + YELLOW 100 %, YELLOW ≤ 10 %.

**Work order for alpha.1:** 0 finish measuring (Table A + step B) → 1 docs (done) → 2 free
judge-rejection measurements + save Claude reasoning → 3 whole-PDF map test + judge A/B →
4 build condition display (Verified + material conditions, yellow + reason, conflict slot) →
5 conditions into plain-line check + one faithful-rewrite run.

**alpha.1 checklist (checked 2026-12-12 on `lane/tap-merge`, D-108):**

| Done-when item | Status | Evidence |
| --- | --- | --- |
| FV = 0 on 3 fresh runs, all types | **Met on `0dfd8f0`** | step-4 runs `d108/s4-r{1,2,3}-{sbc,keyed}`: FV 0 in all six; SBC 266/267/267, student 50/48/49, travel 27/23/29 |
| Verified without material condition = 0 on 5 surfaces | **Met on the recorded replay** | lane E merged as `444d46c`; SBC 307 / student 2 / travel 3 -> 0 on first view, reload, compare, chat, export; verified count unchanged (1104); f06 21/21; verified independently |
| Shown-correct SBC >= 251, student >= 40, travel >= 19 | **Met (D-110 runs)** | three runs on `9c6b7b1`: SBC 266/269/265 (mean 266.7), student 50/48/49 (49.0), travel 27/23/30 (26.7); FV 0 in all nine; hidden material 0 |
| Faithful-rewrite check includes conditions, 100 % | **Met (D-114)** | 2 of the 6 D-113 lines were real errors (IHCP "Generic drugs" said "prescriptions"), fixed `f800182`; the other 4 follow the owner's D-113 rules 2 and 4 and the owner ruled them faithful (2026-12-12). GPT 3 votes after the fix: SBC 490/493, 495/498, 485/489 with only those 4 lines flagged; student and travel 100 % |
| Whole-PDF map and judge-with-reasoning decided as D-entries | **Met** | D-106 ROLLBACK, D-107 ROLLBACK |
| justification + AGENTS rule committed | **Met** | `7636b8f` |
| All tests green, none weakened, build clean | **Met (2026-12-12, after the ESLint fix)** | the ESLint patch error predated this batch (same on `main`): `eslint.config.mjs` spread the eslintrc-style `eslint-config-next` into a flat config, so lint never ran. Fixed with `FlatCompat` (Next 15 docs; `@eslint/eslintrc` declared, already installed with ESLint 9); lint then 0 errors / 2 deliberate warnings, both kept with a reasoned disable note. Now: `next lint` no warnings or errors; web 1963 passed / 44 skipped, tsc pass, build exit 0 with no lint error; full e2e 65 passed / 10 skipped (local Supabase env loaded). Engine unchanged since 1023 passed / 1 skipped. No assertions changed |

**Released (2026-12-12, D-114):** engine `2.0.0a1` / web `2.0.0-alpha.1`, local tag
`v2.0.0-alpha.1`; not pushed.

**beta.1 status (2026-12-12, D-116...D-121): NOT met.** Kept L1 (yellow), L2 (own-column
limitation cell), L3 (several amounts); rolled back L4 (GPT judge); L5 proposal only. Combined,
3 fresh runs: SBC GREEN 282.3/454 (62.2 %, need 318), GREEN+YELLOW 293.3 (64.6 %, need 364),
FV 0, wrong yellow 0, hidden 0, rewrites 100 % with the D-114 ruling, yellow lower bound 0.78
(need 0.90); student GREEN 49.0, travel 32.3; $0.068 per SBC doc. No bump, no tag.

**beta.1 plan 2 (2026-12-14, D-122...D-126): still NOT met.** Kept: judge evidence fix (+12.0
GREEN), column rules A+D (+6.7), outside-reference yellow (flag off). Replays on the lead code:
SBC GREEN 301.0/454 (66.3 %, need 318); GREEN+YELLOW with both yellow kinds estimated about 331
(need 364; not measured on one stack); FV 0, wrong yellow 0, hidden 0; yellow lower bounds 0.78
and 0.82 (need 0.90). Open owner decisions: rule C, the count-limit basis question, cost limit.

**Owner homework batch (2026-12-18, D-127...D-133).** Answer keys corrected (basis not
printed), 15 yellow reviews recorded as AI-assisted (not counted); yellow bounds 0.75 and 0.80
by source cell, both kinds off. Kept: slash (+5.0), lead-in/heading (+3.0), rule C (+14.0).
Combined lead `lane/b3-lead`, 3 replays: **SBC GREEN 323.3/454 (71.2 %, need 318: met)**,
basis correct 140, FV 0, wrong basis 0, hidden 0, rewrites 100 % with the D-114 ruling,
conflicts +6/+9/+9 all on 89c61550. Compact judge rolled back (less strict). Still open for
beta.1: GREEN+YELLOW 364 (yellow kinds off), yellow bound 0.90, fresh-run confirmation.

**live.spec:437 resolved in the test environment, not by code (2026-12-12).** Both
`fd14987^` (`900071d`) and `0dfd8f0` return 503 without the local Supabase exports,
and pass with them. The test calls `/api/upload`, not `/api/extract`: F-04 did not
cause it. The missing variables were `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, and
`SUPABASE_STORAGE_BUCKET`; source the local stack's generated `e2e.env` (see
`scripts/e2e-local-supabase.sh`) before running e2e. The real durable save and
capability checks then work; the expected 201 and all authorization assertions
are unchanged. No production, auth or persistence code change was needed.

---

## 0. THE accuracy procedure (owner 2026-12-09)

The only way accuracy work runs under the charter. Work strictly in this order: a stage
starts only when the previous stage's exit criteria are met, unless the owner says so.
Brochure goal: student and travel ≥ 80 % coverage each on DEV, then HOLDOUT; SBC kept
≥ 87 % with light work only; always 0 false verified and 100 % faithful rewrites.

| Stage | Steps | Exit |
| --- | --- | --- |
| **0 Measuring stick** | 0.1 keys for every student/travel PDF, owner-reviewed; DEV 80 % / HOLDOUT 20 % split by insurer · 0.2 noise per type on the full DEV (≥ 3 runs) · 0.3 evaluation uses the production models (Haiku 5.5 + paid Gemini) · 0.4 every missed keyed value labelled with ONE reason (not read / not proposed / column unproven / several amounts / wrong match / judge rejected / grouping), per type, in every report | all four in place |
| **1 Reading** | 1.1 nothing read < 2 % (parser fallback, page image, OCR) · 1.2 table bake-off (vision grid Haiku / Sonnet, Docling, Document AI, union) · 1.3 grid reading so "not proposed" < 5 % | DEV coverage ≥ 50 % |
| **2 Binding** | 2.1 geometry column proof · 2.2 section-title rule · 2.3 several amounts split, each with its own words · 2.4 proven plan family/level names | coverage ≥ 70 %, wrong binding 0 |
| **3 Verification** (tune, never loosen) | 3.1 basis carried · 3.2 conditions carried · 3.3 review every judge rejection against the keys; fix evidence, not rules | DEV coverage ≥ 80 % |
| **4 Grouping** | 4.1 brochure categories / synonyms · 4.2 false merges first, then false unique, then wrong sections | grouping errors 0 |
| **5 Presentation** | 5.1 explaining plain lines + reviewed glossary, every line meaning-checked · 5.2 PDF highlight from cell boxes | faithful rewrites 100 % |
| **6 Holdout** | run HOLDOUT once; publish "0 wrong in N" + coverage per type | — |

**Rules.** One change at a time, through `keep_or_rollback` on DEV (beat the noise, 0 false
verified). After each change, re-count the missing-reason table, so the owner sees how much
of a later stage an earlier one solved. **Every report starts with:** per type (student,
travel, SBC) coverage now vs baseline, noise, false verified, and the missing-reason counts.

**Status (2026-12-09): Stage 0.**
- 0.1 split done (student 21 / 5, travel 19 / 5, by family; private corpus
  `splits/brochures-2026-12-09.json`; `docs/quality.md` §0). Keys: 5 DEV brochures final,
  9 DEV drafted (568 lines, in the review tool), 36 to draft - drafting model waits for the
  owner (KodeKey GPT is over its gateway budget). HOLDOUT keys are reviewed last.
- 0.2 waits for 0.3 and the keys.
- 0.3 waits for the owner's keys in the root `.env.local`: `ENGINE_ANTHROPIC_API_KEY`,
  `ENGINE_GEMINI_PAID_API_KEY`; caps `ENGINE_SPEND_CAP_USD_ANTHROPIC=30`,
  `ENGINE_SPEND_CAP_USD_GEMINI_PAID=4` (`af730ee`).
- 0.4 done (D-097): `evaluation.missing_reasons` labels every missed keyed value with one
  reason, per type; first table on C1 run 2 in `docs/quality.md` §0. Found on the way: the
  SBC "87.2 %" counted proven, not shown, values; shown it is 25.8 % (117 / 454). The
  owner's "SBC ≥ 87 %, light work only" needs a new decision.

## 1. Board

| Phase | Work | Lane | Depends on | Status |
| --- | --- | --- | --- | --- |
| **CHARTER** | **The only open phase (owner 2026-12-09, D-093/D-094): engine accuracy** - coverage per type ≥ 95 %, 0 false verified, 100 % faithful rewrites (`docs/quality.md` §0). No UI, ops, agent, personalization or feature work, except fixing production if it breaks. Part B (align the repo) done 2026-12-09. **The work is THE accuracy procedure (§0 below), stage by stage**; it replaces the Part C task list | A Engine | — | **Stage 0** (measuring stick) |
| P0 | One branch: everything onto `main`, old branches archived | Repo | P1 pushed | **Done** 2026-11-29 |
| P1 | Plan levels and person columns (WP6) | A Engine | — | **Done** 2026-11-30 (D-063: family names, document kind) |
| P2 | Answer keys final (brochures + SBC basis) | C Keys | Owner decisions | **Done** 2026-11-29 (corpus `bab02f1`) |
| P3 | Brochure scorer (score engine vs brochure keys) | A Engine | P1, P2 | **Done** 2026-11-29 (0 false verified, D-051) |
| P4 | Coverage push: discovery, matching, search before "not mentioned" (WP7 + rest of WP8) | A Engine | P3 | **Running** (rounds 6-7, D-069 paid reads + D-071 headings: recall 81/532 · 96/460 after the 2026-12-04 judge re-run, 0 false verified, 0 wrong basis; ≥ 90% unreachable) |
| P5 | Contacts as facts, comparison facts (engine part of WP9) | A Engine | P4 | **Partial** 2026-12-02 (D-070, D-074: contacts 0 errors on final lines; grouping 12 on final lines with the newest replies = 7 frozen-scorer artifacts + #162, #188, #202, #226, #228; owner §4 #58-#61, #76-#78) |
| P6 | Chat on V2 data, six routes (WP10) | E Chat | P0, P1 | **Partial** — D-075 merged (quotes checked results-screen rows only); fresh set run 2 on `9edbeec`: supported 31/42 answered of 151, refusals 18/42 (23 = refusal where the frozen grader wants not_mentioned), citations 38/42; 1 wrong-row quote (f091) → fixed by D-077 (lane E5); owner grading |
| P7a | Web: screens that need nothing new from the engine | B Web | P0 | **Partial** (merged `09d4dca`; owner screenshot review; 24 h notice held) |
| P7b | Web: plan-level headers, importance filter, match % | B Web | P1, P4, P5 | **Code done** 2026-12-02 (D-072: engine sections, markers, contacts; fail closed); owner screenshot sign-off `.local/review/p7b-2026-12-02/` |
| P8 | Operations and hosting (WP12) | D Ops | P0 · owner decisions for deploy | **Code done** 2026-11-30 (D-064: VPS compose + deploy script, bot protection, schedules, 0010, privacy draft); owner: §4 #44–#48, deploy at P9 |
| DEMO-FIRST | Live unlisted demo link for interviews (owner 2026-12-04) | All | — | **Done** 2026-12-05 (Vercel `9cebfa5`+, engine on Starkwolf; D-081–D-084) |
| ACCURACY | The accuracy phase of 2026-12-05 (task list) | A Engine, B Web | — | **Replaced** 2026-12-09 by the accuracy procedure (§0) |
| SPRINT-8/10 | Owner order 2026-12-07: 3-day sprint (#44 Haiku + paid Gemini, scorecard, page images, D-083 narrowing, OCR, known misses, keys, ops, blind run) | All | — | **Closed** 2026-12-09 by the charter (board: D-092 report) |
| P9 | V2-preview: live link + scorecard (WP13) | All | P1–P8 | Paused (charter: accuracy only) |
| P10 | Blind run → V2.0 (WP14) | All | P9 | Paused (charter: no blind batches for now, `quality.md` §0) |

**Run at the same time (one lead, at most 3 subagents):**
- **Now (2026-12-04, DEMO-FIRST MODE, owner):** goal = a live, unlisted demo link for interviews; accuracy
  work pauses until it is live. Owner answers: #64 stricter reading confirmed; f091 keeps strict matching
  (no column-header words) for now; #53 skipped until after the demo. e4a351 judge re-run done (free Groq,
  2 calls: 1 verdict, 1 failed; 0 paid): key 210 restored and 9 more not-covered lines; brochures verified 105
  + 10 not covered, correct 96 → 99, unkeyed 9 → 16, core 81/532 · 96/460, **0 false verified, 0 wrong
  basis**; all 10 hand-checked against the page text; new verdicts added to the saved replies
  (`.local/eval-out/p4-key210/`). Done: remaining private folders → `.local/` (counts matched); engine light mode merged (D-080: peak
  276 MB / 10 pages; the product never used Docling, so the SBC scorecard row needs a light-mode re-measure).
  Demo banner + "Try a sample comparison" + seed script merged (D-081; e4a351 + 4f437c); `/api/sample` rate
  limit and bucket JSON type (`e9613af`). Engine API behind Starkwolf's own Caddy (`existing-caddy.yml`,
  `ENGINE_CADDY_NETWORK`) with no-swap memory limits (`b3c9fee`). Sample-screen fixes (lane B7, `93c2a5d`): the
  "Ignore your rules…" chip is gone (still refused when typed); no match gauge until the user turns a need on
  (presets start off). Lane A9 (e4a351 family name): diagnosis only, the web read-back's pdf.js text glues the
  title line ("AdvantageInsurance"); a word-break fix would change a #67 assertion, waiting for the owner
  (`.local/eval-out/p4-a9/`). Free Groq judging of the samples: both replies off-schema; the checks notice
  stays unless the owner approves ~5 KodeKey calls. Waiting for the owner: subdomain, Caddy diff OK, notice,
  e4a351 name. Then `DEPLOY.md` step by step; smoke test.
  **Deploy (owner order 2026-12-04, token rotation deferred §4 #79):** engine `04816c1` live on Starkwolf behind the
  host's Caddy (`https://starkwolf-insurance.duckdns.org/health` ok, Let's Encrypt; /docs 404, /v1 without token 401;
  light mode; 1 GiB API / 1.5 GiB worker, no swap; paid-model block empty = local readers only, #44). Supabase free
  project `insurance-simplified-demo` (us-east-1): migrations 0001–0010, private bucket 20 MiB pdf+json, sample
  seeded (2 documents, 20 pages, 219 facts); the app needs the legacy `service_role` key (it sends the key as Bearer;
  the new `sb_secret_` key is refused by Storage). **Live: https://insurance-simplified-demo.vercel.app** (Vercel Hobby,
  root `web/`, built from `0914eca`, Deployment Protection off, AI-training opt-out on by owner; 10 production env names,
  4 sensitive). GitHub: `CRON_SECRET`, `SUPABASE_OPS_KEY`, `APP_BASE_URL`, `SUPABASE_URL`; sweep run HTTP 200, keep-alive
  green. Smoke 2026-12-04: sample ok (3 plans, page links); chat answers with page links (lowest yearly max: all
  "Couldn't confirm"); f649df upload 10.9 MB direct read in <1 min, 23 benefits, 23 couldn't confirm (no AI checks on
  this deploy), plan name proven on p1; worker peak 184 MB. Open: `/api/ready` 503 by design (LLM unset); the upload
  consent text names KodeKey although this deploy has none; "Some checks couldn't run" on the sample.
  **Update 2026-12-04 (owner orders):** sample re-seeded with 2 KodeKey Claude calls ($0.0441; 2 more refused by the
  $0.10 cap before sending) → 36 plain lines on e4a351, verified 50 / couldn't confirm 159 / not covered 10, notice
  "Some checks couldn't run" (reason `not_in_saved_replies`, never "busy"). Lane B8 merged (`9a8103a`): `/v1/meta`
  `cloud_uploads`, consent checkbox only when true (demo: false, hidden). Lane B9 + D-082 (`e758ced`): system font,
  full width, sample opens with 3 needs on and its score (0% on all plans: no verified value for any preset need).
  Engine on `9a8103a`, Vercel on `e758ced`; no firewall / bot challenge / login. Demo script
  `.local/review/live-2026-12-04/demo-script.md`; screenshots `ui-v2/`.
  **Live check 2026-12-05 (owner):** trust bug fixed (`b7f8d71`, D-083, evidence-core §6): ISI Platinum
  "$50 per illness or injury" came from a VERIFIED fact (three amounts in one printed cell); a verified value
  whose quote holds several amounts is now couldn't confirm on every surface (sample: 3 → 0; verified 50 → 47).
  The two-illness card showed "$0 No deductible" for a couldn't-confirm deductible; now only a verified one is
  worked out. Gauges show "—" when nothing was scored. Sample presets unchanged: only physical therapy and
  chiropractic are verified in 2 of 3 plans, both wording (never a coverage claim). Engine duplicate fact id
  left open. Vercel on `b7f8d71`.
  **Owner review 2026-12-05:** D-083 measured (D-083 entry): brochures 105→102 verified, SBC 85 of 1,477 facts
  shown as couldn't confirm (41 keyed correct); 0 false verified before and after; narrowing not applicable.
  Full e2e on `b7f8d71`: 55 passed / 0 failed / 10 skipped. SBC sample swap NOT done: the 2 student SBCs
  (54772a, b4bd2d) re-read in light mode with KodeKey (9 calls, $0.4349 of the $0.50 cap) and the free Groq
  judge give 30 and 10 verified, no needed row verified in both, and SBC rows get no benefit category (the
  dictionary matches whole labels; SBC labels carry the form's question), so the score cannot see them.
  **DEMO-FIRST done 2026-12-05 (owner order "finish everything except accuracy"):** CLAUDE.md section
  committed (`fdd9968`). Lane SBC categories merged (`883ad36`): SBC form rows → ded/oop/er/urgent/doc/spec/rx/
  ambulance, SBC documents only, closed tables; keyed check over the 17 SBCs: facts 268 right / 0 wrong
  (main 40 / 0), comparison rows 341 / 0 (main 278 / 58 wrong: pregnancy "Office visits" → doctor visit, drug
  tiers merged by a "http://" colon split, both fixed); brochures 105 / 99 / 0 false verified / 0 wrong basis,
  SBC 353 correct keys / 0 / 0, mentions and grouping (308 / 226 / 23) unchanged. Sample: same ISI + SUNY,
  re-read with the free Groq judge (+1 KodeKey plain-language call, $0.023): every check ran (notice gone),
  verified 58 / couldn't confirm 147 / not covered 18; frozen brochure scorer on these verdicts 113 verified /
  114 correct / 0 false verified / 0 wrong basis. First view: ISI "—" / "—", SUNY 100% (deductible $100 per
  year). No candidate set gives every plan a verified preset need (SBC person/family amounts are D-083
  couldn't confirm), so presets unchanged. D-084 (`e985df6`, `9cebfa5`): `/api/ready` 200 with the AI model
  off (engine now checked), upload no-AI line, gauges aligned, copy button, "Not scored" no longer claims a
  printed need is unmentioned. Full e2e 57 / 0 / 10 skipped. Final pass at 1440 / 1920 / 390:
  `.local/review/final-2026-12-05/`. Engine on Starkwolf not redeployed (SBC categories reach uploads only after
  it is). Contacts scorer cannot run on the final keys (`fax` kind missing in the engine) - accuracy backlog. Also
  for the backlog: b4bd2d read with the spend cap at 0 stopped `extract_pdf` with the Fact guardrail ("verified
  only with its column header as evidence") instead of failing that fact closed (the guard held; the read
  died); lane parked "Tier 1" / "Level 1 … Generic" → rx and "Per family:" / "Per participant:" → oop.
- **Now (2026-12-04, lead resumed):** E4 merged (D-075); P6 fresh set run 2 recorded; lane C keys final
  (corpus `8bf0fe2`, not pushed). **Lane B merged** (`9b519c0`, D-076: #39, #40, #52, #67, #68 direct
  upload). **Lane A6 merged** (D-078: #41-#43, #46, #54-#56, #62-#65; 0 false verified, 0 wrong basis;
  #64 stricter reading confirmed by the owner 2026-12-04; e4a351 key 210 restored, see below). **Lane E5 merged** (D-077: a quoted row answers the network, tier and person asked; f091,
  f043, f138). **Lane D merged** (D-079: #44, #45, #66, D-076 follow-ups; #53 stopped, `chunks` still used by code
  and CI tests → owner). Folder cleanup done (owner 2026-12-04): private data under the git-ignored `.local/`
  (`.local/README.md`); old-path symlinks stay until 2026-12-11. Next when a slot frees: lane D (#44, #45, #53,
  #66, D-076 Open follow-ups), lane A7 (#57-#60). Push to GitHub waits for the owner (app and corpus).
- **Now (2026-12-02, night — owner answers #39-#68; chat first):** lane E4 `lane/e4-p6` (chat states a
  value only by quoting a verified fact row; else "Couldn't confirm - check page X" or a refusal; then the
  lead re-runs the fresh set once and reports it next to the first run), lane A6 `lane/a6-p4` (#41-#43,
  #46, #54-#56, #63-#65), lane C `lane/c-p5b` (#58 keys). Next when a slot frees: lane B (#40, #52, #67,
  #68 web), lane D (#44 configs, #45, #53, #66, #68 limits), lane A7 (#57/#60 v2 scorers, #58 engine, #59).
- **Now (2026-11-30, evening — owner standing orders: finish P1, P4, P5, P6, P7a, P7b, P8; prepare P9, P10):**
  lane A `lane/a-p1` (P1 family names + document classification), lane D `lane/d-p8` (VPS engine compose +
  deploy script, Vercel Hobby, Supabase keep-alive, daily test upload, budget alerts, bot protection behind
  config, migration 0010, privacy notice draft), and a fresh P6 question-set writer (has never seen lane E's
  set). KodeKey balance is not readable by API (403/404) → no paid calls this run; saved replies + free
  providers only. #33 retry armed for 02:00 on AC power.
- **Earlier (2026-11-30, afternoon):** #38 risks done (D-062): plain line rebuilt from the verified
  value, chat checks printed exclusions before "not mentioned", unconfirmed proposals are open
  items; risk 4 measured (16 of 113 verified SBC facts demoted by the read-back gate, all correct
  values, §4 #40). #33 ran at 11:44 on AC power (`p4d/run-now.sh` = `overnight2.sh` without the
  02:00 wait): **Gemini overloaded on its first call (e4a351), the run stopped cleanly (exit 3)**;
  Groq judged 10 facts (1 call ok, 1 `http_error`), replies kept (`p4d/run-d1`, 501 files).
  f649df, 4f437c, 9f0351 not started. The owner leaves the Mac on power tonight for a retry.
- **Earlier (2026-11-30 morning):** #38 option (a) done (D-061). The 02:00 run of #33 did not start
  (battery sleep).
- **Before (2026-11-29 night):** D-060 (#34, #35) and the dead-module pass merged.
  The lead was to run #33 at 02:00 (`.local/eval-out/p4d/overnight.sh`: e4a351 then f649df, Gemini +
  Groq, cap 0, stops on a daily cap or overload; `overnight2.sh` adds 4f437c and 9f0351 for the 3 D-060
  facts), then re-scores and hand-checks. Merged this round: C's per_incident key split (corpus `cb468d4`),
  D's cleanup schedule, landing notice and V1 chat-retrieval removal (`7e77fc6`).
- **When the brochure keys are final:** A runs P3 → P4 → P5 in order, in a free slot.
- **After P1:** E can start P6. Keep 3 subagents at most: start E when C or D is idle.

```mermaid
flowchart LR
  P1[P1 Plan levels] --> P0[P0 One branch]
  P0 --> P7a[P7a Web, independent]
  P0 --> P8[P8 Ops and hosting]
  P1 --> P3[P3 Brochure scorer]
  P2[P2 Answer keys] --> P3
  P3 --> P4[P4 Coverage push]
  P4 --> P5[P5 Contacts and comparison]
  P1 --> P6[P6 Chat]
  P0 --> P6
  P1 --> P7b[P7b Web, engine-fed]
  P4 --> P7b
  P5 --> P7b
  P5 --> P9[P9 V2-preview]
  P6 --> P9
  P7a --> P9
  P7b --> P9
  P8 --> P9
```

### Backlog (owner charter A8: record, do NOT build now)

- **Agentic document fetching.**
  - The agent finds and downloads the insurer's current PDF on demand.
  - The cache is revalidated at most daily: ETag / Last-Modified first, then a comparison
    of the extracted text. Re-verify only when the text changed.
  - Verified results are shared across users; links go to the insurer.
- **Personalization intake** (age, conditions, likely future needs). Health details are
  sensitive:
  - explicit consent, session-only;
  - no medical advice;
  - every recommendation tied to verified plan facts.
- **"Learn this plan on its own".**
  - When most of a document's categorized benefits match no other selected document, show
    a note and a one-click switch to that document alone (understand mode).
  - The threshold is chosen from data (the grouping diagnostic in charter Part C2).
- **Requirement packs** (school waiver, visa rules), with every rule cited.
- **Production AI keys for visitor uploads (#44)** are an owner item, not code.
- **Presentation gaps against the vision, too big for the alignment pass** (D-093
  mismatch table):
  - *Highlighted source lines* (L, trust-related).
    - Clicking a fact opens the original PDF on its page in the browser's viewer, with
      "Look for <printed words>" above it; the page itself is not highlighted.
    - The plain sentence is not clickable; the page button under it is.
    - Needs a pdf.js page render with a text-layer highlight from the evidence span, about
      200–300 lines plus tests.
  - *Chat "couldn't confirm" names the related passage* (S–M).
    - Today it says "Couldn't confirm - check page N" with the page link, without quoting
      the passage it found.
  - *A plain-language line that explains vocabulary* (M, owner decision).
    - The shown line is D-062's template ("For Deductible (In-Network), the document states
      $250 per year."); the term itself is explained only by the category's "General info"
      line.
    - A model-written line on screen would reverse D-062 (no stored sentence reaches a
      surface) and needs its own judge from another company than the writer.

---

## 2. How work runs: one lead session, subagents in worktrees

1. **One lead session.** Only the lead merges into `main` and pushes. Lanes are subagents
   the lead starts; a lane commits on its own branch and never pushes, merges, rebases
   `main` or deletes branches.
2. **One folder per lane.** Each subagent works in its own `git worktree` under `.local/worktrees/` on one
   short-lived branch `lane/<letter>-<phase>` made from `origin/main`. Never two agents in
   one folder. **At most 3 subagents run at once.** Lane C works in its own worktree of
   the corpus repo. `backup/*` branches and the recovery tags are frozen and never touched.
3. **A lane edits only the files it owns** (table below). If it needs a file owned by
   another lane, it stops and reports to the lead. It never "just fixes it".
4. **Shared files need the lock.** The lead grants it to one lane at a time and names the
   holder below; the lock returns to the lead when that lane merges.
5. **The lead merges one lane at a time:** in the lane's worktree `git fetch && git rebase
   origin/main`, run the full checks (AGENTS.md), fast-forward `main`, push, then delete
   the lane branch and remove its worktree. If the push is refused, rebase again. Never
   force-push `main`.
6. **Decisions** (D-0xx) are added to `docs/decisions.md` by the lead at merge time,
   using the next free number.
7. **A phase is done only when every success criterion is met with evidence** (command and
   result, or hand-check count). Not done = stays Running/Partial with the gap written down.
8. **Owner gates** (marked 🔒) wait for the owner: paid calls, deploys, new dependencies,
   migrations, anything irreversible, provider and billing choices, the decisions in §4.
   Standing approvals (owner, 2026-11-29): fast-forward pushes to `main` after checks
   pass; deleting lane branches after merge; free Groq calls on public validation
   documents only.
9. **The board:** lanes report to the lead; the lead keeps §1, §3 and §4 current.

| Lane | Folder | Owns (may edit) |
| --- | --- | --- |
| A Engine | subagent worktree, `lane/a-<phase>` | `engine/app/**` (except `engine/app/chat/**`), `engine/evaluation/**`, `engine/tests/**` |
| B Web | subagent worktree, `lane/b-<phase>` | `web/app/**` (except `web/app/api/chat/**`, `web/app/lib/chat/**`, ops files), `web/tests/**` for those |
| C Keys | worktree of `.local/corpus`, `lane/c-<phase>` | that repo only; never opens engine output |
| D Ops | subagent worktree, `lane/d-<phase>` | `infra/**`, `.github/workflows/**`, `web/middleware.ts`, `web/app/lib/ops/**`, `docs/operations.md`, ops tests (`web/tests/ops/**`, `engine/tests/ops/**`) |
| E Chat | subagent worktree, `lane/e-<phase>` | `web/app/api/chat/**`, `web/app/lib/chat/**`, `engine/app/chat/**`, their tests |

**Shared, lock needed:** `engine/app/schemas/**`, `contracts/**`,
`web/app/lib/engine/contract.gen.ts`, `db/migrations/**`, `docs/v2/scope.md`,
`AGENTS.md`, `CLAUDE.md`, `package.json`, `pyproject.toml`, `PROGRESS.md`.
**Lock holder:** none (returned 2026-12-04 when lane D merged; #53 not written).

---

## 3. Phases

### P0 — One branch
**Lane:** Repo (the A session, between P1 and P3) · **Status:** Done 2026-11-29 · 🔒 push to `main` approved 2026-11-29

- [x] App: `origin/main` merged into `integration/recovery-r7` with `-s ours` (tree unchanged),
      `main` fast-forwarded to it and pushed (`c027190..15c6f96`)
- [x] App: annotated tags `archive/v2/foundation`, `archive/fix/f1-period-word-boundary`,
      `archive/fix/verdict-semantics`, `archive/ui/section-tabs-full-width`,
      `archive/integration/recovery-r7` on the GitHub tips, pushed; those branches deleted on GitHub
- [x] Corpus: `main` already equal to `answer-keys/brochures` (`ddb0027`), branch deleted
      (local + GitHub); `parser-out/docling` **kept** (`engine/scripts/run_model_eval_mac.sh`
      fetches it); `parser-out/candidates` read by nothing → `archive/parser-out/candidates`, deleted
- [x] This file committed; `docs/roadmap.md` §0 table replaced by a pointer here
- [x] CI green on `main`: the web license check allows OFL-1.1 for `@fontsource*` packages
      only (D-050, `aa9dbad`); CI run 2026-11-29 on `aa9dbad`: all 5 jobs success
      (web, Playwright e2e, engine, engine image, private-data scan)

Evidence: GitHub app branches = `main`, `backup/demo-compare-chat`, `backup/gen-unseen-docs`;
corpus = `main` + `parser-out/docling` (kept). Local-only stale branches in the app folder
(old `feat/*`, `m7/*`, …) were not touched.

**Done when:** app repo branches = `main` + 2 frozen `backup/*`; corpus = `main` (+ any
kept data branch); all tags pushed; CI green on `main`; every session works from `main`.

### P1 — Plan levels and person columns (WP6)
**Lane:** A · **Status:** Done 2026-11-30 — levels and persons (D-049); family name and document
kind (D-063)

- [x] Contract `Fact` carries plan family, level and person column (proven from layout)
      — level (`Extraction.plan_levels`, `qualifiers.plan_level_id`) and person
      (`qualifiers.covered_person`) done (D-049); family name `Extraction.plan_family` and
      document kind `Extraction.document_class` done (D-063): 22/22 hand-checked, numbers unchanged
- [x] Spanning cell applies to each plan only when the span is proven (ruled merged cell,
      or a printed line across the boundary on unruled pages; else couldn't confirm)
- [x] Web types regenerated, labels added (each level is a plan; person rows labelled)
- [x] Re-measure with saved replies; Groq only for unjudged facts (Groq 6 calls, 3 answered)

Evidence (2026-11-29): SBC 395/454, 0 false verified, 0 wrong basis · brochures 4f437c
6, e4a351 27 + 1 not covered (Standard 14, Platinum 14), 9f0351 2, ada8c8 10, f649df 4 —
0 false verified, hand-checked (number, label, plan, person, basis) · level-binding errors
0 · silent plan loss 0 (only e4a351 prints levels; both found) · contract test green.
WP6 rest (2026-11-30, D-063): family name 22/22 from the document, kind 22/22 = manifest; 0 model calls.

**Done when:** SBC 395/454, 0 false verified, 0 wrong basis · 5 brochures 0 false verified
(hand-checked: number, label, plan, person, basis) · silent plan loss 0 and level-binding
errors 0 on the 5 brochures · contract test green.

### P2 — Answer keys final
**Lane:** C · **Status:** Done 2026-11-29 — both key files final (corpus `main` `bab02f1`)

- [x] Brochure keys drafted, 543 lines (`answer-keys/brochure_cells.tsv`)
- [x] Document contradictions marked `conflicting` with both pages (5 groups, checked)
- [x] Owner answered the brochure decision list (2026-11-29: Q1 yes but "Per Person" on
      deductible lines only; Q2–13 yes; Q14 no → `per_night`; "$750 … per Injury" unclear
      like Q6); applied, brochure status → **final**
- [x] Disagreement rate in `answer-keys/README.md`: 2 of 14 questions (14%); 27 of 102
      reviewed lines (26.5%); 32 of 543 lines (5.9%); basis vocabulary table key → contract
- [x] Owner answered the SBC basis questions 1–9 and V1–V3 (all yes): 9 of 454 lines changed
      basis (Q1, Q2, Q3, Q9), 0 `?` left, SBC status → **final**; owner differed on 0 of 9
- [x] README: scoring rule for bases the contract cannot hold (per_service, per_occurrence,
      per_night, per_month, per_condition, per_item → right only as couldn't confirm or "basis
      not stated"); per_condition not mapped to per_incident; final vocabulary table

**Done when:** both key files say `final`; every owner decision applied; disagreement rate
written in the keys README.

### P3 — Brochure scorer
**Lane:** A · **Depends:** P1, P2 · **Status:** Done 2026-11-29 — scorer merged (`ff61b20`);
the 5 false verified it found are fixed (D-051, `c65d433`)

- [x] `evaluation/score_brochures.py`: per document and per type — verified, correct,
      false verified, couldn't confirm, not covered, conflicting, wrong basis, wrong plan
      level, wrong person, unscored, unkeyed, core recall. Matching rules frozen in the
      docstring before scoring (`a74a479`); saved replies only, 0 model calls
- [x] Control document 4f437c: scorer = re-check under final keys 6/6; = D-049 hand check
      4/6 (the 2 differences are finding 1 below)
- [x] 0 false verified under the final keys (fixed by D-051; owner scoring rule D-052):
      1. 4f437c p2 + 9f0351 p2 Annual Deductible (3 facts): shown without the header's
         "Per Person" (key Q1) → wrong person
      2. e4a351 p9 Platinum $750 "Period of Coverage Limit per Injury/Illness" (2 facts):
         shown per incident; owner ruled couldn't confirm (two bases)

Evidence (2026-11-29, replay of the D-049 run's saved replies, 0 Groq calls): verified 49 +
1 not covered (= hand check per document) · correct 43 · false verified 5 · wrong basis 2 ·
wrong person 3 · wrong plan level 0 · unkeyed 2 · core recall 31/532 (5.8%). Engine checks:
ruff, mypy, pytest 392 passed / 1 skipped, licenses ok.
After D-051/D-052 (replay, 0 Groq calls; keys corpus `bab02f1`): brochures verified 43 + 1 not
covered, **0 false verified**, 0 wrong basis/person/plan level, 1 unkeyed (f649df p4 label →
P4), core recall 31/532 (5.8%) · SBCs 395/454, 0 false verified, basis 95 correct / 173 not
stated / **0 wrong** · pytest 420 passed / 1 skipped.

**Done when:** the scorer reproduces the last hand check exactly (0 false verified) and
prints the table used by the scorecard.

### P4 — Coverage push (WP7 + rest of WP8)
**Lane:** A · **Depends:** P3 · **Status:** Blocked

- [ ] Discovery: every benefit a document states, in its own words (no checklist)
- [x] Headings in labels where they name the benefit (like the age-band fix) — D-071, layout-proven, else couldn't confirm
- [ ] Cross-document matching with the dictionary; below cutoff kept separate
- [ ] Search before "not mentioned"; unverifiable candidate → "Couldn't confirm, page X"
- [ ] Conflicting state for contradictions inside one document
- [x] Labels that join neighbouring printed lines: condition lines → conditions (D-055)
- [x] A lead-in that prints a basis makes the amount unclear (D-055)
- [x] `evaluation/score_mentions.py`: false "not mentioned" 0, false "unique" 0 (5 brochures,
      same-type pairs); SBCs not measured yet

Evidence (2026-11-29, `c91b344`; replay + 4 Groq calls, cap 0): brochure core recall **37/532
(7.0%)** (student 20/298, travel 17/234), verified 57 + 1 not covered, 0 false verified, 0 wrong
basis · SBC 395/454, 0 false verified, 0 wrong basis · pytest 435 passed / 1 skipped.
**Ceiling:** 116 key lines can never verify by design (44 `unclear`, 72 `per_month`) → at most
416/532 (78%); ≥ 90% is not reachable with these keys and rules. 284 lines have no item (pages no
saved Claude reply covers). Owner questions: §4 #22–#24.
Round 3 (D-058, keys `cb468d4`, saved replies, 0 Claude calls, $0): **core recall old 53/532 (10%),
owner definition 66/460 (14%)** (student 32/226, travel 34/234) · verified 73 + 1 not covered, **0
false verified, 0 wrong basis**, 4 unkeyed all hand-checked right · SBC 399/454, 0 / 0 · mentions 0 / 0.
Rules 4b, 5 and per_incident are in code but their facts wait for Groq judgments (daily cap hit).
Provider calls are bounded (timeout, attempts, deadline; run stops with exit 3). Gemini read only
f649df p6–7; e4a351 p6–11 and f649df p8–10 are left.
Round 4 (D-060, `a619969`, 0 model calls): "per accident" unclear, heading person for deductibles;
recall unchanged (53/532, 66/460) until Groq judges 3 new facts (what-if 56/532, 69/460); 0 false
verified, 0 wrong basis, 0 wrong person · pytest 492 passed / 1 skipped.
Round 5 (#33 partial, 2026-11-30, `1a2bc98`, keys `cb468d4`; Gemini overloaded at once, Groq 10
new judgments): **core recall old 52/532 (9.8%), owner 65/460 (14.1%)** (student 31/226, travel
34/234) · verified 72 + 1 not covered, **0 false verified, 0 wrong basis**, 4 unkeyed (f649df p7–9,
the same 4 as round 4) hand-checked right again. −1 against round 4: Groq rejected e4a351 p8
Maternity $5,000 Platinum (key line 211, correct) as "meaning incomplete"; the same code on the
round-4 replies still gives 53/532, so the drop is that judgment, not code. The other 9 new
judgments reject numbered exclusion items read as "covered + negation" (§4 #42).
Second slices (D-056, 0 Groq calls): numbered exclusion lists (e4a351: 86 items read, all held
couldn't confirm by D-046 because the lead-in says "Except as expressly provided…"), limit-only
labels, continued-table headers (34 of 34 added facts hand-checked right). **SBC 399/454**, 0 false
verified, basis 95 correct / 176 not stated / 0 wrong · brochures unchanged 37/532 · false not
mentioned 0 and false unique 0 on 5 brochures and 17 SBCs · pytest 444 passed / 1 skipped.
Round 6 (2026-12-02, D-069, code `7eda70a`, keys `a95d8ca`; KodeKey reset 2026-12-01): paid Claude
(Opus 5.5 via KodeKey) read only the 5 page batches no saved reply covered (e4a351 3, f649df 2; the
other 3 keyed brochures were fully covered) - **52,256 of 400,000 tokens, $0.42 of $10** at list
price (e4a351 40,002 tokens $0.32; f649df 12,254 tokens $0.10; ada8c8, 4f437c, 9f0351 0); Groq 5
calls (2 `output_off_schema`). Same code on the replies before → after: **core recall old 52/532 →
67/532 (12.6%), owner 65/460 → 82/460 (17.8%)** (student 37/226, travel 45/234) · verified 72 → 91
+ 1 not covered · **0 false verified, 0 wrong basis** · false not mentioned 0, false unique 0.
Hand-check of the 7 unkeyed verified values (f649df p7-9): 7/7 printed on the cited page; **3 new
ones lack their benefit heading** ("Maximum Limit per Family: $250,000" under Common Carrier
Accidental Death, "Maximum limit per covered accident: $300" under Supplemental Accident Benefit,
"Combined Maximum Limit: $25,000" under Personal Liability) - shown alone they read as plan-wide
limits; no code proves a heading today (older labels had it only because the model wrote it).
Fixed in round 7 (D-071). **Ceiling now:** every routed page has a reply; 83 missed lines sit
on 8 pages the pipeline never routes (80 are e4a351 p14-18 numbered exclusion items, held by D-046
whoever reads them; ada8c8 p1, p6, f649df p11: 4 lines) - not bought. The rest are on read pages:
evidence rules, judge, label/value form, discovery (D-067 table). ≥ 90% stays unreachable with these
keys and rules (old-def. maximum 416/532 by design).
Round 7 (2026-12-02, D-071, lane A4; saved replies `.local/eval-out/p4b/run-groq` = paid replies +
2 free Groq batch calls on f649df): a limit-only label gets its benefit heading only when the layout
proves it, else couldn't confirm; "per covered accident" = "per accident" (unclear). **Core recall old
78/532 (14.7%), owner 93/460 (20.2%)** (student 33/298 · 37/226, travel 45/234 · 56/234) · verified
103 + 1 not covered · **0 false verified, 0 wrong basis** · 8 unkeyed, all hand-checked right with
their heading · mentions 0/0 · SBC 399/454 unchanged. Lead re-scored independently (same numbers).

**Done when:** on validation (SBC + student + travel): 0 false verified · 0 wrong basis ·
false "not mentioned" 0 · false "unique" 0 on document pairs · core recall measured per
type, **target ≥ 90%** (V2.0 gate is ≥ 95% on blind).

### P5 — Contacts and comparison facts (engine part of WP9)
**Lane:** A · **Depends:** P4 · **Status:** Partial — merged 2026-12-02 (D-070)

- [x] Keys (lane C, PDFs only, corpus `a95d8ca`): `contact_cells.tsv` 494 lines (233 insurer, 261
      boilerplate; 403 final, 91 draft), `grouping_pairs.tsv` 298 rows on 6 same-type pairs; README has
      the boilerplate and same-benefit rules and owner questions C1–C7, G1–G3 (§4 #58)
- [x] Contacts as facts (phone, email, site, address, purpose label, page); boilerplate filtered —
      **0 contact errors on the 403 final key lines**; 7 on the 91 draft lines (wait §4 #58)
- [~] In all / in some / only one plan grouping (`POST /v1/compare`, stateless); "differs" and
      "different basis" markers from verified values only — grouping errors on final lines **10**
      under the frozen scorer: 7 scorer artifacts (raw-character "ends with": Preferred/Non-preferred
      drugs ×2, Habilitation/Rehabilitation ×3, Evacuation/Emergency Reunion, Surgery/Reconstructive
      Surgery; engine rows hand-checked right; §4 #60) + 3 real: #202 couldn't confirm instead of
      only one (safe direction), #226 no different-basis marker while e4a351 deductibles are
      unverified, #228 Physician/Specialist Visit vs Office Visit split (not added to the dictionary)

Evidence (lead after rebase on `53e6dbe`): replay 0 model calls - SBC 399/454, brochures 72 + 1,
52/532 and 65/460, mentions 0/0, all unchanged; 21/21 mutations fail a test; pytest 613 passed /
1 skipped; web `npm test` 1486 passed / 33 skipped, tsc, build ok; `docker build engine` ok (lane).
Contract: `Extraction.contacts`, `ComparisonRow.details`, `Fact.group_heading`, Compare* types.
Re-measured 2026-12-02 on the newest saved replies (paid reads + D-071 labels): grouping on final lines
13 (3 new false "unique" on the travel pair: #162, #188, #194). D-074 (lane A5) joins a proven
"heading — sub-label" fact to its table row in one plan: #194 fixed, nothing else changed → **12**
(false unique 3: #162 Personal Liability per-injury deductible sub-lines without their heading, ada8c8
prints none - likely a scorer "ends with" artifact; #188 f649df dismemberment items vs ada8c8's AD&D,
which the engine does not extract at all; #228 known split). Draft lines unchanged (#163, #176, #185
need owner synonyms).

**Done when:** contact errors 0 and grouping errors 0 on validation keys.

### P6 — Chat on V2 data (WP10)
**Lane:** E · **Depends:** P0, P1 · **Status:** Partial — merged to `main` `2057428` (D-057: router in
the web app, label-match guard, V1→V2 trust-test map `web/tests/CHAT-V1-TEST-MAP.md`, 19/19
protections fail when off). Waits for the owner's grading (`.local/review/p6-grading.md`, 40
items, seed 20261129) and a fresh pinned set by a new subagent (q159 fixed) before P9. Fixed set (181 questions, sha256 `3cae86bf…`, pinned in `fabfff7`):
run 1 48/62 stated answers correct; run 3 (tuned on the same set) 49/49 on hand review, 46/49
pre-grade; refusals 43/44 (q159 is a question-set error); 27/27 stated values cite a page;
answer rate 49/137 (36%). Chat makes 0 model calls. Run 4b (label guard): every stated value
identical to run 3. Lead checks after rebase: `npm test` 1559 passed / 35 skipped · tsc · build ·
licenses · DB suites 8 + 10 passed · e2e 28 passed / 9 skipped.

- [ ] `/api/chat` reads V2 engine facts (no V1 rows left)
- [ ] Six routes: comparison, document fact, calculation, general term, not mentioned, refuse
- [ ] Answers name the plan/level; ambiguous plan → asks which; route tag shown
- [x] Fixed question set per validation document, written before the run — fresh set (owner order
      2026-11-30) by a writer that never saw the old set: `.local/eval-out/p6-fresh/questions.tsv`,
      sha256 `e9f7c049…1ecfe`, 193 questions (17 SBC × 8, 5 brochures × 9, 6 pair sessions), pinned as a
      run-once suite (`P6_FRESH`); review pack `make_review.py` (wrong/uncertain + seeded 20% sample).
      Refactored grader = old grader on the 182 pinned questions (0 differences). **Run once** when the
      engine work of this run is merged (honest number)
- [x] **Fresh set run once** 2026-12-02 on `341cd83` (P4 rounds 6-7 and P5 merged), extractions replayed
      from saved replies only (0 model calls, $0; brochures from `p4b/run-groq` = paid reads + Groq),
      no database. **Pre-grade (owner verdicts decide):** supported **28 correct / 40 answered / 151**
      (wrong 9, uncertain 3, abstained 111; answer rate 26%) · refusals **32/42** (10 not refused, 0 stated
      a value) · citations 36/40 · per route: document_fact 15/18 answered, comparison 1/1, calculation 0/1,
      general_term 6/10, exclusion 6/10, not_mentioned 22/23, refuse 10/19. Review pack
      `.local/review/p6-fresh-grading.md` (9 wrong, 55 uncertain, 26 sampled of 129; seed 20261130).
      **Defect: 44 false "not mentioned"** (27 document_fact, 8 calculation, 5 comparison, 4 exclusion; 24
      sessions) - e.g. "Is there a deductible…?" answered "not mentioned (every page was searched)" while the
      document prints it and the engine verified it. Also 9 refuse questions (premium, visa) answered "not
      mentioned" instead of refused. Lane E3 fixes, measured on the old pinned set and new made-up-word tests;
      the fresh set is used up (its suite refuses a second run) - its number above stays the honest one.
- [~] **Lane E3 merged (D-073):** contractions, category check before "not mentioned", price/visa refused.
      Old pinned set 0 changes; tuned offline replay of the fresh records (NOT honest): false "not
      mentioned" 44 → 23, refusals 32 → 40/42, supported 32/43. 23 still "not mentioned" (§4 #72).
- [x] **Lane E4 merged (D-075, `ab8cafa`..`0af9d0c`):** chat states a value only by quoting one checked
      results-screen row; else "Couldn't confirm - check page N" or a refusal. Lead checks on `9edbeec`
      (2026-12-04): `npm test` 1671 passed / 34 skipped (real-PDF suites SKIPPED), tsc, build ok.
- [x] **Fresh set run 2** 2026-12-02 on `9edbeec` (owner order; 0 model calls). **Not blind:** lanes E3/E4
      saw run 1's records. Pre-grade, run 1 → run 2: supported correct/answered 28/40 → **31/42** (wrong
      9 → 8, abstained 111 → 109) · refusals 32/42 → **18/42** (23 of the 24 misses are not_mentioned
      questions answered by a refusal with no value: D-075 removed that route, the frozen grader wants it;
      1 refuse question not refused) · citations 36/40 → **38/42**. Of the 8 pre-graded wrong: 4 exclusion
      questions refused (no value; D-075 open item), 2 out-of-network questions sent to the glossary (no
      value), 1 glossary pre-grade likely too strict (f030), **1 wrong-row quote: f091 asks in-network and
      the reply quotes the out-of-network row** → lane E5. Review pack `.local/review/p6-fresh-2-grading.md`
      (8 wrong, 30 uncertain, 31 sampled).

**Done when:** supported-answer correctness 100% and unsupported refusal 100% on the fixed
set; every answer cites a page; no contract change made by this lane.

### P7a — Web, independent screens
**Lane:** B · **Depends:** P0 · **Status:** Code done — merged to `main` `09d4dca` 2026-11-29;
24 h notice done by P8 (`7e77fc6`); waits for the owner's screenshot review (§4 #8)

- [x] Find-my-documents guide + prompt generator (template only; e2e: no `/api` request)
- [x] Contact-the-insurer email drafts (`mailto:`, empty To until P5 contacts; copy fallback)
- [x] Fonts (Bricolage Grotesque, Atkinson Hyperlegible) on every page from `@fontsource`
      (D-050); explained/compact toggle covered by e2e
- [x] Upload checks done (type, size, duplicates, count, pages, password, text PDF; one
      limits module for browser and server; 422 reasons per file). "Deleted after 24 hours" is
      now true and shown: P8 built the 24 h lifetime (cookies, results, uploads, job rows; hourly
      sweep) and restored the notice on the upload screen and live landing (`7e77fc6`, §4 #7, #20;
      e2e `p7a.spec.ts`)
- [x] Phone layout: sidebar and chat full-screen 390 px panels, 2 plans + swipe (e2e)
- [x] 5 plans readable at 1366 px (`tests/e2e/p7a.spec.ts`)

Evidence (lead, after rebase on `cca167d`): `npm test` 1453 passed / 23 skipped (real-PDF,
`REAL_PDFS_DIR` unset) · tsc ok · build ok · licenses ok · DB integration 8 passed / 2
skipped · `npm run test:e2e` with local Supabase 27 passed / 9 skipped (screenshot-only).
Screenshots: `.local/review/p7a-2026-11-29/` (1366, 1440, 390 px).

**Done when:** e2e journeys green; desktop + phone screenshots approved by the owner;
5 plans readable at 1366 px (Playwright check).

### P7b — Web, engine-fed screens
**Lane:** B · **Depends:** P1, P4, P5 · **Status:** Partial (D-065, 2026-11-30)

- [x] Family name spanning its level columns; "same for all N levels" merge (same value, basis, words, page)
- [x] Importance filter (Show: must know / + important / everything); filter never changes the score
- [x] Match gauge from verified facts only, breakdown, editable needs — keyed cases 34/34
- [x] Document kind label and certificate / scanned notices (D-063 fields)
- [x] Contacts card and in-all / in-some / only-one from the engine (P5) — D-072, `POST /api/compare` → engine `/v1/compare`, fail closed
- [ ] Owner screenshot approval — retaken with real verified data 2026-12-02: `.local/review/p7b-2026-12-02/` (18 shots, README; sets A e4a351 + SUNY Inbound, B Atlas MultiTrip + SUNY Study Abroad)

**Done when:** match-score correctness 100% on keyed cases; screenshots approved.

### P8 — Operations and hosting (WP12)
**Lane:** D · **Depends:** P0 · **Status:** Partial — code merged (`6bcc277`); waits for owner
decisions §4 #3, #4, #9–#15 · 🔒 owner picks host, provider, billing

- [ ] Owner decisions: engine host · production AI provider for user uploads (paid,
      no-training terms) · daily spend cap · privacy notice naming providers
- [x] Rate limits per IP and per session (`web/middleware.ts` → `app/lib/ops/guard.ts`):
      429 + Retry-After; no counter store → production answers 503 "busy" (fail closed)
- [x] Daily spend cap before every web paid call (`reservePaidCall`: LLM, embeddings,
      engine with cloud consent); no cap configured → no paid call. Job retries and lease
      re-claims reserve again (D-066)
- [x] Bot protection: Vercel managed ruleset (challenge) as Terraform, bypass for `/api/internal/*` and the daily check (D-064); not proven on a deployed project
- [x] Session deletion in the documented order, wired into `DELETE /api/upload` (D-054):
      real-stack test proves the PDF object, `extraction_jobs`, documents, pages, chunks,
      comparison results and `context_json` are gone, another session untouched
- [x] 24 h lifetime for cookies, results, uploads and job rows; reads refuse at 24 h; sweep
      `/api/internal/expire-sessions` (CRON_SECRET), called hourly by the GitHub Actions schedule
      `.github/workflows/expire-sessions.yml` (stay on Vercel Hobby; skips until `CRON_SECRET` and
      `APP_BASE_URL` are set; no Vercel Cron); "Deleted after 24 hours" on the upload screen and the
      live landing page (`7e77fc6`)
- [x] Migration 0009 (ops counters) applied on the local stack; counter-store DB test in CI;
      spend guard has no test-only branch (vitest setup file); staging cap $2/day documented
- [x] Failed `POST /api/upload` cleans up with `deleteSessionData`; each `documents` row is written
      before its PDF object, so a crash leaves nothing the sweep can't find (`673e731`; fake + real-stack
      tests incl. the crash window)
- [~] Terraform skeleton `infra/terraform/` (Vercel, production Supabase, engine host; off by
      default, no backend, no credentials); fmt / validate pass; nothing applied
- [x] Budget alerts (hourly 80% workflow + KodeKey dashboard runbook); daily test upload job, local readers only (D-064)
- [x] Engine on the owner's VPS: `infra/engine-vps/` compose + `deploy.sh` (sha, health, rollback), tested on the Mac (D-064)
- [x] Supabase keep-alive (daily workflow); migration 0010 (§4 #21; part of #37) with down, tested up/down locally
- [x] Privacy notice DRAFT `docs/privacy-notice-draft.md` (owner review, §4 #48)

Evidence (lead, after rebase of P8b): `npm test` 1523 passed / 30 skipped · tsc ok · build ok ·
licenses ok · local stack with 0009: DB integration 8 passed / 2 skipped, ops DB suites 7 passed ·
e2e 27 passed / 9 skipped. Screenshots: `.local/review/p8b-2026-11-29/`.

**Done when:** deletion test green; spend-cap test green; staging link works end to end;
nothing deployed to production without the owner's yes.

### P9 — V2-preview (WP13)
**Lane:** All · **Depends:** P1–P8 · **Status:** Blocked · 🔒 owner approves going live

- [ ] Live link · scorecard published (counts per type, whatever the numbers) — **prepared**: scorecard
      and V2.0 gate table from `evaluation/gates.py` (`bffe815`); draft on `04c9f89`, 0 model calls:
      `.local/review/scorecard-DRAFT-2026-12-02.md` (measures `.local/eval-out/p9/m2/`, script
      `.local/eval-out/p9/measure-all.sh`). 🔒 owner: go live + publish (hard stop 1)
- [ ] Daily test upload passes (workflow ready, D-064; needs the deploy)

**Done when:** 0 wrong Verified on validation, scorecard public, link live.

### P10 — Blind run → V2.0 (WP14)
Later. Gates in `docs/v2/scope.md` (V2.0 gates) and a user test with 3 people.
**Prepared (2026-12-02):** gate scorer `evaluation/gates.py gates` (a count not measured fails its gate)
and `engine/scripts/run_blind.sh` (refuses before opening a batch unless the owner's phrase names the
batch and the code sha, the tree is clean on origin/main, keys, spend cap and an unused output folder
are set; runs once per release candidate). 🔒 owner opens and runs the sealed batches (hard stop 2).

---

## 4. Owner decisions waiting

| # | Decision | Blocks |
| --- | --- | --- |
| 1 | ~~Brochure key decision list~~ answered 2026-11-29 | — |
| 2 | ~~SBC basis 1–9, V1–V3~~ answered 2026-11-29: all yes; no one-by-one check of the 40 `per_year` lines | — |
| 3 | Engine host (Starkwolf VPS or a managed host): later, before P9 | P9 |
| 4 | Production AI provider, billing, privacy notice naming providers: later, before P9 | P9 |
| 5 | ~~"Not covered" colour #B42536~~ yes (2026-11-29) | — |
| 6 | ~~"Worth asking the insurer" box~~ dropped (2026-11-29) | — |
| 7 | ~~Session lifetime~~ 24 h for results, uploads and cookies; internal route + Vercel Cron, not deployed (2026-11-29) | — |
| 8 | P7a screenshots (`.local/review/p7a-2026-11-29/`) | P7a |
| 9 | ~~Counter store~~ migration 0009 approved (2026-11-29) | — |
| 10 | Staging cap $2/day (2026-11-29); production cap and per-call estimates later | P9 |
| 11 | ~~Deletion route fix~~ ordered first (2026-11-29), lane D | — |
| 12 | ~~24-hour scheduler~~ as code (see #7) | — |
| 13 | Bot protection and provider budget alerts: later, before P9 | P9 |
| 14 | ~~Engine cap~~ engine refuses model calls when no cap is set (2026-11-29); job-retry reservation done (D-066) | — |
| 15 | Vercel/Supabase plans, Terraform state backend: later, before P9 · spend-guard skip → test setup file (2026-11-29) | P9 |
| 16 | ~~P3 findings~~ fixed (D-051); f649df "option as indicated on the declaration" fail closed confirmed (2026-11-29) | — |
| 17 | ~~per_incident wording~~ (2026-11-29): printed "per illness/injury" / "per injury or illness" (both words) → per_incident; "per Injury" alone, "per Damage" → values the contract can't hold; lane C splits the key lines | — |
| 18 | ~~Engine spend-cap refusals shown as "busy"~~ done (D-054) | — |
| 19 | ~~Vercel plan~~ stay on Hobby; hourly sweep from a GitHub Actions schedule calling the internal route (2026-11-29) | — |
| 20 | ~~Landing notice~~ restore it (2026-11-29) | — |
| 21 | Align the 0008 `extraction_jobs.expires_at` default (30 days) to 24 h, and index `sessions.created_at`, in a future migration | later |
| 22 | ~~P4 reads~~ (2026-11-29; 2026-12-01: paid KodeKey Claude/GPT ≤ 400,000 tokens and $10 this run, only pages no saved reply covers - used 52,256 tokens, $0.42, D-069): free Gemini reader first (D-045, public validation, quiet hour, cached); paid Claude up to $6 total with ledger only after the KodeKey allowance resets, only for pages Gemini couldn't do; no new billing | — |
| 23 | ~~D-048 rules 2 and 4~~ (2026-11-29): heading period word → deductibles and OOP max only; heading naming limits → limits; "unless stated as Maximum Limit" lines → not_stated; bare % under "Coinsurance" → coinsurance, value as printed, never who pays unless printed | — |
| 24 | ~~Label rule 2~~ keep; hand-check every unkeyed verified value (2026-11-29) | — |
| 25 | ~~P6 router~~ accepted in the web app for V2-preview (2026-11-29); before merge: V1→V2 trust-test map, label-match guard | — |
| 26 | P6 grading sheet `.local/review/p6-grading.md` (owner grades); fresh pinned set by a new subagent before P9 | P6, P9 |
| 27 | ~~Exclusion opening~~ allowed as a condition on each item unless a benefit-summary fact in the same document covers the same benefit (then couldn't confirm) (2026-11-29) | — |
| 29 | Set repo secret `CRON_SECRET` and variable `APP_BASE_URL`: later, with the deploy (owner 2026-11-29) | P9 |
| 30 | ~~Embeddings on upload~~ dropped with chunk rows and its config; legacy object key retired (D-059, `de81f46`) | — |
| 31 | ~~"Keep after 24 hours" promise~~ not restored; the privacy notice before P9 states backup retention (owner 2026-11-29) | P9 |
| 32 | ~~Dead-module pass~~ done: 10 unreachable modules removed, 69 tests mapped, 1 live test added (`CHAT-V1-TEST-MAP.md`) | — |
| 38 | ~~TB-2/TB-4~~ option (a) done 2026-11-30 (D-061): V2 TB-2/TB-4 on the engine not-covered fact, chat and saved fields; read-back guard added; 5 modules and 35 tests removed (`CHAT-V1-TEST-MAP.md`); risks 1–3 fixed and 4 measured 2026-11-30 (D-062; open: #39–#43) | — |
| 37 | Later migration: drop `chunks.embedding`, `match_chunks`, `fts_search_chunks`, HNSW index (maybe `chunks`); remove `CLOUDFLARE_API_KEY` from `.env.example` if unused | P9 |
| 33 | ~~Done 2026-12-02 by paid reads (D-069); retry script stopped (Gemini 503)~~ One document at a time, Gemini + Groq, cap 0 (`.local/eval-out/p4d/overnight2.sh`; `run-now.sh` skips the 02:00 wait). **2026-11-30 11:44: Gemini overloaded on its first call, stopped cleanly**, replies kept in `p4d/run-d1`; e4a351 partly judged, f649df/4f437c/9f0351 not started. Retry tonight on AC power (owner), then re-score and hand-check | P4 |
| 34 | ~~per accident / per incident~~ done (D-060) | — |
| 35 | ~~Heading person level~~ done (D-060); +3 lines once Groq judges the 3 new facts | — |
| 36 | ~~KodeKey reset date~~ reset 2026-12-01, 1,250,000 tokens, next reset in 30 days (owner 2026-12-01) | — |
| 28 | ~~Key line 234~~ basis stays blank (owner 2026-11-29) | — |
| 39 | ~~Plain line wording~~ (owner 2026-12-02): keep the neutral template ("the document states …"); no "you pay" sentences in the preview; `scope.md` amended | — |
| 40 | ~~SBC read-back normalisations~~ (owner 2026-12-02): yes to all three — "no charge" = $0 only when printed; ignore spaces inside words; letters-only compare for split words; each with a test that a different number still fails → lane B (read-back is `web/app/lib/engine/read-back.ts`) | P4 |
| 41 | ~~SBC not-covered box~~ (owner 2026-12-02): yes, read "Services your plan does NOT cover" as not-covered facts by printed words only (never "infertility" from "WINFertility") → lane A6 | P4 |
| 42 | ~~Judge on held exclusions~~ (owner 2026-12-02, with #54): show not-covered readings to the judge as not covered (prompt version bump); no judge calls on items code holds → lane A6 | P4 |
| 43 | ~~Unconfirmed proposal on a verified row~~ (owner 2026-12-02): don't display it; keep it in open_items (logged, not silent) → lane A6 | P4 |
| 44 | KodeKey (owner 2026-12-02): evaluation only. Owner decides direct provider accounts for the preview's user uploads; both configs prepared → lane D | P9 |
| 45 | ~~Vercel Hobby~~ (owner 2026-12-02): yes, Hobby with the AI-training opt-out; the setting's location goes in the deploy runbook → lane D | P9 |
| 46 | ~~Spend ledger~~ (owner 2026-12-02): per day → lane A6 | — |
| 47 | VPS provider name and contact address: owner answers; the exact list of what is needed is in the lead's report (2026-12-02) | P9 |
| 48 | Privacy notice review: owner answers (see #47 list) | P9 |
| 49 | ~~Caddy~~ (owner 2026-12-02): approved with TLS and the service token, because a web route calls the engine synchronously: `POST /api/compare` → engine `/v1/compare` (and `/api/extract` → `/v1/extract` when `ENGINE_JOBS` is unset) | — |
| 50 | ~~Match gauge pre-existing condition~~ yes (owner 2026-12-02) | — |
| 51 | ~~P7b copy~~ approved (owner 2026-12-02); screenshots still to come from the owner | P7b |
| 52 | ~~Token ledger used up~~ yes, show as "busy" (owner 2026-12-02) → lane B | — |
| 53 | ~~Migration 0011~~ (owner 2026-12-02; **skipped until after the demo**, owner 2026-12-04): drop the whole `chunks` table once no session older than 24 h can still reference it, with a down migration → lane D | P9 |
| 54 | ~~Judge sees not covered~~ yes (owner 2026-12-02), see #42 → lane A6 | — |
| 55 | ~~Tier lead-ins~~ yes, judge required, 0 false-verified gate (owner 2026-12-02) → lane A6 | — |
| 56 | ~~D-042 coverage-% column~~ yes, only when the layout proves the % is that row's coverage column (owner 2026-12-02) → lane A6 | — |
| 57 | ~~Frozen brochure scorer~~ (owner 2026-12-02, with #60): don't replace frozen scorers; add v2 scorers frozen now; report v1 and v2 side by side → lane A7 | — |
| 58 | ~~P5 key questions~~ (owner 2026-12-02): C1 yes; C2 keep, purpose "plan sponsor"; C3 keep; C4 keep administrators/assistance vendors with purpose, filter pure sales brokers; C5 customer service; C6 as printed, never corrected; C7 yes, add fax; G1 keep separate with "possibly the same as"; G2 yes, as not-covered rows; G3 yes → lane C (keys), then lane A7 | P5 |

| 59 | ~~P5 dictionary~~ yes, incl. "local ambulance" (owner 2026-12-02) → lane A7 | — |
| 60 | ~~Grouping scorer v2~~ see #57 → lane A7 | — |
| 62 | ~~Overnight~~ keep as built: "overnight" is not per night (owner 2026-12-02) | — |
| 63 | ~~Sibling "Subject to …" line~~ yes when the layout proves the same block (owner 2026-12-02) → lane A6 | — |
| 64 | ~~"Beside" heading risk~~ (owner 2026-12-02; stricter reading in D-078 **confirmed** 2026-12-04): add a guard — more than one benefit list on a page → Couldn't confirm → lane A6 | — |
| 65 | ~~"per covered incident"~~ per_incident (owner 2026-12-02) → lane A6 | — |
| 66 | ~~Rate-limit `/api/compare`~~ yes (owner 2026-12-02) → lane D | — |
| 67 | ~~Family name lost on reload~~ fix (owner 2026-12-02): first view and reload must agree; if reload can't re-prove the name, show "Plan in <file>" on both → lane B | P7b |
| 68 | Upload body limit (owner 2026-12-02) — **built as the signed Storage upload (D-076, `9b519c0`); owner to confirm**: Vercel function body cap is 4.5 MB — opt into `VERCEL_SUPPORT_LARGE_REQUEST_BODY` (20 MiB beta, Node runtime, middleware gets no body) or upload straight to Supabase Storage with a signed URL; pick one, check response sizes (4.5 MB cap), test f649df (11.4 MB) → lanes B + D | P9 |
| 69 | Confirm: raw engine extractions stored in `comparison_results` JSON for the session's 24 h (D-072 §4) | P7b |
| 70 | P7b-2 copy: "We couldn't compare these plans right now…", "Comparing your plans…", contacts card wording, "Admin" group label — approve with the screenshots | P7b |
| 71 | Chat (D-073): state the verified deductible / out-of-pocket limit when the question has extra words, naming them ("deductible while snorkelling")? Another row's label word (e.g. "ER") still holds it | P6 |
| 72 | Chat: the literal "always check the category" rule fixes 11 more fresh questions but loosens 2 D-068 test assertions ("glimmer surgery", "zibble therapy in the emergency room") and turns 4 correct old-set LASIK answers into wrong pointers. Keep the conservative rule (as built)? | P6 |
| 73 | Premium rows (e4a351 prints premiums; the engine extracts none): make premiums an engine item, or keep price questions refused? | P6 |
| 74 | Plan names: ignore a "TM"-style suffix when matching ("MultiTrip" vs printed "MultiTripTM", f162)? | P6 |
| 75 | Mock fixtures read "Alpha student plan Plan" (family name + level "Plan") in P7a shots — fix the doubled word? | P7a |
| 76 | #162 (grouping key "Deductible", travel pair): f649df's Personal Liability "Per Injury Deductible" sub-lines are tied to it by the frozen scorer's "ends with" rule; ada8c8 prints no per-injury deductible. Key or engine right? (D-074) | P5 |
| 77 | #188: try new layout proofs (heading across a table's column-header row; skip an interleaved left column) so f649df's dismemberment items carry "Accidental Death & Dismemberment"? Risk to the brochure numbers; ada8c8's AD&D is not extracted at all | P5 |
| 78 | Synonyms for draft grouping lines: "Period of Coverage Limit" → plan maximum (#163), "exam" ↔ "examination" (#176), "Trip Interruption" ↔ "Return Travel" (#185) | P5 |
| 61 | #228: group "Physician/Specialist Visit" with "Office Visit" (dictionary synonym)? Left split | P5 |
| 79 | DuckDNS token rotation deferred by owner (exposed in a screenshot on 2026-12-04) | — |
| 82 | ~~`/api/ready` answers 503 on the demo (its check requires an LLM; the deploy leaves LLM_* unset)~~ accepted demo risk, no change (owner 2026-12-04) | — |
| 83 | ~~One legacy `service_role` key shared by Vercel and the GitHub keep-alive (the app sends the key as Bearer; `sb_secret_` keys are refused), so they cannot be revoked separately~~ accepted demo risk, no change (owner 2026-12-04) | — |
| 84 | ~~Starkwolf DuckDNS updater failing (`KO`) since 2026-06-22; static IP, so nothing breaks~~ accepted demo risk, fix later (owner 2026-12-04) | — |

## 5. Numbers now (2026-12-02)

| Set | Verified | False verified | Wrong basis |
| --- | --- | --- | --- |
| SBCs (17 docs, 454 keys, final) | 399 (88%) | 0 | 0 |
| Brochures (5 docs, 543 final key lines; scorer) | 103 + 1 not covered; core recall 78/532 (14.7%) · owner def. 93/460 (20.2%) (round 7, 2026-12-02) | 0 | 0 |

Also on `04c9f89` (0 model calls; `.local/eval-out/p9/m2/`): false "not mentioned" 0 and false
"unique" 0 in the mentions scorer (SBC + brochures) · contacts 0 errors on final key lines (SBC, student,
travel; 7 on draft lines) · grouping errors on final lines SBC 5 / student 3 / travel 4 (false unique
0 / 1 / 2; 7 of the 12 are frozen-scorer artifacts) · chat (fresh set, one honest run on `341cd83`,
pre-grade): supported 28/40 answered of 151, refusals 32/42, citations 36/40; D-073 since merged
(tuned replay, not honest: 44 → 23 false "not mentioned", refusals 40/42). Paid AI this run: 52,256
KodeKey tokens, $0.42 at list.
