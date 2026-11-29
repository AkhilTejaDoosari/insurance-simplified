# PROGRESS — the one board

**Updated:** 2026-11-29 · **Goal now:** V2-preview (live link + published scorecard, 0 wrong Verified).
This file is the only plan and status board. Every coding agent reads it first and updates
**only its own phase block**. History of finished sessions lives in
`docs/v2/implementation-progress.md`; rules live in `docs/`. `docs/roadmap.md` §0 points here.

---

## 1. Board

| Phase | Work | Lane | Depends on | Status |
| --- | --- | --- | --- | --- |
| P0 | One branch: everything onto `main`, old branches archived | Repo | P1 pushed | **Done** 2026-11-29 |
| P1 | Plan levels and person columns (WP6) | A Engine | — | **Partial** (levels, persons done; family names, classification left) |
| P2 | Answer keys final (brochures + SBC basis) | C Keys | Owner decisions | **Partial** (brochures final; SBC basis: 9 questions to owner) |
| P3 | Brochure scorer (score engine vs brochure keys) | A Engine | P1, P2 (brochure keys) | **Running** |
| P4 | Coverage push: discovery, matching, search before "not mentioned" (WP7 + rest of WP8) | A Engine | P3 | Blocked |
| P5 | Contacts as facts, comparison facts (engine part of WP9) | A Engine | P4 | Blocked |
| P6 | Chat on V2 data, six routes (WP10) | E Chat | P0, P1 | Blocked |
| P7a | Web: screens that need nothing new from the engine | B Web | P0 | **Partial** (merged `09d4dca`; owner screenshot review; 24 h notice held) |
| P7b | Web: plan-level headers, importance filter, match % | B Web | P1, P4, P5 | Blocked |
| P8 | Operations and hosting (WP12) | D Ops | P0 · owner decisions for deploy | **Running** (code only) |
| P9 | V2-preview: live link + scorecard (WP13) | All | P1–P8 | Blocked |
| P10 | Blind run → V2.0 (WP14) | All | P9 | Later |

**Run at the same time (one lead, at most 3 subagents):**
- **Now (2026-11-29):** C (P2), B (P7a), D (P8).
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
**Lock holder:** lead (no lane holds it).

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
**Lane:** A · **Status:** Partial — levels and persons done (D-049, on `main` d93ab14);
plan family names and document classification left

- [ ] Contract `Fact` carries plan family, level and person column (proven from layout)
      — level (`Extraction.plan_levels`, `qualifiers.plan_level_id`) and person
      (`qualifiers.covered_person`) done (D-049); **plan family name not done**
- [x] Spanning cell applies to each plan only when the span is proven (ruled merged cell,
      or a printed line across the boundary on unruled pages; else couldn't confirm)
- [x] Web types regenerated, labels added (each level is a plan; person rows labelled)
- [x] Re-measure with saved replies; Groq only for unjudged facts (Groq 6 calls, 3 answered)

Evidence (2026-11-29): SBC 395/454, 0 false verified, 0 wrong basis · brochures 4f437c
6, e4a351 27 + 1 not covered (Standard 14, Platinum 14), 9f0351 2, ada8c8 10, f649df 4 —
0 false verified, hand-checked (number, label, plan, person, basis) · level-binding errors
0 · silent plan loss 0 (only e4a351 prints levels; both found) · contract test green.
Gap: plan family names and document classification (WP6 rest).

**Done when:** SBC 395/454, 0 false verified, 0 wrong basis · 5 brochures 0 false verified
(hand-checked: number, label, plan, person, basis) · silent plan loss 0 and level-binding
errors 0 on the 5 brochures · contract test green.

### P2 — Answer keys final
**Lane:** C · **Status:** Partial — brochure keys final (corpus `main` `6962db6`); SBC basis
waits for the owner · 🔒 owner answers the decision lists

- [x] Brochure keys drafted, 543 lines (`answer-keys/brochure_cells.tsv`)
- [x] Document contradictions marked `conflicting` with both pages (5 groups, checked)
- [x] Owner answered the brochure decision list (2026-11-29: Q1 yes but "Per Person" on
      deductible lines only; Q2–13 yes; Q14 no → `per_night`; "$750 … per Injury" unclear
      like Q6); applied, brochure status → **final**
- [x] Disagreement rate in `answer-keys/README.md`: 2 of 14 questions (14%); 27 of 102
      reviewed lines (26.5%); 32 of 543 lines (5.9%); basis vocabulary table key → contract
- [ ] Owner answers the SBC basis questions (`answer-keys/sbc_basis_review.md`, 9 questions
      covering the 2 "?" + 17 unsure) and 3 vocabulary questions (per_condition, per_item,
      conflicting); then SBC status → final

**Done when:** both key files say `final`; every owner decision applied; disagreement rate
written in the keys README.

### P3 — Brochure scorer
**Lane:** A · **Depends:** P1, P2 · **Status:** Running (subagent, `lane/a-p3`)

- [ ] `evaluation/score_brochures.py`: per document and per type — verified, correct,
      false verified, couldn't confirm, not covered, conflicting, wrong basis, wrong plan
      level, core recall (stated in the key and shown Verified)
- [ ] Hand-check replaced by the scorer; one hand-checked document kept as a control

**Done when:** the scorer reproduces the last hand check exactly (0 false verified) and
prints the table used by the scorecard.

### P4 — Coverage push (WP7 + rest of WP8)
**Lane:** A · **Depends:** P3 · **Status:** Blocked

- [ ] Discovery: every benefit a document states, in its own words (no checklist)
- [ ] Headings in labels where they name the benefit (like the age-band fix)
- [ ] Cross-document matching with the dictionary; below cutoff kept separate
- [ ] Search before "not mentioned"; unverifiable candidate → "Couldn't confirm, page X"
- [ ] Conflicting state for contradictions inside one document

**Done when:** on validation (SBC + student + travel): 0 false verified · 0 wrong basis ·
false "not mentioned" 0 · false "unique" 0 on document pairs · core recall measured per
type, **target ≥ 90%** (V2.0 gate is ≥ 95% on blind).

### P5 — Contacts and comparison facts (engine part of WP9)
**Lane:** A · **Depends:** P4 · **Status:** Blocked

- [ ] Contacts as facts (phone, email, site, address, purpose label, page); boilerplate filtered
- [ ] In all / in some / only one plan grouping; "differs" and "different basis" markers

**Done when:** contact errors 0 and grouping errors 0 on validation keys.

### P6 — Chat on V2 data (WP10)
**Lane:** E · **Depends:** P0, P1 · **Status:** Blocked

- [ ] `/api/chat` reads V2 engine facts (no V1 rows left)
- [ ] Six routes: comparison, document fact, calculation, general term, not mentioned, refuse
- [ ] Answers name the plan/level; ambiguous plan → asks which; route tag shown
- [ ] Fixed question set per validation document, written before the run

**Done when:** supported-answer correctness 100% and unsupported refusal 100% on the fixed
set; every answer cites a page; no contract change made by this lane.

### P7a — Web, independent screens
**Lane:** B · **Depends:** P0 · **Status:** Partial — merged to `main` `09d4dca` 2026-11-29;
waits for the owner's screenshot review and the session-lifetime decision (§4 #7)

- [x] Find-my-documents guide + prompt generator (template only; e2e: no `/api` request)
- [x] Contact-the-insurer email drafts (`mailto:`, empty To until P5 contacts; copy fallback)
- [x] Fonts (Bricolage Grotesque, Atkinson Hyperlegible) on every page from `@fontsource`
      (D-050); explained/compact toggle covered by e2e
- [~] Upload checks done (type, size, duplicates, count, pages, password, text PDF; one
      limits module for browser and server; 422 reasons per file). **"Deleted after 24 hours"
      notice not shown:** nothing deletes sessions after 24 h (cookie and results 30 days,
      uploads no expiry; `operations.md` says 7 days). Existing 24 h claims removed from the
      live landing and upload screens (`/demo` copy kept, D-040)
- [x] Phone layout: sidebar and chat full-screen 390 px panels, 2 plans + swipe (e2e)
- [x] 5 plans readable at 1366 px (`tests/e2e/p7a.spec.ts`)

Evidence (lead, after rebase on `cca167d`): `npm test` 1453 passed / 23 skipped (real-PDF,
`REAL_PDFS_DIR` unset) · tsc ok · build ok · licenses ok · DB integration 8 passed / 2
skipped · `npm run test:e2e` with local Supabase 27 passed / 9 skipped (screenshot-only).
Screenshots: `~/insurance-review/p7a-2026-11-29/` (1366, 1440, 390 px).

**Done when:** e2e journeys green; desktop + phone screenshots approved by the owner;
5 plans readable at 1366 px (Playwright check).

### P7b — Web, engine-fed screens
**Lane:** B · **Depends:** P1, P4, P5 · **Status:** Blocked

- [ ] Family name spanning its level columns; "same for all N levels" merge
- [ ] Importance filter (Show: must know / + important / everything)
- [ ] Match gauge from verified facts only, breakdown, editable needs

**Done when:** match-score correctness 100% on keyed cases; screenshots approved.

### P8 — Operations and hosting (WP12)
**Lane:** D · **Depends:** P0 · **Status:** Running, code only (subagent, `lane/d-p8`) · 🔒 owner picks host, provider, billing

- [ ] Owner decisions: engine host · production AI provider for user uploads (paid,
      no-training terms) · daily spend cap · privacy notice naming providers
- [ ] Rate limits, bot protection, daily spend cap with "busy, try again later"
- [ ] Verified session deletion test (storage + DB + vectors)
- [ ] Vercel project + engine host via Terraform; production Supabase; keep-alive
- [ ] Budget alerts; daily test upload job

**Done when:** deletion test green; spend-cap test green; staging link works end to end;
nothing deployed to production without the owner's yes.

### P9 — V2-preview (WP13)
**Lane:** All · **Depends:** P1–P8 · **Status:** Blocked · 🔒 owner approves going live

- [ ] Live link · scorecard published (counts per type, whatever the numbers)
- [ ] Daily test upload passes

**Done when:** 0 wrong Verified on validation, scorecard public, link live.

### P10 — Blind run → V2.0 (WP14)
Later. Gates in `docs/v2/scope.md` (V2.0 gates) and a user test with 3 people.

---

## 4. Owner decisions waiting

| # | Decision | Blocks |
| --- | --- | --- |
| 1 | ~~Brochure key decision list~~ answered 2026-11-29 | — |
| 2 | SBC basis: 9 questions in `answer-keys/sbc_basis_review.md` + 3 basis-vocabulary questions | P2 |
| 3 | Engine host (Starkwolf VPS or a managed host) | P8 |
| 4 | Production AI provider and billing for user uploads; daily spend cap | P8, P9 |
| 5 | "Not covered" colour #B42536 (AA) | P7a |
| 6 | One-plan "Worth asking the insurer" box: keep or drop | P7a |
| 7 | Session lifetime: scope says deleted after 24 h; code keeps up to 30 days, no scheduled deletion; `operations.md` says 7 days | P7a notice, P8 |
| 8 | P7a screenshots (`~/insurance-review/p7a-2026-11-29/`) | P7a |

## 5. Numbers now (2026-11-29)

| Set | Verified | False verified | Wrong basis |
| --- | --- | --- | --- |
| SBCs (17 docs, 454 keys) | 395 (87%) | 0 | 0 |
| Brochures (5 docs) | 22 of 165 lines read (13%) | 0 (hand-checked) | 0 |
