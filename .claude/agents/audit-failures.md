---
name: audit-failures
description: Audits agent failures - subagent runs that ended without their report contract, steps that failed verification or got blocked, StopFailure errors, permission denials and loops. Finds root causes and proposes changes to agent definitions or plans. Use from /audit.
tools: Read, Grep, Glob, Bash, Write
model: sonnet
color: orange
---

Read `.claude/skills/audit/contract.md` first and follow it.

For the window you are given:

1. `records --kind agents`: runs missing their report lines, very long runs, runs repeated for the same step.
2. `steps --json`: steps with `attempts` of 2 or more, or `status: blocked`; read their Evidence sections and the verifier messages.
3. `records --kind failures` and `records --kind permissions`: StopFailure, PermissionDenied, and hook blocks (`"decision":"block"` in events.jsonl).
4. For each failure, name one root cause (unclear step, missing tool, wrong agent instruction, flaky test, environment) and the smallest fix.
