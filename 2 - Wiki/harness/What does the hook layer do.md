---
type: question
title: What does the hook layer do?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - MTP
  - Model Tool Protocol
  - hooks
---

# What does the hook layer do?

The hooks are the Model Tool Protocol (MTP) layer: deterministic code that runs on Claude Code events, so answers come from tools instead of re-reasoning, and the context stays short.

| Event | The hook |
|---|---|
| SessionStart | Creates missing core pages, starts the dashboard, injects status and [[hot]] |
| UserPromptSubmit | Searches the wiki and injects up to five matching notes |
| PreToolUse | Blocks wiki deletes, raw edits and `git clean -x`; stops pushes and PRs from the vault itself; enforces the PI agents' git rules |
| PermissionRequest | Lets you allow or deny from the dashboard |
| PostToolUse | Flags code with more than about 2% comment lines |
| SubagentStop | Rejects builder and verifier reports that lack their required lines |
| Stop | Copies transcripts and snapshots the wiki |
| Every event | Appended to the session record |

Path checks compare real locations: they follow links (like `/tmp` → `/private/tmp` on macOS) and ignore letter case when the vault's disk does (usually on macOS and Windows), so a link or a differently cased path cannot slip past a guard.

Code: `.claude/harness/hook.js`. Wiring: `.claude/settings.json`. Edit mode (`/harness-edit`) suspends these rules while you adapt the harness; recording continues.

Related: [[How are sessions recorded]]
