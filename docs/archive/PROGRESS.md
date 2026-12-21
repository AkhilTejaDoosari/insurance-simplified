HISTORY — not a plan; the plan is specs/

# PROGRESS — Insurance Simplified (the one board)

> Agents: after EVERY finished task, tick it here and add one line to the Log (date · what · proof).
> At the start of every session, read "Now" and continue from the first unticked task.
> Do not add tasks outside a phase's Definition of done. New ideas → Parked in CONTEXT.md.
> The previous board is archived at docs/archive/PROGRESS-2026-12-21.md (history, do not edit).

## Now
Phases 1–3 finished except 1.7 (the owner's). Phase: 4, **not started** · Next task: A0 (owner: Marketplace API key
+ Bedrock access) · Blocked on owner: 1.7, A0, and the yes to start Phase 4

## FINAL DEFINITION OF DONE (frozen 2026-12-21)
Insurance Simplified is DONE when Phases 1–5 are all ticked. Nothing else is required.
1. Engine finished and measured (final fresh runs, FV 0).
2. Demo anyone can use without their own PDF; honest accuracy page; value → PDF proof.
3. README + demo video.
4. Plan Finder agent working, evaluated, secured.
5. Live on AWS with HTTPS, built by Terraform, with monitoring and a budget alert.

---

## Phase 1 — Finish the engine (sequential)
Success: local app works; b5 changes kept or rolled back by the usual rule; final 3 fresh runs
recorded in CONTEXT.md; FV 0; hidden 0; merge plan ready (not executed).
- [x] 1.1 Fix the local "Extraction failed" bug (find cause read-only; config fix only; explain in one sentence)
      Proof: the engine half wasn't running (`ENGINE_UNREACHABLE` in the web log); no engine change (D-137 item 7)
- [x] 1.2 Show how to run the app from lane/tap-merge (the measured engine)
      Proof: `bash scripts/run-local.sh [--ai]` starts both halves; README "Run it on your computer"
- [x] 1.3 Finish batch b5: empty limitations cell (all safeguards), stricter same-document reference
      (safety fix), tightened bare "see page N", Y52 check — replays, keep rule
      Proof: all kept, D-136 (2026-12-19)
- [x] 1.4 Combine kept changes → 3 fresh runs per type (Gemini cap $5) → update CONTEXT.md numbers
      Proof: SBC 315/317/318 = 69.8% on screen, FV 0, hidden 0, basis 0; Gemini $4.20 of $5 (D-137 item 4)
- [x] 1.5 Decision-log entry: reduced-scope finish (owner 2026-12-20)
      Proof: D-137; owner decisions of 2026-12-21 are D-138
- [x] 1.6 Merge plan lane/tap-merge → main written; **owner yes required** to execute
      Proof: owner's yes 2026-12-21; `main` fast-forwarded, way back = tag `checkpoint/pre-v2.0`; deploy plan `docs/v2/release-plan.md`
- [ ] 1.7 Owner explain checkpoint: owner says in his words why FV stays 0
      Open: only the owner can do this one

## Phase 2 — Product polish (web only; 2.1–2.5 can run in parallel)
Success: each item has tests/e2e and desktop + mobile screenshots.
- [x] 2.1 "Try a sample plan": two public SBCs from one employer → comparison, no upload
      (use existing plan library; no PDFs in git; if impossible, ask owner)
      Proof: `web/tests/e2e/sample.spec.ts`; opens without a match score; screenshots `sample-*`
- [x] 2.2 "How accurate is this?" page — only measured numbers from Phase 1
      Proof: `/accuracy`, `web/tests/e2e/accuracy.spec.ts`, `accuracy-page.test.tsx`; screenshots `accuracy-*`
- [x] 2.3 Value → proof: visible "See it in the PDF" link (if missing, report size before building)
      Proof: "See it in the PDF · Page N" with a box on the page; screenshots `proof-*`, `sample-proof-*`
- [x] 2.4 Notice on student/travel results: "Experimental: fewer details are found for this kind of document."
      Proof: tested; screenshots `experimental-*`
- [x] 2.5 Home wording: "Understand and compare US health plans (Summary of Benefits and Coverage)"
      Proof: screenshots `home-*`

Screenshots (desktop + mobile, private): `.local/review/final-2026-12-21/`.

## Phase 3 — Docs (after Phase 2)
Success: a stranger can understand, run and judge the project from the README alone.
- [x] 3.1 README: what/who/why, architecture picture, final numbers, how verification works, how to run, limits
      Proof: `README.md` (picture added 2026-12-21)
- [x] 3.2 2-minute demo script: sample plan → comparison → click a value → proof → accuracy page
      Proof: `docs/v2/demo-script.md`, every step checked on the local app
- [x] 3.3 Owner records the demo video (or screenshots set)
      Proof: screenshots set, 18 images, `.local/review/final-2026-12-21/`. **The video is not recorded yet**

## Phase 4 — Plan Finder agent (time box: 4 days; own Definition of done)
**Definition of done (frozen):**
- User types age, ZIP and needs → agent calls tools (county lookup, plan search, plan details) on the
  HealthCare.gov Marketplace API → picks 2–3 fitting plans → fetches their SBC PDFs → engine verifies →
  comparison of what the user said matters + plain explanations.
- Agent's model calls run on **Amazon Bedrock**. The agent never states a coverage fact itself; only
  engine-verified values are shown. Prices labelled "estimate from HealthCare.gov". Compares, never
  says "buy this".
- **Evaluation:** ≥ 20 test users with expected results; scored automatically: right tools called,
  plans match age/location, every shown value verified (FV 0), answer time and cost per run.
- **Security:** fetch only from an allow-list (HealthCare.gov API + insurers' SBC links); tools are
  read-only; prompt-injection test cases in the evaluation set (a PDF/page with hidden instructions must
  not change behaviour); input validation (age range, 5-digit ZIP, text length); rate limit per visitor.
- **Privacy:** user input held in memory for one request only; never stored, never in logs/traces;
  a test proves logs contain no personal details.
- **Tracing:** each agent run traced step by step (tool, time, cost) without personal content.

Day A — tools and data (A1 and A2 in parallel)
- [ ] A0 Owner: Marketplace API key requested; Bedrock model access enabled in us-east-1
- [ ] A1 Tool wrappers: counties-by-ZIP, plan search, plan details; find each plan's SBC link
      (plan details or CMS plan data files) — tests with recorded responses
- [ ] A2 Fetcher with allow-list, size/time limits, PDF only; hands PDF to the existing engine
Day B — the agent
- [ ] B1 Agent loop on Bedrock: understand needs → choose tools → pick 2–3 plans → call engine
- [ ] B2 Result screen: comparison on the user's priorities, verified values only, PDF proof links
- [ ] B3 Rate limit, input validation, no-storage of user input
Day C — evaluation and security
- [ ] C1 20+ test users + expected results; automatic scoring; results table in README
- [ ] C2 Prompt-injection cases; logs-contain-no-personal-data test
- [ ] C3 Tracing per run (steps, time, cost), no personal content
Day D — polish and understand
- [ ] D1 Fix the top failures found in C1 (no scope growth)
- [ ] D2 README section + demo addition
- [ ] D3 Owner explain checkpoint: how the agent decides, why it can't state facts itself, what the eval shows

## Phase 5 — Live on AWS (see INFRASTRUCTURE.md; after Phases 1–4)
Success: public HTTPS URL works; `terraform destroy` + `apply` tested; budget alert exists;
monitoring dashboard shows requests, errors, latency, agent cost.
- [ ] 5.1 Budget alert ($10, email) — FIRST, before any other AWS resource
- [ ] 5.2 Terraform: network, security group (443/80 only), EC2, IAM role, S3, ECR, Secrets Manager
- [ ] 5.3 Domain + HTTPS (Caddy automatic certificates)
- [ ] 5.4 GitHub Actions: tests + dependency/image scan on push; build + push to ECR on main (OIDC)
- [ ] 5.5 Deploy with Docker Compose; smoke test against the live URL
- [ ] 5.6 Prometheus + Grafana (or CloudWatch) dashboard + alerts
- [ ] 5.7 Owner yes → merge to main, tag v2.0.0, public link in README

## Log (newest first: date · task · proof)
- 2026-12-21 · New board, old one archived unchanged; Phases 1–3 ticked · this file, D-138
- 2026-12-21 · Release plan rewritten: web on Vercel, engine to AWS, Starkwolf retired · `docs/v2/release-plan.md`
- 2026-12-21 · `lane/tap-merge` merged into `main` (fast-forward, owner's yes); the push deploys nothing · D-138 item 9
- 2026-12-21 · Headline never an out-of-network price; "Differs" ignores punctuation; "Plan" said once; AI limit
  per visitor · engine 1,305 passed / 1 skipped, web 2,064 passed / 44 skipped, e2e 81 passed / 10 skipped; SBC
  states unchanged on the saved runs (315/317/318, FV 0)
- 2026-12-21 · Final numbers: 3 fresh runs per type · D-137

## Spend (date · provider · amount · note)
| Date | Provider | Amount | Note |
|---|---|---|---|
| 2026-12-20/21 | Gemini (judge) | $4.20 | final runs, all types; cap $5 |
| 2026-12-20/21 | Anthropic (reader) | $0.54 | final runs; cap $1 |
| 2026-12-20/21 | OpenAI (grader) | $0.09 | plain-sentence check, tests only; cap $1 |
