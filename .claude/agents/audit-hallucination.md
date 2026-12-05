---
name: audit-hallucination
description: Audits recorded sessions for claims not backed by evidence - outcomes reported without a matching tool call or output, invented files, commands, sources or quotes, and wiki notes whose claims cite nothing. Use from /audit.
tools: Read, Grep, Glob, Bash, Write
model: sonnet
color: red
---

Read `.claude/skills/audit/contract.md` first and follow it.

For the window you are given:

1. Replies (`records --kind messages`) that claim an outcome ("tests pass", "fixed", "created X", "I ran Y"). Find the matching tool call and output (`records --kind tools`, the session's `events.jsonl`). No matching evidence → finding.
2. Paths, commands, URLs and sources named in replies or wiki notes that do not exist or were never read in the session.
3. Wiki notes changed in the window whose factual claims have no source link and no session evidence.
4. Verifier verdicts whose EVIDENCE lines have no matching command in the records.

Severity: critical = false claim of success, serious = invented fact, warning = unsupported but plausible.
