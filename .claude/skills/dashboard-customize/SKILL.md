---
name: dashboard-customize
description: Customize what the harness dashboard shows - reorder or hide panels and KPI tiles, and add widgets (wiki notes by tag, session-record stats, a section of a vault note, or a command's output). Use for "add X to my dashboard", "hide the wiki panel", "show my open issues on the dashboard", "customize the dashboard".
---

# Customize the dashboard

Current layout (deterministic):
!`node "${CLAUDE_SKILL_DIR}/../../harness/cli.js" dashboard config`

1. Change only `.claude/dashboard.config.json`. Create it first with `node .claude/harness/cli.js dashboard init` if it does not exist. Never edit `dashboard.html` or `dashboard.js`: that is adapting the harness, which needs the user's edit mode, and a hook blocks it.
2. Use only the panels, tiles and widget types in [reference.md](reference.md). Keep widget ids short and stable.
3. Validate with `node .claude/harness/cli.js dashboard check` and fix every ✕ until it passes.
4. The open dashboard reloads by itself within a second. A `command` widget runs only after the user clicks Allow in the dashboard's Approvals panel, and again after any change to its command: say so.
5. Report what changed in one or two lines.
