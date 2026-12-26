HISTORY — not a plan, a rule or a status; the plan is specs/

# Architecture before AWS

Moved from `docs/architecture.md` on 2026-12-26 (D-147), word for word.

> **V2 (2026-11-26, D-032):** the target runtime is two services — `web/`
> (this Next.js app, moved under `web/`; paths below are relative to it) and
> `engine/` (Python document intelligence) with `contracts/openapi.json`
> between them. The sections below describe the current web app; where they
> say "no microservices / workers" or "Cloud Run", D-032 supersedes them.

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

