---
name: audit
description: Run the self-improvement audits over recent session records - hallucination, prompts, agent failures, tooling errors, sessions. Use for /audit, "audit the agents", "what went wrong", "improve the harness".
argument-hint: "[hallucination|prompts|failures|tooling|sessions] [7d]"
---

# Self-improvement audit

Sessions in the last 7 days (deterministic):
!`node "${CLAUDE_SKILL_DIR}/../../harness/cli.js" records --since 7d`

1. Window: the argument (for example `3d`), else since the newest report in `4 - Archives/audits/`, else 7 days.
2. Audits: the one named, else all five: `audit-hallucination`, `audit-prompts`, `audit-failures`, `audit-tooling`, `audit-sessions`.
3. Start them in parallel, each with the window. They follow `contract.md` in this folder.
4. When they return, summarize for the user: findings by severity, one line each; the suggestions created (they wait in Approvals on the dashboard); the report paths.
5. Apply no suggestion in this run.
