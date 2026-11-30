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
