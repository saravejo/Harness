---
type: question
title: How do I customize the dashboard?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - dashboard widgets
  - dashboard config
---

# How do I customize the dashboard?

Ask Claude with `/dashboard-customize` ("show my open issues", "hide the wiki panel"), or edit `.claude/dashboard.config.json` yourself (`node .claude/harness/cli.js dashboard init` creates it). It controls three things:

- `panels`: which built-in panels show, in what order.
- `tiles`: which KPI tiles show.
- `widgets`: your own cards. `notes` lists wiki notes by tag, type, status or search; `records` shows stats from your sessions; `file` shows a note or one of its sections; `command` shows a command's output as text, lines, a table or a number.

`node .claude/harness/cli.js dashboard check` validates the file and test-runs every widget. The open dashboard reloads within a second. Invalid parts are skipped and listed in a banner, and a failing widget shows its error in its own card, so the dashboard keeps working.

A `command` widget runs only after you click Allow in the Approvals panel, and again after its command changes. Agents can edit the config but not the dashboard code or the approvals; changing the code is adapting the harness, see [[How do I adapt the harness to my needs]].
