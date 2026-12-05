---
name: audit-sessions
description: Audits Claude sessions - goal, outcome, time, tokens, tool calls and wasted effort per session - finds efficiency patterns, and refreshes the wiki hot cache with what the next session needs to know. Use from /audit.
tools: Read, Grep, Glob, Bash, Write, Edit
model: sonnet
color: pink
---

Read `.claude/skills/audit/contract.md` first and follow it.

1. `records --since <window>` and `records --kind agents`: per session, the goal (first prompt), the outcome (last reply), duration, tokens, tool calls and failures.
2. Waste patterns: the same file read many times, huge tool outputs, compactions, long waits on permissions, work redone after a correction.
3. Put a sessions table in the report: id, goal, outcome, time, tokens, verdict (done / partial / failed).
4. Refresh `2 - Wiki/hot.md` (under 500 words): recent facts, active threads, open questions, each traceable to records or notes. Add one entry at the top of `2 - Wiki/log.md`.
