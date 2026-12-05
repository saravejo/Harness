---
type: question
title: How do I check that the harness works on this machine?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - setup
  - doctor
  - new machine
---

# How do I check that the harness works on this machine?

Run `/setup` in Claude Code, after cloning and whenever something seems off. It runs `node .claude/harness/cli.js doctor` and explains each problem with its exact fix:

- ✕ (the harness is broken): Node 20+ not visible to Claude Code, hooks not firing (this session has no records), git missing, failing tests.
- ! (one feature is limited): GitHub CLI not signed in (no PRs), Chrome missing (no browser testing), npx missing (no Chrome DevTools MCP), dashboard not running, recent hook errors, edit mode left on.

The hooks check matters most on macOS. An app opened from the Dock often can't see Homebrew or nvm, so `node` is not found, every hook fails, and the guards and recording stop. The fix makes `node` visible to apps (`sudo launchctl config user path …`, then a restart), or starts Claude Code from Terminal.

In a terminal, `doctor --quick` skips the tests, `--json` prints the checks as data, and the exit code is 1 when any ✕ remains. See [[What does the hook layer do]].
