@AGENTS.md

## Claude Code notes

- V2 is the current plan: `docs/roadmap.md` §0 and `docs/v2/`; begin there.
- Two services: npm commands run in `web/`, uv commands in `engine/`.
- Keep the task list to the current work package's acceptance criteria.
- Real-PDF evaluation needs `REAL_PDFS_DIR` set to the owner's local corpus; if it
  is unset, report those suites as SKIPPED.
- Private local data lives under the git-ignored `.local/` (refused by
  `scripts/check-private-data.sh`): `corpus/` (the private corpus repo, its own remote),
  `corpus-pdfs/`, `fixtures/`, `pdfs/`, `SBCs/`, `nonstandard/`, `real-fixtures/` (`REAL_FIXTURES_DIR`),
  `data/object-store` (local `OBJECT_STORE_DIR`), `local-checks/`, `eval-out/`, `review/`, `worktrees/`
  (every lane worktree; create new ones here), `archive/`. Root `.env.local` `REAL_PDFS_DIR` = `.local/`. Never commit anything from it.
- Recovery refs that must never be deleted or rewritten: `backup/*` branches,
  `refs/wip/*`, tags `recovery-pre-ui-2026-09-21`, `baseline/pre-v2-2026-11-26` and
  `checkpoint/pre-demo-2026-12-02` (the rollback point, `0682ef8`; never move or delete it).
