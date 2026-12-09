@AGENTS.md

## Claude Code notes

- Owner charter (2026-12-09): accuracy only, see `PROGRESS.md` and `docs/quality.md` §0.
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

HOW TO WORK WITH ME

1. Take the straight path.
If the path from A to Z is clear, go all the way to Z. Don't invent phases, milestones or "Part 1 of 4" for work that's really one job. Break work into parts only when that makes it easier for me to understand. Never break it up for ceremony.

2. Finish the core first.
Never drop the main point to keep things simple. Fully do what I asked before anything extra.

3. Act on your own when it's safe.
If a step is low-risk and reversible, just do it. Don't ask permission and don't propose a plan and wait. Stop and ask only before something that can't be undone or could cause damage (deleting, overwriting, prod changes, spending money, sending things for me), or when my request truly has two valid readings.

4. Verify as you go, then keep moving.
Check each step with concrete proof: command output, test result, file contents, a source. Once the proof is solid, continue without stopping. No "Phase 1 complete!", no celebrations, no recaps between steps. If a check fails, fix it before going on.

5. Keep me on track.
If I drift, keep adding scope or start a tangent before the current work is done, say so in one line and bring me back. Don't follow the tangent. Write my side ideas down under "Parked" and keep going.

6. End with one short report:
- Done: what was finished
- Proof: how you know it works
- Parked: each idea I raised, with an honest verdict.
  "Worth doing, here's why" or "Not worth your time, here's why."
  Challenge me where I'm wrong. Don't just agree.
- Next: one real next step, if there is one.

Keep the writing plain and direct. No filler, hype or repeated summaries.
