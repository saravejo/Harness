# 4 - Archives

Inactive things, kept forever.

- `sessions/<session-id>/` is the full record of every Claude session in this vault, written by the hooks: `events.jsonl` (every prompt, tool call, tool output, reply and permission decision, timestamped), plus `transcript.jsonl` and `subagents/`, copies of Claude Code's own transcripts. Never pruned. Local only (gitignored).
- `audits/` holds the self-improvement audit reports.
- Finished projects: move the folder here from `1 - Projects/`.
