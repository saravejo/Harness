---
type: question
title: Why are wiki notes never deleted?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - persistence
  - history
  - memory
---

# Why are wiki notes never deleted?

The wiki replaces Claude Code's auto memory, which this harness turns off. Memory that expires or gets pruned loses what was learned and when, so here nothing expires:

- A wrong or outdated note is **superseded**, not deleted: `status: superseded` and `superseded_by: "[[New note]]"`.
- A PreToolUse hook blocks `rm`, `mv`, `Remove-Item` and similar commands on `2 - Wiki` and `3 - Resources/raw`, and blocks `git clean -x`.
- After every Claude turn the Stop hook snapshots the whole wiki into the private git ref `refs/wiki/history`, which `git push` never sends. List a note's versions with `node .claude/harness/cli.js wiki history <note>`.
- [[log]] keeps the operation history, newest first.
