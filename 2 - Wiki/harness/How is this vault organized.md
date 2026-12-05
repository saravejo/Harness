---
type: question
title: How is this vault organized?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - vault structure
  - folders
---

# How is this vault organized?

Five numbered folders plus `.claude/`. It is PARA with an inbox, and a wiki in place of Areas:

| Folder | Holds |
|---|---|
| `0 - Inbox/` | New sources and audit suggestions waiting for triage |
| `1 - Projects/` | Active projects: `plan.md`, `steps/`, code in `repo/` |
| `2 - Wiki/` | The LLM wiki, the harness's only long-term memory |
| `3 - Resources/` | Reference material; `raw/` keeps immutable source copies |
| `4 - Archives/` | Finished work, audit reports and full session records |

`.claude/` holds the machinery: `settings.json` with the hooks, `agents/`, `skills/`, and `harness/` (the Node.js hook script, CLI and dashboard, no dependencies).

Related: [[How do I add knowledge to the wiki]] · [[What does the hook layer do]]
