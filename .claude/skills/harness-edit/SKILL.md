---
name: harness-edit
description: Turn harness edit mode on or off. Edit mode suspends the harness rules (guards, comment policy, report contracts, wiki injection, vault push guard) while the user adapts the harness itself. Only the user can run it; agents cannot switch modes.
argument-hint: "[on | off | status]"
disable-model-invocation: true
---

!`node "${CLAUDE_SKILL_DIR}/../../harness/cli.js" edit $ARGUMENTS`

If edit mode is now ON, you are adapting the harness itself (`.claude/`, `CLAUDE.md`, folder layout, docs). The harness rules and the CLAUDE.md rules about the vault and the coding workflow are suspended until the user turns it off. Recording and wiki snapshots continue. Still confirm destructive steps, and suggest `/harness-edit off` when the adaptation is done.

If edit mode is now OFF, every harness rule applies again.

Tell the user the current mode in one line.
