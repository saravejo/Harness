---
type: question
title: How does the harness handle concurrent writers?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - concurrency
  - locking
  - stale edits
---

# How does the harness handle concurrent writers?

Parallel builders, hooks from several sessions and dashboard clicks can touch the same files at the same time. Every shared read–modify–write in `.claude/harness/lib.js` runs under a cross-process lock in `.claude/state/locks/`: plan and step updates (`cli.js set`), subagent report counters, wiki snapshots, raw source capture and dashboard start-up. A lock whose owner process died, or that is older than its stale limit, is broken automatically.

Stale edits are refused instead of overwritten:

- `cli.js set <file> key=value --expect status=<what you read>` exits with code 3 when someone else changed the file first. Re-read with `cli.js steps` and decide again.
- `--if-version <v>` checks the whole file against the `version` that `steps --json` reports.
- A file changed by an editor between the read and the write is re-read and the update re-applied, never clobbered.
- Dashboard buttons send the status they showed; if it changed meanwhile, the answer is 409 and nothing is written.

Claude Code's own Edit tool already refuses to edit a file that changed since it was read.

Related: [[How does the build pipeline work]]
