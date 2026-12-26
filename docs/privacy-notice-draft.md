# Privacy notice: sources and open points

The text itself is the page `/privacy` (`web/app/privacy/page.tsx`). This file says where its statements come from.
The page describes the site **as it will be after the AWS launch**; the old version online today works differently.

## Open: only the owner can settle these

Put the answers in `web/app/privacy/notice.ts`. Until all three are there, the page says that it is a draft and names what is missing.

| Point | Why |
| --- | --- |
| Contact address | It will be public |
| Opt out of AI training in the Vercel account settings | Vercel's free plan may otherwise train on what passes through it |
| Approval of the text, with its date | Includes the two lines below |

Two lines need a clear yes, on the page and beside the AI consent box:

- "This site is for adults, 18 and over." Google's terms forbid using the Gemini API in a site directed at, or likely to be used by,
  people under 18.
- "These AI companies may process your document's text outside the United States." Google may store it briefly in any country where it has
  facilities; Anthropic runs its models in any available region unless told otherwise. Anthropic can be limited to the US for 10% more.

## Confirmed by the owner

- Supabase is on the free plan (2026-12-26), which makes no automatic backups. The owner is not sure that the data was never exported by
  hand, so the page says nothing about exports.

## From the code

| Statement | Where |
| --- | --- |
| Deleted after 24 hours: refused at once, then deleted by the hourly job | `web/app/lib/ops/session-lifetime.ts`, `session-deletion.ts` |
| Google gets the text of every page first | `engine/app/recovery/instructions.py` `requests()` |
| Claude gets the unsettled pages and the pages next to them | `engine/app/recovery/pipeline.py` |
| No early deletion by the visitor: `DELETE /api/upload` exists, but no screen offers it | `web/app/api/upload/route.ts` |
| The scrambled IP code: a 2-day counter, cleaned up a day after it ends | `web/app/lib/ops/visitor-limit.ts`, `db/migrations/0009_ops_counters.sql` |
| No AI writes the plain-English lines (D-112), so the consent box no longer says so | `engine/app/api/extract.py` `_plain_lines` |
| Logs kept 14 days at Amazon; Vercel keeps them 1 hour | `infra/terraform/modules/monitoring/main.tf` |

## Sources (read 2026-12-23; Supabase backup, deletion and terms pages 2026-11-30; Gemini terms and Anthropic data residency 2026-12-26)

- Supabase pricing (Free: no automatic backups): https://supabase.com/pricing
- Supabase backups: https://supabase.com/docs/guides/platform/backups
- Supabase Storage deletion: https://supabase.com/docs/guides/storage/management/delete-objects
- Supabase terms §8(b) (no AI training): https://supabase.com/terms
- Vercel terms §3 (Hobby content and AI training), §4 (Hobby non-commercial): https://vercel.com/legal/terms
- Vercel runtime logs (Hobby 1 hour): https://vercel.com/docs/logs/runtime
- Anthropic Commercial Terms (no training): https://www.anthropic.com/legal/commercial-terms
- Anthropic retention: https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
- Anthropic data residency: https://platform.claude.com/docs/en/manage-claude/data-residency
- Gemini API terms (paid services, age, countries): https://ai.google.dev/gemini-api/terms
- Gemini API abuse monitoring (55 days, human review): https://aistudio.google.com/docs/usage-policies
- AWS data privacy: https://aws.amazon.com/compliance/data-privacy-faq/
