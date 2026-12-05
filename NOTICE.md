# Notices

## claude-obsidian

The wiki layer of this harness (`.claude/skills/wiki`, `wiki-ingest`, `wiki-query`, `wiki-lint`, `save`, the core page templates in `.claude/harness/templates/`, the page schema and the `.obsidian/` defaults) is adapted from [claude-obsidian](https://github.com/AgriciDaniel/claude-obsidian) by AgriciDaniel, version 3.1.0, commit `c4caf861f34bb53a6ee427b3722775e9a6122334`, under the MIT License below.

**Kept:** the vault schema (page types, statuses, required frontmatter), the core pages (`index`, `log`, `hot`, `overview`), the skill names and their workflows, source immutability, read-only query and lint, and the untrusted-content rules.

**Changed:** paths (`wiki/` → `2 - Wiki/`, `inbox/` → `0 - Inbox/`, `.raw/` → `3 - Resources/raw/`). The Python transaction engine, provenance ledgers and retrieval index are replaced by direct edits, Node.js hooks and `.claude/harness/cli.js`, because upstream vault writes need WSL on native Windows. Notes are atomic (one question per note), deletes are blocked by a hook, and every version is snapshotted to the local git ref `refs/wiki/history`.

**Not included:** autoresearch, canvas, defuddle, think, wiki-fold, wiki-mode, wiki-retrieve, wiki-cli, obsidian-bases, obsidian-markdown and the `claude_obsidian` Python package.

The LLM Wiki pattern itself is Andrej Karpathy's.

```text
MIT License

Copyright (c) 2026 AgriciDaniel (AI Marketing Hub)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
