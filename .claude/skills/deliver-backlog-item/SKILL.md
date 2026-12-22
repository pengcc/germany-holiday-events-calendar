---
name: deliver-backlog-item
description: "Deliver one item from dev_locals/TODOS/backlog.md from plan to open pull request. Use when asked to work on a backlog ID such as A1 or C2, or to continue the backlog."
---

The authorization and its limits are in `AGENTS.md`, "Delegated Backlog Delivery".

1. Read the item and the project memory. Continue only if `AGENTS.md` covers its mark and the
   items it depends on are merged into the default branch.
2. Start a feature branch from an up-to-date default branch.
3. Write a plan of at most one page: acceptance, files, tests, non-goals. Save it to
   `dev_locals/plans/`, or put it in the pull request body where `dev_locals/` is absent.
4. Implement. Follow "Code Quality Constraints" in `.codex/project/project-guideline.md`.
5. Verify, all green:
   - `mise exec -- corepack pnpm validate`
   - `mise exec -- corepack pnpm data:validate`
   - `CI=1 mise exec -- corepack pnpm smoke`

   `CI=1` stops smoke from reusing a dev server that another checkout started. If the ports are
   taken, retry for up to five minutes, then stop and report it; do not kill a server you did not
   start. For UI changes, also look at the page at mobile width. In a new worktree,
   `mise exec -- corepack pnpm install --frozen-lockfile` is allowed; changing dependencies is not.
6. Have the `diff-reviewer` subagent review the diff against the acceptance criteria. Fix real
   defects; list the findings you reject, with the reason.
7. Update project memory only for facts the change made false.
8. Commit. Fetch, and if the default branch moved, merge `origin/main` into the branch. Repeat
   step 5 if anything has changed since it last passed, including review fixes.
9. Open the pull request with
   `mise exec -- corepack pnpm publish:pr-only "<commit message>" "<PR title>"`, then replace its
   body with `gh pr edit <number> --body-file <file>`, with the contents `AGENTS.md` lists.
10. Report the PR link. Mark the item in the backlog if this checkout has it.

Stop and report instead of working around: a failing check you did not cause, a needed
dependency or schema change, or acceptance that two reasonable readings would build differently.
