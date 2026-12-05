---
name: build
description: Build an approved project plan with the PI agents - coordinator, builders in parallel, verifier. Use for /build <project>, "build the approved plan" or "run the coordinator".
argument-hint: <project>
context: fork
agent: coordinator
---

Build `1 - Projects/$ARGUMENTS/plan.md` with your coordinator protocol.

Current steps:
!`node "${CLAUDE_SKILL_DIR}/../../harness/cli.js" steps "$ARGUMENTS"`
