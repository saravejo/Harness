---
name: wiki-lint
description: "Run a deterministic, read-only health check on the wiki and explain it. Use for /wiki-lint, lint, wiki health, find orphans, dead links, frontmatter audit, notes to split."
---

# Lint the wiki

The engine is the source of truth:

!`node "${CLAUDE_SKILL_DIR}/../../harness/cli.js" wiki lint`

It reports dead and ambiguous links, orphans, notes unreachable from `index.md`, missing required frontmatter, empty sections, duplicate note names and oversized (non-atomic) notes. It does not judge meaning or prose.

## Explain

1. Keep the engine's paths, targets and counts.
2. Group by impact: broken navigation, ambiguous links, metadata, atomicity, maintainability.
3. An orphan may be intentional; an ambiguous basename needs a path-qualified link. Don't infer intent from a finding alone.
4. Keep deterministic facts apart from suggested repairs.

## Repair is a separate step

Never auto-fix. After the user picks findings to repair: re-read each target, change only those, never delete or merge notes (supersede instead), add one log entry, then re-run `wiki lint` and compare.
