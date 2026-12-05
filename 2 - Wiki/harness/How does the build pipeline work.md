---
type: question
title: How does the build pipeline work?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - PI agents
  - coordinator
  - builder
  - verifier
---

# How does the build pipeline work?

`/build <project>` runs the PI coding agents on an approved `1 - Projects/<project>/plan.md`:

1. **Coordinator** splits the plan into PR-sized steps (`steps/NN-slug.md`), each with one independently verifiable outcome and acceptance criteria, and runs independent steps in parallel.
2. **Builder** owns one step: its own worktree and branch, minimal-comment code plus focused tests, one PR.
3. **Verifier** tests the exact PR commit, and later the combined milestone, empirically (commands, test suites, Chrome DevTools for UIs) and returns PASS or FAIL with evidence. On FAIL the builder fixes the same branch.

When the evidence shows the pieces work together, the plan moves to `review` and you accept it on the dashboard. Hooks enforce no push to main, no force push, no `--no-verify`, a verifier that never edits, and the report lines of every builder and verifier.

PRs always go to the project's own repository in `1 - Projects/<name>/repo`. A hook stops agents from pushing the vault itself or opening PRs from it, so nothing ever reaches the harness template you cloned.

Related: [[How do I approve actions from the dashboard]]
