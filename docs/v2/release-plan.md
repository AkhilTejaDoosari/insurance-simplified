# Merge and deploy plan: V2.0, reduced scope (prepared 2026-12-21, NOT run)

Nothing here has been run. Each step needs the owner's yes. Names only, never values.

**What is live now:** web https://insurance-simplified-demo.vercel.app (Vercel Hobby, the old home
page); engine https://starkwolf-insurance.duckdns.org (Starkwolf, light mode, **no AI keys**);
Supabase project `insurance-simplified-demo`, recorded as migrated to 0010; sample = two student
plans. No Vercel deployment is triggered by a push: GitHub lists none, so the web goes up by hand.

## Decide first

**AI for visitor uploads: on or off?** The live engine has no AI keys, so a visitor's own upload
confirms almost nothing, while the accuracy page says about 70%. Either:
- **A. On (recommended):** the measured setup, about $0.08 per SBC, with a daily cap; or
- **B. Off:** then the accuracy page must say that uploads on this site run without AI checks.
  One extra sentence, before the deploy.

## 1. Merge (about 10 minutes, reversible)

`lane/tap-merge` contains this whole batch. `main` is its direct ancestor, so the
merge is a fast-forward: no conflicts are possible.

```sh
cd /Users/akhiltejadoosari/Repositories/insurance-simplified
git fetch origin && git status --short                    # expect: clean
git tag checkpoint/pre-v2.0 main                          # the way back (51622c4)
git merge --ff-only lane/tap-merge
bash scripts/check-private-data.sh
git push origin main checkpoint/pre-v2.0
```

Wait until CI is green on GitHub. Then, if wanted: version 2.0.0 and tag `v2.0.0`.
**Undo:** `git revert` the range and push. Never force-push `main`.

## 2. Database (before the web: the new web code expects it)

Migration `0011_value_reports` adds one table, for "Report a wrong value". Closing a session, and
the hourly 24-hour deletion, also touch that table, so **the deletion fails if it is missing.**

```sh
psql "$SUPABASE_DB_URL" -c "SELECT version FROM schema_migrations ORDER BY 1;"
psql -v ON_ERROR_STOP=1 "$SUPABASE_DB_URL" -f db/migrations/0011_value_reports.sql   # only if 0011 is not listed
```

**Undo:** `0011_value_reports.down.sql`, only after the web is rolled back.

## 3. Engine on Starkwolf

```sh
cd ~/insurance-simplified && git fetch origin && git checkout --detach <sha>
cat infra/engine-vps/.deployed-image                      # write down the current image
cd infra/engine-vps && ./deploy.sh <sha>
curl -s https://starkwolf-insurance.duckdns.org/health    # expect {"ok":true}
```

For option A, first fill these names in `.env` (chmod 600) from `providers/direct.env.example`:
`ENGINE_ANTHROPIC_API_KEY`, `_MODEL` (claude-haiku-5-5), `_EFFORT` (low);
`ENGINE_GEMINI_PAID_API_KEY`, `_MODEL` (gemini-3.8-flash), `_THINKING` (low); the four
`ENGINE_PRICE_*` for those two; `ENGINE_CLOUD_PROVIDERS` and `ENGINE_CLOUD_RETENTION_REVIEWED`
(both `anthropic,gemini_paid`, after reading each account's retention terms);
`ENGINE_CLOUD_CUSTOMER_DOCUMENTS=approved`; `ENGINE_DOCUMENT_COST_CAP_USD=0.20`;
`ENGINE_SPEND_CAP_USD`.
- The engine's cap is a **total, not per day**: when it is used up, AI stops until the ledger is
  reset. $5 is about 60 SBCs.
- Set the same limit in both provider consoles.
- Add Anthropic (direct) and paid Gemini to `docs/privacy-notice-draft.md` before turning it on.

**Undo:** `deploy.sh` returns to the previous image by itself if the new one is unhealthy. By
hand: `./deploy.sh <previous sha>`. To stop AI only: empty `ENGINE_SPEND_CAP_USD` and redeploy.

## 4. Sample (after the engine, before the web)

This replaces the two student plans with the two State Health Plan SBCs. Run it from the merged
`main`, with the hosted project's `SUPABASE_URL`, `SUPABASE_SECRET_KEY` and
`SUPABASE_STORAGE_BUCKET` typed into the shell:

```sh
cd web && ./node_modules/.bin/tsx scripts/seed-demo/seed.ts \
  --pdf-dir ../.local/corpus --extraction-dir ../.local/eval-out/b5/C/C-r1-sbc/extractions \
  --doc 85c5ad0d="State Health Plan - Savings Plan.pdf" \
  --doc b2ee39c5="State Health Plan - Standard Plan.pdf"
```

This saved reading (same engine code) has both deductibles and both in-network ER prices; each final
run missed one of them. Expect `documents=2 pages=12`. This overwrites the hosted sample. **Undo:** seed the old pair again
from its saved extractions.

## 5. Web on Vercel

The Vercel CLI is not installed on this Mac (`npm i -g vercel`, then `vercel login`).

```sh
cd web && vercel link            # project insurance-simplified-demo, root web/
vercel env ls production         # names only
vercel deploy --prod
```

Check two names. `ENGINE_JOBS` should be `1`: with AI on, an SBC takes two to three minutes, which
is too close to Vercel's time limit for a page to wait on. For option A, `OPS_DAILY_SPEND_CAP_USD`
(for example 2) and `OPS_COST_ENGINE_DOCUMENT_USD` (0.20) must be set.
**Undo:** Vercel dashboard > Deployments > the previous one > Promote.

## 6. Check the live site (10 minutes)

1. `/api/health` and `/api/ready` answer 200.
2. Follow [`demo-script.md`](demo-script.md) on a laptop and on a phone.
3. Upload one public SBC. Option A: values are confirmed and the cost shows in both consoles.
   Option B: the "read without AI checks" line shows.
4. Close the session. Expect no error (this proves migration 0011).
5. Run the `expire-sessions` GitHub workflow by hand. Expect HTTP 200.
6. The accuracy page shows the numbers in the README.

If 1, 3 or 4 fails: undo step 5, then step 3.
