# Insurance Simplified

**Understand and compare US health plans (Summary of Benefits and Coverage).**

**Live: https://insurance-simplified.amplify.app** · "Try a sample plan" needs no upload.

Upload one to five plan PDFs. The app shows what you'll pay, what's covered and what isn't, in
plain words, side by side. Every value links to the page it came from, with the value boxed on
the original PDF. When the app can't prove a value, it says "Couldn't confirm" and gives you the
page to check.

**Who it's for:** anyone choosing between US health plans, for example at an employer's open
enrollment. Every US plan has a Summary of Benefits and Coverage (SBC), a standard form, and that
is the document this app reads best. Student and travel plans also open, labelled
**experimental**: far fewer details are found.

It is information, not advice, and it never recommends a plan.

## How accurate is it?

Measured on screen, compared with answer keys made from the printed pages. SBC: 2 fresh runs, last measured 2026-12-29.
Student and travel: 3 fresh runs, 2026-12-21, not measured again since.

| Document type | Values confirmed (mean of the runs) | Wrong values shown as confirmed |
| --- | --- | --- |
| **SBC** (17 documents, 454 keyed values) | **399 of 454 = 87.9%** (runs: 398, 400) | **0** |
| Student, experimental (2 documents, 298 keyed values) | 45.3 of 298 = 15.2% | 0 |
| Travel, experimental (3 documents, 234 keyed values) | 30.3 of 234 = 13.0% | 0 |

- Confirmed values shown without an important condition the app had found: **0**.
- AI cost: about **$0.08 per SBC**.
- In each SBC run the AI read every document from scratch (2026-12-28 and 2026-12-29). The app's own checks changed after that,
  so the current checks were run on the AI's saved answers; the AI didn't read the documents again (D-169).
- **Limits of this test.** These documents were also used while building the app, so a new
  document can do better or worse. The 0 covers values in the answer keys; the app also shows
  confirmed values the keys don't list, and this test doesn't check those. No blind test has
  been run. The test also didn't check which of a benefit's prices is shown first: on 3 of the
  17 SBCs a price only for Indian Health Care Providers was shown as the plan's price. Found and
  fixed on 2026-12-29 (D-166).

The app shows the same numbers on its "How accurate is this?" page (`/accuracy`). Method:
[`docs/quality.md`](docs/quality.md) §0. Decisions: D-137, D-138 and D-169 in [`docs/decisions.md`](docs/decisions.md).

## How it fits together

```mermaid
flowchart LR
  you([You]) -->|"PDF or sample plan"| web["Web app<br/>Next.js, on AWS Amplify"]
  web <-->|"sessions, PDFs<br/>(deleted after 24 h)"| db[("AWS<br/>Postgres + S3")]
  web <-->|"PDF in, values with proof out"| engine["Engine<br/>Python, on AWS EC2<br/>(sleeps when unused)"]
  engine -->|"1. suggest values"| reader["Reader AI<br/>Claude"]
  engine -->|"2. check the meaning"| judge["Judge AI<br/>Gemini"]
  engine -->|"3. prove it in code"| page["The printed page"]
```

Everything runs on AWS, described as code in `infra/`. GitHub Actions tests each change; it goes live only after the owner
approves it ([`specs/002-aws-launch/`](specs/002-aws-launch/spec.md)). The engine's server sleeps when nobody uses it: the first upload
after a pause takes about a minute longer.

## How a value is checked

1. **An AI reads the document** (Claude) and suggests values and where each one is printed.
2. **A second AI, from another company, checks the meaning** (Gemini). It can agree or disagree;
   it can't change a value.
3. **Code proves the value against the PDF.** It must be printed on that page, and in a table, in
   the right row and column. Its conditions travel with it.

If any check fails, the value is not shown as confirmed. AI proposes; only code can confirm.

## Run it on your computer

You need Node 20+, Python 3.12 with [uv](https://docs.astral.sh/uv/), and Docker for the local
database.

```sh
(cd web && npm install)                  # first time only
bash scripts/run-local.sh                # web + engine, free: local readers, no AI
LOCAL_MONTHLY_CAP_USD=5 bash scripts/run-local.sh --ai   # with AI checks: about $0.08 per SBC, stops at $1 a day and $5 a month
```

Open http://127.0.0.1:3333. Ctrl-C stops both halves. **The app needs both halves:** with only
the web half running, every upload ends in "Extraction failed".

- Without `--ai`, almost every value says "Couldn't confirm". That is expected: nothing is
  confirmed without the second check.
- `--ai` reads two keys from the main checkout's git-ignored `.env.local`
  (`ENGINE_ANTHROPIC_API_KEY`, `ENGINE_GEMINI_PAID_API_KEY`) and never prints them.
- Storage is the local Supabase stack when it is running (`scripts/e2e-local-supabase.sh`), else
  the project named in `web/.env.local`.
- "Try a sample plan" needs the sample seeded once: usage at the top of
  `web/scripts/seed-demo/seed.ts`. The sample's PDFs are never in git.

All configuration names: `docs/operations.md` §3.

## Test

```sh
# engine/
uv run ruff check . && uv run mypy && uv run pytest
uv run python scripts/export_openapi.py     # after contract changes, then in web/: npm run contract:types
# web/
npm test               # Vitest: unit + contract + integration
npx tsc --noEmit       # types
npm run build          # production build
npm run test:e2e       # Playwright (needs browsers)
```

Real insurance PDFs are never committed; suites that need them or live credentials report SKIPPED
when they are absent.

## Where things are

Two services share one generated contract (`contracts/openapi.json`) and one store on AWS (Postgres and
a private S3 bucket): `web/` (Next.js, React, TypeScript) and `engine/` (Python, FastAPI, Pydantic).

| Need | Go to |
| --- | --- |
| Principles that never bend | [`.specify/memory/constitution.md`](.specify/memory/constitution.md) |
| Plan, status and what is next | [`specs/`](specs/), one folder per feature; `tasks.md` is the board |
| Hosting plan (AWS) | [`specs/002-aws-launch/plan.md`](specs/002-aws-launch/plan.md) |
| Two-minute demo | [`docs/v2/demo-script.md`](docs/v2/demo-script.md) |
| Deploy steps | [`specs/002-aws-launch/runbook.md`](specs/002-aws-launch/runbook.md) |
| Screen design | [`docs/v2/design.md`](docs/v2/design.md) |
| Product requirements and UX | [`docs/product.md`](docs/product.md), [`docs/experience.md`](docs/experience.md) |
| Architecture and code map | [`docs/architecture.md`](docs/architecture.md) |
| Evidence core (trust boundary) | [`docs/evidence-core.md`](docs/evidence-core.md) |
| Tests, benchmarks, release gates | [`docs/quality.md`](docs/quality.md) |
| Security, deployment, operations | [`docs/operations.md`](docs/operations.md) |
| Decision log | [`docs/decisions.md`](docs/decisions.md) |
| Agent rules | [`AGENTS.md`](AGENTS.md) (Claude Code: [`CLAUDE.md`](CLAUDE.md)) |
| History (not authoritative) | [`docs/archive/scope.md`](docs/archive/scope.md), the V2 scope the release gates cite; everything older is in git, at `v2.0.0:docs/archive/` |
