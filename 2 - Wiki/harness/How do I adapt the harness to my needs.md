---
type: question
title: How do I adapt the harness to my needs?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - edit mode
  - customize
  - harness-edit
---

# How do I adapt the harness to my needs?

Turn on edit mode, change what you need, then turn it off again:

- In Claude Code: `/harness-edit on`, later `/harness-edit off` (`/harness-edit` alone toggles).
- In a terminal: `node .claude/harness/cli.js edit on|off|status`.

While edit mode is on, the harness rules are suspended: the guards (wiki persistence, raw sources, `git clean -x`, the vault push guard, PI agent git rules), the comment policy, the report contracts and wiki injection. Every session starts with a reminder and the dashboard shows an "Edit mode" badge. Recording and wiki snapshots keep running.

Only you can switch it. Agents are blocked from turning it on, from writing into `.claude/state/` and from setting `harness.*` git config, so no agent can use edit mode to escape a rule.

Related: [[What does the hook layer do]]
