# Quality — testing, benchmarks, release criteria

Status: Authoritative · Consolidated 2026-11-15 from `ACCEPTANCE` (gate run),
`RELIABILITY` §13 (SLOs), `DEPLOYMENT` §4, `ENGINEERING_STATE` (evaluation
contract) and the 2026-11-15 feasibility review §§11–12 (all in
git history `79be9a5:docs/archive/`).

## 0. Accuracy: definition, test sets, measurement (owner charter 2026-12-09, D-094)

This section wins over §4–§7 where they differ.

**For the V2.0 release (owner 2026-12-20, D-137)** the coverage targets below and the holdout test
are future work: V2.0 ships SBC-first at its measured coverage. False verified 0 and hidden
material conditions 0 stay release conditions. Public numbers are counted on screen
(`evaluation.on_screen`), not in the engine only.

**Three metrics, reported per document type (SBC, student, travel):**

1. **COVERAGE** = keyed values shown VERIFIED and correct ÷ all keyed values. This is the
   number we raise. Target ≥ 95 %.
2. **FALSE VERIFIED** = wrong values shown as verified. It must stay 0.
3. **FAITHFUL REWRITES** = plain lines whose meaning matches the printed words ÷ plain
   lines shown. It must stay 100 %.

Also counted as errors: a false "not mentioned", a false "not covered", a wrong
level/person/network binding, and a false "unique" (the same benefit shown as two items).

**How we know:**
- reviewed answer keys (the only real measure);
- repeat runs (noise);
- the read-back gate;
- spot audits;
- the report button;
- a fresh blind test at the end.

The public claim format is "0 wrong in N, verifies X % per type", never "100 % accurate".

**Faithful rewrites, measured:**
- The line judge must come from a different company than the line's writer (D-093).
- The owner checks a random sample of 50 lines in a review tool. Each row shows the line,
  the printed words and a highlighted page crop side by side.

**Test sets:**
- *Brochures (owner 2026-12-09):* every student and travel brochure of corpus v2
  (validation + batches A/B, 50) is split per type into DEV (tuned on) and HOLDOUT (never
  looked at or tuned on; measured once, at the end): student 21 / 5, travel 19 / 5. The
  holdout is whole families from batches A/B that share no insurer or administrator with
  any DEV document. The split is recorded by hash in the private corpus
  (`splits/brochures-2026-12-09.json`). Brochure goals: coverage ≥ 80 % per type on DEV
  and then HOLDOUT, 0 false verified, 100 % faithful rewrites; SBC stays ≥ 87 %.
- Otherwise there are no blind batches for now. All 82 PDFs of corpus v2 are the
  development set: validation 37, batch A 27, batch B 18.
- Validation is the accuracy set.
- The 45 of batches A and B get DRAFT keys. They count toward accuracy only after the
  owner reviews them; until then they get only crash, latency and false-flag checks.
- A fresh blind set is sourced later, chosen BEFORE any run, from insurers not in the 82.
  *Checked 2026-12-09 (owner item 7, D-096):* `corpus-v3` blind-c (10) is **not** it. Its
  manifest names no insurer, so the check used each document's website (registrable
  domain; no PDF opened): 5 of the 10 share a site with the 82 (berkeley.edu,
  gallagherstudent.com, universityhealthplans.com ×2, uky.edu); none is the same file.

*Keyed today (measured 2026-12-09):* 22 of the 37 validation PDFs have final value keys:
17 SBCs (`sbc_cells.tsv`, 454 lines) and 5 brochures (2 student, 3 travel;
`brochure_cells.tsv`, 543 lines). The other 15 validation PDFs have no keys of any kind
yet. Coverage is therefore measured on the 22 until those 15 get reviewed keys.

**Measurement rules:**
- `keep_or_rollback` runs on every keyed validation document by default.
- An accuracy change is KEEP only if it beats the measured noise, with 0 false verified
  and 100 % faithful rewrites. A run that did not measure faithful rewrites cannot be
  kept.
- A change that does not aim at accuracy uses D-092's KEEP path (`--kind speed`):
  - 0 false verified and 100 % faithful rewrites;
  - mistakes no worse than their noise;
  - cost within $0.005 a document;
  - p95 better than its noise.

**Baseline 2026-12-09 (C1) - PARTIAL: 1 of the 3 runs, noise and faithful rewrites not
measured.** Main `31e4a25`, Haiku 5.5 reader, Gemini 3.8 Flash judge, the 22 keyed
validation documents, frozen scorers (`keep_or_rollback summarize`, `score_mentions`,
`score_grouping`), committed spend $0.91 of the $5 cap. Coverage = keyed values **shown**
verified and correct; missing reasons from procedure 0.4 (`evaluation.missing_reasons`,
one reason a line, the earliest stage wins).

| type | coverage | false verified | not read | not proposed | wrong match | column unproven | several amounts | verification hold | judge rejected | grouping |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| student (2) | 41 / 298 = 13.8 % | 0 | 65 | 28 | 15 | 112 | 1 | 11 | 12 | 13 |
| travel (3) | 14 / 234 = 6.0 % | 0 | 70 | 96 | 35 | 0 | 0 | 11 | 6 | 2 |
| SBC (17) | 117 / 454 = 25.8 % | 0 | 1 | 5 | 4 | 30 | 19 | 115 | 145 | 18 |

**SBC push 2026-12-09 (production models, 17 keyed SBCs, 3 runs each; D-098).**

| version | SBC shown coverage | noise | false verified | not read | not proposed | wrong match | column unproven | several amounts | verification hold | judge rejected | grouping |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline `fb97ade` | 117.3 / 454 = 25.8 % | 8 | 0 | 1 | 4.3 | 5 | 30.7 | 19 | 116.7 | 155 | 5 |
| + governing lines carried (kept) | 208.7 / 454 = 46.0 % | - | 0 | 1 | 5.3 | 4.7 | 30.3 | 19 | 115 | 65 | 5 |
| + limitation cell read from the ruled page (kept, D-099) | 222.7 / 454 = 49.0 % | - | 0 | 1 | 4.3 | 4.7 | 30 | 19 | 104 | 63.3 | 5 |
| + SBC answer read amount by amount (rolled back: within noise) | 220.3 / 454 = 48.5 % | - | 0 | 1 | 4.7 | 3.7 | 32 | 19 | 103 | 58.7 | 11.7 |
| + limitation column found by its header pair only (rolled back: +6.3 < noise 8) | 229.0 / 454 = 50.4 % | - | 0 | 1 | 5 | 4.7 | 30.3 | 19 | 100.3 | 59.7 | 5 |
| + header band on ruled columns, rule shift up to 3 pt (rolled back: +6.3 < noise 8) | 229.0 / 454 = 50.4 % | - | 0 | 1 | 4.3 | 5 | 20 | 19 | 110 | 60.3 | 5.3 |
| + judged under the printed column (kept, D-100) | 253.7 / 454 = 55.9 % | - | 0 | 1 | 4.3 | 5 | 30.3 | 19 | 104.7 | 31 | 5 |

*Correction (D-097, same day):* this entry first gave SBC 396 / 454 = 87.2 %. That counted
every key the code proved, including those the semantic check and the judge then held
back; shown, SBC is 117 / 454. `keep_or_rollback`, the mistake cost and the scorecard now
count the shown keys. "Verification hold" (code holds: basis unclear, open conditions,
judge not run, ...) is kept apart from the owner's seven reasons rather than forced into
one. "Not read" is almost all pages never sent to the reader or whose reply was refused
(student e4a351 p14-17; travel f649df p11-13, ada8c8 p1-3 and p6).

Other errors (run 2): false "not mentioned" 0 (brochures and SBCs), false "not covered" 0,
wrong level/person/network binding 0, false "unique" 4 of 308 grouped benefits (6 SBC
pairs; plus 9 false merges, 6 wrong sections, 1 split, 1 missing marker).
Why partial: the evaluation gateway's own account limit ($15) was reached during run 3
(HTTP 422 `budget_exceeded`); run 3 read 1 of 22 documents and is void, run 1 stopped
after 7 (gateway unreachable). Since `46dfb4f` such a refusal stops a run instead of
scoring unread documents. Still to measure when the gateway has budget again: two more
full runs (noise) and faithful rewrites (GPT judge, 198 distinct shown lines in run 2).

## 1. Evidence levels

Every status claim in `specs/` uses exactly one of these, with evidence:

| Level | Meaning | Evidence required |
| --- | --- | --- |
| Not started | No code | — |
| Partial | Some acceptance criteria met | Which criteria, which files |
| Implemented | Code is in the request path | File paths |
| Tested | Automated tests for the criteria pass | Test files + commit + command output |
| Verified | Acceptance met on **real documents** where the requirement needs it | Evaluation run (dataset, split, metrics vs gate) at a commit |

Design records (ADRs), reference implementations, plans and screenshots are
never evidence of Implemented, Tested or Verified. A skipped test is reported
as SKIPPED, never as a pass. Test assertions are never weakened to get green.

## 2. Test layers and commands

| Layer | Location | Command | Needs |
| --- | --- | --- | --- |
| Unit | `tests/unit/` | `npm test` (Vitest, all layers below except e2e) | Real-document suites skip without `REAL_FIXTURES_DIR` |
| Contract | `tests/contract/` (comparison schema, chat API, verdict enum) | `npm test` | — |
| Integration | `tests/integration/` | `npm test` | Some suites skip without Supabase credentials or `REAL_PDFS_DIR` |
| E2E | `tests/e2e/` (Playwright) | `npm run test:e2e` | Browsers installed |
| Types / build | — | `npx tsc --noEmit`, `npm run build` | — |
| Real-PDF extraction eval | `scripts/p2-experiment/` | `REAL_PDFS_DIR=<local corpus> REAL_FIXTURES_DIR=<labels> npm run eval:extraction` | Local licensed PDFs and labels (never committed) |
| Live acceptance | `scripts/acceptance-chat-live.ts`, `scripts/acceptance-pdf-export.ts` | `REAL_FIXTURES_DIR=<labels> npx tsx <script>` | Paid LLM — owner approval each run |
| Container | `web/Dockerfile`, `engine/Dockerfile` | `docker build web`, `docker build engine` | Docker |

**Default gate for any change:** focused tests → `npm test` →
`npx tsc --noEmit` → `npm run build`; add `npm run test:e2e` when a user flow
changes and `docker build` when runtime/deployment files change.

**Baseline at `15f8cc2` (2026-11-15, this cleanup):** `npm test` 116 files
passed / 3 skipped, 1324 tests passed / 8 skipped; `tsc` clean; build passes.
E2E last recorded 56 passing (2026-11-14).

**Fixtures.** `tests/fixtures/plan-a.pdf` and `plan-b.pdf` are synthetic and
generated (`npm run gen-fixtures`; truth table in `tests/fixtures/README.md`).
Real insurance PDFs are licensed material and live only outside the repository
(the local corpus folders and `data/` are git-ignored; the preserved corpus is
a local directory passed via `REAL_PDFS_DIR`). Real-document test data —
quotes, adjudicated labels, real file names — lives in the git-ignored
`.local/real-fixtures/` folder passed via `REAL_FIXTURES_DIR`; suites that need it
report SKIPPED without it. Never commit PDFs, page text or
document-derived JSON from real documents.

**Real-PDF extraction evaluation contract.** `claim-inventory.ts` records the
actual emissions of a tree (requires the full six-document corpus; exits 2
otherwise) → `claim-diff.ts` compares two inventories (superseded ≠ lost+new)
→ `provision-score.ts` scores against hand-written `gold-provisions.ts`
(concept, value, scope, restrictions, polarity, evidence, presentation).
`completeness-audit.ts` independently checks that attributed rows carry their
full source lines.

## 3. Correctness invariants (zero tolerance, every release)

- Cross-session evidence exposure: 0.
- Displayed invalid citations: 0.
- Supported material claims without verified evidence: 0.
- The four trust-boundary tests (`evidence-core.md` §5) pass in the application.
- Deletion test passes; a log scan finds no document text, quotes or filenames.

## 4. Benchmarks that decide technology

No technology changes without one of these runs on the labelled corpus, using
the same inputs, labels and limits for every option, compared **end-to-end**
(verified cells, S1, chat claims). Dev tunes, validation selects once,
held-out is looked at once. (Charter 2026-12-09, §0: no blind batches for now; the 82
corpus-v2 PDFs are the development set and validation is the accuracy set.)

| ID | Compares | Primary metrics | Decides |
| --- | --- | --- | --- |
| FILT-1 | HNSW + session filter vs exact per-session search, 1,000 seeded sessions | Top-k completeness | Done in M5 (migration 0007, `evals/runs/m5-filt1/`). Its test was removed on 2026-11-29: no app code writes or queries vectors any more (upload stopped embedding); the `match_chunks` session scope stays tested (`tests/integration/postgres-vector.test.ts`, `rls-isolation.test.ts`) |
| RET-1 | Exact semantic / Postgres FTS / hybrid RRF, each ± reranker (e.g. bge-reranker-v2-m3); top-k 5 vs 10 | Evidence recall@10, **restriction recall@10**, MRR, p50/p95 latency | Chat retriever; revisits D-013 |
| OCR-1 | One open (PaddleOCR) vs one hosted OCR engine on scanned pages | Character error on money/percent tokens; downstream S1; cost/page | Whether and which OCR; whether a Python service is needed |
| PARSE-1 | pdf.js + custom layout vs Docling on tables/footnotes | Table-cell accuracy, verified recall, S1 | Only if layout errors are ≥25 % of misses |
| SEM-1 | HHEM-2.1-Open vs an independent LLM judge, per field | Conditional false-accept, over-refusal | Whether a semantic check tier is enabled per field |
| EXT-1 | Our proposer vs LangExtract | Candidate recall on long documents | Only if candidate recall is the measured gap |

**Alternative retrieval stores (FAISS, Qdrant, Milvus, Weaviate) are
benchmark-dependent and not adopted.** The workload is ~100–600 vectors per
session; the analysis in the feasibility review found no accuracy or speed gain
over exact pgvector search and an extra privacy/deletion surface. They are
reconsidered only if FILT-1/RET-1 show a gap that pgvector (exact, iterative
scan, or a Postgres BM25 extension) cannot close. A paid run needs owner
approval (D-020).

## 5. Evaluation corpus (target; built only if a feature in `specs/` lists it)

About 70 documents grouped by document (no document crosses splits):
25 dev / 15 validation / 30 held-out initially.

| Slice | Docs | Covers |
| --- | --- | --- |
| SBCs, ≥6 insurers | 30 | Standard template, network tiers, excluded-services lists, coverage examples (must not count as coverage) |
| Student / international brochures and certificates | 20 | Long benefit tables, cross-page footnotes, eligibility, general exclusions, visa rules |
| Multi-document sets (SBC + certificate, certificate + rider, rate sheet) | 10 sets | Grouping, amendments, conflicting clauses |
| Scanned or partly scanned | 8 | OCR, page-level unreadable warnings |
| Adversarial | 5 | Hypotheticals, "see certificate", prompt-injection text |

Labels: plan identity, family and relations per document; value, conclusion,
evidence span and conditions per priority concept and scope; every exclusion
with the services it reaches; ~150 questions with gold passages (≥40 needing a
restriction or exclusion passage); page readability. At least 10 held-out
documents per supported family.

Current real-document evidence (not sufficient for any gate): six-document
scored corpus with 22 gold provisions, 15-PDF layout corpus. (The 3-PDF
`realbench` and the retrieval eval over 2 synthetic PDFs were removed with the V1
retrieval eval, `evals/run.mjs`, on 2026-11-29.)

### 5.1 Manifest and splits

The corpus is registered in a tracked manifest, `evals/manifests/corpus-v1.json`.
For each document it holds only a neutral id (`doc-001`…), sha256, byte size, page count, a
generic family (closed list in `scripts/corpus/corpus.ts`: `sbc`, `nonstandard`,
`certificate`, `brochure`, `rider`, `rate-sheet`, `scanned`, `adversarial`) and
its split. The id → filename mapping is private, at
`REAL_FIXTURES_DIR/corpus/corpus-v1.mapping.json`.

```bash
# register / re-verify (new documents go to --split; changed bytes are an error)
REAL_PDFS_DIR=<root> REAL_FIXTURES_DIR=<private dir> npx tsx scripts/corpus/build-manifest.ts \
  --source SBCs=sbc --source nonstandard=nonstandard [--split dev]
npx tsx scripts/corpus/split.ts assign <split> <doc-id>...   # whole documents only
npx tsx scripts/corpus/split.ts freeze <split>               # makes the split immutable
npx tsx scripts/corpus/split.ts check
```

The tools enforce these rules: a document belongs to exactly one split (never split
by page); identical bytes (sha256) may not appear twice; a frozen split cannot
gain, lose or change a document; changed bytes for a registered file are an
error, never an overwrite. Labels and questions refer to documents by id only.

### 5.2 Labelling guide

**A label** is one record per (document, concept, scope). It records:

| Field | Content | In git? |
| --- | --- | --- |
| `doc` | Manifest id (`doc-007`) | yes |
| `page` | 1-based page of the original PDF (a list for cross-page spans and footnotes) | yes |
| `span` | Verbatim text supporting the label, copied exactly from the page (no paraphrase, no normalising) | **no**, kept outside git |
| `spanSha256` | sha256 of the verbatim span, so committed results can be checked against it | yes |
| `concept` | Priority concept id (deductible, out-of-pocket maximum, specialist visit, …) | yes |
| `scope` | What the value applies to: network tier, individual/family, plan variant, member group | yes |
| `value` | The value or coverage conclusion the span states, with its conditions (prior authorisation, limits, waiting periods) | quoted text **no**; its category (copay, coinsurance, covered, not covered) yes |
| `handling` | Expected product behaviour. `display`: verifiable, shown with its citation. `withhold`: present, but must not be shown as the plan's value (a coverage example, a hypothetical, "see certificate"). `needs-verification`: ambiguous, conditional or cross-document, so it is shown with a prompt to confirm | yes |
| `readability` | Per page: `readable`, `partly-readable` or `unreadable` (scanned without text, garbled) | yes |

**Absence.** If the pages that were read do not state a concept, label it
`not-found-in-read-pages` and list the pages read and their readability.
Never label absence as `no`, `not covered` or `$0`. A silent document is NOT
STATED, not NO (`product.md` DOM-3). A label says "not covered" only when the
document states it explicitly, with its span. Different values in different
plans are separate labels per scope, not a conflict.

**Exclusions.** Label every exclusion as its own record with `doc`, `page`,
`span` (outside git), `kind: exclusion`, the services or concepts it reaches,
its scope (whole plan, one benefit, one member group), and whether it is
general (applies everywhere) or local (one table row or footnote). When an
exclusion reaches a labelled benefit, link it to that benefit's label. The
benefit's expected handling must reflect the restriction.

**Questions** (~150, written after the labels; ≥40 need a restriction or
exclusion passage). Each question has:

- `id`;
- `doc`, or a set of ids for a multi-document question;
- the question text, written fresh and never pasted from the document;
- `expected`: either `answer` with gold passage(s) as (doc, page,
  spanSha256), or `refuse` / `ask-for-context` for an unanswerable or
  under-specified question;
- the labels it depends on.

A question belongs to the split of its document(s). A question may not span
documents in two splits.

**What may be committed:** manifest ids, sha256 values (of files and spans),
byte sizes, page numbers, generic families, concept and scope ids, handling
categories, question ids, aggregate metrics and run summaries (`evals/runs/`).

**What stays outside git** (`REAL_FIXTURES_DIR`): document text, verbatim
spans and the values quoted from them, question texts that quote a document,
real filenames, insurer and product names, and the id → filename mapping.
When in doubt, keep it outside git.

## 6. Release gates (V1, health insurance)

**S1 error:** a wrong value, wrong coverage, or a missed applying exclusion
shown as verified. With zero failures in *n* held-out documents the 95 % upper
bound on the per-document S1 rate is `1 − 0.05^(1/n)`.

| Gate | Limited pilot | General release |
| --- | --- | --- |
| Held-out documents | ≥30 (≥10 per supported family) | ≥60 (≥10 per family) |
| S1 errors on held-out | 0 → public claim "0 wrong in N, verifies X % per type" (§0; 95 % bound ≤ 9.5 % at N = 30) | 0 → 95 % bound ≤ 5 % |
| Verified recall of priority concepts | ≥80 % overall, no family <70 % | same |
| False "not found" where the document states the concept | ≤2 % of priority cells | same |
| Plan-grouping accuracy (multi-document sessions) | 100 % | 100 % |
| Evidence recall@10 / restriction recall@10 | ≥95 % / ≥95 % | same |
| Citation fidelity (cited span supports the value) | 100 % of verified cells | same |
| Chat unsupported material claims / refusal precision | 0 / ≥90 % | same |
| Correctness invariants (§3) | all | all |
| Comprehension gate (UX-25) | ≥1 first-time user, recorded | small study, recorded |
| Production smoke (`operations.md` §4) | pass | pass |

The pilot is explicitly labelled limited, and makes only the 30-document claim.
General release requires growing the held-out set to ≥60 before claiming ≤5 %.

**Latency targets** (starting points; measurements may revise latency, never
correctness): workspace load from durable state p95 < 2 s; chat p95 < 6 s
target (< 15 s ceiling with healthy providers); processing p95 ≤ 60 s per
document target (< 120 s for a 1–4 PDF session ceiling).

## 7. Scorecard of 2026-12-07 (validation set, frozen scorers; history, the current number is D-169)

Measured 2026-12-07 on code `a624d78`, answer keys `8bf0fe2`, **0 model calls** (saved
replies and cached readers; `.local/eval-out/sprint/main-a624d78/`). Validation documents
only; the blind batches were not opened. "Core recall (old)" counts every core key line;
"core recall (owner)" uses the owner's definition (lines a reader can verify by the rules).

| Set | Docs | Keyed lines | Verified | Keyed correct | False verified | Wrong basis | Unkeyed verified | Core recall (old) | Core recall (owner) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Brochures, student | 2 | — | 50 + 10 not covered | 53 | 0 | 0 | 7 | 35/298 (12%) | 39/226 (17%) |
| Brochures, travel | 3 | — | 55 | 46 | 0 | 0 | 9 | 46/234 (20%) | 57/234 (24%) |
| **Brochures, all** | 5 | 543 | 105 + 10 not covered | 99 | **0** | **0** | 16 | 81/532 (15%) | 96/460 (21%) |
| **SBCs** | 17 | 454 | — | 399 (88%; 353 table cells + 46 clauses) | **0** | **0** (95 correct, 176 not stated) | 1,174 | — | — |

Mistake cost (D-090; wrong verified 100, wrong "not covered" 100, wrong basis 25, held back 1;
ranks runs that keep 0 false verified, never a gate), computed from these outputs: SBCs 55
(3.24 a document), student 263, travel 188, all from held-back values.

Run-to-run noise (D-090 item 3; measured 2026-12-08 on `ec49b4b`):
- Setup: the 15 validation documents, 3 runs with fresh model calls (Haiku 5.5 reads,
  Gemini 3.8 Flash judges, light mode), 0 cached replies.
- Keyed values verified: 291–301 (noise 10).
- Mistake cost: 505–515 (noise 10).
- Cost a document: $0.0251–$0.0254.
- p95 seconds: 136–142 (noise 6).
- False verified: 0 in every run.
- A change is kept only by `evaluation/keep_or_rollback.py decide` against these noise
  figures. Re-measure when a model or provider changes.

Also on this commit: false "not mentioned" 0 and false "unique" 0 (mentions scorer, SBC and
brochures); grouping on final lines 226 correct of 308, 23 errors (12 false merge, 4 false
unique, 4 wrong section, 2 missing marker, 1 split; 59 not shown). The contacts scorer
crashes on the final keys (`fax` is not an engine contact kind) - not measured.

Read the SBC row with care: it is measured with the readers' cached output including
Docling (`--stages primary,docling`); production runs in light mode (no Docling, D-080), so
the production SBC number is not this one until the light-mode re-measure. SBC "unkeyed"
counts verified facts the SBC key does not cover (the key holds 454 priority cells only).
D-083 (several amounts) and the web read-back act after the engine and are not in these
counts.

**#44 pairing, measured 2026-12-07 (evaluation account, public SBC b4bd2d27, 10 pages):** Claude
Haiku 5.5 (effort low) reads, Gemini 3.8 Flash (thinking low) judges, through the product's
`extract_pdf`: 134 facts, 14 verified + 8 not covered, 112 couldn't confirm; all 22 hand-checked
against the page, 0 wrong. 13 model calls, $0.051 (reader $0.010, judge $0.040, plain words
$0.001), 123 s. Gemini refuses more than the free Groq judge (53 refusals, mostly a reading that
leaves out the printed tier, basis or conditions; Groq verified 62 on the same document): fewer
verified, never a wrong one seen. Two verified lines are "Why this matters" sentences, printed
but not a benefit value (open quality item). Measured later with the owner's
direct keys: D-163 to D-170. The public number is in `README.md` (D-169).
