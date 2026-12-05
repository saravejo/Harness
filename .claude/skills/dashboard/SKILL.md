---
name: dashboard
description: Start or open the real-time harness dashboard - agent tasks, time, tokens, approvals, wiki health and suggested next activities. Use for /dashboard or "show the dashboard".
---

Dashboard URL (started in the background if it was not running):
!`node "${CLAUDE_SKILL_DIR}/../../harness/dashboard.js" --ensure`

Give the user that URL. While the page is open, permission requests from any session wait in its Approvals panel (45 s by default, `HARNESS_APPROVAL_WAIT`), then fall back to Claude's own prompt. To change what it shows, use `/dashboard-customize`.
