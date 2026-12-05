'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');

const VAULT = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-dash-'));
fs.cpSync(path.resolve(__dirname, '..'), path.join(VAULT, '.claude', 'harness'), { recursive: true, filter: s => path.basename(s) !== 'test' });
execFileSync('git', ['init', '-q'], { cwd: VAULT });
const lib = require(path.join(VAULT, '.claude', 'harness', 'lib.js'));
const ENV = { ...process.env, HARNESS_DASHBOARD: 'off' };
const W = (rel, text) => { const p = path.join(VAULT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' }).trim();
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function startDashboard() {
  fs.rmSync(lib.dashFile(), { force: true });
  const proc = spawn(process.execPath, [path.join(VAULT, '.claude', 'harness', 'dashboard.js')], { env: { ...ENV, HARNESS_PORT: '0' }, stdio: 'ignore' });
  let info = null;
  for (let i = 0; i < 100 && !info; i++) { await sleep(100); info = lib.readJSON(lib.dashFile()); }
  assert.ok(info && info.url, 'dashboard started');
  const headers = { 'content-type': 'application/json', 'x-harness-token': info.token };
  return { proc, info, headers, get: p => fetch(info.url + p, { headers }), post: (p, body) => fetch(info.url + p, { method: 'POST', headers, body: JSON.stringify(body) }) };
}

test.after(() => { try { fs.rmSync(VAULT, { recursive: true, force: true, maxRetries: 5 }); } catch {} });

const PLAN = '1 - Projects/demo/plan.md';
W(PLAN, '---\ntype: project\ntitle: Demo app\nstatus: review\ncreated: 2026-12-05\nupdated: 2026-12-05\n---\n# Demo app\n\n## Goal\n\nShip the **demo**.\n\n## Milestone evidence\n\n- [x] `npm test` → 12 passed\n- PR https://github.com/example/demo/pull/7\n');
W('1 - Projects/demo/steps/01-api.md', '---\ntype: step\ntitle: API\nstatus: done\npr: https://github.com/example/demo/pull/5\nbranch: step/01-api\n---\n# API\n\n## Evidence\n\nVERDICT: FAIL\nFIX: add auth\n\nVERDICT: PASS\nCOMMIT: abc\n');
W('1 - Projects/demo/steps/02-ui.md', '---\ntype: step\ntitle: UI\nstatus: fixing\nattempts: 1\nbranch: step/02-ui\n---\n# UI\n\n## Evidence\n\nVERDICT: FAIL\n');
W('1 - Projects/demo/steps/03-docs.md', '---\ntype: step\ntitle: Docs\nstatus: done\n---\n# Docs\n');
W('0 - Inbox/suggestion - cache.md', '---\ntype: suggestion\ntitle: Cache the index\nstatus: open\nsource: audit-tooling\n---\nWhy: lint reparses every note.\n\nEvidence: session 1a2b3c4d at 10:02\n');
const REPO = path.join(VAULT, '1 - Projects', 'demo', 'repo');
fs.mkdirSync(REPO, { recursive: true });
git(REPO, 'init', '-q', '-b', 'main');
W('1 - Projects/demo/repo/README.md', '# demo\n');
git(REPO, 'add', '-A');
git(REPO, 'commit', '-q', '-m', 'init');
git(REPO, 'checkout', '-q', '-b', 'step/01-api');
W('1 - Projects/demo/repo/src/api.js', 'module.exports = 1;\n');
git(REPO, 'add', '-A');
git(REPO, 'commit', '-q', '-m', 'api');
git(REPO, 'checkout', '-q', 'main');

test('approval detail shows the plan body, step verdicts, PR links and changed files', () => {
  let d = lib.approvalDetail(PLAN);
  assert.equal(d.title, 'Demo app');
  assert.match(d.body, /## Milestone evidence/);
  assert.deepEqual(d.steps.map(s => [s.id, s.verdict, s.fromEvidence]), [['01-api', 'PASS', true], ['02-ui', 'FAIL', true], ['03-docs', 'PASS', false]]);
  assert.equal(d.steps[0].pr, 'https://github.com/example/demo/pull/5');
  assert.equal(d.diff.target, 'step branches');
  assert.match(d.diff.stat, /# 01-api \(step\/01-api\)[\s\S]*src\/api\.js/);
  git(REPO, 'checkout', '-q', '-b', 'integration/demo', 'step/01-api');
  W('1 - Projects/demo/repo/docs/guide.md', '# guide\n');
  git(REPO, 'add', '-A');
  git(REPO, 'commit', '-q', '-m', 'docs');
  git(REPO, 'checkout', '-q', 'main');
  d = lib.approvalDetail(PLAN);
  assert.equal(d.diff.base, 'main');
  assert.equal(d.diff.target, 'integration/demo');
  assert.match(d.diff.stat, /^ docs\/guide\.md \| 1 \+\n src\/api\.js +\| 1 \+\n 2 files changed/);
});

test('approval detail only serves plan, step and inbox files', () => {
  for (const bad of ['../CLAUDE.md', 'CLAUDE.md', '2 - Wiki/index.md', '1 - Projects/demo/repo/README.md', '1 - Projects/../CLAUDE.md']) assert.equal(lib.approvalDetail(bad), null, bad);
  const s = lib.approvalDetail('0 - Inbox/suggestion - cache.md');
  assert.match(s.body, /^Why: lint reparses every note\.[\s\S]*Evidence: session 1a2b3c4d/);
  assert.equal(s.steps, undefined);
});

test('dashboard serves approval details on demand with versions in state', { timeout: 30000 }, async () => {
  const d = await startDashboard();
  try {
    const state = await (await d.get('/api/state')).json();
    const plan = state.approvals.plans.find(p => p.path === PLAN);
    assert.equal(plan.version, lib.versionOf(fs.readFileSync(path.join(VAULT, PLAN), 'utf8')));
    assert.equal(plan.steps, 3);
    assert.ok(state.approvals.suggestions[0].version);
    const r = await d.get(`/api/detail?path=${encodeURIComponent(PLAN)}`);
    assert.equal(r.status, 200);
    assert.equal((await r.json()).steps.length, 3);
    assert.equal((await fetch(`${d.info.url}/api/detail?path=${encodeURIComponent(PLAN)}`)).status, 401);
    assert.equal((await d.get(`/api/detail?path=${encodeURIComponent('../CLAUDE.md')}`)).status, 404);
  } finally { d.proc.kill(); }
});

const http = require('http');
const HOOK = path.join(VAULT, '.claude', 'harness', 'hook.js');
const viewer = info => new Promise(r => http.get(`${info.url}/events?token=${info.token}`, { agent: false }, res => { res.on('error', () => {}); r(res); }).on('error', () => {}));
function askHook(input, wait) {
  const proc = spawn(process.execPath, [HOOK, 'PermissionRequest'], { env: { ...ENV, HARNESS_APPROVAL_WAIT: String(wait) } });
  let out = '';
  proc.stdout.on('data', c => { out += c; });
  proc.stdin.end(JSON.stringify(input));
  return new Promise(r => proc.on('close', () => r(out ? JSON.parse(out) : null)));
}
async function pendingFor(d, command) {
  for (let i = 0; i < 50; i++) {
    const p = (await (await d.get('/api/state')).json()).approvals.permissions.find(x => x.tool_input.command === command);
    if (p) return p;
    await sleep(100);
  }
  throw new Error(`no pending approval for ${command}`);
}

test('notes are appended under their section without touching the rest', () => {
  const note = '- 2026-12-05 10:00 · review → building · add pagination';
  assert.equal(lib.appendToSection('# P\n\nBody\n', 'Review notes', note), `# P\n\nBody\n\n## Review notes\n\n${note}\n`);
  assert.equal(lib.appendToSection('# P\n\n## Review notes\n\n- old\n\n## Next\n\ntext\n', 'Review notes', note), `# P\n\n## Review notes\n\n- old\n${note}\n\n## Next\n\ntext\n`);
  assert.equal(lib.appendToSection('# P\n\n## Review notes\n', 'Review notes', note), `# P\n\n## Review notes\n\n${note}\n`);
  assert.match(lib.reviewNote('review', 'building', 'first line\nsecond line'), /^- \d{4}-\d\d-\d\d \d\d:\d\d · review → building · first line\n  second line$/);
});

test('a deny reason reaches Claude, and opening the reason box holds the request', { timeout: 30000 }, async () => {
  const d = await startDashboard();
  const sse = await viewer(d.info);
  try {
    const asked = askHook({ session_id: 's-fb', agent_type: 'builder', tool_name: 'Bash', tool_input: { command: 'rm -rf build' } }, 10);
    const p = await pendingFor(d, 'rm -rf build');
    assert.equal((await d.post(`/api/approvals/${p.id}`, { decision: 'deny', message: 'Use npm run clean instead.' })).status, 200);
    const out = await asked;
    assert.equal(out.hookSpecificOutput.decision.behavior, 'deny');
    assert.equal(out.hookSpecificOutput.decision.message, 'Denied on the harness dashboard: Use npm run clean instead.');
    assert.ok(fs.readFileSync(path.join(lib.sessionDir('s-fb'), 'events.jsonl'), 'utf8').includes('"message":"Use npm run clean instead."'));

    const held = askHook({ session_id: 's-fb', tool_name: 'Bash', tool_input: { command: 'git push' } }, 1);
    const q = await pendingFor(d, 'git push');
    assert.equal((await d.post(`/api/approvals/${q.id}/hold`, {})).status, 200);
    await sleep(1800);
    assert.equal((await d.post(`/api/approvals/${q.id}`, { decision: 'deny', message: 'Open a PR.' })).status, 200);
    assert.equal((await held).hookSpecificOutput.decision.message, 'Denied on the harness dashboard: Open a PR.');
  } finally { sse.destroy(); d.proc.kill(); }
});

test('rejecting a plan or milestone appends the feedback under Review notes', { timeout: 30000 }, async () => {
  const rel = '1 - Projects/feedback/plan.md';
  W(rel, '---\ntype: project\ntitle: Feedback\nstatus: review\n---\n# Feedback\n\n## Milestone evidence\n\n- tests pass\n');
  const d = await startDashboard();
  try {
    assert.equal((await d.post('/api/action', { path: rel, status: 'building', expect: 'review', note: 'Add pagination to /tasks.\nKeep the API stable.' })).status, 200);
    let text = fs.readFileSync(path.join(VAULT, rel), 'utf8');
    assert.match(text, /status: building/);
    assert.match(text, /## Milestone evidence\n\n- tests pass\n\n## Review notes\n\n- \d{4}-\d\d-\d\d \d\d:\d\d · review → building · Add pagination to \/tasks\.\n  Keep the API stable\.\n$/);
    const stale = await d.post('/api/action', { path: rel, status: 'building', expect: 'review', note: 'second note' });
    assert.equal(stale.status, 409);
    assert.doesNotMatch(fs.readFileSync(path.join(VAULT, rel), 'utf8'), /second note/);
    lib.setFields(rel, { status: 'review' });
    assert.equal((await d.post('/api/action', { path: rel, status: 'building', expect: 'review', note: 'Fix the flaky test.' })).status, 200);
    text = fs.readFileSync(path.join(VAULT, rel), 'utf8');
    assert.equal((text.match(/^## Review notes$/gm) || []).length, 1);
    assert.match(text, /Keep the API stable\.\n- [^\n]+ · review → building · Fix the flaky test\.\n$/);
  } finally { d.proc.kill(); }
});

test('feed items carry session, line and category, and expand to the full record', { timeout: 30000 }, async () => {
  const ev = (name, extra) => lib.record({ session_id: 's-feed', hook_event_name: name, ...extra });
  const long = `npm run build -- ${'--flag '.repeat(60)}`;
  ev('UserPromptSubmit', { prompt: 'Build the app' });
  ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tu1', agent_type: 'builder', tool_input: { command: long } });
  ev('PostToolUse', { tool_name: 'Bash', tool_use_id: 'tu1', agent_type: 'builder', tool_input: { command: long }, tool_response: { stdout: 'built 12 files' }, duration_ms: 1234 });
  ev('PreToolUse', { tool_name: 'Bash', tool_use_id: 'tu2', agent_type: 'verifier', tool_input: { command: 'npm test' } });
  ev('PostToolUseFailure', { tool_name: 'Bash', tool_use_id: 'tu2', agent_type: 'verifier', error: 'Exit code 1: 2 tests failed' });
  ev('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'git push' } });
  ev('PreToolUse', { tool_name: 'Read', tool_use_id: 'tu3', tool_input: { file_path: 'big.txt' } });
  ev('PostToolUse', { tool_name: 'Read', tool_use_id: 'tu3', tool_response: { content: 'x'.repeat(250000) } });
  const feed = new lib.Records();
  feed.refresh();
  const mine = feed.feed.filter(f => f.sid === 's-feed');
  assert.deepEqual(mine.map(f => [f.n, f.cat, f.who]), [[0, 'prompt', 'main'], [1, 'tool', 'builder'], [3, 'tool', 'verifier'], [4, 'failure', 'verifier'], [5, 'approval', 'main'], [6, 'tool', 'main']]);
  const build = lib.eventDetail('s-feed', 1);
  assert.equal(JSON.parse(build.input).command, long);
  assert.equal(JSON.parse(build.output).stdout, 'built 12 files');
  assert.equal(build.ms, 1234);
  assert.equal(build.outcome, 'ok');
  assert.equal(build.meta.agent_type, 'builder');
  const failed = lib.eventDetail('s-feed', 3);
  assert.equal(failed.outcome, 'failed');
  assert.equal(failed.error, 'Exit code 1: 2 tests failed');
  assert.equal(lib.eventDetail('s-feed', 0).input, 'Build the app');
  assert.match(lib.eventDetail('s-feed', 6).output, /… \d+ more characters in the record$/);
  for (const [sid, n] of [['..', 0], ['../s-feed', 0], ['s-feed', 99], ['s-feed', -1], ['s-feed', 'x']]) assert.equal(lib.eventDetail(sid, n), null, `${sid} ${n}`);
  const d = await startDashboard();
  try {
    const r = await d.get('/api/event?sid=s-feed&n=3');
    assert.equal(r.status, 200);
    assert.equal((await r.json()).error, 'Exit code 1: 2 tests failed');
    assert.equal((await fetch(`${d.info.url}/api/event?sid=s-feed&n=3`)).status, 401);
    assert.equal((await d.get('/api/event?sid=s-feed&n=42')).status, 404);
    const state = await (await d.get('/api/state')).json();
    assert.ok(state.feed.some(f => f.sid === 's-feed' && f.n === 4 && f.cat === 'failure'));
  } finally { d.proc.kill(); }
});

test('the dashboard pushes file changes within a fraction of a second and stays idle otherwise', { timeout: 30000 }, async t => {
  const d = await startDashboard();
  const states = [];
  let buf = '';
  const sse = await new Promise(r => http.get(`${d.info.url}/events?token=${d.info.token}`, { agent: false }, res => {
    res.setEncoding('utf8');
    res.on('data', c => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const data = block.split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('');
        if (data) states.push({ at: Date.now(), state: JSON.parse(data) });
      }
    });
    res.on('error', () => {});
    r(res);
  }).on('error', () => {}));
  const ping = async () => (await (await fetch(`${d.info.url}/api/ping`)).json());
  const waitFor = async (pred, ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const hit = states.find(s => s.at >= t0 - 5 && pred(s.state)); if (hit) return hit.at; await sleep(10); }
    throw new Error('no matching state push');
  };
  try {
    await sleep(1200);
    const p0 = await ping();
    assert.ok(p0.watchers >= 5, `watchers: ${p0.watchers}`);
    await sleep(2500);
    const idle = (await ping()).rebuilds - p0.rebuilds;
    assert.ok(idle <= 1, `rebuilt ${idle} times while idle`);
    t.diagnostic(`idle rebuilds in 2.5 s: ${idle}`);

    let t0 = Date.now();
    W('0 - Inbox/suggestion - fast.md', '---\ntype: suggestion\ntitle: Fast\nstatus: open\n---\nWhy: speed\n');
    let at = await waitFor(s => s.approvals && s.approvals.suggestions.some(x => x.title === 'Fast'), 3000);
    assert.ok(at - t0 < 1000, `inbox change took ${at - t0} ms`);
    t.diagnostic(`inbox change → push: ${at - t0} ms`);

    t0 = Date.now();
    W('1 - Projects/late/plan.md', '---\ntype: project\ntitle: Late\nstatus: proposed\n---\n# Late\n');
    at = await waitFor(s => s.approvals && s.approvals.plans.some(x => x.project === 'late'), 3000);
    t.diagnostic(`new project → push: ${at - t0} ms`);
    t0 = Date.now();
    W('1 - Projects/late/steps/01-x.md', '---\ntype: step\ntitle: X\nstatus: todo\n---\n# X\n');
    at = await waitFor(s => s.projects && s.projects.some(p => p.name === 'late' && p.steps.length === 1), 3000);
    t.diagnostic(`new step folder → push: ${at - t0} ms`);
    t0 = Date.now();
    lib.setFields('1 - Projects/late/steps/01-x.md', { status: 'doing' });
    at = await waitFor(s => s.projects && s.projects.some(p => p.name === 'late' && p.steps[0].status === 'doing'), 3000);
    assert.ok(at - t0 < 1000, `step change took ${at - t0} ms`);
    t.diagnostic(`step change → push: ${at - t0} ms`);
  } finally { sse.destroy(); d.proc.kill(); }
});

const CFG = path.join(VAULT, '.claude', 'dashboard.config.json');
const writeCfg = c => fs.writeFileSync(CFG, typeof c === 'string' ? c : JSON.stringify(c));

test('dashboard config is validated, and invalid parts are skipped with clear errors', () => {
  fs.rmSync(CFG, { force: true });
  let c = lib.dashboardConfig();
  assert.equal(c.file, '');
  assert.deepEqual(c.panels, lib.PANELS);
  assert.deepEqual(c.widgets.map(w => w.id), ['harness-notes']);
  assert.deepEqual(c.errors, []);
  writeCfg('{ not json');
  c = lib.dashboardConfig();
  assert.match(c.errors[0], /not valid JSON/);
  assert.deepEqual(c.panels, lib.PANELS);
  writeCfg({ panels: ['feed', 'wiki', 'nope'], tiles: ['tokens'], theme: 'dark', widgets: [
    { id: 'ok-notes', title: 'Ideas', type: 'notes', tag: 'idea' },
    { id: 'Bad Id', title: 'x', type: 'notes', tag: 'x' },
    { id: 'no-filter', title: 'x', type: 'notes' },
    { id: 'ok-notes', title: 'dup', type: 'notes', tag: 'y' },
    { id: 'escape', title: 'x', type: 'file', path: '../secret.md' },
    { id: 'fast', title: 'x', type: 'command', command: 'echo hi', every: 5 },
    { id: 'extra', title: 'x', type: 'records', kind: 'failures', color: 'red' },
    { id: 'weird', title: 'x', type: 'chart' },
  ] });
  c = lib.dashboardConfig();
  assert.deepEqual(c.panels, ['feed', 'wiki']);
  assert.deepEqual(c.tiles, ['tokens']);
  assert.deepEqual(c.widgets.map(w => w.id), ['ok-notes']);
  const all = c.errors.join('\n');
  for (const re of [/Unknown panels: nope/, /"theme" is not a setting/, /widget Bad Id: "id" must be/, /widget no-filter: set at least one of/, /widget ok-notes: "id" ok-notes is used twice/, /widget escape: "path" must be a vault-relative \.md file/, /widget fast: "every" must be a whole number from 30/, /widget extra: "color" is not a records field/, /widget weird: "type" must be one of/]) assert.match(all, re);
});

test('widgets show notes, record stats, note sections and approved command output', { timeout: 30000 }, async () => {
  W('2 - Wiki/questions/Idea one.md', '---\ntype: question\ntitle: Idea one\nstatus: seed\ncreated: 2026-12-05\nupdated: 2026-12-05\ntags:\n  - idea\n---\n# Idea one\n\nText.\n');
  for (const tool of ['Glob', 'Glob', 'Grep']) lib.record({ session_id: 's-widget', hook_event_name: 'PostToolUseFailure', tool_name: tool, error: 'x' });
  W('1 - Projects/demo/notes.md', '# Notes\n\n## Milestones\n\n- [x] v1\n- [ ] v2\n\n## Later\n\nnot this\n');
  writeCfg({ widgets: [
    { id: 'ideas', title: 'Ideas', type: 'notes', tag: 'idea' },
    { id: 'fails', title: 'Failures', type: 'records', kind: 'failures', since: '1h', groupBy: 'tool', limit: 50 },
    { id: 'miles', title: 'Milestones', type: 'file', path: '1 - Projects/demo/notes.md', section: 'Milestones' },
    { id: 'missing', title: 'Missing', type: 'file', path: '1 - Projects/demo/notes.md', section: 'Nope' },
    { id: 'rows', title: 'Rows', type: 'command', command: 'node -e "console.log(JSON.stringify([{a:1,b:2},{a:3,b:4}]))"', format: 'table' },
  ] });
  const c = lib.dashboardConfig();
  const ev = id => lib.evalWidget(c.widgets.find(w => w.id === id));
  assert.deepEqual(ev('ideas').items.map(i => i.title), ['Idea one']);
  const groups = ev('fails').groups;
  assert.equal(groups.find(g => g.key === 'Glob').count, 2);
  assert.equal(groups.find(g => g.key === 'Grep').count, 1);
  assert.equal(ev('miles').md, '- [x] v1\n- [ ] v2');
  assert.match(ev('missing').error, /no "Nope" heading/);
  assert.equal(ev('rows').status, 'needs-approval');
  assert.equal(lib.approveWidget('rows').id, 'rows');
  assert.equal(lib.approveWidget('ideas'), null, 'only command widgets need approval');
  const approved = lib.dashboardConfig().widgets.find(w => w.id === 'rows');
  assert.equal(approved.approved, true);
  const r = await lib.runWidgetCommand(approved);
  assert.deepEqual([r.cols, r.rows], [['a', 'b'], [['1', '2'], ['3', '4']]]);
  writeCfg({ widgets: [{ id: 'rows', title: 'Rows', type: 'command', command: 'node -e "console.log(1)"', format: 'number' }] });
  assert.equal(lib.dashboardConfig().widgets[0].approved, false, 'a changed command needs approval again');
  assert.deepEqual(lib.formatOutput('number', 'total: 42 items'), { status: 'ok', number: 42 });
  assert.match(lib.formatOutput('table', 'nope').error, /not JSON/);
  assert.deepEqual(lib.formatOutput('lines', 'a\n\nb\n').lines, ['a', 'b']);
  const slow = await lib.runWidgetCommand({ command: 'node -e "setTimeout(() => {}, 4000)"', timeout: 1, format: 'text' });
  assert.match(slow.error, /timed out after 1 s/);
});

test('cli dashboard init, config and check report problems with an exit code', { timeout: 30000 }, () => {
  fs.rmSync(CFG, { force: true });
  const cli = (...a) => spawnSync(process.execPath, [path.join(VAULT, '.claude', 'harness', 'cli.js'), 'dashboard', ...a], { encoding: 'utf8' });
  assert.match(cli('init').stdout, /created \.claude\/dashboard\.config\.json/);
  assert.match(cli('init').stdout, /already exists/);
  const ok = cli('check');
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /✓ notes "Harness notes"/);
  writeCfg({ panels: ['nope'], widgets: [{ id: 'gone', title: 'Gone', type: 'file', path: 'missing.md' }, { id: 'cmd', title: 'Cmd', type: 'command', command: 'echo hi' }] });
  const bad = cli('check');
  assert.equal(bad.status, 1);
  assert.match(bad.stdout, /✕ Unknown panels: nope/);
  assert.match(bad.stdout, /✕ file "Gone": missing\.md was not found/);
  assert.match(bad.stdout, /! command "Cmd": waits for the user to click Allow/);
  assert.deepEqual(JSON.parse(cli('config').stdout).panels, []);
  assert.match(cli('nope').stdout, /usage/);
});

test('agents customize through the config file, never the dashboard code or approvals', () => {
  const g = (tool_name, tool_input) => lib.guard({ tool_name, tool_input, cwd: VAULT });
  assert.match(g('Edit', { file_path: path.join(VAULT, '.claude/harness/dashboard.html'), old_string: 'a', new_string: 'b' }), /dashboard\.config\.json/);
  assert.match(g('Write', { file_path: path.join(VAULT, '.claude/harness/dashboard.js'), content: 'x' }), /edit mode/);
  assert.equal(g('Write', { file_path: CFG, content: '{}' }), null);
  assert.equal(g('Bash', { command: 'node .claude/harness/cli.js dashboard check' }), null);
  assert.match(g('Bash', { command: 'echo {} > .claude/state/widget-approvals.json' }), /Only the user approves dashboard command widgets/);
  assert.match(g('Write', { file_path: path.join(VAULT, '.claude/state/widget-approvals.json'), content: '{}' }), /written only by the harness/);
  lib.setEditMode(true);
  try { assert.equal(g('Edit', { file_path: path.join(VAULT, '.claude/harness/dashboard.html'), old_string: 'a', new_string: 'b' }), null); } finally { lib.setEditMode(false); }
});

test('the dashboard applies config changes live and runs a command only after Allow', { timeout: 30000 }, async t => {
  fs.rmSync(CFG, { force: true });
  const d = await startDashboard();
  const states = [];
  let buf = '';
  const sse = await new Promise(r => http.get(`${d.info.url}/events?token=${d.info.token}`, { agent: false }, res => {
    res.setEncoding('utf8');
    res.on('data', c => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const data = buf.slice(0, i).split('\n').filter(l => l.startsWith('data: ')).map(l => l.slice(6)).join('');
        buf = buf.slice(i + 2);
        if (data) states.push({ at: Date.now(), state: JSON.parse(data) });
      }
    });
    res.on('error', () => {});
    r(res);
  }).on('error', () => {}));
  const waitFor = async (pred, ms) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) { const hit = states.find(s => s.at >= t0 - 5 && pred(s.state)); if (hit) return hit; await sleep(10); }
    throw new Error('no matching state push');
  };
  try {
    await sleep(600);
    const t0 = Date.now();
    writeCfg({ panels: ['widgets', 'approvals'], tiles: ['tokens'], widgets: [
      { id: 'ideas', title: 'Ideas', type: 'notes', tag: 'idea' },
      { id: 'answer', title: 'Answer', type: 'command', command: 'node -e "console.log(42)"', format: 'number', every: 30 },
    ] });
    const s1 = await waitFor(s => s.dash && s.dash.panels.join() === 'widgets,approvals', 3000);
    t.diagnostic(`config change → push: ${s1.at - t0} ms`);
    assert.deepEqual(s1.state.dash.tiles, ['tokens']);
    assert.equal(s1.state.widgets.find(w => w.id === 'answer').status, 'needs-approval');
    assert.deepEqual(s1.state.approvals.widgets.map(w => w.id), ['answer']);
    assert.equal((await fetch(`${d.info.url}/api/widgets/answer/approve`, { method: 'POST' })).status, 401);
    assert.equal((await d.post('/api/widgets/ideas/approve', {})).status, 404);
    assert.equal((await d.post('/api/widgets/answer/approve', {})).status, 200);
    const s2 = await waitFor(s => s.widgets && s.widgets.some(w => w.id === 'answer' && w.number === 42), 8000);
    assert.equal(s2.state.approvals.widgets.length, 0);
    writeCfg('{ broken');
    const s3 = await waitFor(s => s.dash && s.dash.errors.length > 0, 3000);
    assert.deepEqual(s3.state.dash.panels, lib.PANELS);
    assert.match(s3.state.dash.errors[0], /not valid JSON/);
  } finally { sse.destroy(); d.proc.kill(); fs.rmSync(CFG, { force: true }); }
});
