---
type: question
title: How does the harness improve itself?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - audit
  - self-improvement
---

# How does the harness improve itself?

`/audit` runs five audit agents in parallel over the session records:

| Agent | Looks for |
|---|---|
| audit-hallucination | Claims without matching tool evidence; invented files or sources |
| audit-prompts | Ambiguous prompts and instructions, repeated corrections |
| audit-failures | Failed agent runs, blocked steps, loops, denials |
| audit-tooling | Failed or slow tools, hook errors, broken tests |
| audit-sessions | Time, tokens and waste per session; refreshes [[hot]] |

Each writes a report to `4 - Archives/audits/` and one `suggestion` note per fix in `0 - Inbox/`. Nothing changes until you accept a suggestion on the dashboard; accepted ones are listed at the start of the next session. The dashboard also suggests next activities from deterministic rules: inbox items to ingest, dead links, notes to split, blocked steps.

Related: [[How are sessions recorded]]
