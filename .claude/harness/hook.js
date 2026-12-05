#!/usr/bin/env node
'use strict';
const fs = require('fs');
const lib = require('./lib');

const event = process.argv[2] || '';

const handlers = {
  async SessionStart(input) {
    const edit = lib.editMode();
    if (!edit) lib.init();
    const auto = process.env.HARNESS_DASHBOARD !== 'off' && ['startup', 'resume'].includes(input.source);
    const dash = auto ? await lib.ensureDashboard() : null;
    const out = { hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: edit ? lib.editBanner(edit) : lib.sessionContext(dash) } };
    const notes = [];
    if (edit) notes.push('Harness edit mode is ON: its rules are suspended. Run /harness-edit off when you are done.');
    if (dash && dash.started) notes.push(`Harness dashboard: ${dash.url}`);
    if (notes.length) out.systemMessage = notes.join(' ');
    return out;
  },
  UserPromptSubmit(input) {
    if (lib.editMode()) return null;
    const hits = lib.searchWiki(input.prompt || '');
    return hits.length ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: lib.formatHits(hits) } } : null;
  },
  PreToolUse(input) {
    const reason = lib.guard(input);
    return reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } } : null;
  },
  PermissionRequest: input => lib.askDashboard(input),
  PostToolUse(input) {
    if (lib.editMode()) return null;
    const reason = lib.commentCheck(input);
    return reason ? { decision: 'block', reason } : null;
  },
  SubagentStop(input) {
    if (lib.editMode()) return null;
    const reason = lib.reportCheck(input);
    return reason ? { decision: 'block', reason } : null;
  },
  Stop(input) {
    lib.archive(input);
    lib.snapshotWiki(`wiki snapshot ${String(input.session_id || '').slice(0, 8)}`);
    return null;
  },
  SessionEnd(input) {
    lib.archive(input);
    return null;
  },
};

(async () => {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch {}
  input.hook_event_name = input.hook_event_name || event;
  try { lib.record(input); } catch (e) { lib.logError(`${event} record`, e); }
  try {
    const out = handlers[event] ? await handlers[event](input) : null;
    if (out) process.stdout.write(JSON.stringify(out));
  } catch (e) { lib.logError(event, e); }
})();
