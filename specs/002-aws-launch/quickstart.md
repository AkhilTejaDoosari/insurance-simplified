# Quickstart: the live-site checklist

Run after the first launch, after the rebuild test and after every deploy. `infra/ops/live-check.sh` does the lines marked
(auto). Undo steps: [runbook.md](./runbook.md), step by step from the end.

| # | Check | Pass |
|---|---|---|
| 1 | (auto) `/api/health` and `/api/ready` on the site, `/health` on the engine | 200 |
| 2 | (auto) `http://` engine address | redirects to `https://`; valid certificate |
| 3 | (auto) Port scan of the server from outside | only 80 and 443 |
| 4 | (auto) Engine route without its token | refused |
| 5 | (auto) A stored file's address without permission | refused |
| 6 | Sample comparison on a laptop and a phone, following `docs/v2/demo-script.md` | works; proof opens |
| 7 | Upload one public SBC with AI checks | confirmed values; cost visible in both provider consoles |
| 8 | Plan Finder with a made-up person | 2–3 plans, labelled prices, proof opens |
| 9 | Close the session | no error; its files are gone from the bucket |
| 10 | Run the `expire-sessions` workflow by hand | 200 |
| 11 | Accuracy page | shows the README's number |
| 12 | Search the last day's logs for the ZIP code, needs text and file name used in 7 and 8 | nothing |

Local checks that need no account: `terraform fmt -check -recursive`, `terraform validate` in both stacks,
`docker compose config -q`, `shellcheck infra/engine-vps/deploy.sh infra/ops/*.sh`, and the test suites in `AGENTS.md`.
