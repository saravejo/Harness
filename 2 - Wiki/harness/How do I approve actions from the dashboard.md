---
type: question
title: How do I approve actions from the dashboard?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - approvals
  - dashboard
---

# How do I approve actions from the dashboard?

Run `/dashboard` (it also starts with each session) and open the URL, by default http://127.0.0.1:4317. The Approvals panel lists:

- **Permission requests** from any session or agent. While the page is open, Claude waits up to 45 seconds (`HARNESS_APPROVAL_WAIT`) for your Allow or Deny, then falls back to its own prompt. With no page open, nothing waits.
- **Plans** in `proposed` status (approve to let `/build` start) and **milestones** in `review` (accept, or request changes).
- **Suggestions** from the audit agents (accept or dismiss).

Each card opens to show what you are approving, without leaving the page: the plan's full text, a suggestion's why and evidence, and for a milestone every step's PASS or FAIL verdict, its PR link and the changed files (`git diff --stat`).

Deny, Back to draft and Request changes ask "Why / what should the agent change?". A deny reason goes straight back to Claude as the tool's denial message, and the request is held while you type. Plan and milestone feedback is appended to `plan.md` under `## Review notes`.

Every decision is recorded in the session's events. The server listens on 127.0.0.1 only and needs a per-run token, so other websites cannot approve anything.

Related: [[How does the build pipeline work]]
