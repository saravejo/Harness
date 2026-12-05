---
type: question
title: How are sessions recorded?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - records
  - logs
  - transcripts
---

# How are sessions recorded?

Every hook event is appended, with a timestamp, to `4 - Archives/sessions/<session-id>/events.jsonl`: each prompt, each tool call with its full input, each tool output, each reply, subagent starts and stops, permission requests and dashboard decisions. The Stop and SessionEnd hooks also copy Claude Code's transcript and subagent transcripts next to it. Claude Code keeps its own transcripts for 100 years (`cleanupPeriodDays`), so nothing is pruned.

Records stay local; the folder is gitignored because it can contain secrets. Query them with `node .claude/harness/cli.js records --since 24h --kind prompts|messages|tools|failures|agents|permissions`.

Related: [[How does the harness improve itself]]
