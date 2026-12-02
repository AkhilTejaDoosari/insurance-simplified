# PROGRESS — the one board

**Updated:** 2026-12-02 (evening) · **Goal now:** V2-preview (live link + published scorecard, 0 wrong Verified).
This file is the only plan and status board. Every coding agent reads it first and updates
**only its own phase block**. History of finished sessions lives in
`docs/v2/implementation-progress.md`; rules live in `docs/`. `docs/roadmap.md` §0 points here.

---

## 1. Board

| Phase | Work | Lane | Depends on | Status |
| --- | --- | --- | --- | --- |
| P0 | One branch: everything onto `main`, old branches archived | Repo | P1 pushed | **Done** 2026-11-29 |
| P1 | Plan levels and person columns (WP6) | A Engine | — | **Done** 2026-11-30 (D-063: family names, document kind) |
| P2 | Answer keys final (brochures + SBC basis) | C Keys | Owner decisions | **Done** 2026-11-29 (corpus `bab02f1`) |
| P3 | Brochure scorer (score engine vs brochure keys) | A Engine | P1, P2 | **Done** 2026-11-29 (0 false verified, D-051) |
| P4 | Coverage push: discovery, matching, search before "not mentioned" (WP7 + rest of WP8) | A Engine | P3 | **Running** (rounds 6-7, D-069 paid reads + D-071 headings: recall 78/532 · 93/460, 0 false verified, 0 wrong basis; ≥ 90% unreachable) |
| P5 | Contacts as facts, comparison facts (engine part of WP9) | A Engine | P4 | **Partial** 2026-12-02 (D-070, D-074: contacts 0 errors on final lines; grouping 12 on final lines with the newest replies = 7 frozen-scorer artifacts + #162, #188, #202, #226, #228; owner §4 #58-#61, #76-#78) |
| P6 | Chat on V2 data, six routes (WP10) | E Chat | P0, P1 | **Partial** — fresh set run once 2026-12-02 (pre-grade: supported 28/40 answered of 151, refusals 32/42, citations 36/40; **44 false "not mentioned"** → lane E3); owner grading |
| P7a | Web: screens that need nothing new from the engine | B Web | P0 | **Partial** (merged `09d4dca`; owner screenshot review; 24 h notice held) |
| P7b | Web: plan-level headers, importance filter, match % | B Web | P1, P4, P5 | **Code done** 2026-12-02 (D-072: engine sections, markers, contacts; fail closed); owner screenshot sign-off `~/insurance-review/p7b-2026-12-02/` |
| P8 | Operations and hosting (WP12) | D Ops | P0 · owner decisions for deploy | **Code done** 2026-11-30 (D-064: VPS compose + deploy script, bot protection, schedules, 0010, privacy draft); owner: §4 #44–#48, deploy at P9 |
| P9 | V2-preview: live link + scorecard (WP13) | All | P1–P8 | Blocked |
| P10 | Blind run → V2.0 (WP14) | All | P9 | Later |

**Run at the same time (one lead, at most 3 subagents):**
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
  The lead was to run #33 at 02:00 (`~/insurance-eval-out/p4d/overnight.sh`: e4a351 then f649df, Gemini +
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

---

## 2. How work runs: one lead session, subagents in worktrees

1. **One lead session.** Only the lead merges into `main` and pushes. Lanes are subagents
   the lead starts; a lane commits on its own branch and never pushes, merges, rebases
   `main` or deletes branches.
2. **One folder per lane.** Each subagent works in its own `git worktree` on one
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
| C Keys | worktree of `~/Repositories/insurance-corpus-private`, `lane/c-<phase>` | that repo only; never opens engine output |
| D Ops | subagent worktree, `lane/d-<phase>` | `infra/**`, `.github/workflows/**`, `web/middleware.ts`, `web/app/lib/ops/**`, `docs/operations.md`, ops tests (`web/tests/ops/**`, `engine/tests/ops/**`) |
| E Chat | subagent worktree, `lane/e-<phase>` | `web/app/api/chat/**`, `web/app/lib/chat/**`, `engine/app/chat/**`, their tests |

**Shared, lock needed:** `engine/app/schemas/**`, `contracts/**`,
`web/app/lib/engine/contract.gen.ts`, `db/migrations/**`, `docs/v2/scope.md`,
`AGENTS.md`, `CLAUDE.md`, `package.json`, `pyproject.toml`, `PROGRESS.md`.
**Lock holder:** none (returned to the lead 2026-12-02 when lane A3 merged).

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
Round 7 (2026-12-02, D-071, lane A4; saved replies `~/insurance-eval-out/p4b/run-groq` = paid replies +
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
protections fail when off). Waits for the owner's grading (`~/insurance-review/p6-grading.md`, 40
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
      2026-11-30) by a writer that never saw the old set: `~/insurance-eval-out/p6-fresh/questions.tsv`,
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
      `~/insurance-review/p6-fresh-grading.md` (9 wrong, 55 uncertain, 26 sampled of 129; seed 20261130).
      **Defect: 44 false "not mentioned"** (27 document_fact, 8 calculation, 5 comparison, 4 exclusion; 24
      sessions) - e.g. "Is there a deductible…?" answered "not mentioned (every page was searched)" while the
      document prints it and the engine verified it. Also 9 refuse questions (premium, visa) answered "not
      mentioned" instead of refused. Lane E3 fixes, measured on the old pinned set and new made-up-word tests;
      the fresh set is used up (its suite refuses a second run) - its number above stays the honest one.
- [~] **Lane E3 merged (D-073):** contractions, category check before "not mentioned", price/visa refused.
      Old pinned set 0 changes; tuned offline replay of the fresh records (NOT honest): false "not
      mentioned" 44 → 23, refusals 32 → 40/42, supported 32/43. 23 still "not mentioned" (§4 #72).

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
Screenshots: `~/insurance-review/p7a-2026-11-29/` (1366, 1440, 390 px).

**Done when:** e2e journeys green; desktop + phone screenshots approved by the owner;
5 plans readable at 1366 px (Playwright check).

### P7b — Web, engine-fed screens
**Lane:** B · **Depends:** P1, P4, P5 · **Status:** Partial (D-065, 2026-11-30)

- [x] Family name spanning its level columns; "same for all N levels" merge (same value, basis, words, page)
- [x] Importance filter (Show: must know / + important / everything); filter never changes the score
- [x] Match gauge from verified facts only, breakdown, editable needs — keyed cases 34/34
- [x] Document kind label and certificate / scanned notices (D-063 fields)
- [x] Contacts card and in-all / in-some / only-one from the engine (P5) — D-072, `POST /api/compare` → engine `/v1/compare`, fail closed
- [ ] Owner screenshot approval — retaken with real verified data 2026-12-02: `~/insurance-review/p7b-2026-12-02/` (18 shots, README; sets A e4a351 + SUNY Inbound, B Atlas MultiTrip + SUNY Study Abroad)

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
e2e 27 passed / 9 skipped. Screenshots: `~/insurance-review/p8b-2026-11-29/`.

**Done when:** deletion test green; spend-cap test green; staging link works end to end;
nothing deployed to production without the owner's yes.

### P9 — V2-preview (WP13)
**Lane:** All · **Depends:** P1–P8 · **Status:** Blocked · 🔒 owner approves going live

- [ ] Live link · scorecard published (counts per type, whatever the numbers) — **prepared**: scorecard
      and V2.0 gate table from `evaluation/gates.py` (`bffe815`); draft on `04c9f89`, 0 model calls:
      `~/insurance-review/scorecard-DRAFT-2026-12-02.md` (measures `~/insurance-eval-out/p9/m2/`, script
      `~/insurance-eval-out/p9/measure-all.sh`). 🔒 owner: go live + publish (hard stop 1)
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
| 8 | P7a screenshots (`~/insurance-review/p7a-2026-11-29/`) | P7a |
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
| 26 | P6 grading sheet `~/insurance-review/p6-grading.md` (owner grades); fresh pinned set by a new subagent before P9 | P6, P9 |
| 27 | ~~Exclusion opening~~ allowed as a condition on each item unless a benefit-summary fact in the same document covers the same benefit (then couldn't confirm) (2026-11-29) | — |
| 29 | Set repo secret `CRON_SECRET` and variable `APP_BASE_URL`: later, with the deploy (owner 2026-11-29) | P9 |
| 30 | ~~Embeddings on upload~~ dropped with chunk rows and its config; legacy object key retired (D-059, `de81f46`) | — |
| 31 | ~~"Keep after 24 hours" promise~~ not restored; the privacy notice before P9 states backup retention (owner 2026-11-29) | P9 |
| 32 | ~~Dead-module pass~~ done: 10 unreachable modules removed, 69 tests mapped, 1 live test added (`CHAT-V1-TEST-MAP.md`) | — |
| 38 | ~~TB-2/TB-4~~ option (a) done 2026-11-30 (D-061): V2 TB-2/TB-4 on the engine not-covered fact, chat and saved fields; read-back guard added; 5 modules and 35 tests removed (`CHAT-V1-TEST-MAP.md`); risks 1–3 fixed and 4 measured 2026-11-30 (D-062; open: #39–#43) | — |
| 37 | Later migration: drop `chunks.embedding`, `match_chunks`, `fts_search_chunks`, HNSW index (maybe `chunks`); remove `CLOUDFLARE_API_KEY` from `.env.example` if unused | P9 |
| 33 | ~~Done 2026-12-02 by paid reads (D-069); retry script stopped (Gemini 503)~~ One document at a time, Gemini + Groq, cap 0 (`~/insurance-eval-out/p4d/overnight2.sh`; `run-now.sh` skips the 02:00 wait). **2026-11-30 11:44: Gemini overloaded on its first call, stopped cleanly**, replies kept in `p4d/run-d1`; e4a351 partly judged, f649df/4f437c/9f0351 not started. Retry tonight on AC power (owner), then re-score and hand-check | P4 |
| 34 | ~~per accident / per incident~~ done (D-060) | — |
| 35 | ~~Heading person level~~ done (D-060); +3 lines once Groq judges the 3 new facts | — |
| 36 | ~~KodeKey reset date~~ reset 2026-12-01, 1,250,000 tokens, next reset in 30 days (owner 2026-12-01) | — |
| 28 | ~~Key line 234~~ basis stays blank (owner 2026-11-29) | — |
| 39 | Plain line wording (D-062): now one neutral template from the verified value ("For Deductible, the document states $250 per year."). `scope.md` §explanations names per-basis sentences ("You pay the first $250 of covered care each year …"); those say who pays, so they need a per-category template. Which wording? | P7b |
| 40 | Read-back gate on SBCs (#38-4): 16 of 113 verified facts shown as couldn't confirm, all correct: 13 "No charge" = $0 (accept 0 when the quote prints "no charge"?), 2 "Covered as In- Network" (compare cover words ignoring spaces inside words?), 1 split word "ded uctible" (compare letters only?) | P4 |
| 41 | SBC "Services your plan does NOT cover" bullets are not facts: "Is weight loss programs covered?" (85c5ad, b2ee39 print "Weight loss") and "Is infertility treatment covered?" (89c615 prints "WINFertility") answer "not mentioned". Make the engine read these lists as not-covered facts (P4)? | P4 |
| 42 | Groq judges numbered exclusion items read as "covered + negation" and rejects every one (9 of 10 judgments on 2026-11-30), spending its daily cap on facts D-046 holds anyway. Skip judging held exclusion items, or present them to the judge as "not covered"? | P4 |
| 43 | Unconfirmed proposal on a row already verified (D-062 #3): a wrong model value for a label whose printed value verified still adds "Couldn't confirm" on that line (0 times today). Keep (literal "never dropped") or suppress? | P4 |
| 44 | KodeKey for user uploads in production: KodeKloud says KodeKey is "built for learning and short experiments, not production-grade"; its terms allow internal, non-commercial or educational use only. Keep for the preview, or direct provider accounts (scope.md: "live app on direct provider accounts")? | P9 |
| 45 | Vercel Hobby is non-commercial and lets Vercel train AI on content unless you opt out (account settings). Opt out; stay on Hobby for the preview? | P9 |
| 46 | Engine spend ledger (`ENGINE_SPEND_CAP_USD`) is cumulative, not per day: on the VPS it is the total paid budget until reset. Make it per day (lane A)? | P9 |
| 47 | VPS provider name and a contact address for the privacy notice | P9 |
| 48 | Review `docs/privacy-notice-draft.md` (10 items marked "to confirm"; Supabase free plan: no automatic backups, no point-in-time recovery) | P9 |
| 49 | Caddy (`caddy:2.10.2-alpine`, Apache-2.0) in the VPS compose's opt-in `tls` profile only: approve as a runtime component, or keep the engine without a public port (worker pulls jobs) | P9 |
| 50 | Match gauge (D-065): a verified pre-existing-condition value (e.g. a 180-day waiting period) now counts as "unknown", not "met". Confirm? | P7b |
| 51 | P7b copy: "Benefits summary (SBC)" label; "Name not printed in the document"; "no basis to compare, not scored"; stricter "same for all N levels" (same printed words and page). Approve with the screenshots | P7b |
| 52 | Engine token ledger used up (`evaluation_token_reservation`): show as "busy" like the budget ledger (D-066)? | P9 |
| 53 | Migration 0011 (§4 #37 rest): drop `match_chunks`, `fts_search_chunks`, `chunks.embedding`, `chunks.fts` — or the whole `chunks` table? SQL drafted (D-066 report); no app code reads them now | P9 |
| 54 | Judge sees a not-covered reading as "not covered", basis and network marked not applicable (judge prompt version bump)? Up to 9 e4a351 lines (D-067) | P4 |
| 55 | Distinct printed lead-ins ("Tier 1:", "Tier 2:") tell amounts apart (changes D-048 rule 4 and its test)? 9 lines, all need a judge | P4 |
| 56 | D-042: a sub-line counts as single-column when the only other text on its line is the benefit's coverage-% column? 7 f649df facts the judge already confirmed | P4 |
| 57 | Frozen brochure scorer: a fact label "Row — Sub-label:" matches a key whose value starts with that sub-label? +4 lines (changes the frozen matching rules) | P4 |
| 58 | P5 key questions in `insurance-corpus-private/answer-keys/README.md`: C1 insurer contacts inside required notices = boilerplate (48 lines); C2 NYSHIP sponsor not boilerplate; C3 glossary-sentence insurer phone not boilerplate (14); C4 vendors/broker not boilerplate — filter the broker? (22); C5 UHC "claims status + benefit questions" = customer service or claims? (4); C6 b6f371 p6 phone misprint?; C7 add a fax contact kind?; G1 15 unsure benefit matches; G2 e4a351 exclusions naming a type of care count as benefits? (27); G3 "different basis" only for the same kind of amount? (11) | P5 |

| 59 | P5 dictionary (D-070): new tier-3 categories `ambulance` ("A ride to a hospital by ambulance.") and `luggage` ("Money toward checked bags that are lost on your trip."), "urgent care clinic" under urgent care; also add "local ambulance" (printed in ada8c8)? | P5 |
| 60 | Frozen grouping scorer v2: compare whole words in its "ends with" label rule (removes the 7 artifacts; changes a frozen rule) | P5 |
| 62 | "Overnight limit: $250" (f649df Hospital Indemnity) shows basis not stated; is "overnight" a period word (per night)? (D-071) | P4 |
| 63 | A sibling "Subject to deductible and coinsurance" line in a limit's block (f649df Dental Treatment — Limit: $300; Emergency Eye Examination — Limit: $150): attach it to the limit as a condition? (D-071) | P4 |
| 64 | D-071 "beside" heading risk: two independent benefit lists on one page could give a headless limit line the wrong heading (not seen in the 5 brochures). Accept for the preview? | P4 |
| 65 | "per covered incident": unclear (as built) or per_incident like "per incident" (#17)? | P4 |
| 66 | Rate-limit `POST /api/compare` (calls the engine, no model; session capability checked)? Needs a `compare` bucket and the middleware matcher (lane D files; the matcher test pins the exact list) | P9 |
| 67 | Printed family name lost on reload (e4a351 "ISI Advantage" → "Plan in <file>"): D-065 read-back doesn't find it in pdf.js page text; first view and reload disagree (pre-existing) | P7b |
| 68 | 10 MB request-body limit on `/api/upload`: f649df (11.4 MB, a public brochure) can't be uploaded. Raise the limit? | P9 |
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

## 5. Numbers now (2026-12-02)

| Set | Verified | False verified | Wrong basis |
| --- | --- | --- | --- |
| SBCs (17 docs, 454 keys, final) | 399 (88%) | 0 | 0 |
| Brochures (5 docs, 543 final key lines; scorer) | 103 + 1 not covered; core recall 78/532 (14.7%) · owner def. 93/460 (20.2%) (round 7, 2026-12-02) | 0 | 0 |

Also on `04c9f89` (0 model calls; `~/insurance-eval-out/p9/m2/`): false "not mentioned" 0 and false
"unique" 0 in the mentions scorer (SBC + brochures) · contacts 0 errors on final key lines (SBC, student,
travel; 7 on draft lines) · grouping errors on final lines SBC 5 / student 3 / travel 4 (false unique
0 / 1 / 2; 7 of the 12 are frozen-scorer artifacts) · chat (fresh set, one honest run on `341cd83`,
pre-grade): supported 28/40 answered of 151, refusals 32/42, citations 36/40; D-073 since merged
(tuned replay, not honest: 44 → 23 false "not mentioned", refusals 40/42). Paid AI this run: 52,256
KodeKey tokens, $0.42 at list.
