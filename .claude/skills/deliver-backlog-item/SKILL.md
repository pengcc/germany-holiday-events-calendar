---
name: deliver-backlog-item
description: "Deliver one item from dev_locals/TODOS/backlog.md from plan to open pull request, or coordinate several items. Use when asked to work on a backlog ID such as A1 or C2, or to continue the backlog."
---

The authorization and its limits are in `AGENTS.md`, "Delegated Backlog Delivery".

1. Read the item and the project memory. Continue only if `AGENTS.md` covers its mark and the
   items it depends on are merged into the default branch.
2. Start a feature branch from an up-to-date default branch.
3. Write a plan of at most one page: acceptance, files, tests, non-goals. Save it to
   `dev_locals/plans/`, or put it in the pull request body where `dev_locals/` is absent.
4. Have the `plan-reviewer` subagent review the plan; give it the item text, any recorded decision
   and the plan. Correct the plan before changing code, and list the findings you reject, with the
   reason. One round. Do not wait for the user unless a stop condition applies.
5. Implement. Follow "Code Quality Constraints" in `.codex/project/project-guideline.md`.
6. Verify, all green:
   - `mise exec -- corepack pnpm validate`
   - `mise exec -- corepack pnpm data:validate`
   - `CI=1 mise exec -- corepack pnpm smoke`

   `CI=1` stops smoke from reusing a dev server that another checkout started. If the ports are
   taken, retry for up to five minutes, then stop and report it; do not kill a server you did not
   start. For UI changes, also look at the page at mobile width. In a new worktree,
   `mise exec -- corepack pnpm install --frozen-lockfile` is allowed; changing dependencies is not.
7. Have the `diff-reviewer` subagent review the diff against the acceptance criteria. Fix real
   defects; list the findings you reject, with the reason.
8. Update project memory only for facts the change made false.
9. Commit. Fetch, and if the default branch moved, merge `origin/main` into the branch. Repeat
   step 6 if anything has changed since it last passed, including review fixes.
10. Open the pull request with
   `mise exec -- corepack pnpm publish:pr-only "<commit message>" "<PR title>"`, then replace its
   body with `gh pr edit <number> --body-file <file>`, with the contents `AGENTS.md` lists.
11. Report the PR link. Mark the item in the backlog if this checkout has it.

Stop and report instead of working around: a failing check you did not cause, a needed
dependency or schema change, acceptance that two reasonable readings would build differently, or
anything `AGENTS.md` leaves with the user.

## Coordinating several items

This section is for a session asked to run several items or to continue the backlog. A session
given a single item follows the steps above and ignores it. The coordinating session does not
implement items itself.

- Start one session per item, each in its own worktree, one item at a time.
- Take items in the order of the backlog's overview table, skipping paused ones and those whose
  dependencies are not merged.
- For a `需决定` item without a recorded decision, ask the user and record the answer in the
  backlog. While waiting, take the next eligible item.
- A worktree has no `dev_locals/`, so quote in the brief the item's text, its mark, any recorded
  decision and its dependencies, and tell the session to follow this skill.
- Choose the model as the backlog's model table says. Without the table: Opus for data pipeline,
  date logic and data review items, Sonnet otherwise. A session cannot start one on a higher model
  than its own.
- When the user says a pull request is merged, confirm it, update the backlog status, then start
  the next item.
