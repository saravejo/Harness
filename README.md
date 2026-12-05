# Harness

A KISS harness for [Claude Code](https://code.claude.com) that is also an Obsidian vault. Open Claude Code (and, if you like, Obsidian) in this folder and you get:

- **LLM wiki as memory.** Claude Code's auto memory is off. Knowledge lives in `2 - Wiki/` as atomic notes (one question per note), never deleted, every version snapshotted. Adapted from [claude-obsidian](https://github.com/AgriciDaniel/claude-obsidian).
- **MTP hook layer.** Deterministic hooks inject context, enforce rules and record every prompt, tool call, tool output and reply.
- **PI coding agents.** Coordinator, builders, verifier: one verifiable outcome per PR, empirical tests, Chrome DevTools.
- **Real-time dashboard.** Tasks, time, tokens, approvals, wiki health and suggested next activities.
- **Self-improvement.** Five audit agents turn session records into suggestions you approve.

## Requirements

- Claude Code 2.1 or later (CLI or desktop app)
- Node.js 20+ for the hooks, CLI and dashboard (no npm packages), Git, and the GitHub CLI (`gh`) for PRs
- Chrome, for the `chrome-devtools` MCP server (fetched by `npx` on first use)
- Obsidian, optional, to browse the vault

## Start

```powershell
git clone https://github.com/saravejo/Harness.git
cd Harness
claude
```

Trust the folder when asked, then run `/setup`. It checks that Claude Code can run Node 20+ and that the hooks fire, plus git, GitHub CLI sign-in, Chrome, npx, the dashboard and the tests, and gives the exact fix for anything missing. On macOS this catches the most common problem: an app opened from the Dock often can't see Homebrew or nvm, so every hook fails. Approve the `chrome-devtools` MCP server when you want browser testing. The first session creates the core wiki pages and starts the dashboard at http://127.0.0.1:4317. The same `.mcp.json` works on macOS, Linux and Windows: it starts the server through `.claude/harness/mcp.js`, which runs `npx` the right way for each system.

Your clone is your own vault. Agents never push it or open PRs from it (a hook enforces this); project code gets its own repository in `1 - Projects/<name>/repo`. Update the harness later with `git pull`: your notes, projects and records are not tracked, so updates never touch them.

## Folders

| Folder | Holds |
|---|---|
| `.claude/` | `settings.json` (hooks), `agents/`, `skills/`, `harness/` (hook script, CLI, dashboard, tests) |
| `0 - Inbox/` | New sources and audit suggestions waiting for triage |
| `1 - Projects/` | Active projects: `plan.md`, `steps/`, code in `repo/` |
| `2 - Wiki/` | The LLM wiki, the only long-term memory |
| `3 - Resources/` | Reference material; `raw/` keeps immutable source copies |
| `4 - Archives/` | Finished work, audit reports, full session records |

## Daily use

| You want to | Do |
|---|---|
| Add a source | Drop it in `0 - Inbox/`, run `/wiki-ingest` |
| Keep something from the chat | `/save` |
| Ask what the wiki knows | Just ask, or `/wiki-query` |
| Check wiki health | `/wiki-lint` |
| Build software | Write `1 - Projects/<name>/plan.md`, approve it on the dashboard, run `/build <name>` |
| Watch and approve | `/dashboard` |
| Change what the dashboard shows | `/dashboard-customize` |
| Improve the harness | `/audit` |
| Check this machine (after cloning, or when something seems off) | `/setup` |

## How it works

Each topic is one short note in the wiki:

- [How is this vault organized?](<2 - Wiki/harness/How is this vault organized.md>)
- [How do I add knowledge to the wiki?](<2 - Wiki/harness/How do I add knowledge to the wiki.md>)
- [Why are wiki notes never deleted?](<2 - Wiki/harness/Why are wiki notes never deleted.md>)
- [What does the hook layer do?](<2 - Wiki/harness/What does the hook layer do.md>)
- [How are sessions recorded?](<2 - Wiki/harness/How are sessions recorded.md>)
- [How does the build pipeline work?](<2 - Wiki/harness/How does the build pipeline work.md>)
- [How do I approve actions from the dashboard?](<2 - Wiki/harness/How do I approve actions from the dashboard.md>)
- [How does the harness improve itself?](<2 - Wiki/harness/How does the harness improve itself.md>)
- [How does the harness handle concurrent writers?](<2 - Wiki/harness/How does the harness handle concurrent writers.md>)
- [How do I check that the harness works on this machine?](<2 - Wiki/harness/How do I check that the harness works on this machine.md>)

## Deterministic CLI

```powershell
node .claude/harness/cli.js
```

`wiki search|lint|snapshot|history`, `inbox`, `source add`, `steps`, `set`, `records`, `suggest`, `dashboard`, `doctor`. Agents and skills call it so answers come from code, not guesses.

## Settings

- `autoMemoryEnabled: false`: the wiki is the memory.
- `cleanupPeriodDays: 36500`: Claude Code keeps its transcripts for 100 years.
- Environment variables: `HARNESS_DASHBOARD=off` (no auto-start), `HARNESS_PORT` (default 4317), `HARNESS_APPROVAL_WAIT` (seconds a permission request waits on an open dashboard, default 45, `0` turns it off), `HARNESS_ATOMIC_WORDS` (note size that lint flags, default 400).
- Maintaining the harness template itself: run `git config harness.allowPush true` in your clone so agents may push it and open PRs. Nobody else needs this.

## Customizing the dashboard

Choose what the dashboard shows without touching its code: ask Claude (`/dashboard-customize`, for example "show my open GitHub issues") or edit `.claude/dashboard.config.json` yourself (`node .claude/harness/cli.js dashboard init` creates it).

- `panels` and `tiles` pick and order the built-in panels and KPI tiles.
- `widgets` add your own cards: wiki `notes` by tag, `records` stats from your sessions, a `file` section of any note, or a `command`'s output.
- `node .claude/harness/cli.js dashboard check` validates the file and test-runs every widget. The open dashboard reloads within a second; anything invalid is skipped and listed in a banner, and a failing widget shows its error in its own card.
- A `command` widget runs only after you click **Allow** in the Approvals panel, and again after its command changes.

Every option is in the [reference](.claude/skills/dashboard-customize/reference.md).

## Adapting the harness

To change the harness itself (hooks, agents, skills, folders, docs), turn on **edit mode**. It suspends the harness rules (guards, comment policy, report contracts, wiki injection and the push guard) so nothing gets in your way. Recording and wiki snapshots keep running.

- In Claude Code: `/harness-edit on`, then `/harness-edit off` when you are done (`/harness-edit` alone toggles).
- In a terminal: `node .claude/harness/cli.js edit on|off|status`.

Only you can switch it: agents are blocked from turning it on. While it is on, each session starts with a reminder and the dashboard shows an "Edit mode" badge.

## Tests

```powershell
node --test .claude/harness/test/
```

## License and credits

MIT, see [LICENSE](LICENSE). The wiki layer is adapted from [claude-obsidian](https://github.com/AgriciDaniel/claude-obsidian) (MIT); see [NOTICE.md](NOTICE.md).
