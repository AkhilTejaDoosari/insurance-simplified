HISTORY — not a plan; the plan is specs/

# CONTEXT — Insurance Simplified (read this first, every session)

> Agents: read CONTEXT.md → PROGRESS.md → INFRASTRUCTURE.md before any work.
> Update THIS file only when a fact about the project changes (a decision, a number, a rule).
> Keep it short. History lives in docs/decisions.md, not here.

## What it is
A web app that helps people **understand and compare US health plans**. It reads the official plan
summary every US plan must publish — the **SBC** (Summary of Benefits and Coverage) — and shows only
values it can prove from the printed page. Student and travel insurance brochures are supported as
**experimental** (fewer details found).

New (Phase 4): a **Plan Finder agent** — the user types their situation (age, ZIP code, what matters to
them); the agent finds matching Marketplace plans through HealthCare.gov's official API, fetches each
plan's SBC, sends it through the engine, and shows a verified comparison.

## Who it is for
- US employees comparing plans at open enrollment; people buying their own Marketplace plan; families.
- International students mostly hold non-SBC brochures → experimental part, not the main audience.

## How it works (the one rule that matters)
**AI proposes. Code verifies. The original PDF is the source of truth.**
1. A reader model (Claude) proposes values from the PDF.
2. Code checks each value is printed on the page, in the right row and column.
3. A judge model from a DIFFERENT company (Gemini) confirms meaning (per visit, network, conditions).
4. Only values that pass all checks are shown as confirmed; everything else says "couldn't confirm".
The agent (Phase 4) only FINDS documents; it never states a coverage fact itself.

## Non-negotiable rules
- **False verified = 0.** No wrong value is ever shown as confirmed. Hidden material conditions = 0.
- Never weaken trust rules or tests to raise a score. Every change is measured; keep or roll back.
- Never commit real PDFs, derived data, keys or `.env` files.
- No push to main, merge, deploy, spending beyond caps, or deleting cloud resources without the owner's yes.
- User-typed details (age, ZIP, needs) are **never stored or logged** — memory only, for one request.
- Yellow ("found, not fully confirmed") stays OFF.

## Current numbers (final: 3 fresh runs per type, 2026-12-21, D-137)
**The public number is 69.8%: what a visitor sees as confirmed on screen.** Use it everywhere.
| Type | Confirmed on screen (mean of 3 runs) | Share | Verified by the engine |
|---|---|---|---|
| SBC | **316.7 / 454** (315, 317, 318) | **69.8%** | 335.3 (73.9%) |
| Student (experimental) | 45.3 / 298 | 15.2% | 46.0 (15.4%) |
| Travel (experimental) | 30.3 / 234 | 13.0% (unstable run to run) | 30.3 (13.0%) |

The screen shows fewer than the engine verifies, because a value printed with several amounts in one
box is shown as "couldn't confirm".
False verified 0 · basis errors 0 · hidden conditions 0 · cost ≈ $0.08 per SBC document (highest $0.127) ·
≈ 157 s per SBC (half took under 147 s).
Limits: the 0 covers values in our answer keys; these documents were also used while building.

## Key decisions (one line each; full text in docs/decisions.md)
- Finish with reduced scope (owner, 2026-12-20): 69.8% of SBC values on screen with 0 false verified is the result.
  80% goal, yellow, student/travel 80%, ML roadmap, judge-cost work, plan view → future work.
- Judge must be from a different company than the reader (catches shared blind spots).
- Plan Finder agent runs its AI calls on **Amazon Bedrock** (new code; enterprise-style).
  The existing engine stays on its current providers (moving = full re-measurement; parked).
- Documents are public, so no data masking; the privacy rule is "don't store what users type".
- Starkwolf server retired; never deploy there. Hosting = **web on Vercel, engine on AWS** (Phase 5: Terraform,
  one EC2 + Docker Compose, HTTPS, no Kubernetes), database and files on Supabase (owner, 2026-12-21, D-138).
- AI is on for visitor uploads (with consent): $2 per day for the site, 5 documents per visitor per day.
  Set in code; it starts when the engine is deployed.
- The headline price is never an out-of-network one: it is the in-network price, or "In-network price not
  confirmed". The sample opens without a match score.
- Grader (GPT) is a test tool only, never in the product.

## Parked (future work — do NOT build without the owner)
80% SBC / yellow / owner check sheet · student & travel improvements (see claude ML roadmap) ·
judge on Bedrock / cheaper judge · engine reader on Bedrock · plan view redesign ·
holdout test on new SBCs · Kubernetes · fine-tuning.

## Owner and how to work with him
Akhil. Plain simple English; explain every technical term. "Your decisions" first in reports.
Big batches, one Claude Code session using parallel sub-agents, one working branch.
He wants to understand, not just copy: end each phase with a short "what we built and why".
Report format: Done · Proof · Parked (with verdict) · Next · Spend.

## Glossary
SBC — the standard US plan summary form · GREEN — a value shown as confirmed and correct ·
FV (false verified) — a wrong value shown as confirmed · basis — per visit / per day / per year ·
reader — model that proposes values · judge — model that checks meaning · grader — test-only model
that checks plain-English sentences · fresh run — everything read and judged again from scratch ·
replay — re-scoring saved readings (cheap) · agent — AI that decides which tools to call.
