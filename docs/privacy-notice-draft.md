# DRAFT — owner review required, not published

Privacy notice for the Insurance Simplified preview (V2-preview). Written by the
operations lane on 2026-11-30 from the code and the providers' published pages, for the
owner to review. Nothing here is published or in force. Statements marked **to confirm**
were not checked against a provider's published terms, or the terms leave them open.
Provider pages were read on 2026-11-30; links are at the end.

This notice gives information about what the preview does with your data. It is not
legal advice, and the preview gives no insurance, legal or financial advice.

## What the preview is

A free preview that reads health-insurance plan documents (PDFs) you upload and shows
what each document states, with the page it states it on. There are no accounts and no
sign-up. We do not sell data, show advertising or build profiles.

## What we collect, and why

| What | Why | How long |
| --- | --- | --- |
| The PDF files you upload, the text of their pages and the facts read from them | To read the documents and show you the results | Deleted 24 hours after upload, or sooner when you close the session |
| A session cookie (`sid_cap`, HttpOnly, Secure) holding a random key | So only your browser can see your session | 24 hours |
| Your answers to the optional context questions (age, residency, visa or status, location, coverage dates) | To show which parts of a document apply to you | Deleted with the session |
| Your IP address and session key, each turned into a one-way hash before they are stored | To limit requests per address and per session (abuse protection) | Counters expire after their window (minutes) and are deleted within about a day |
| Daily counts of paid model use (no personal data) | To stop paid calls at the daily budget | About two days |
| Technical logs (status codes, timings, counts) | To run and fix the service | Vercel keeps runtime logs 1 hour on the Hobby plan; the engine host keeps up to 30 MB of rotated container logs. Logs never hold document text, questions, file names or keys |

We do not ask for your name, email or phone number. Please do not upload documents that
contain them where you can avoid it (for example, a member ID card or a letter addressed
to you); a plan brochure or Summary of Benefits and Coverage is enough.

## The 24-hour deletion

Everything a session holds — the PDFs, their page text, the reading results, your
context answers — is deleted 24 hours after upload. The app refuses to show a session
that is 24 hours old even before the deletion has run; an hourly job then deletes it
(normally within about 25 hours of upload). Closing the session deletes it at once.

What this does **not** cover:

- **Backups.** The database is on Supabase's free plan, which takes **no automatic
  backups** and has no point-in-time recovery (Supabase pricing page). So no backup copy
  of your data is kept by Supabase on this plan. **To confirm** before publishing: that
  the project is still on the free plan, and that nobody made a manual export.
- **Stored files.** Supabase Storage deletes an object permanently, unless the bucket
  has object versioning turned on (Supabase docs). **To confirm:** versioning is off for
  the preview's bucket.
- **Model providers.** Text sent to a model provider (below) is kept by that provider
  under its own terms (for example up to 30 days for abuse monitoring), and our deletion
  cannot reach it.

## Who handles your data

| Provider | Role | What it sees |
| --- | --- | --- |
| **Vercel Inc.** (Hobby plan) | Hosts the web app | Everything you send to the web app: PDFs, cookie, IP address, context answers, results |
| **Supabase Inc.** (free plan) | Database and file storage | PDFs, page text, results, context answers, hashed rate-limit counters |
| **The VPS host** of the owner's server ("Starkwolf") — **provider name to confirm** | Runs the document reader (engine) | Each PDF while it is read; nothing is kept after the read |
| **KodeKey** (KodeKloud), an AI gateway | Passes requests to the model makers below | Only if you agree to "AI checks" for a document: parts of that document's pages (only the pages the local reader could not settle, plus one neighbouring page) |
| **Anthropic** (Claude), reached through KodeKey | Reads unsettled pages, checks facts, writes plain-words lines | Those page extracts, and facts with their printed quotes, through KodeKey |
| **OpenAI** (GPT), reached through KodeKey | Checks facts Claude proposed | Facts and short quotes from those pages, through KodeKey |
| **GitHub** (GitHub Actions) | Runs the scheduled jobs: the hourly deletion, a daily keep-alive read, an hourly spend check, and a daily test upload of a made-up sample document | No user data: the jobs send a secret to start the deletion, read a counter, or upload the made-up sample |

<a id="scanned-pages"></a>**Scanned pages (D-089, proposed 2026-12-08, not in force):** Scanned pages of uploaded
documents may be processed by Google Cloud Document AI to read text. Extracted data is
stored and personalised only on our servers.

Without your agreement to AI checks, your document is read only by the local reader on
the owner's server, and no model provider sees it.

**Free AI services never see your documents.** The preview's own testing uses Google's
Gemini API free tier and Groq's free tier on public sample documents only. The code
refuses to send an uploaded document to them; no setting can turn that off. (Google's
unpaid Gemini terms allow using inputs to improve products, with human review — that is
why.)

## Model training

As far as each provider's published terms say:

- **Anthropic:** its Commercial Terms say Anthropic may not train models on customer
  content from its services; inputs and outputs are deleted within 30 days, unless
  flagged under its usage policy (kept up to 2 years). **To confirm:** these terms apply
  to requests that reach Anthropic through KodeKey.
- **OpenAI:** data sent to the API is not used to train its models unless the customer
  opts in; abuse-monitoring logs are kept up to 30 days. **To confirm:** the same applies
  through KodeKey.
- **KodeKey (KodeKloud):** its privacy policy says it does not use AI interaction content
  to train its own models and asks providers "where possible" not to train on it; prompt
  and response content is not kept in its gateway logs (request metadata 90 days). Its
  site describes KodeKey as "built for learning and short experiments, not
  production-grade", and its terms limit use to internal, non-commercial and educational
  purposes. **To confirm with KodeKloud:** that this preview's use is allowed, and the
  retention of prompts.
- **Supabase:** its terms say it will not use customer data to train AI models without
  written consent.
- **Vercel:** on the Hobby plan, Vercel's terms let it use "Your Content" to train AI
  models unless the account owner opts out. **To confirm:** the owner has opted out in
  the Vercel account settings before launch.
- **The VPS host:** **to confirm** (its terms on access to customer data).

## Your choices

- Do not agree to AI checks: only the local reader sees your document.
- Close the session at any time: everything is deleted at once.
- Do nothing: everything is deleted after 24 hours.

There is no account to delete and no other data about you to request. Questions:
**contact address to confirm** (the owner adds one before publishing).

## Changes

This draft changes with the preview. The published version will carry its date.

## Sources (read 2026-11-30)

- Supabase pricing (Free: no automatic backups, no PITR; pausing after 1 week):
  https://supabase.com/pricing
- Supabase backups (Storage objects not in database backups):
  https://supabase.com/docs/guides/platform/backups
- Supabase Storage deletion (permanent unless versioning):
  https://supabase.com/docs/guides/storage/management/delete-objects
- Supabase terms §8(b) (no AI training): https://supabase.com/terms
- Vercel terms §3 (Hobby content and AI training), §4 (Hobby non-commercial):
  https://vercel.com/legal/terms
- Vercel runtime logs (Hobby 1 hour): https://vercel.com/docs/logs/runtime
- Anthropic Commercial Terms: https://www.anthropic.com/legal/commercial-terms
- Anthropic retention:
  https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data
- OpenAI API data: https://developers.openai.com/api/docs/guides/your-data
- KodeKey: https://kodekloud.com/playgrounds/kodekey ; KodeKloud privacy policy
  https://kodekloud.com/privacy/ ; terms https://kodekloud.com/terms-of-service/
- Gemini API terms (unpaid services): https://aistudio.google.com/docs/terms
- Groq services agreement: https://console.groq.com/docs/legal/services-agreement
