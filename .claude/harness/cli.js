#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const lib = require('./lib');

const argv = process.argv.slice(2);
const cmd = argv.shift();
const flags = {};
const args = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i].startsWith('--')) flags[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
  else args.push(argv[i]);
}
const json = Boolean(flags.json);
const print = v => process.stdout.write((typeof v === 'string' ? v : JSON.stringify(v, null, 2)) + '\n');
const since = v => {
  if (!v || v === true) return 0;
  const m = /^(\d+)([mhd])$/.exec(v);
  if (m) return Date.now() - Number(m[1]) * { m: 6e4, h: 36e5, d: 864e5 }[m[2]];
  const t = Date.parse(v);
  return Number.isNaN(t) ? 0 : t;
};
const width = n => (flags.full ? Infinity : n);
const cut = (s, n) => (n === Infinity ? String(s ?? '') : lib.clip(s, n));
const short = id => String(id || '').slice(0, 8);
const fmtTok = n => (n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(1) + 'k' : String(n));
const fmtMs = ms => (ms == null ? '-' : ms >= 36e5 ? (ms / 36e5).toFixed(1) + 'h' : ms >= 6e4 ? Math.round(ms / 6e4) + 'm' : Math.round(ms / 1e3) + 's');

const USAGE = `Harness CLI (deterministic tools)
  init                                   create missing vault folders and core wiki pages
  wiki search <terms…> [--limit N]       ranked wiki notes for a question
  wiki lint [--json]                     dead links, orphans, unindexed, frontmatter, empty sections, oversized notes
  wiki snapshot                          save the wiki to the private git ref refs/wiki/history
  wiki history <note>                    versions of one note from the snapshots
  inbox [--json]                         files in 0 - Inbox waiting for /wiki-ingest
  source add <file> [--move]             copy a source into 3 - Resources/raw (create-only, sha256); --move empties the inbox copy
  steps [project] [--ready] [--json]     project steps with status; --ready = dependencies done
  set <file.md> key=value … [--expect key=value,…] [--if-version V]
                                         update frontmatter fields under a lock; refuses stale edits
                                         exit 3 = changed by someone else (re-read, don't force), exit 4 = busy (retry)
  records [--since 24h] [--kind K] [--session ID] [--json] [--full]
          K = sessions (default) | prompts | messages | tools | failures | agents | permissions
  suggest [--json]                       deterministic next-activity suggestions
  dashboard                              start the dashboard if needed and print its URL
  dashboard init | config | check        create .claude/dashboard.config.json, print the effective layout,
                                         or validate it and test every widget (exit 1 on problems)
  doctor [--quick] [--json]              check this machine: Node, hooks firing, git, gh, Chrome, npx, dashboard, tests;
                                         prints the fix for each problem (--quick skips the tests; exit 1 on ✕)
  edit [on|off|status]                   harness edit mode: suspends the harness rules while you adapt the harness
                                         (no argument toggles; only you can turn it on, agents are blocked)`;

function lintText(r) {
  const out = [`${r.notes} notes · ${r.dead.length} dead · ${r.ambiguous.length} ambiguous · ${r.orphans.length} orphans · ${r.unindexed.length} unindexed · ${r.missing.length} missing frontmatter · ${r.empty.length} empty sections · ${r.oversized.length} oversized · ${r.duplicates.length} duplicate names`];
  for (const d of r.dead) out.push(`dead       ${d.note} → [[${d.target}]]`);
  for (const d of r.ambiguous) out.push(`ambiguous  ${d.note} → [[${d.target}]] (${d.candidates.join(', ')})`);
  for (const o of r.orphans) out.push(`orphan     ${o}`);
  for (const o of r.unindexed) out.push(`unindexed  ${o}`);
  for (const m of r.missing) out.push(`frontmatter ${m.note} missing ${m.fields.join(', ')}`);
  for (const e of r.empty) out.push(`empty      ${e.note} # ${e.heading}`);
  for (const o of r.oversized) out.push(`oversized  ${o.note} (${o.words} words) → split into atomic notes`);
  for (const d of r.duplicates) out.push(`duplicate  ${d.join(' | ')}`);
  return out.join('\n');
}

function records() {
  const from = since(flags.since || '24h');
  const kind = flags.kind || 'sessions';
  if (kind === 'sessions' || kind === 'agents') {
    const list = new lib.Records().refresh({ max: 500, since: from }).filter(s => !flags.session || s.id.startsWith(flags.session));
    if (kind === 'agents') {
      const rows = list.flatMap(s => s.agents.map(a => ({ session: s.id, ...a, total: lib.totalTokens(a.tokens) })));
      return json ? rows : rows.map(a => [short(a.session), a.type, a.status, fmtMs(a.ms), fmtTok(a.total), cut(a.message, width(120))].join('\t')).join('\n') || 'no agent runs';
    }
    return json ? list : list.map(s => [short(s.id), s.started.slice(0, 16), s.status, `${s.prompts}p ${s.tools}t ${s.failures}f`, fmtMs(s.ms), fmtTok(s.total), cut(s.title || s.lastPrompt, width(80))].join('\t')).join('\n') || 'no sessions';
  }
  const evs = lib.events({ since: from, session: flags.session });
  const pick = {
    prompts: e => e.hook_event_name === 'UserPromptSubmit' && { ts: e.ts, sid: e.sid, text: e.prompt },
    messages: e => ['Stop', 'SubagentStop'].includes(e.hook_event_name) && { ts: e.ts, sid: e.sid, agent: e.agent_type || 'main', text: e.last_assistant_message },
    tools: e => e.hook_event_name === 'PreToolUse' && { ts: e.ts, sid: e.sid, agent: e.agent_type || 'main', id: e.tool_use_id, text: lib.brief(e) },
    failures: e => ['PostToolUseFailure', 'StopFailure', 'PermissionDenied'].includes(e.hook_event_name) && { ts: e.ts, sid: e.sid, agent: e.agent_type || 'main', kind: e.hook_event_name, text: lib.brief(e), error: e.error || e.reason || '' },
    permissions: e => ['PermissionRequest', 'PermissionDenied', 'DashboardDecision'].includes(e.hook_event_name) && { ts: e.ts, sid: e.sid, agent: e.agent_type || 'main', kind: e.hook_event_name, text: lib.brief(e) },
  }[kind];
  if (!pick) throw new Error(`unknown --kind ${kind}`);
  let rows = evs.map(pick).filter(Boolean);
  if (kind === 'tools') {
    const done = new Map(evs.filter(e => /^PostToolUse/.test(e.hook_event_name)).map(e => [e.tool_use_id, e]));
    rows = rows.map(r => { const p = done.get(r.id); return { ...r, ms: p ? Date.parse(p.ts) - Date.parse(r.ts) : null, ok: p ? p.hook_event_name === 'PostToolUse' : null }; });
  }
  if (json) return rows;
  return rows.map(r => [r.ts.slice(5, 19), short(r.sid), r.agent || '', r.kind || '', r.ms !== undefined ? fmtMs(r.ms) : '', r.ok === false ? 'FAIL' : '', cut(r.text, width(160)), r.error ? cut(r.error, width(160)) : ''].filter(x => x !== '').join('\t')).join('\n') || `no ${kind}`;
}

async function main() {
  switch (cmd) {
    case 'init': { const c = lib.init(); return c.length ? `created ${c.join(', ')}` : 'vault ok'; }
    case 'wiki': {
      const sub = args.shift();
      if (sub === 'search') { const hits = lib.searchWiki(args.join(' '), Number(flags.limit || 8)); return json ? hits : hits.map(h => `${h.score}\t${h.path}\t${lib.clip(h.summary, 120)}`).join('\n') || 'no matches'; }
      if (sub === 'lint') { const r = lib.lintWiki(); if (flags.strict && (r.dead.length || r.missing.length)) process.exitCode = 1; return json ? r : lintText(r); }
      if (sub === 'snapshot') return lib.snapshotWiki(flags.message || 'wiki snapshot (manual)') || 'no changes since the last snapshot';
      if (sub === 'history') { const h = lib.wikiHistory(args.join(' ')); return `${h.path}\n${h.log || 'no snapshots'}`; }
      return USAGE;
    }
    case 'inbox': {
      const items = lib.inbox().filter(i => i.type !== 'suggestion');
      return json ? items : items.map(i => i.path).join('\n') || 'inbox empty';
    }
    case 'source': {
      if (args.shift() !== 'add' || !args.length) return 'usage: source add <file> [--move]';
      return lib.addSource(args.join(' '), { move: Boolean(flags.move) });
    }
    case 'steps': {
      const list = lib.projects().filter(p => !args[0] || p.name === args[0]);
      if (args[0] && !list.length) throw new Error(`no project "${args[0]}" in ${lib.DIR.projects}`);
      const steps = list.flatMap(p => p.steps.map(s => ({ project: p.name, plan: p.plan && p.plan.status, ...s }))).filter(s => !flags.ready || s.ready);
      if (json) return steps;
      const head = list.map(p => `# ${p.name} — plan: ${p.plan ? p.plan.status || 'draft' : 'missing'} (${p.plan ? p.plan.path : path.posix.join(lib.DIR.projects, p.name, 'plan.md')})`).join('\n');
      return [head, ...steps.map(s => [s.id, s.status, s.ready ? 'ready' : '', s.depends_on.length ? 'after ' + s.depends_on.join(',') : '', s.pr || s.branch || '', `${s.attempts ? s.attempts + ' attempt(s)' : ''}`, s.path].filter(Boolean).join('\t'))].join('\n');
    }
    case 'set': {
      const [file, ...pairs] = args;
      if (!file || !pairs.length) return 'usage: set <file.md> key=value …';
      const kv = p => { const i = p.indexOf('='); return [p.slice(0, i), p.slice(i + 1)]; };
      const fields = Object.fromEntries(pairs.map(kv).map(([k, v]) => [k, /^\[.*\]$/.test(v) ? v.slice(1, -1).split(',').map(x => x.trim()).filter(Boolean) : v]));
      const expect = typeof flags.expect === 'string' ? Object.fromEntries(flags.expect.split(',').map(kv)) : {};
      const r = lib.setFields(file, fields, { expect, ifVersion: typeof flags['if-version'] === 'string' ? flags['if-version'] : undefined });
      return `updated ${r.path} (version ${r.version})`;
    }
    case 'records': return records();
    case 'suggest': {
      const s = lib.dashboardState(new lib.Records(), []).suggestions;
      return json ? s : s.map(x => `- ${x.title} — ${x.why}\n  prompt: ${x.prompt}`).join('\n') || 'nothing to suggest';
    }
    case 'dashboard': {
      const sub = args[0];
      const file = lib.at(lib.DASH_CONFIG);
      if (sub === 'init') {
        try { fs.writeFileSync(file, JSON.stringify(lib.DEFAULT_DASH, null, 2) + '\n', { flag: 'wx' }); } catch (e) { if (e.code === 'EEXIST') return `${lib.DASH_CONFIG} already exists`; throw e; }
        return `created ${lib.DASH_CONFIG} with the default layout`;
      }
      if (sub === 'config') {
        const c = lib.dashboardConfig();
        return { file: c.file || `${lib.DASH_CONFIG} (not created yet: defaults)`, panels: c.panels, tiles: c.tiles, widgets: c.widgets, errors: c.errors };
      }
      if (sub === 'check') {
        const c = lib.dashboardConfig();
        const lines = [`${c.file || `${lib.DASH_CONFIG} not found: default dashboard`} · ${c.panels.length} panels · ${c.tiles.length} tiles · ${c.widgets.length} widgets`];
        for (const e of c.errors) lines.push(`✕ ${e}`);
        let bad = c.errors.length;
        for (const w of c.widgets) {
          const r = w.type === 'command' && w.approved ? await lib.runWidgetCommand(w) : lib.evalWidget(w);
          const what = r.items ? `${r.total} note(s)` : r.groups ? `${r.groups.length} group(s), ${r.total} event(s)` : r.rows && r.cols ? `${r.rows.length} row(s)` : r.rows ? `${r.total} event(s)` : r.md !== undefined ? `${r.md.length} characters` : r.number !== undefined ? `${r.number}` : r.lines ? `${r.lines.length} line(s)` : r.text !== undefined ? `${r.text.length} characters` : '';
          if (r.status === 'error') { bad++; lines.push(`✕ ${w.type} "${w.title}": ${r.error}`); }
          else if (r.status === 'needs-approval') lines.push(`! ${w.type} "${w.title}": waits for the user to click Allow in the dashboard's Approvals panel before it runs`);
          else lines.push(`✓ ${w.type} "${w.title}": ${what}`);
        }
        if (bad) process.exitCode = 1;
        lines.push(bad ? `${bad} problem(s): fix them; the dashboard skips what is invalid.` : 'All good: the open dashboard picks the change up within a second.');
        return lines.join('\n');
      }
      if (sub) return 'usage: dashboard [init|config|check]';
      const d = await lib.ensureDashboard();
      return d ? d.url : 'dashboard failed to start';
    }
    case 'doctor': {
      const r = await require('./doctor').doctor({ quick: Boolean(flags.quick) });
      if (r.failures) process.exitCode = 1;
      return json ? r : r.text;
    }
    case 'edit': {
      const want = { on: true, off: false, status: undefined }[args[0]];
      if (args[0] && !(args[0] in { on: 1, off: 1, status: 1 })) return 'usage: edit [on|off|status]';
      const st = args[0] === 'status' ? lib.editMode() : lib.setEditMode(args[0] ? want : !lib.editMode());
      return st
        ? `Harness edit mode is ON (since ${st.since}). The harness rules are suspended while you adapt the harness; recording and wiki snapshots continue. Turn it off with /harness-edit off or "node .claude/harness/cli.js edit off".`
        : 'Harness edit mode is OFF. All harness rules apply.';
    }
    default: return USAGE;
  }
}

main().then(print, e => { process.stderr.write(`${e.message}\n`); process.exitCode = { ESTALE: 3, ELOCKED: 4 }[e.code] || 1; });
