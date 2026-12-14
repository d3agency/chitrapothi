# Agent instructions

## Spool

Spool workspace: d3-workspace

Work for this repo is tracked in Spool team **Chitrapothi (CPT)**. Before starting, read the "Chitrapothi handbook" doc in the Platform project, then the "Roadmap: agent-ready release" and "Decision log" docs next to it. Pick tickets in roadmap order, record decisions as comments on the ticket they affect, and leave a progress comment (what is done, branch, next step) if you stop partway.

## Adding a style field

A layer style field touches six places. Change all of them in one PR: src/model.ts, src/layers.tsx, src/panels.tsx, server/html.ts (+ server/html.test.ts), server/operations.ts and its field note in server/guide.ts (the typecheck fails without one; get_design_guide generates the type and default from the model), and checks/studio.spec.ts.

## Changing the document format

A new optional field needs no format change. To change the shape of an existing field (for example text to runs, or one radius to four corners), change the format in one PR:

1. Append a migration to `migrations` in src/model.ts and raise `formatVersion` by one. A migration is a pure function from the document at the previous version to the next one: return new objects and never mutate the input. `migrate` stamps the new version.
2. Change the schema and the `Design` type to the new shape, then fix what `npm run build` reports.
3. Add a test to server/format.test.ts that migrates each fixture in server/fixtures/format-v1/ and checks the new shape. Never edit those fixtures: they are real v1 files. The existing fixture tests in format.test.ts, api.test.ts and checks/connector.spec.ts then run your migration through parseDesign, the API and MCP.

Files from an older format migrate when they are opened and are stored in the new format on their next save. File history and backups keep the original. A build opens files from a newer format read-only and never writes them.

## Merging and machines (standing rules from Dhruv, 14 Dec 2026)

- Agents merge their own PRs without asking, once they are verified. Before merging: `git fetch origin && git merge origin/main`, then run `npm run test:changed` (only the checks your changes can affect), and push. CI runs the full `npm test` on every push, and it must be green. Then run `gh pr merge <n> --merge --match-head-commit <sha>`. If main moved in the meantime, repeat. Never force-push to main, and never delete a branch another open PR is based on.
- Run every Capy thread and subagent on Dhruv's MacBook Pro, never on cloud machines.
