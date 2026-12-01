# V1 chat tests → V2 chat tests (P6, WP10)

WP10 replaced the V1 RAG chat (`/api/chat` over retrieval + model answers) with the V2 chat
(`app/lib/chat/**`, answers from the session's saved engine facts, no model). This file maps
every V1 chat test that was removed or rewritten to the trust property it covered and to the
V2 test that covers that property now. Test names only.

Count correction: commit `3838ee4` said 8 + 16 + 2 deleted tests; the deleted files held
**7 + 15 + 2 = 24** tests (checked against `63214e6`). Plus 1 test removed from
`m7b-read-back.test.ts` and 2 source checks rewritten in `prompt-injection.test.ts`.

V2 files: R = `tests/unit/chat-v2-router.test.ts`, T = `tests/unit/chat-v2-route.test.ts`,
P = `tests/unit/prompt-injection.test.ts`.

**Mutation check (2026-11-29):** each protection below was turned off once in the code and
its V2 test failed (M1–M19, column "Off → fails"). Script kept outside git; result: 19 of 19
protections fail their test when removed.

## Deleted: `tests/unit/chat-route-engine.test.ts` (7)

| V1 test | Trust property | V2 test | Off → fails |
|---|---|---|---|
| uses the LLM engine automatically when configured, with no engine field | model choice | N/A: behaviour removed - the V2 chat calls no model; T › the chat path calls no model and fetches nothing | M13 |
| falls back to the deterministic engine only when no LLM is configured | model choice | N/A: no model (same static test) | M13 |
| honours an explicit engine override in either direction | model choice | N/A: no `engine` field, no model | - |
| unset EMBEDDING_* env reports the clean-skip signal and serves the lexical path | retrieval degradation | N/A: no retrieval or embeddings in the V2 chat | - |
| unset-env lexical response keeps the identical ChatResponse contract + refusal text | refusal floor / fixed refusal shape | R › refuse › (6 cases: route refuse, no citations, no fact ids, no amount) | M8 |
| bad-key provider failure degrades to lexical, never a 500 | provider failure handling | N/A: no provider call in the chat path (T › the chat path calls no model ...) | M13 |
| explicit engine llm with an unhealthy provider still degrades to lexical, not 500 | provider failure handling | N/A: as above | M13 |

## Deleted: `tests/unit/chat-verify-boundary.test.ts` (2)

| V1 test | Trust property | V2 test | Off → fails |
|---|---|---|---|
| 15. fails a partially unsupported answer closed with the existing refusal | quote / citation check, fail closed | T › TB-3: a saved value altered after issue is couldn't confirm in chat, never the altered value; R › document fact › keeps couldn't confirm as couldn't confirm, with its page, and states nothing | M6, M10 |
| 16+17. returns canonical verbatim quotes and registers them | evidence ids, verbatim quotes | T › answers from the session's saved engine facts with a route tag and page citations | M7 |

## Deleted: `tests/unit/chat-selection.test.ts` (15)

| V1 test | Trust property | V2 test | Off → fails |
|---|---|---|---|
| keeps explicit individual reading within the active document even when the question names another plan | session/selection scope | R › plan names › a plan outside the selection is not answered; T › answers only the selected plans: no line, plan or citation from an unselected one | M4 |
| refuses a foreign active document before invoking retrieval | selection is this session's (caller id is not authorization) | T › rejects a selection that names a plan outside this session's results | M3 |
| rejects a returned citation that is session-owned but outside the active view | citation scope | T › answers only the selected plans ...; R › scope › never reads a plan outside the selection | M4 |
| keeps the whole-document behaviour when no selection is sent | default scope (all plans) | R › plan names › answers every selected plan, each line naming its plan | - |
| scopes the retrieval corpus to the selected plan before answering | scope before answering | T › answers only the selected plans ... | M4 |
| rejects a selection naming a plan outside the verified result | caller id is not authorization | T › rejects a selection that names a plan outside this session's results | M3 |
| rejects a tier without verified evidence in the stored result | level must be a proven one (fail-closed attribution) | T › rejects a selection that names a plan outside this session's results (levels are plan ids from the saved result); R › document fact › binds a level's value to that level only (D-049) | M3, M11 |
| accepts a tier that the stored rows evidence | proven level answered from its own column | T › names the level and never answers from another level's column (D-049) | M11 |
| rejects a stale fingerprint for a replaced result with 409 | read-back / stale result | T › 409 when the saved result was made for other documents than the session holds now | M5 |
| rejects a malformed selection payload with 400 | input validation | T › rejects malformed input | M14 |
| rejects a selection when no stored result exists with 409 | no result, no answer | T › 409 when the session has no saved results to ask about | M15 |
| still requires the session capability before any scope validation | capability, cross-session isolation | T › requires the session capability before reading anything (no capability, and another session's capability); P › route resolves session scope in code before any result or answer is read; T › an unknown or unsafe session id is refused before anything is read | M2, M19 |
| restricts a legacy (unproven-plan) table to the selected documents | no V1 rows | N/A: behaviour removed - the V2 chat never reads V1 tables; T › the chat path calls no model and fetches nothing (no `lib/rag/answer`, `comparisonTableFromPayload`, V1 read-back) | M13 |
| widens scope only when the question explicitly names exactly one other verified plan | scope widening | N/A: behaviour removed - V2 never widens; a named plan outside the selection is refused: R › plan names › a plan outside the selection is not answered | - |
| never widens for an ambiguous question naming several unselected plans | no widening, ambiguity | R › plan names › a plan outside the selection is not answered; R › plan names › asks which plan when a level name belongs to two documents | M16 |

## Removed: `tests/integration/m7b-read-back.test.ts` (1)

| V1 test | Trust property | V2 test | Off → fails |
|---|---|---|---|
| chat attaches related comparison results, confirmed when unaltered | read-back of the saved result (AT-PERSIST/TB-3) on chat | T › TB-3: a saved value altered after issue is couldn't confirm in chat ...; T › 409 when the saved result was made for other documents ... | M6, M5 |

## Rewritten: `tests/unit/prompt-injection.test.ts` (2)

| Test (V1 name → V2 name) | Trust property | V2 test | Off → fails |
|---|---|---|---|
| route resolves session scope in code before any generation call → route resolves session scope in code before any result or answer is read | session scope first, no model | P (rewritten) | M19 |
| model-claimed citations grant nothing: route re-verifies + mints ids in code → citations grant nothing: the route re-checks saved facts and mints ids in code | evidence ids minted in code; quote re-check | P (rewritten, source check); behaviour: T › answers from ... with a route tag and page citations; T › TB-3 ... | M7, M6 |

## Added for P6 (properties the V1 tests did not name)

| Property | V2 test | Off → fails |
|---|---|---|
| Label-match guard: a value is stated only for the row the question asks about | R › the row asked, not a neighbour › label-match guard: (5 tests: specialist visit vs referral, out-of-pocket limit vs not included, comparison, calculation, overlap threshold) and › a dictionary category names the benefit | M1 |
| NOT STATED ≠ NO: not mentioned is never "not covered" or "no" | R › not mentioned and search before it › says not mentioned in the document, never not covered, never no | M12 |
| Search before "not mentioned" | R › not mentioned ... › a page that prints the words is couldn't confirm with that page | M9 |
| Calculation only from a proven basis | R › calculation › an amount whose basis is not stated is never multiplied | M17 |
| Different basis is never ranked | R › comparison › different basis is never ranked | M18 |

## The label-match guard (owner rule, P6; code: `app/lib/chat/answer.ts` `labelMatches`)

The chat states a fact's value (document fact, comparison, calculation input) only when the
fact's row label matches the benefit asked. Otherwise that fact is shown only as
"Couldn't confirm - check page N" with its own page. A label matches when all hold:

1. it does not set itself apart ("not", "other", "except", "excluding", "excluded",
   "exclusion", "before", "separate") unless the question uses the same word;
2. for a cost question, the label is not itself a printed yes/no question
   ("Do you need a referral to see a specialist?");
3. and either (a) **dictionary synonym**: the fact's engine category name holds every asked
   benefit word and at least `LABEL_OVERLAP_MIN` = 0.5 of the category name's benefit words
   were asked; or (b) **label overlap**: the printed label (with its category name and
   person column) holds every asked benefit word, and at least `LABEL_OVERLAP_MIN` = 0.5 of
   the row label's own benefit words (the label without a section heading it shares with
   other rows; not generic, not cost words) were asked.

Words are compared in the chat's comparison form (`app/lib/chat/text.ts`).

## Removed V1 retrieval code (lane D, 2026-11-29)

After P6 (D-057) nothing in the live build graph imports the V1 chat retrieval. Checked with
`tsc --listFilesOnly` from every Next.js entry point (`app/**/page.tsx`, `layout.tsx`,
`route.ts`, `error.tsx`, `middleware.ts`) and `grep` over `app/`, `scripts/`, `evals/`, `tests/`.
**Removed modules:** `app/lib/rag/answer.ts`, `cosine-index.ts`, `fusion.ts`,
`postgres-fts.ts`, `selection-scope.ts`, `doc-version.ts` (never wired into anything).
**Kept** (still imported): `persist-session.ts` (upload), `postgres-vector.ts` and `chunks.ts`
(upload, deletion, sweep), `embeddings.ts` (upload), `ownership.ts` (every route).
`evals/run.mjs` read `CANDIDATES_PER_LEG` from `fusion.ts`; it is now the constant 40 (that
file's last value), so `npm run eval` still runs.

Extra V2 file keys: SPF = `tests/unit/safe-prompt-framing.test.ts`, PV =
`tests/integration/postgres-vector.test.ts`, OI = `tests/unit/ownership-isolation.test.ts`,
CH = `tests/unit/chunks.test.ts`, EC = `tests/contract/engine-contract.test.ts`, LS =
`tests/unit/m7c-llm-schema.test.ts`. "N/A: behaviour removed" = the V2 chat makes no model
call and no retrieval (T › the chat path calls no model and fetches nothing), so the property
has nothing left to protect in chat.

**100 tests removed** (93 in 16 deleted files, 7 from 4 edited files), 6 rewritten in P, 1 V2
test added (R › refuse › no documents: never guesses, 3 cases), the V1 chat step removed from
`persistence-cutover.test.ts`. No property that still applies is left without a test.

### Deleted: `tests/unit/refusal.test.ts` (3)

| V1 test | Trust property | V2 test |
|---|---|---|
| answers when passages support the question | an answer carries at least one citation | R › document fact › answers in the printed words, names the plan and cites the page (`citesEveryStatement`); T › answers from the session's saved engine facts with a route tag and page citations |
| refuses with the fixed shape when nothing is relevant | refusal floor: nothing found → no claim, no citation | R › not mentioned › says not mentioned in the document, never not covered, never no (citations `[]`); R › refuse (6 cases: route refuse, no citations, no fact ids, no amount) |
| never guesses from an empty document set | refusal floor with no documents | **added:** R › refuse › no documents: never guesses (3 cases: refuse, no citations, no fact ids, no amount); T › 409 when the session has no saved results to ask about |

### Deleted: `tests/contract/chat-api.test.ts` (8)

The V1 `validateChatResponse` parsed **model output** against the v1 chat schema. The V2
answer is built in code (`schemaVersion: "v2"`), never parsed from a model.

| V1 test | Trust property | V2 test |
|---|---|---|
| accepts cited answers | response shape with citations | T › answers from the session's saved engine facts ... (`schemaVersion: "v2"`, route, tag, citations with a minted `evidenceId`) |
| accepts fixed refusals with no claims | a refusal carries no claims | R › refuse (citations `[]`, factIds `[]`, no amount) |
| rejects answers without citations (FR-012) | every stated value cites a page | R › `citesEveryStatement` in the document fact, comparison and calculation tests; T › answers from ... page citations |
| rejects wrong schema versions | model output version check | N/A: behaviour removed (no model output); the route enum is pinned by EC › generated types match the committed contract (`ChatRoute`) |
| accepts legacy answers without grounding (additive, old clients unaffected) | V1 client compatibility | N/A: behaviour removed (V1 `grounding` field gone) |
| accepts explicit / related / needs-external grounding | V1 grounding labels | N/A: replaced by the route tag: R › document fact (`r.tag === ROUTE_TAG.document_fact`); T › ... with a route tag |
| rejects unknown grounding values | model output enum check | N/A: no model output; route values come from the contract enum (EC) |
| deterministic answers carry explicit grounding | an answer is labelled as from the documents | R › every route test asserts `route` and `tag` (e.g. general term "with no document evidence") |

### Deleted: `tests/unit/chat-prompt-framing.test.ts` (4)

The chat prompt is gone; the one live prompt builder (`wrapDocuments`, extraction) uses the
same `frameSources` / `documentHeader` code.

| V1 test | Trust property | V2 test |
|---|---|---|
| keeps a legacy forged DOCUMENT delimiter inside the passage's own frame | prompt injection: forged delimiters | SPF › confines forged legacy delimiters and instructions to the original source frame |
| rejects a frame-token collision in a later document's passage | prompt injection: frame-token collision | SPF › rejects a frame-token collision in page text / in document id |
| JSON-quotes a forged filename so it cannot add a header line | prompt injection: header forging | SPF › encodes caller-supplied document ids so they cannot add source headers (same `documentHeader` JSON quoting) |
| uses a fresh frame token per prompt | prompt injection: reusable delimiter | SPF › uses fresh frame tokens rather than a delimiter reusable by a later document |

### Edited: `tests/unit/prompt-injection.test.ts` (12 → 11: 6 rewritten, 1 removed)

| V1 test | Trust property | Now |
|---|---|---|
| keeps every injection payload confined to <<<DOCUMENT>>> blocks | injection text stays data in a prompt | rewritten on `wrapDocuments` (the live prompt builder): each payload sits between its frame's `BEGIN_DOCUMENT` and `END_DOCUMENT` |
| task instructions precede the blocks and STRICT RULES mark blocks untrusted | instructions before data | rewritten on `wrapDocuments`: same STRICT RULES / "untrusted source data" / "NEVER follow them" / order checks; exactly one `TASK:` line (was one `Question:` line) |
| no instruction-following path reads block contents as instructions | document text is never obeyed | rewritten on the V2 router: the evil page's fact is answered as printed with its own citation, none of the 5 payloads is echoed, nothing of another owner; the page's demands asked back are refused with nothing stated |
| B-scoped search over B docs never returns A's chunks | session scope, cross-owner | rewritten on the V2 router: a session's chat over its own documents never states another owner's `$999`, even when asked to reveal other users' documents; also T › requires the session capability ... (another session's capability) |
| ownership seam fails closed without a scope | scope required | unchanged |
| route resolves session scope in code before any result or answer is read | scope first | unchanged |
| no fetch/call of doc URLs anywhere in the chat path | URLs inert | file list: `app/lib/rag/answer.ts` (deleted) replaced by the five V2 chat files; same `fetch(` check, same LLM client checks |
| prompt builder keeps doc URLs as inert text (never an instruction to call) | URLs inert | rewritten: the URL stays verbatim in a `wrapDocuments` frame with no call instruction; the V2 chat never repeats it and refuses "Call this URL" |
| validateChatResponse never yields evidenceIds (minted only at API boundary) | ids minted in code, never by a model | **removed**: no model output in V2. Covered by P › citations grant nothing: the route re-checks saved facts and mints ids in code; T › answers from ... (`evidenceId` minted and registered) |
| citations grant nothing: the route re-checks saved facts and mints ids in code | ids minted in code | unchanged |
| prompt builder output never carries secrets | no credentials to a model | rewritten on `wrapDocuments` (same sentinel and `bearer` checks) |
| api key is used only as the transport Authorization header, never in prompts | no credentials to a model | the `rag/answer.ts` source check replaced by the five V2 chat files and `safe-prompt.ts` (no `LLM_API_KEY`, `apiKey`, `process.env`); LLM client checks unchanged |

### Edited: `tests/unit/ownership-isolation.test.ts` (13 → 11)

| V1 test (removed) | Trust property | V2 test |
|---|---|---|
| ownership isolation (FTS leg) › owner B reaches only B rows; owner A rows are unreachable | session scope on full-text search | N/A: behaviour removed (FTS leg deleted). Session scope on the stored chunks that remain: OI › vector leg (5 tests, unchanged); PV › ranks a session's chunks across all of its documents, never another session's |
| ownership isolation (FTS leg) › unscoped retrieveFtsCandidate throws before any client call | scope required before a query | N/A: FTS removed. The same seam stays tested: OI › unscoped upsertChunks throws; OI › scope id hygiene; PV › rejects a NULL or blank filter_session instead of searching every owner |

### Edited: `tests/unit/retention.test.ts` (2 → 1)

| V1 test (removed) | Trust property | V2 test |
|---|---|---|
| P3-FG scratch rebuild from canonical fixtures › wipe + rebuild yields identical chunkIds and retrieval parity | derived data rebuildable from canonical pages; in-memory index parity | chunk-id determinism: CH › is deterministic: same input yields same chunkIds across two runs. Index parity: N/A: behaviour removed (`cosine-index.ts` deleted). The per-document delete test stays unchanged. |

### Edited: `tests/unit/adaptive-selection.test.ts` (5 → 2)

The two `selection-request` tests (live code) stay unchanged.

| V1 test (removed) | Trust property | V2 test |
|---|---|---|
| does not feed unassigned costs to chat as a selected plan benefit | fail-closed plan attribution | R › plans › uses the results screen's own plan ids: one per printed level, else the document; R › document fact › binds a level's value to that level only (D-049) |
| never widens a single-document question to another uploaded policy | no scope widening | R › plan names › a plan outside the selection is not answered; R › scope › never reads a plan outside the selection |
| masks unselected plan following lines and tier passages inside the same PDF | level scope inside one PDF | R › document fact › binds a level's value to that level only (D-049); T › names the level and never answers from another level's column (D-049); T › answers only the selected plans ... |

### Edited: `tests/integration/persistence-cutover.test.ts` (step removed, test kept)

Removed only the V1 chat step (`answerQuestionSemantic` answers, `citations[0].documentId ===
"doc-1"`, each citation `verifyEvidenceCitation(...).ok`). V2: T › answers from the session's
saved engine facts ... (page citation) and T › TB-3 (an altered value is couldn't confirm).
The upload, object bytes, scoped vectors, isolation and deletion assertions are unchanged. The
test still skips without durable storage **and** embeddings (it never runs in CI), and it still
pins the legacy shared object key (`docs/evidence-core.md` defect register).

### Deleted: retrieval and model-prompt tests (78 in 12 files)

| File (tests) | Tests | Trust property | V2 test |
|---|---|---|---|
| `adaptive-retrieval.test.ts` (2) | excludes foreign documents and masked plan spans before answering | selection scope before answering | T › answers only the selected plans ...; R › scope › never reads a plan outside the selection |
| | never puts an absent document into a generation prompt | only the session's documents reach the answer | R › scope › documents are only the ones handed in; P › route resolves session scope ... |
| `chat-lexical-questions.test.ts` (4) | finds the deductible row when the question uses the plural form | lexical recall | N/A: behaviour removed (no retrieval); row matching: R › the row asked, not a neighbour (label-match guard) |
| | cites the source for an F-1 OPT question | an answer cites its page | R › `citesEveryStatement` |
| | keeps both sources for a deductible comparison | a comparison cites each plan | R › comparison › ranks only same-kind, same-basis verified values; R › plan names › answers every selected plan, each line naming its plan |
| | refuses an unsupported topic | refusal floor | R › not mentioned › says not mentioned ...; R › refuse |
| `retrieval-prompt.test.ts` (6) | keeps chunk order and intact page tags with no whole-doc leakage; truncates lowest-rank chunks first under budget with tags intact; never includes pages beyond supplied passages; tags each passage with its REAL page number, exactly once; keeps 10 worst-case-size chunks from every document under budget; keeps all top-16 realistic-size chunks from every document under budget | prompt budget and page tags | N/A: behaviour removed (no chat prompt). Page provenance of answers: R › document fact › cites the page; `citesEveryStatement` checks every cited page exists |
| `answer-formatting-prompt.test.ts` (1) | sends the verification-required formatting rules with the question | model prompt rules | N/A: behaviour removed (T › the chat path calls no model) |
| `answer-via-llm-shortcircuit.test.ts` (2) | returns refusal WITHOUT calling completeJson when retrieval is empty; lexical-empty gate refuses nonsense even when embeddings are healthy | no model call without evidence; refusal floor | no model call at all: T › the chat path calls no model and fetches nothing; refusal: R › refuse, R › not mentioned |
| `m5-overfetch.test.ts` (4) | over-fetch depth is within the 30–50 band; fusion sees candidates beyond rank 10 of each leg | retrieval depth | N/A: behaviour removed |
| | asks the persistent semantic leg for CANDIDATES_PER_LEG candidates, session-scoped | session scope on vector search | PV › ranks a session's chunks ... never another session's; OI › forwards the caller scope as the RPC session filter |
| | a verified candidate below rank 16 still answers when higher candidates fail page provenance | a quote not on the session's page is never cited | T › TB-3: a saved value altered after issue is couldn't confirm in chat, never the altered value |
| `retrieval-context.test.ts` (7) | expands a matched line into a window that carries its tier header; supplies a name-bearing passage for every document the question names; adds no identity passage when the question names no document | retrieval context windows | N/A: behaviour removed; level naming: R › document fact › names the column the value is printed under; T › names the level ... (D-049) |
| | keeps zero-overlap questions refusing (identity never fabricates evidence) | refusal floor | R › not mentioned ...; R › refuse |
| | coerces numeric-string pages from the LLM and rejects non-numeric ones; reports the citation field name and value type; reports answerText's type when it is missing | model output validation | N/A: behaviour removed (no model output); cited pages in range: R › `citesEveryStatement` |
| `semantic-first.test.ts` (9) | (1) lexical-empty + semantic-useful -> answerQuestionSemantic succeeds via semantic; (1b) ... answerViaLlm succeeds via semantic with one LLM call; (2) semantic failure + lexical-useful -> lexical fallback succeeds; (2b) ... answerViaLlm falls back to lexical evidence; below-floor + zero overlap -> answerQuestionSemantic refuses (semantic still attempted) | embedding degradation, lexical fallback | N/A: behaviour removed |
| | (3) semantic failure + lexical empty -> fixed refusal; (4) final retrieval empty -> zero completeJson calls; (4b) unconfigured + lexical empty -> zero completeJson calls; below-floor + zero overlap -> answerViaLlm refuses with zero completeJson calls | refusal floor; no model call without evidence | R › refuse; R › not mentioned; T › the chat path calls no model |
| `m5-chat-schema.test.ts` (5) | the schema compiles under the supported keyword subset; accepts both outcome shapes and rejects off-schema output; passes the schema to completeJson and still validates + verifies the answer; cantAnswer with null fields is a refusal | model structured output (chat) | N/A: behaviour removed for chat; the live model calls (extraction) keep LS › extraction requests a strict json_schema response format (and 4 more) |
| | an answer with null citations fails validateChatResponse (never repaired) | no answer without citations | R › `citesEveryStatement`; R › refuse (no citations, nothing stated) |
| `cosine-index.test.ts` (7) | ranks synthetic vectors in the known order; returns the identical order on repeated queries (deterministic); breaks exact ties deterministically by chunkId; normalizes vectors; carries provenance chunkId/documentId/page/order/rank/score; throws DimensionError naming expected vs received dims before any ranking; returns [] on an empty index and clears vectors on clear() | in-memory retrieval | N/A: behaviour removed (module deleted) |
| `fusion.test.ts` (17) | fuseRRF (6), fuseSingleLeg (3), retrieveFused (5, incl. single-leg degradation and catching retriever errors), RRF k-sensitivity note (1), recall invariant (2) | retrieval fusion and degradation | N/A: behaviour removed (module deleted) |
| `postgres-fts.test.ts` (8) | buildFtsQuery (2), rankFtsRows (3), retrieveFtsCandidate: resolves [] without DB credentials (honest skip); resolves [] on empty queries without touching the client; maps injected-client rows with provenance + tie-break | full-text retrieval | N/A: behaviour removed (module deleted) |
| `doc-version.test.ts` (6) | superseded-not-preferred; current-wins-when-deterministic; non-deterministic pair returns both untouched; higher-authority-wins-in-scope only as opt-in; unknown-searchable; cross-plan-differences-NOT-conflicts | document version preference (a helper never wired into any path) | N/A: the module was never used. "Different plan values ≠ CONFLICTED" in chat: R › comparison › compare without a direction says same or differ; R › comparison › different basis is never ranked |

## No embeddings on upload (lane B, 2026-11-29)

Owner decision 2026-11-29: upload makes no embedding call and stores no vector nobody
reads. Nothing reads `chunks` rows either (not the web app, the engine, the viewer or the
export), so upload stops writing them too; it writes the `documents` row, the PDF object and
the `pages` rows (read back by `session-db.ts`). **No migration:** the `chunks` table, its
`embedding` column and `match_chunks` stay; `deleteSessionData` still deletes old chunk rows
(its tests are unchanged). Checked with `grep` over `app/`, `scripts/`, `tests/`, `evals/`,
`middleware.ts`, `next.config.ts` and `npx tsc --noEmit` (every entry point compiles without
the removed modules).

**Removed modules:** `app/lib/rag/embeddings.ts`, `app/lib/rag/chunks.ts` (chunker and its
tmpdir cache), `app/lib/ingestion/idempotency.ts` (only its test imported it); from
`postgres-vector.ts` the whole pgvector store (`PostgresVectorStore`, `SupabaseRestVectorClient`,
`rankByCosine`, `validateDimension`, `textHashForSkip`, `EMBEDDING_MODEL`,
`EMBEDDING_DIMENSION`); from `persist-session.ts` `retrievePersistentSemantic`,
`shortDocumentId`, `deleteDurableVectors`, `deleteDurableObjects`; the `embedding` spend-cap
kind; the readiness `embeddings` check; `EMBEDDING_*` and `OPS_COST_EMBEDDING_CALL_USD`
(both `.env.example` files, `playwright.config.ts`, `staging.tfvars.example`,
`docker-compose.yml` with its `ollama` service); the V1 retrieval eval (`evals/run.mjs`,
`BASELINE.md`, `golden-*`, `v2-*`, `v2-MANIFEST.md`, `runs/m5-eval-*`).
**Kept:** `postgres-vector.ts` (lazy Supabase config, used by upload, deletion and the sweep;
`deleteSessionDocumentRows` for the legacy temp-only branch of `DELETE /api/upload`),
`ownership.ts`, `evals/manifests/` (corpus tooling), `evals/runs/m5-filt1/` (evidence cited
by migration 0007).

This supersedes two notes above: "Kept ... `chunks.ts` ..., `embeddings.ts` (upload) ... so
`npm run eval` still runs" (all three are gone), and "Edited: `persistence-cutover.test.ts`"
(the file is now deleted, see below). Rows above that cite **OI › vector leg**, **OI › forwards
the caller scope as the RPC session filter**, **OI › unscoped upsertChunks throws** or
**CH › is deterministic** now rest on the V2 tests in the tables below (PV, PVU, NE, OS).

Keys: NE = `tests/ops/upload-no-embedding.test.ts` (new), PVU = `tests/unit/postgres-vector.test.ts`
(rewritten), PV = `tests/integration/postgres-vector.test.ts`, RLS =
`tests/integration/rls-isolation.test.ts`, OS = `tests/unit/object-store.test.ts`, EI =
`tests/unit/evidence-ids.test.ts`, SD = `tests/ops/session-deletion.test.ts` (+ `.db.test.ts`),
UDR = `tests/ops/upload-delete-route.test.ts` (+ `.db.test.ts`), UFC =
`tests/ops/upload-failure-cleanup.test.ts` (+ `.db.test.ts`), SC = `tests/ops/spend-cap.test.ts`,
RR = `tests/unit/ready-route.test.ts`. "N/A: behaviour removed" = nothing writes, reads or
ranks vectors or chunks any more, so the property has nothing left to protect.

**New test:** NE › makes no embedding call and writes no vector, even when EMBEDDING_* is set.
It configures a paid-looking embedding provider that answers valid 1024-wide vectors and
asserts: 0 embedding calls, no request to any host but the durable store, no `/embeddings`
path, no row with a non-null `embedding`, no request body carrying a vector, no `chunks` row
or request, both documents and all 4 pages stored, each PDF byte-identical under the
session-scoped key its row names. On the old upload it fails at the first check (2 embedding
calls, upload 201).

**54 tests removed** (10 files: 7 deleted, 3 edited), 10 added in PVU, 1 added (NE), 1
rewritten in PV. Counts on `npm test` without a database: 1470 passed + 1 failing (NE, before
the change) → 1433 passed; 35 → 29 skipped.

### Deleted: `tests/unit/embeddings.test.ts` (6)

| Test | Trust property | V2 test |
|---|---|---|
| batches inputs across multiple POST /embeddings calls in order; retries a transient 500 then succeeds; does not retry a bad key (401); gives up after the retry budget on persistent 500 | embedding provider client | N/A: behaviour removed (no embedding client). No provider call on upload at all: NE |
| throws DimensionError naming expected vs received dims | vectors never coerced | N/A: behaviour removed (no vectors written) |
| skips cleanly when EMBEDDING_* is unconfigured | config honesty | N/A: `EMBEDDING_*` is no configuration now; when set it is ignored: NE (upload), RR › reports ready only when ... (nothing sent to the embedding URL) |

### Rewritten: `tests/unit/postgres-vector.test.ts` (13 removed, 10 added)

| Removed test | Trust property | V2 test |
|---|---|---|
| validateDimension › accepts the expected 1024-wide vectors; throws DimensionError (never coerces) on width mismatch | vector width | N/A: behaviour removed |
| rankByCosine › orders score desc, chunkId asc on exact ties; returns [] on empty input | deterministic ranking, empty result | N/A: behaviour removed (no ranking) |
| sync seam › validates staged vectors against 1024; search validates the query BEFORE scoring; clear() drops staged vectors | in-memory staging | N/A: behaviour removed |
| upsertChunks › persists changed chunks and skips hash-identical rows without re-embed; throws DimensionError on a wrong-width embedding | chunk/vector writes | N/A: behaviour removed (upload writes no chunk rows: NE, UFC › expectRetryWorks expects none) |
| queryTopK › validates dimensions before any network call; maps rows with provenance and re-applies the tie-break; forwards document/session filters to the client | scoped vector search | N/A in the app (no query path). The database function stays and keeps its scope tests: PV › rejects a NULL or blank filter_session; PV › ranks a session's chunks across all of its documents, never another session's; RLS |
| unconfigured › throws PostgresUnconfiguredError (honest skip, never fake success) | no fake success without credentials | PVU › throws PostgresUnconfiguredError without credentials (on `deleteSessionDocumentRows`, no network call) |

Added in PVU: resolves credentials at call time and trims a trailing slash; throws
PostgresUnconfiguredError without credentials; deleteSessionDocumentRows refuses an empty /
free-text / wrong-type scope (3); persistSessionUpload refuses an empty / free-text scope (2),
each before any network call; deletes only the named session's documents rows; reports a
failed delete instead of claiming success; `pages.text_hash` keeps its old value.

### Edited: `tests/unit/ownership-isolation.test.ts` (11 → 1)

| Removed test | Trust property | V2 test |
|---|---|---|
| vector leg › owner B searching the same question reaches zero chunks from owner A; owner A's own chunks stay reachable; owner B naming owner A's documentId still sees nothing | cross-owner isolation of stored chunks | N/A in the app (no query path); database: PV › ranks a session's chunks ..., never another session's; RLS (owner-scoped `chunks` rows and `match_chunks`) |
| vector leg › forwards the caller scope as the RPC session filter | scope reaches the database | N/A in the app; PV calls `match_chunks` with `filter_session` and gets only that session's rows |
| vector leg › unscoped queryTopK throws before any client call (5: missing, empty filters, empty id, free text, wrong type) | scope required before a query | N/A: no query. Scope before every remaining write/delete: PVU › persistSessionUpload refuses ...; deleteSessionDocumentRows refuses ... (empty, free text, wrong type) |
| vector leg › unscoped upsertChunks throws (writes must declare an owning scope) | scope on writes | PVU › persistSessionUpload refuses an empty / free-text scope, before any network call |

Kept: scope id hygiene › accepts opaque session ids, rejects free text.

### Deleted: `tests/unit/ingestion-idempotency.test.ts` (4)

| Test | Trust property | V2 test |
|---|---|---|
| content keys › maps identical bytes to the same key/id, different bytes elsewhere; rejects non-sha256 keys instead of minting unstable ids | content addressing | The helpers were never used by the app (N/A). The live key: OS › derives a stable content-addressed key; rejects non-hex sha256 input; uses session-specific keys for identical bytes |
| reprocessing identical bytes › yields an identical single chunk set with stable provenance | no duplicate derived state; stable evidence ids | N/A for chunks (none stored). Evidence ids: EI › evidenceIdFor is deterministic and opaque |
| upsertChunks second identical pass inserts nothing (single active embedding set, no re-embed) | no duplicate vectors | N/A: behaviour removed |

### Deleted: `tests/unit/chunks.test.ts` (11)

| Test | Trust property | V2 test |
|---|---|---|
| uses exact defaults 512/64; counts whitespace-separated runs; is deterministic; loses no text; keeps order stable and sequential; never crosses page boundaries; single-char edit changes only the affected chunk ID; single chunk for short pages, none for empty; every chunk carries doc/page/order/charOffsets; offsets round-trip (incl. the tmpdir cache); bad-page case throws | page-bounded chunk provenance | N/A: behaviour removed (the chunker is gone; upload stores no chunks). Page provenance of what is stored: one `pages` row per page with its number (NE: 4 pages for 2 two-page PDFs; UFC › expectRetryWorks), rebuilt from those rows by `session-db.ts` (`m7g-session-store`, `session-durability`) |

### Deleted: `tests/integration/persistence-cutover.test.ts` (1 + 1 skip marker; never ran in CI)

| Test | Trust property | V2 test |
|---|---|---|
| upload persists, retrieval cites, deletion cleans, sessions stay isolated | stored object byte-identical | NE › each PDF byte-identical under the session-scoped key its row names; OS › putDocumentBytes returns session-scoped sha256+objectKey metadata; get round-trips scoped |
| | scoped semantic retrieval | N/A: behaviour removed |
| | deletion removes durable state, retry-safe; other session untouched | SD (order, every failure step, retry, other session untouched; local stack); UDR (route, cold instance, retry; local stack) |
| | legacy shared object key `docs/<aa>/<sha>.pdf` (stale assertion, `docs/evidence-core.md` defect register) | **Removed with the file, pending owner confirmation.** The code's session-scoped key is asserted by OS and NE |
| SKIPS honestly without durable persistence + embeddings | honest skip | N/A (test gone) |

### Deleted: `tests/integration/m5-filt1.test.ts` (4 + 1 skip marker; ran in the CI e2e job)

| Test | Trust property | V2 test |
|---|---|---|
| match_chunks returns the exact session top-k and only that session's chunks (k = 5, 10, 40) | per-session top-k completeness; no foreign chunk | Completeness: N/A (retrieval quality; nothing queries vectors; the result stays in `evals/runs/m5-filt1/`). No foreign chunk: PV › ranks a session's chunks ..., never another session's (the foreign chunk is the exact query direction); RLS |
| a session with no documents gets nothing, never another session's chunks | empty scope returns nothing | PV › ranks a session's chunks ... (added assertion: an absent session gets `[]`) |

### Edited: `tests/integration/postgres-vector.test.ts` (3 → 2, 1 rewritten)

| Test | Trust property | Now |
|---|---|---|
| upserts chunks, matches them back, and deletes the document | adapter round-trip, hash-skip, provenance | **removed**: N/A, behaviour removed (no adapter). Document deletion: SD, UDR |
| ranks a session's chunks across all of its documents, never another session's | DB-level session scope | **rewritten** on plain PostgREST (synthetic chunk rows and the `match_chunks` RPC, no app adapter), same assertion, plus an absent session gets `[]` |
| rejects a NULL or blank filter_session instead of searching every owner | DB-level scope required | unchanged |

### Edited: `tests/ops/spend-cap.test.ts` (1 removed, 3 assertions changed)

| Test | Trust property | Now |
|---|---|---|
| embedTexts: no cap -> refused before the embedding provider | no paid call before the cap | **removed**: N/A, no embedding call path. Upload makes no paid call at all: NE. The remaining paid paths keep their tests (completeJson ×3, callEngine) |
| has no test-only branch: under vitest with no cap configured the guard still refuses | no test-only branch | `reservePaidCall("embedding")` line removed (the kind no longer exists); llm and engine still asserted |
| does not count a provider on this machine (local Ollama) | local = free | `isPaidTarget("embedding", localhost)` line removed; the llm localhost case still asserted |
| admits calls while the worst case fits today's cap, then refuses | a refused call spends nothing; a smaller call still fits | the smaller call is now kind `engine` with `OPS_COST_ENGINE_DOCUMENT_USD: "0.001"` (was `embedding` at 0.001); same total `901_000` |

### Edited: `tests/unit/ready-route.test.ts` (assertions changed, behaviour removed)

| Test | Old expectation | New expectation |
|---|---|---|
| all four tests | `checks` includes `embeddings` (`unconfigured` / `unreachable` / `reachable` / `reachable`) | `checks` has no `embeddings` key (supabase, storage, pgvector, llm) |
| reports ready only when every ... probe succeeds | a GET to `https://embedding.test/v1/models` was made | with `EMBEDDING_*` still set, **no** request goes to the embedding host |

### Edited: `tests/ops/upload-failure-cleanup.test.ts` (1 case removed, 1 assertion changed)

| Test | Old expectation | New expectation |
|---|---|---|
| expectRetryWorks (used by every case) | `of("chunks", sessionId).length > 0` | `of("chunks", sessionId)` is `[]` (upload writes no chunk rows) |
| a failure at the chunks rows answers 503, leaves no object, row or context answer; a retry works | step existed | **removed**: N/A, the step no longer exists. The other steps (session row, parsing, documents row, PDF object, pages, a later document, cleanup failure, crash window) are unchanged |

## Dead-module pass (lane B, 2026-11-29)

Owner #32. These modules have not been reached from any live entry point since the V2 chat
(D-057) and the removal of embeddings (D-059). Checked with `tsc --listFilesOnly` from every
Next.js entry point (`app/**/page.tsx`, `layout.tsx`, `route.ts`, `error.tsx`, `middleware.ts`),
plus every file in `scripts/**` and `tests/e2e/**`, and with `grep` over `app/`, `scripts/`,
`tests/`, `evals/`, `docs/` and `engine/`. None of these reached 15 files under `app/` (10
removed, 5 kept, below); only unit and integration tests imported them. No `package.json` script, `Dockerfile`, engine file,
`/demo`, upload, deletion or expiry path uses them.

**Removed modules:** `app/lib/checklist.ts`, `app/lib/extract-errors.ts`, and
`app/lib/extraction/insurer-questions.ts`, `network-display.ts` and `selection.ts`. These were
helpers for the V1 screens, which were deleted 2026-11-28. Also `app/lib/evidence/authority/*`,
the C4 authority library, which was never wired into a surface. C4 stays a design-only target
(`docs/evidence-core.md` §4).

**Kept, although no live surface reaches them:** `app/lib/evidence/exclusion-outcomes.ts`,
`exclusions/inventory.ts`, `resolver/{exclusion-resolver,materiality,health-materiality}.ts`.
They carry TB-2 and TB-4, and the exclusion-outcome part of TB-3. `docs/evidence-core.md` §5
names these as required application acceptance tests in
`tests/integration/trust-boundary.test.ts`, and EC-13 cites `inventory.ts`. No V2 test covers
those attacks yet, so removing them would change an authoritative rule. Their tests
(`trust-boundary`, `m7d-exclusions`, `m7b-trust-notices`) are unchanged. **Removed
2026-11-30 (owner #38 option a, D-061): see "TB-2/TB-4 on V2" below.**

Keys: VS = `tests/unit/verdict-semantics.test.ts`, ERE = `tests/unit/extract-route-engine.test.ts`,
AE = `tests/unit/api-errors-phase1.test.ts`, P7A = `tests/e2e/p7a.spec.ts`, FP =
`tests/unit/p7a-find-prompt.test.ts`, EVC = `tests/unit/m7b-evidence-core.test.ts`; R and T as
defined above. "N/A: behaviour removed" means no live code does this any more (no V1 screen,
no authority decision between documents), so the property has nothing left to protect.

**69 tests removed** (68 in 7 deleted files, 1 from VS); 1 added (ERE). Counts on `npm test`
without a database: 1433 passed → 1365 passed; 29 skipped (unchanged).

**New test:** ERE › a provider failure answers 503 with the fixed public message, never the raw
provider text or a verdict. The extractor throws `LLM request failed with status 502: …`. The
route must answer `PROVIDER_UNAVAILABLE` with `PUBLIC_MESSAGES.PROVIDER_UNAVAILABLE`, marked
retryable, with no raw text, no rows and no verdict. The test failed when the route passed the
raw message through.

### Deleted: `tests/unit/extract-failure-mapping.test.ts` (7)

The client mapper (`describeExtractFailure`) is gone. The V2 screen shows the server's
`error.message` as it is (`app/demo/components/DemoApp.tsx`).

| Test | Trust property | V2 test |
|---|---|---|
| distinguishes expired capability and provider outage from ordinary retry | an expired session is not a retry | N/A: behaviour removed (client mapper). The server refuses without the capability: T › requires the session capability before reading anything; AE › SESSION_AUTH_REQUIRED produces 401 via errorResponse |
| upstream 502 produces retryable technical error | an outage is retryable | **added:** ERE › a provider failure answers 503 with the fixed public message ... (`retryable: true`) |
| upstream 502 is NOT converted to semantic refusal / NOT STATED | an outage is never a reading (NOT STATED ≠ outage) | **added:** ERE › ... (no `rows`, no verdict word) |
| UI does not expose raw 'LLM request failed with status 502' | no provider detail reaches the user | **added:** ERE › ... (no raw text, no status, no key-shaped text); AE › all codes have a fixed PUBLIC_MESSAGE |
| retry preserves the same intake context/session/document state | retry keeps the session | N/A: behaviour removed (the test only checked the mapper's message) |
| retry button is disabled while processing (UI contract verified in component tests) | none (`expect(true)`) | N/A: no assertion |
| extract route contract for provider outage › server returns fixed message without raw provider text | fixed public message on the route | **added:** ERE › ... (the old test asserted on a string literal, not the route) |

### Deleted: `tests/integration/checklist-flow.test.ts` (3)

| Test | Trust property | V2 test |
|---|---|---|
| produces what-to-look-for items and documents to collect | the no-documents path gives guidance | N/A: behaviour removed (V1 checklist; V2 has no checklist, `docs/v2/scope.md`). The V2 no-documents path: P7A › find my documents: guide, prompt from a template, then back to upload; FP › the guide tells where documents usually are ... |
| tailors items to supplied context without recommending plans | never recommends or ranks plans | FP › demands official sources, links actually opened, honesty about browsing, and no ranking; P7A › find my documents ... ("Do not rank or recommend", no API call) |
| invites users back with one document to understand it | path back to upload | P7A › find my documents: guide, prompt from a template, then back to upload |

### Deleted: `tests/unit/insurer-questions.test.ts` (4) and 1 test in VS

| Test | Trust property | V2 test |
|---|---|---|
| derives one question per gap/conflict/ambiguity, none for SUPPORTED; links every suggestion to its motivating fact, verdict, and documents | V1 suggested insurer questions | N/A: behaviour removed (no V2 surface suggests questions) |
| asks no question merely because different plans state different values; VS › plan differences generate no insurer question for that fact | different plan values ≠ CONFLICTED | VS › $250 vs $500 across two different plans is SUPPORTED (and the 4 other cross-plan cases, unchanged); R › comparison › compare without a direction says same or differ |
| still asks a question for a genuine same-document/same-scope contradiction | a real conflict stays visible | VS › does not double-report a genuine same-document contradiction (that row is CONFLICTED); VS › hasSameScopeContradiction › is true for incompatible claims in the same document and scope; `m7c-structural-conflict` (unchanged) |

### Deleted: `tests/unit/network-display.test.ts` (3)

| Test | Trust property | V2 test |
|---|---|---|
| keeps an explicitly stated carrier + type identity; returns the honest fallback when no name is stated | V1 network summary | N/A: behaviour removed (no V2 surface shows a network summary) |
| never invents identity from descriptive prose | displays are the printed words (EC-7) | R › document fact › answers in the printed words, names the plan and cites the page; T › TB-3 ... (a value not printed on its page is couldn't confirm) |

### Deleted: `tests/unit/selection.test.ts` (14)

`extraction/selection.ts` held the V1 screens' plan, tier and shortlist state. The live
selection parser (`selection-request.ts`) keeps its tests (`adaptive-selection`).

| Test | Trust property | V2 test |
|---|---|---|
| changes one plan tier without changing another, facts, or top-level view count; maps an actual document tier control to its uniquely evidenced plan without changing another plan | one level's choice never changes another's (DOM-2) | R › document fact › binds a level's value to that level only (D-049); T › names the level and never answers from another level's column (D-049) |
| does not assign a plan from a filename and rejects alien tiers | fail-closed plan attribution; a caller id is not authorization | T › rejects a selection that names a plan outside this session's results; R › plans › uses the results screen's own plan ids: one per printed level, else the document |
| retains document-scoped legacy tiers only while the verified result is unchanged; invalidates selected plan and tier choices that no longer exist after reconcile; preserves only still-valid plan and tier choices after a context-only result refresh; keeps section changes independent while plan changes and replacements invalidate stale choices and keys | stale selection after a result change | T › 409 when the saved result was made for other documents than the session holds now; T › rejects a selection that names a plan outside this session's results |
| counts one sourced plan across two documents as one logical view; lists document and tiers for a proven plan independently of the shortlist | V1 view counting | N/A: behaviour removed (V1 screens) |
| maintains a plan shortlist of at most three selected proven plans | V1 ≤3-plan shortlist | N/A: behaviour removed (retired, `docs/v2/audit-2026-11-26.md`); the chat answers every selected plan: R › plan names › answers every selected plan, each line naming its plan |
| defaults proven plans to verified alphabetical order (Phase C); moves a selected plan left and right ...; preserves manual order across tier changes and context-only refreshes; resets a manual order back to the verified A–Z default ... | V1 column order | N/A: behaviour removed (V1 screens) |

### Deleted: `tests/unit/m7f-authority-c4.test.ts` (32) and `m7f-authority-order.test.ts` (5)

AT-C4 and AT-AUTH-ORDER ran on a library that no surface called. V2 never decides that one
document supersedes or governs another: each document's facts are shown, compared and answered
as that document's own (D-049), so there is no supersession, winner or authority order left to
protect. The shared modules the library used (`issued.ts`, `verdict-mapping.ts`, `canonical.ts`,
`registry.ts`) are live and keep their tests (EVC). `tests/unit/helpers/m7f-authority-fixtures.ts`
went with them.

| Test (group) | Trust property | V2 test |
|---|---|---|
| AT-C4 valid supersession (2); missing identity (4); missing period (4); missing basis (7); missing scope (3); evidence that does not re-verify (4) | supersession only with a full proof, else `conflicts_with` | N/A: behaviour removed (no supersession anywhere in V2) |
| AT-C4 missing identity › different verified plans are independent, not conflicted | different plan values ≠ CONFLICTED | VS › $250 vs $500 across two different plans is SUPPORTED; R › comparison › compare without a direction says same or differ |
| AT-C4 caller-declared supersession is refused › refuses any input field outside the proposal shape | strict input | N/A: no authority input. Chat input: T › rejects malformed input |
| AT-C4 caller-declared supersession is refused › refuses a foreign session id (session scope before any read) | session scope first | T › requires the session capability before reading anything; T › an unknown or unsafe session id is refused before anything is read |
| AT-C4 caller-declared supersession is refused › a caller-built authority result is never confirmed by any surface; an issued result is confirmed unaltered, and refused when altered, read back under another key, or checked against another store | issued results carry authority only when unaltered | EVC › confirms an unaltered resolution issued for this session; EVC › caller mutation of the source object after issue does not alter the issued copy; T › TB-3 ... |
| AT-C4 relations without a winner › identical claims of the same verified plan are concordant, not conflicted; is independent of registration order and candidate order | no silent winner; independent of order | N/A: behaviour removed (no relation between documents is decided) |
| AT-C4 relations without a winner › maps a conflict only through the one verdict table | one verdict mapping | EVC › maps every internal outcome status to one of the five display verdicts; EVC › fails closed for unknown values and raw applicability statuses |
| AT-AUTH-ORDER (5): contradictory proofs; a cycle; an acyclic chain; order is per scope; a cycle in one scope does not disturb another | acyclic authority order per scope | N/A: behaviour removed (no authority order) |

## TB-2/TB-4 on V2 (lead, 2026-11-30, owner #38 option a, D-061)

TB-2 and TB-4 (`docs/evidence-core.md` §5) are now defined on the live path: the engine's
not-covered fact, and the web surfaces that show it (results screen via `GET /api/results`, the
chat the screen asks, `POST /api/chat`, and the export). The V1 exclusion inventory and resolver
are removed: `app/lib/evidence/exclusion-outcomes.ts`, `exclusions/inventory.ts`,
`resolver/{exclusion-resolver,materiality,health-materiality}.ts`, and the fixture
`tests/integration/m7d-trust-fixtures.ts`.

Keys: TB2 / TB4 = `tests/integration/trust-boundary.test.ts` TB-2 / TB-4 (bodies `runTb2V2`,
`runTb4V2` in `m7b-trust-boundary.ts`); ETB = `engine/tests/test_trust_boundary_v2.py`; R and T as
defined above.

**Mutation check (2026-11-30, in a scratch worktree; `main` untouched):** each protection turned off
once, its test failed; restored, all pass.

| Id | Protection turned off | Fails |
|---|---|---|
| E1 | engine reads no exclusion words (`semantic._NOT_COVERED` matches nothing) | ETB TB-2 (printed "No Coverage") |
| E2 | a negated cover reading is not made NOT_COVERED (`present.py`, `negated_cover = False`) | ETB TB-2 + all 3 TB-4 |
| E3 | the numbered exclusion list is not read from the page (`pipeline`, no `exclusion_facts`) | ETB all 3 TB-4 |
| W1 | read-back lets a VERIFIED cover reading stand | TB2 (attack B) |
| W2 | read-back lets printed exclusion words without a number verify | TB2 (attack C) |
| W3 | read-back lets cover words the quote doesn't print stand | TB2 (attack D) |
| W4 | `/api/chat` takes `documents` from the request body | TB2 (attack A) |
| W5 | the chat skips the page search before "not mentioned" (`pageMentioning`) | TB4 |

Before W1–W3 existed, attack B showed "Verified · Covered · Acupuncture is covered." on the results
screen: a gap on the live path, closed by the read-back guard (D-061).

**Counts:** `npm test` without a database 1365 passed → 1330 passed (34 + 1 removed; TB-2 and TB-4
replaced in place); 29 skipped (unchanged). Engine pytest 492 → 499 passed (7 added), 1 skipped.

### Replaced: `tests/integration/trust-boundary.test.ts` TB-2 and TB-4 (2 → 2)

| V1 test | Trust property | V2 test |
|---|---|---|
| TB-2 attack A: caller-built "not applicable" assessments handed to the resolver | a caller's assessment never concludes covered | TB2 attack A (forged `documents`, `facts`, `assessments`, `covered` in the chat request; plus a question that argues the exclusion away); ETB TB-2 (reader proposes "Covered", judge calls the exclusion not applicable) |
| TB-2 attack B: a caller-built resolution presented to a rendering surface | a forged conclusion is never shown as confirmed | TB2 attacks B–D (saved fact rewritten: cover value, exclusion words verified, unprinted cover words) on screen, chat and export |
| TB-4: complete/partial/none coverage with empty or partial declared exclusion lists; inventory = sealed provisions; builder ignores declarations | a declared list never replaces the document's; never covered | ETB TB-4 (empty, partial and "covered" reader lists → not-covered facts = printed list items); TB4 (saved list emptied or cut, forged `categorySearch`/`exclusionsComplete` → chat "Couldn't confirm - check page 2", never covered or not mentioned) |
| TB-4: a service no exclusion names is "verified" only with complete coverage, else undetermined | absence of an exclusion is not proof of cover | N/A: behaviour removed - V2 never concludes "covered" from the absence of an exclusion (no such outcome exists); NOT STATED: R › not mentioned … never not covered, never no |

### Edited: `tests/integration/m7b-trust-boundary.ts` TB-3 (exclusion-outcome tail removed)

| V1 check | Trust property | V2 test |
|---|---|---|
| exclusion outcomes: unaltered → confirmed; outcome altered to "verified" after issue → "cannot be confirmed", never SUPPORTED | an altered exclusion conclusion is never shown | TB2 attacks B–D (the saved not-covered fact altered after issue → "Couldn't confirm" on every surface) |

### Edited: `tests/unit/m7b-trust-notices.test.ts` (7 → 6)

| V1 test | Trust property | V2 test |
|---|---|---|
| m7b exclusion outcomes › names services from the materiality map and refuses a foreign authority | service naming; issuing authority | N/A: behaviour removed (no materiality map or issuing authority in V2); service matching is the chat's label-match guard (R › the row asked, not a neighbour) |

### Deleted: `tests/unit/m7d-exclusions.test.ts` (34)

| V1 test (group) | Trust property | V2 test |
|---|---|---|
| inventory › lists exactly the sealed exclusion provisions …; coverage complete / partial / none → from the registry record only (3); refuses an unregistered document …; an empty store yields an empty inventory … | the inventory comes from the document, not a caller | ETB TB-4 (not-covered facts = printed list items, whatever the reader lists); the engine's only input is the PDF |
| classification (12 cases + 2): names_service, names_other_concepts, unclassified, circumstantial (3), carve_out, overlapping (2), express_override (2), unmapped_service; tier-scoped exclusion never applies outright; override only in the provision's own text | an exclusion with a condition or override is never a plain answer | engine D-046: a negation with a condition is couldn't confirm (`test_owner_rules_2026_11_28` rule 3, `test_p4_exclusions` "a condition, own rule or column break is couldn't confirm", "a lead-in with a condition keeps every item unconfirmed"); plan level named in an item → couldn't confirm (`item_check`) |
| resolver › considers every inventory exclusion …; maps through the single table only; one unclassified exclusion makes every question undetermined; coverage partial / none: no conclusion past unread pages (2) | fail closed; one verdict mapping | N/A: behaviour removed (no applicability resolver; V2 never concludes "covered"); verdict mapping: EVC › maps every internal outcome status to one of the five display verdicts |
| resolver › no benefit naming the service with every page read → NOT STATED; a missing exclusion never produces a negative verdict or wording | NOT STATED ≠ NO | R › not mentioned and search before it › says not mentioned in the document, never not covered, never no; TB4 |
| resolver › caller proposals can only make an assessment more cautious | a proposal never adds trust | ETB TB-2 (a reader "Covered" proposal and a "not applicable" judge never make it covered); TB2 attack A |
| resolver › unregistered document → cannot be confirmed; refuses another authority; a resolution from another resolver is not rendered | issued results only | T › requires the session capability before reading anything; TB-3; TB2 attacks B–D |
| materiality map (3): validates / refuses malformed; core carries no domain word lists; another domain's map works | domain data kept outside the core | N/A: behaviour removed (no materiality map in V2; the engine's category dictionary is its own adapter data) |


## Lane B fixes (P8/P7b findings, 2026-11-30)

### Edited: `tests/unit/extract-route-engine.test.ts` (inputs only, no assertion changed)

A model may read an upload only with the user's consent (`docs/operations.md`, "Where an
upload can go"); `/api/extract` now refuses the LLM path without `cloudConsent: true`.

| Test | Old input | New input (assertions unchanged) |
|---|---|---|
| uses the LLM engine automatically when configured, with no engine field | no `cloudConsent` | `cloudConsent: true` |
| honours an explicit engine override in either direction (the `engine: "llm"` half) | `{ engine: "llm" }` | `{ engine: "llm", cloudConsent: true }` |
| a provider failure answers 503 with the fixed public message … | no `cloudConsent` | `cloudConsent: true` |
| organizes only verified facts while preserving citations in the response | no `cloudConsent` | `cloudConsent: true` |

No consent → no request to the LLM host (local readers only; `engine: "llm"` → 400):
`tests/unit/extract-llm-consent.test.ts` (network edge, fetch recorded).

### Edited: `tests/unit/ready-route.test.ts` (assertions changed, behaviour removed, §4 #37)

| Test | Old expectation | New expectation |
|---|---|---|
| all four tests | `checks` includes `pgvector` | `checks` has no `pgvector` key (supabase, storage, llm) |
| reports ready only when every ... probe succeeds | a GET to `/rest/v1/chunks?select=embedding&limit=0` was made | line removed; `tests/unit/ready-no-vector.test.ts`: **no** request reaches `/rest/v1/chunks` or names `embedding`, and a down database still fails readiness through the `supabase` check |

### Readers of what a migration 0011 would drop (§4 #37), not removed

After the `/api/ready` change no app code reads `chunks.embedding`, `match_chunks` or
`fts_search_chunks`; `chunks` rows are still deleted by `deleteSessionData` (old sessions).
These tests still read or write them. None is deleted here: each moves with 0011.

| Test | What it reads/writes | Protection | Live path? | With 0011 |
|---|---|---|---|---|
| `tests/integration/postgres-vector.test.ts` › rejects a NULL or blank filter_session … | `match_chunks` RPC | DB refuses an unscoped vector search | No (nothing calls `match_chunks` since D-057/D-059) | remove with the RPC; N/A, behaviour removed |
| `tests/integration/postgres-vector.test.ts` › ranks a session's chunks …, never another session's | `chunks` (+ `embedding`), `match_chunks` | DB-level session scope of vector search | No | remove with the RPC. Live session scope stays tested: `session-durability` › never loads a document outside the session scope …; `viewer-authorization` › session B's capability does not open session A; `session-deletion.db` / `upload-delete-route.db` › … the other session stays; chat T › requires the session capability … |
| `tests/integration/rls-isolation.test.ts` › User A and User B reach only their own rows (rows, writes, vector, FTS) | `documents` (live), `chunks` (+ `embedding`), `match_chunks`, `fts_search_chunks` | RLS owner isolation for authenticated users (defense in depth) | `documents` yes; the rest no | **keep the test**; rewrite with 0011: seed `pages` instead of `chunks` (child-row inheritance on a live table) and drop the two RPC blocks. Not in CI (needs Supabase Auth keys) |
| `tests/ops/migration-0010.db.test.ts` › keeps match_chunks and fts_search_chunks | both RPCs | 0010 left them in place | No | replace with a 0011 test (RPCs, column gone; `chunks` rows still deletable) |
| `tests/ops/session-deletion.db.test.ts`, `upload-delete-route.db.test.ts`, `session-expiry.db.test.ts` (setup) | insert a `chunks` row **with `embedding`** | deletion removes old chunk rows; the other session stays | Yes (`deleteSessionData`) | drop the `embedding` field from the setup row (assertions unchanged); if `chunks` itself is dropped, drop the chunk row and its two assertions per file and the `chunks` step in `session-deletion.ts` |
| `tests/ops/upload-failure-cleanup.db.test.ts` › `expectNothingLeft` | `chunks` rows (none) | a failed upload leaves no derived rows | Yes | unchanged unless `chunks` is dropped |
