# Agent instructions

## Spool

Spool workspace: d3-workspace

Work for this repo is tracked in Spool team **Chitrapothi (CPT)**. Before starting, read the "Chitrapothi handbook" doc in the Platform project, then the "Roadmap: agent-ready release" and "Decision log" docs next to it. Pick tickets in roadmap order, record decisions as comments on the ticket they affect, and leave a progress comment (what is done, branch, next step) if you stop partway.

## Adding a style field

A layer style field touches six places. Change all of them in one PR: src/model.ts, src/layers.tsx, src/panels.tsx, server/html.ts (+ server/html.test.ts), server/operations.ts and its field note in server/guide.ts (the typecheck fails without one; get_design_guide generates the type and default from the model), and checks/studio.spec.ts.

## Merging and machines (standing rules from Dhruv, 14 Dec 2026)

- Agents merge their own PRs without asking, once they are verified. Before merging: `git fetch origin && git merge origin/main`, then run `npm run test:changed` (only the checks your changes can affect), and push. CI runs the full `npm test` on every push, and it must be green. Then run `gh pr merge <n> --merge --match-head-commit <sha>`. If main moved in the meantime, repeat. Never force-push to main, and never delete a branch another open PR is based on.
- Run every Capy thread and subagent on Dhruv's MacBook Pro, never on cloud machines.
