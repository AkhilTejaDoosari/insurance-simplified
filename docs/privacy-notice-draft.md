# DRAFT — owner review required, not published

Privacy notice for the live site (feature 002). Brought up to date on 2026-12-23 from the code and the
providers' published pages, for the owner to approve. Nothing here is published or in force. It
describes the site **as it will be after the AWS launch**; the old version online today works differently.
Statements marked **to confirm** need the owner. Provider pages were read on 2026-12-23 unless a date says
otherwise; links are at the end.

This notice gives information about what the site does with your data. It is not
legal advice, and the site gives no insurance, legal or financial advice.

## What the site is

A free site that reads health-insurance plan documents (PDFs) you upload and shows
what each document states, with the page it states it on. There are no accounts and no
sign-up. We do not sell data, show advertising or build profiles.

## What we collect, and why

| What | Why | How long |
| --- | --- | --- |
| The PDF files you upload, the text of their pages and the facts read from them | To read the documents and show you the results | Deleted 24 hours after upload, or sooner when you close the session |
| A session cookie (`sid_cap`, HttpOnly, Secure) holding a random key | So only your browser can see your session | 24 hours |
| Your answers to the optional context questions (age, residency, visa or status, location, coverage dates) | To show which parts of a document apply to you | Deleted with the session |
| Your IP address and session key, each turned into a one-way hash before they are stored | To limit requests per address and per session (abuse protection) | Counters expire after their window (minutes) and are deleted within about a day |
| Daily and monthly counts of paid model use (no personal data) | To stop paid calls at the daily and monthly budget | Until shortly after the day or month ends |
| If you press "Report a wrong value": which value, and what the screen showed. No text | So we can find and fix mistakes | Deleted with the session |
| Technical logs (status codes, timings, counts) | To run and fix the service | Vercel keeps runtime logs 1 hour on the Hobby plan; the reading service keeps its logs 14 days at Amazon. Logs never hold document text, questions, file names or keys |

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
- **Stored files.** PDFs are in a private, encrypted store at Amazon (S3) that keeps no old versions, so a deleted
  file is gone. A second rule at Amazon deletes any file left after a day; it can run up to a day late.
- **Model providers.** Text sent to a model provider (below) is kept by that provider
  under its own terms, and our deletion cannot reach it: Anthropic up to 30 days, Google
  55 days, longer in the cases listed under "Model training and how long AI providers keep text".

## Who handles your data

| Provider | Role | What it sees |
| --- | --- | --- |
| **Vercel Inc.** (Hobby plan) | Hosts the web app | Everything you send to the web app: PDFs, cookie, IP address, context answers, results |
| **Amazon Web Services** (AWS), in Ohio, USA | Stores the PDFs, and runs the reading service on a server of ours | The PDFs, encrypted, until they are deleted; each PDF while it is read. Nothing of it stays on the server after the read |
| **Supabase Inc.** (free plan) | Database | Page text, results, context answers, hashed rate-limit counters. No PDFs |
| **Anthropic** (Claude) | Reads what our own reader could not settle, and writes one plain-English line from the printed words | Only if you agree to "AI checks" for a document: parts of that document's pages (the unsettled pages, plus one neighbouring page) |
| **Google** (paid Gemini API) | Double-checks the values | Only if you agree to "AI checks": the values, with the printed lines they come from |
| **GitHub** (GitHub Actions) | Runs the scheduled jobs: the hourly deletion, a daily keep-alive read, an hourly spend check, and a daily test upload of a made-up sample document | No user data: the jobs send a secret to start the deletion, read a counter, or upload the made-up sample |

Without your agreement to AI checks, your document is read only by our own reader on
our server at Amazon, and no model provider sees it.

**Free AI services never see your documents.** Our own testing uses Google's
Gemini API free tier and Groq's free tier on public sample documents only. The code
refuses to send an uploaded document to them; no setting can turn that off. (Google's
unpaid Gemini terms allow using inputs to improve products, with human review — that is
why.)

## Model training and how long AI providers keep text

As far as each provider's published terms say:

- **Anthropic:** its Commercial Terms say it may not train models on customer content from its
  services. It deletes inputs and outputs within 30 days. If its safety systems flag content, it may keep
  that content for up to 2 years and its safety scores for up to 7 years.
- **Google (paid Gemini API):** its terms say it does not use prompts or responses of the paid service to
  improve its products. To detect abuse it keeps prompts, context and answers for 55 days, and authorized
  Google employees may review flagged content. We have turned off the extra request log in our own Google project.
- **Both** may keep data longer if the law requires it.
- **Amazon Web Services:** says it does not access or use customer content without the customer's
  agreement, and does not move it out of the chosen Region.
- **Supabase:** its terms say it will not use customer data to train AI models without
  written consent.
- **Vercel:** on the Hobby plan, Vercel's terms let it use "Your Content" to train AI
  models unless the account owner opts out. **To confirm:** the owner has opted out in
  the Vercel account settings before launch.

## Your choices

- Do not agree to AI checks: no AI provider sees your document.
- Close the session at any time: everything is deleted at once.
- Do nothing: everything is deleted after 24 hours.

There is no account to delete and no other data about you to request. Questions:
**contact address to confirm** (the owner adds one before publishing).

## Changes

This draft changes with the site. The published version will carry its date.

## Sources (read 2026-12-23; the Supabase backup, deletion and terms pages and Groq 2026-11-30)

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
- Gemini API terms (paid and unpaid services): https://ai.google.dev/gemini-api/terms
- Gemini API abuse monitoring (55 days, human review): https://aistudio.google.com/docs/usage-policies
- AWS data privacy: https://aws.amazon.com/compliance/data-privacy-faq/
- Groq services agreement: https://console.groq.com/docs/legal/services-agreement
