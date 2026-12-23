# Architecture — components, boundaries, data, code map

> **V2 (2026-11-26, D-032):** the target runtime is two services — `web/`
> (this Next.js app, moved under `web/`; paths below are relative to it) and
> `engine/` (Python document intelligence) with `contracts/openapi.json`
> between them. The sections below describe the current web app; where they
> say "no microservices / workers" or "Cloud Run", D-032 supersedes them.

Status: Authoritative · Consolidated 2026-11-15 from `ARCHITECTURE` (locked V1),
`DATA_MODEL`, `API`, `REPO_MAP` (now in git history `79be9a5:docs/archive/superseded/`).
Where the archived documents described *target* routes or tables that the code
does not have, this document says so explicitly instead of repeating them.

**Change rule:** adding, removing or re-pointing any box or arrow below,
changing state ownership, the session-authorization model, the deployment
topology, or moving synchronous work to background infrastructure is an
architecture change and needs explicit owner approval and a `decisions.md`
entry (D-021).

## 1. Components (approved V1 runtime)

```text
Browser ──HTTPS──► Next.js app (Docker, Google Cloud Run, stateless)
                      ├─► Supabase PostgreSQL              structured state, page text
                      ├─► Supabase private Storage         original PDF bytes
                      └─► Generation LLM provider          extraction / grounded language, behind an adapter
```

| Component | Owns | Never owns |
| --- | --- | --- |
| Browser | Temporary UI state (active container, selected tiers, column order, chat open) | Documents, facts, evidence, authorization, citations |
| Next.js app | All behaviour: routes, upload authorization, PDF reading, extraction, verification, deterministic rules, chat routing (no model), session lifecycle, deletion, health | Durable state (all of it lives in Supabase) |
| PostgreSQL | Sessions, documents, pages, chunks, comparison results, ownership scope, lifecycle | PDF bytes |
| pgvector | Nothing since 2026-11-29: upload writes no chunk or vector and nothing queries them (`/api/ready` stopped probing pgvector, D-066); the `chunks` table, its `embedding` column and `match_chunks` stay until an approved migration drops them | Document truth |
| Storage | Original PDF bytes (private bucket) | Metadata |
| Generation LLM | Language tasks inside the evidence contract | Authorization, truth, citations, numbers, eligibility, requirements |

**Approved change, not built yet (feature 002, D-139 item 7, D-141, D-142).** Until its task is ticked in
`specs/002-aws-launch/tasks.md`, the table above is what runs.

```text
Browser ──HTTPS──► web/ (Vercel) ──► Supabase PostgreSQL (structured state, page text)
   │                  ├── start, read state ──► engine server (EC2, us-east-2; asleep unless used)
   │                  └── short-lived access ─► S3 private bucket (original PDF bytes)
   └── one-time signed PUT ────────────────────► S3
engine server ──► web's internal job API (claims jobs, gets the PDF) · Claude, Gemini (with consent, inside the caps)
```

| Component | Will own | Never owns |
| --- | --- | --- |
| S3 bucket | Original PDF bytes and the sample, instead of Supabase Storage | Metadata |
| Engine server's disk | Spending records only | Documents, facts, keys (these are in memory only) |
| Parameter Store | The engine's keys | Anything else |

The engine server gets no database or bucket access. When it sleeps, reading and comparing wait for it; the home page does not.

There is no embedding provider (owner, 2026-11-29: the V2 chat answers from saved
engine facts with no retrieval, D-057). Coding tools (Claude Code, OpenCode, …) are
never runtime components.

**Not V1 components** (D-016, D-017): Redis, Kafka, queues, separate workers,
Kubernetes, Pinecone, Qdrant, Milvus, Weaviate, FAISS, a second application
database, production Ollama, crawlers or plan catalogs, microservices. Each may
be proposed only with measured evidence that the approved set cannot meet a
requirement (see `quality.md` §4 for the benchmarks that decide retrieval).

## 2. Request flows

**Upload and processing.** Browser sends PDFs → app validates session and file
→ bytes stored privately → page text extracted with provenance → layout tables,
plan identity and tiers → claims extracted and verified (`evidence-core.md`) →
the documents row, PDF object and page rows stored (no chunks, no embeddings since
2026-11-29) → session READY / PARTIAL / FAILED.
Temporary files are request-scoped only.

*Target (A-033, D-011), not yet built:* the browser uploads bytes directly to
private Storage with a narrowly scoped signed authorization, and the app
registers the object. Today bytes pass through `POST /api/upload`.

**Chat (V2, D-057).** Authorize session (capability) → load this session's saved engine
result (fingerprint check) → read-back gate → route the question (six routes) → state a
value only from a saved verified fact whose row label matches the asked benefit, citing its
page; otherwise "Couldn't confirm - check page N" or a refusal. No retrieval, no embedding,
no model call. Authorization and scoping happen **before** any saved fact is read.

**Context update.** `NEEDS YOUR INPUT` → persist context → recompute the
affected deterministic result → same workspace, same session.

**No-document path.** Context → find-my-documents guide and a prompt built from a
template (`app/demo/components/FindDocuments.tsx`; no AI call, no checklist). No
crawling, catalog or search index.

## 3. State ownership and persistence

Every durable item has exactly one owner. Cloud Run memory and `/tmp` are never
authoritative for anything a later request needs (D-018).

| State | Owner |
| --- | --- |
| PDF bytes | Storage (session-scoped object key `sessions/<sid>/documents/<doc>/…`, SEC-2/SEC-5; written after its `documents` row, D-054). **Moves to S3 in 002** (owner-approved, D-139): same keys, one owner at a time, chosen by `OBJECT_STORE_PROVIDER`; files left in Supabase are gone 24 hours after the switch |
| Session, capability hash, context, lifecycle | `sessions` (0004) |
| Document metadata, page text | `documents`, `pages` (0001) |
| Chunks, FTS vector, embedding (not written since 2026-11-29; old rows are removed by session deletion) | `chunks` (0001) |
| Validated comparison result (export source) | `comparison_results` (0005), 30-day expiry |
| Background reads of a session's documents (WP5) | `extraction_jobs` (0008), written only by the web app; the engine worker reaches it through the web's internal job API (service token) |
| AI spending counters, engine wakes per day (002) | `ops_counters` (0009); the engine's own ledger is on its disk |
| UI selections | Browser |

Migrations (`db/migrations/`, append-only, expand → backfill → contract):
`0001_init` (documents, pages, chunks, `match_chunks`, `fts_search_chunks`,
global HNSW + GIN indexes, migration ledger) · `0002_object_key` · `0003_rls`
(owner-scoped RLS) · `0004_sessions` · `0005_comparison_results` (+down) ·
`0006_schema_migrations_lock` (+down; applied to the dev DB, D-026) · `0007_exact_session_match`
(+down) · `0008_extraction_jobs` (+down; WP5 jobs, leased claim) · `0009_ops_counters`
(+down; P8 rate-limit and daily spend counters, D-054).
`db/schema.sql` is the reference schema; `db/README.md` explains applying it.

*Archived target tables* (`plan_products`, `plan_tiers`, `fact_observations`,
`evidence_spans`, `chat_turns`, …) do **not** exist. Plans, tiers, facts and
evidence currently live inside the validated comparison-result JSON. Any new
table needs a milestone that justifies it with a real query path.

**Session cache.** `app/lib/session-store.ts` keeps a tmpdir copy as a cache
only. A miss rebuilds from Postgres + Storage after capability verification;
tables are recomputed and attached only if page text is identical.

**Rebuildable:** derived views (and any chunk rows or vectors left from before 2026-11-29).
**Not disposable:** PDF bytes, verified page text, ownership scope, evidence
identity needed by retained citations.

## 4. HTTP surface (as implemented)

| Route | Purpose |
| --- | --- |
| `POST /api/sessions` | Create a session with an anonymous capability |
| `POST /api/upload` / `DELETE /api/upload` | Validate and store 1–5 PDFs / close and delete the session (rows, objects, result) |
| `POST /api/extract` | Build and verify the comparison result (deterministic engine, or LLM engine when configured) |
| `GET /api/jobs/[sessionId]`, `POST …/cancel`, `POST …/retry` | Background reads (WP5, `ENGINE_JOBS=1`): each document's stage; when all ended, the engine results are saved with the session; cancel and retry are idempotent |
| `/api/internal/jobs/claim`, `…/[jobId]/{document,progress,finish}` | The engine worker's internal job API (service token; only the lease holder gets a document or reports) |
| `GET /api/results/[sessionId]` | The session's saved V2 engine results for a reload, re-checked by the read-back gate (`lib/engine/read-back.ts`) |
| `POST /api/chat` | Grounded question answering with citation verification or refusal |
| `POST /api/export` | PDF report from the stored validated result (never recomputed) |
| `GET /api/document/[sessionId]/[documentId]/[filename]` | Authorized original-PDF bytes |
| `/view/[sessionId]/[documentId]/[filename]` | Evidence viewer page (capability-checked before any read) |
| `GET /api/engine/wake` / `POST …` | `{ state }` of the reading engine: `asleep`, `waking`, `awake`, `unavailable` / the same, and start its server if it sleeps (002; at most 40 starts a day) |
| `GET /api/health` / `GET /api/ready` | Liveness / dependency readiness |

Every protected route resolves the session capability first; a caller-supplied
session or document ID is never authorization by itself. Errors use
`{ error: { code, message, requestId } }` with codes `VALIDATION_ERROR` 400,
`SESSION_AUTH_REQUIRED` 401, `NOT_FOUND` 404, `STATE_CONFLICT` 409,
`FILE_TOO_LARGE` 413, `UNSUPPORTED_FILE` 415, `UNPROCESSABLE_DOCUMENT` 422,
`RATE_LIMITED` 429, `INTERNAL_ERROR` 500, `DEPENDENCY_UNAVAILABLE` 503. No stack
traces, SQL or provider errors reach the browser. A dependency failure is never
converted into NOT STATED or a refusal.

## 5. Code map

```text
app/
  page.tsx, layout.tsx, globals.css   "/" = the V2 screens on the session's engine results
  demo/                               V2 screens (DemoApp, LiveScreens, ResultsMain, …) and
                                      /demo with the demo's invented data
  components/                         SiteHeader, HeaderBrandLink, PdfEvidenceViewer
                                      (the V1 screens were deleted 2026-11-28)
  api/                                Route handlers listed in §4
  view/                               Evidence viewer route
  lib/
    session*.ts, session-store.ts     Capability auth, durable session + cache
    storage/objects.ts                Private object store adapter
    comparison-result-db.ts           comparison_results persistence
    pdf/                              pdf.js page text + layout tables (provenance)
    ingestion/                        Quality gate, lifecycle
    extraction/                       Facts, table/statement claims, anchors, plan identity,
                                      tiers, qualifiers, eligibility, contradictions,
                                      overview/workspace groups, selection request,
                                      verify-table boundary
    evidence-verification.ts,
    evidence-ids.ts, citation.ts      Citation and quote verification
    verdicts.ts                       Verdict vocabulary
    rag/                              Durable upload (persist-session), Supabase config
                                      (postgres-vector), ownership scope; no retrieval
    llm/                              OpenAI-compatible client, safe prompt framing
    presentation/, report/            Adaptive presentation, PDF export
    observability/                    Request tracing and per-stage timing
db/                                   Migrations, reference schema
tests/{unit,contract,integration,e2e,fixtures}
evals/                                Corpus manifest (manifests/) and the FILT-1 run record
scripts/                              Fixture generation, acceptance runners,
                                      p2-experiment/ real-PDF extraction evaluation
```

Dependency direction: `components → lib` and `api → lib`; `lib` never imports
from `components` or `api`. Provider-specific calls stay inside `lib/llm`
and `lib/storage` (D-019).
