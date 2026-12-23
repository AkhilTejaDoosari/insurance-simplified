# Quickstart: the live-site checklist

Run after the first launch, after the rebuild test and after every deploy. `infra/ops/live-check.sh` does the lines marked
(auto): `SITE_URL=https://... ENGINE_URL=https://... S3_BUCKET=... bash infra/ops/live-check.sh` (needs `nmap`). Undo steps: [runbook.md](./runbook.md), step by step from the end.

| # | Check | Pass |
|---|---|---|
| 0 | (auto) Wake the engine | ready in under 3 minutes |
| 1 | (auto) `/api/health` and `/api/ready` on the site, `/health` on the engine | 200 |
| 2 | (auto) `http://` engine address | redirects to `https://`; valid certificate |
| 3 | (auto) Port scan of the server from outside | only 80 and 443 |
| 4 | (auto) Engine route without its token | refused |
| 5 | (auto) A stored file's address without permission | refused |
| 6 | Sample comparison on a laptop and a phone, following `docs/v2/demo-script.md` | works; proof opens |
| 7 | Upload one public SBC with AI checks | confirmed values; cost visible in both provider consoles |
| 8 | (moved to 001 with the Plan Finder) | – |
| 9 | Close the session | no error; its files are gone from the bucket |
| 10 | Run the `expire-sessions` workflow by hand | 200 |
| 11 | Accuracy page | shows the README's number |
| 12 | Search the last day's logs for the file name and a sentence of the PDF used in 7 | nothing |
| 13 | Leave the site alone for 25 minutes, then look in AWS | server stopped; `/api/ready` still 200 |
| 14 | Open the home page, then start an upload | the page alone wakes nothing; the upload does, and shows the starting line |

One computer can start the server at most 8 times a day (the site 40). After a refused start, wait 5 minutes before the next try.

Local checks that need no account: `terraform fmt -check -recursive`, `terraform validate` in both stacks,
`docker compose config -q`, `shellcheck infra/engine-vps/deploy.sh infra/ops/*.sh`, and the test suites in `AGENTS.md`.
