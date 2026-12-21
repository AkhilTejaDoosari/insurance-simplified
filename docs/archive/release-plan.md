HISTORY — not a plan; the plan is specs/

# Deploy plan: V2.0 (rewritten 2026-12-21, owner decisions D-138; NOTHING here has been run)

**Where things go:** the web app stays on **Vercel**. The engine goes to **AWS** in Phase 5
(`specs/002-aws-launch/`): Terraform, one EC2 server, Docker Compose, HTTPS. The database
stays on **Supabase**; uploaded files and the sample move to a private **S3** bucket (owner, D-139). The Starkwolf server is **retired: never deploy there.** Names only below,
never values. Every step needs the owner's yes.

**Done already:** `main` was fast-forwarded to `lane/tap-merge` on 2026-12-21. The way back is the tag
`checkpoint/pre-v2.0` (51622c4). Pushing `main` runs tests only. It deploys nothing (proof: D-138).

**What the public site runs until Phase 5:** https://insurance-simplified-demo.vercel.app is still the
old version, and it still sends uploads to the engine on Starkwolf. Keep that server switched on until
step 6 passes. If it is switched off sooner, uploads on the public site fail.

## Settings decided by the owner (D-138)

| Setting | Where | Value |
| --- | --- | --- |
| AI for visitor uploads | engine | on, only for a visitor who ticks the consent box |
| `OPS_DAILY_SPEND_CAP_USD` | web | `2` (US dollars per UTC day, all visitors together) |
| `OPS_COST_ENGINE_DOCUMENT_USD` | web | `0.20`, the most one document may cost; at least 10 documents a day |
| `OPS_AI_DOCUMENTS_PER_VISITOR_PER_DAY` | web | `5` (also the default) |
| `ENGINE_SPEND_CAP_USD` | engine | `2` (per UTC day; a second lock behind the web's) |
| `ENGINE_DOCUMENT_COST_CAP_USD` | engine | `0.20`, equal to the web's number (highest measured: $0.127) |
| `ENGINE_JOBS` | web | `1` (background reading; an SBC takes about 2.6 minutes, too long for one web request) |

When a limit is reached, the visitor is told so. Nothing is ever shown as confirmed because a check
was skipped.

## 1. AWS, from Terraform (5.1 to 5.3)

1. Budget alert first ($10, email). Nothing else is created before it exists.
2. `infra/terraform` gets an AWS module in place of `modules/engine-host`, which only records the
   Starkwolf choice. Resources: `specs/002-aws-launch/plan.md`. `terraform plan` is reviewed by the owner before
   `apply`.
3. An address for the engine with HTTPS (Caddy gets the certificate). **The web needs this address:**
   comparisons call the engine directly (`ENGINE_URL`, `web/app/lib/engine/compare.ts`), even when
   uploads are read by the background worker.

**Undo:** `terraform destroy`.

## 2. Engine on the EC2 server (5.4, 5.5)

Reuse `infra/engine-vps/docker-compose.yml`: engine, worker, and Caddy (profile `tls`). It is not
tied to the old server. Keys come from AWS Secrets Manager, never from a file in git.

Names to fill (from `infra/engine-vps/providers/direct.env.example`): `ENGINE_SERVICE_TOKEN`,
`ENGINE_WEB_URL`, `ENGINE_PUBLIC_HOST`; `ENGINE_ANTHROPIC_API_KEY`, `_MODEL` (claude-haiku-5-5),
`_EFFORT` (low); `ENGINE_GEMINI_PAID_API_KEY`, `_MODEL` (gemini-3.8-flash), `_THINKING` (low); the four
`ENGINE_PRICE_*` of those two; `ENGINE_CLOUD_PROVIDERS` and `ENGINE_CLOUD_RETENTION_REVIEWED`
(both `anthropic,gemini_paid`, after reading each account's retention terms);
`ENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved`; and the two caps above. Set a spending limit in both
provider consoles too.

**Before AI is on:** `docs/privacy-notice-draft.md` must name Anthropic (direct), Google (paid
Gemini) and AWS. Today it names KodeKey and the old server.

**Undo:** `docker compose up -d` with the previous image. To stop AI only: empty
`ENGINE_SPEND_CAP_USD` and restart.

## 3. Database (before the web)

Migration `0011_value_reports` adds the table for "Report a wrong value". Closing a session and the
hourly 24-hour deletion also touch it, so **deletion fails if it is missing.** The hosted database is
recorded at 0010.

```sh
psql "$SUPABASE_DB_URL" -c "SELECT version FROM schema_migrations ORDER BY 1;"
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0011_value_reports.sql   # only if 0011 is not listed
```

**Undo:** `0011_value_reports.down.sql`, only after the web is rolled back.

## 4. Sample (after the engine, before the web)

Replaces the two student plans with the two State Health Plan SBCs. Needs the hosted project's
`SUPABASE_URL`, `SUPABASE_SECRET_KEY` and `SUPABASE_STORAGE_BUCKET` in the shell.

```sh
cd web && ./node_modules/.bin/tsx scripts/seed-demo/seed.ts \
  --pdf-dir ../.local/corpus --extraction-dir ../.local/eval-out/b5/C/C-r1-sbc/extractions \
  --doc 85c5ad0d="State Health Plan - Savings Plan.pdf" \
  --doc b2ee39c5="State Health Plan - Standard Plan.pdf"
```

This saved reading has both deductibles; each of the final three runs missed a value the demo uses.
Expect `documents=2 pages=12`. It overwrites the hosted sample. **Undo:** seed the old pair again.

## 5. Web on Vercel (after steps 2 to 4)

The Vercel CLI is not installed on this Mac (`npm i -g vercel`, then `vercel login`). Set `ENGINE_URL`
to the new HTTPS address, `ENGINE_SERVICE_TOKEN` to the engine's token, and the web names in the table
above. All names: `infra/web-vercel/production.env.example`.

```sh
cd web && vercel link            # project insurance-simplified-demo, root web/
vercel env ls production         # names only
vercel deploy --prod
```

**Undo:** Vercel dashboard > Deployments > the previous one > Promote (it needs its old `ENGINE_URL`).

## 6. Check the live site (10 minutes)

1. `/api/health` and `/api/ready` answer 200.
2. Follow [`demo-script.md`](../v2/demo-script.md) on a laptop and on a phone.
3. Upload one public SBC with AI checks on: values are confirmed, and the cost shows in both consoles.
4. Close the session: no error (this proves migration 0011).
5. Run the `expire-sessions` GitHub workflow by hand: HTTP 200.
6. The accuracy page shows the README's numbers (69.8%).

If 1, 3 or 4 fails: undo step 5, then step 2. When all pass, switch Starkwolf off and tag `v2.0.0` (5.7).
