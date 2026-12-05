---
type: question
title: How do I add knowledge to the wiki?
status: answered
created: 2026-12-05
updated: 2026-12-05
tags:
  - harness
aliases:
  - ingest
  - save
  - remember
---

# How do I add knowledge to the wiki?

- **A file or page:** drop it in `0 - Inbox/` and run `/wiki-ingest`. The source is copied into `3 - Resources/raw/` with its sha256, a source note is written, and the knowledge becomes atomic notes that cite it.
- **Something from the chat:** say `/save` or "save this". Only the part you select is saved.
- **A question:** ask, or use `/wiki-query`. The prompt hook already injects matching notes.

Each note answers one question on its own, and its title is that question. Every change adds an entry to [[log]], updates [[index]] and refreshes [[hot]].

Related: [[Why are wiki notes never deleted]]
