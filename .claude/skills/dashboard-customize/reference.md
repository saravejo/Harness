# Dashboard configuration reference

File: `.claude/dashboard.config.json` (yours, not tracked by git). Missing file = default layout. Invalid parts are skipped and listed in a banner on the dashboard; the rest keeps working.

```json
{
  "panels": ["tiles", "approvals", "tasks", "sessions", "wiki", "suggestions", "widgets", "feed"],
  "tiles": ["live", "agents", "waiting", "tokens", "tools", "failures", "notes"],
  "widgets": []
}
```

- `panels`: which built-in panels show, in this order. Leave one out to hide it. `widgets` is where your widgets appear.
- `tiles`: which KPI tiles show, in this order: `live` sessions, `agents` running, `waiting` for you, `tokens` today, `tools` calls today, `failures` today, wiki `notes`.
- `widgets`: your own cards. Every widget has `id` (1-40 lowercase letters, digits or dashes, unique), `title` (1-60 characters) and `type`.

## Widget types

| type | fields | shows |
|---|---|---|
| `notes` | at least one of `tag`, `noteType`, `status`, `search`; `limit` 1-50 (8) | wiki notes that match, newest first |
| `records` | `kind`: prompts, tools, failures, agents or permissions; `since` like 30m, 24h, 7d (24h); `groupBy`: tool, agent or session; `limit` 1-50 (8) | counts per group, or the latest events |
| `file` | `path`: a vault-relative `.md` file; `section`: a heading in it (optional) | that note or section, rendered |
| `command` | `command`; `format`: text, lines, table or number (text); `every` 30-86400 seconds (300); `timeout` 1-30 seconds (10) | the command's output, refreshed on its own schedule |

A `command` widget runs from the vault folder only after the user clicks **Allow** in the dashboard's Approvals panel, and again after any change to its command. `table` expects a JSON list of objects (the first six keys become columns); `number` takes the first number in the output.

## Examples

```json
{ "id": "ideas", "title": "Ideas", "type": "notes", "tag": "idea", "limit": 10 }
{ "id": "open-questions", "title": "Open questions", "type": "notes", "noteType": "question", "status": "seed" }
{ "id": "tool-failures", "title": "Tool failures · 7 days", "type": "records", "kind": "failures", "since": "7d", "groupBy": "tool" }
{ "id": "agent-runs", "title": "Agent runs today", "type": "records", "kind": "agents", "since": "24h", "groupBy": "agent" }
{ "id": "roadmap", "title": "Roadmap", "type": "file", "path": "1 - Projects/app/plan.md", "section": "Milestones" }
{ "id": "open-issues", "title": "Open issues", "type": "command", "command": "gh issue list --repo owner/app --json number,title,author --limit 10", "format": "table", "every": 600 }
{ "id": "todo-count", "title": "TODOs in the app", "type": "command", "command": "git -C \"1 - Projects/app/repo\" grep -c TODO", "format": "lines", "every": 3600 }
```
