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
