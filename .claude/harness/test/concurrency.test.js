'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync, execFileSync } = require('child_process');

const VAULT = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-conc-'));
fs.cpSync(path.resolve(__dirname, '..'), path.join(VAULT, '.claude', 'harness'), { recursive: true, filter: s => path.basename(s) !== 'test' });
execFileSync('git', ['init', '-q'], { cwd: VAULT });
const LIB = path.join(VAULT, '.claude', 'harness', 'lib.js');
const CLI = path.join(VAULT, '.claude', 'harness', 'cli.js');
const lib = require(LIB);
const W = (rel, text) => { const p = path.join(VAULT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const read = rel => fs.readFileSync(path.join(VAULT, rel), 'utf8');
const git = args => execFileSync('git', args, { cwd: VAULT, encoding: 'utf8' }).trim();
const step = status => `---\ntype: step\ntitle: Demo\nstatus: ${status}\nattempts: 0\n---\n# Demo\n\n## Evidence\n`;
const run = (code, env = {}) => new Promise((resolve, reject) => {
  const c = spawn(process.execPath, ['-e', `const lib = require(${JSON.stringify(LIB)});\n${code}`], { env: { ...process.env, HARNESS_DASHBOARD: 'off', ...env } });
  let out = '', err = '';
  c.stdout.on('data', d => { out += d; });
  c.stderr.on('data', d => { err += d; });
  c.on('close', exit => (exit === 0 ? resolve(out) : reject(new Error(err.trim() || `exit ${exit}`))));
});
const parallel = (n, code, env) => Promise.all(Array.from({ length: n }, (_, i) => run(code(i), env)));

test.after(() => { try { fs.rmSync(VAULT, { recursive: true, force: true, maxRetries: 5 }); } catch {} });

test('a cross-process lock makes read-modify-write exact', { timeout: 60000 }, async () => {
  await parallel(8, () => `for (let i = 0; i < 25; i++) lib.withLock('counter', () => { const f = lib.at('.claude/state/counter.json'); const v = lib.readJSON(f) || { n: 0 }; v.n++; lib.writeJSON(f, v); });`);
  assert.equal(lib.readJSON(lib.at('.claude/state/counter.json')).n, 200);
  assert.equal(fs.existsSync(lib.lockPath('counter')), false);
});

test('report counters survive concurrent subagent stops', { timeout: 60000 }, async () => {
  await parallel(16, i => `if (!lib.reportCheck({ agent_type: 'builder', agent_id: 'a${i % 8}', last_assistant_message: 'done' })) process.exit(5);`);
  const blocks = lib.readJSON(lib.at('.claude/state/report-blocks.json'));
  assert.deepEqual(Object.keys(blocks).sort(), ['a0', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7']);
  assert.ok(Object.values(blocks).every(n => n === 2));
  const outs = await parallel(6, () => `process.stdout.write(lib.reportCheck({ agent_type: 'verifier', agent_id: 'same', last_assistant_message: 'x' }) ? 'B' : '-');`);
  assert.equal(outs.join('').replace(/-/g, ''), 'BB');
});

test('concurrent step updates all survive', { timeout: 60000 }, async () => {
  const rel = '1 - Projects/p/steps/01-a.md';
  W(rel, step('doing'));
  await parallel(10, i => `lib.setFields(${JSON.stringify(rel)}, { field${i}: 'v${i}' });`);
  const data = lib.parseFM(read(rel)).data;
  for (let i = 0; i < 10; i++) assert.equal(data[`field${i}`], `v${i}`);
  assert.equal(data.status, 'doing');
  assert.match(read(rel), /## Evidence/);
});

test('only one agent wins a status transition; the other gets a stale error', { timeout: 60000 }, async () => {
  const rel = '1 - Projects/p/steps/02-b.md';
  W(rel, step('verify'));
  const set = to => run(`lib.setFields(${JSON.stringify(rel)}, { status: '${to}' }, { expect: { status: 'verify' } });`);
  const results = await Promise.allSettled([set('done'), set('fixing')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(results.find(r => r.status === 'rejected').reason.message, /expected status=verify but found status=(done|fixing)/);
});

test('stale edits are detected instead of overwritten', () => {
  const rel = '1 - Projects/p/steps/03-c.md';
  W(rel, step('todo'));
  assert.throws(() => lib.setFields(rel, { status: 'done' }, { expect: { status: 'verify' } }), e => e.code === 'ESTALE' && /found status=todo/.test(e.message));
  assert.equal(lib.parseFM(read(rel)).data.status, 'todo');
  const { version } = lib.setFields(rel, { status: 'doing' }, { expect: { status: 'todo' } });
  assert.equal(lib.projects().find(p => p.name === 'p').steps.find(s => s.id === '03-c').version, version);
  fs.appendFileSync(path.join(VAULT, rel), 'Edited by someone else.\n');
  assert.throws(() => lib.setFields(rel, { status: 'verify' }, { ifVersion: version }), e => e.code === 'ESTALE');
  assert.match(read(rel), /Edited by someone else/);
  const stale = spawnSync(process.execPath, [CLI, 'set', rel, 'status=done', '--expect', 'status=verify'], { encoding: 'utf8' });
  assert.equal(stale.status, 3);
  assert.match(stale.stderr, /expected status=verify but found status=doing/);
  const ok = spawnSync(process.execPath, [CLI, 'set', rel, 'status=verify', '--expect', 'status=doing'], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /version [0-9a-f]{12}/);
  assert.equal(lib.replaceIfUnchanged(path.join(VAULT, rel), 'not what is on disk', 'x'), false);
  assert.match(read(rel), /status: verify[\s\S]*Edited by someone else/);
});

test('stale locks from dead owners are broken; live locks time out', () => {
  const dead = Number(spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);
  fs.mkdirSync(path.dirname(lib.lockPath('t1')), { recursive: true });
  fs.writeFileSync(lib.lockPath('t1'), JSON.stringify({ token: 'old', pid: dead, at: new Date().toISOString() }));
  const t0 = Date.now();
  assert.equal(lib.withLock('t1', () => 'ran'), 'ran');
  assert.ok(Date.now() - t0 < 2000);
  fs.writeFileSync(lib.lockPath('t2'), JSON.stringify({ token: 'live', pid: process.pid, at: new Date().toISOString() }));
  assert.throws(() => lib.withLock('t2', () => {}, { timeout: 200 }), e => e.code === 'ELOCKED');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(lib.lockPath('t2'), old, old);
  assert.equal(lib.withLock('t2', () => 'ran', { stale: 30000 }), 'ran');
});

test('concurrent wiki snapshots keep one linear history with every edit', { timeout: 60000 }, async () => {
  for (let i = 0; i < 4; i++) W(`2 - Wiki/questions/Q${i}.md`, `# Q${i}\n`);
  await parallel(4, i => `require('fs').appendFileSync(lib.at('2 - Wiki/questions/Q${i}.md'), 'edit ${i}\\n'); lib.snapshotWiki('p${i}');`);
  const commits = git(['rev-list', '--parents', 'refs/wiki/history']).split('\n');
  assert.ok(commits.length >= 1 && commits.length <= 4);
  assert.ok(commits.every(l => l.split(' ').length <= 2), 'every snapshot has at most one parent');
  for (let i = 0; i < 4; i++) assert.match(git(['show', `refs/wiki/history:2 - Wiki/questions/Q${i}.md`]), new RegExp(`edit ${i}`));
  assert.equal(fs.existsSync(path.join(VAULT, '.git', 'wiki-history.index.lock')), false);
  assert.equal(lib.readText(lib.at('.claude/state/hook-errors.log')), null);
  fs.writeFileSync(path.join(VAULT, '.git', 'wiki-history.index.lock'), '');
  W('2 - Wiki/questions/Q9.md', '# after a crashed snapshot\n');
  assert.ok(lib.snapshotWiki('after crash'));
});

test('concurrent record appends keep every line intact', { timeout: 60000 }, async () => {
  await parallel(8, i => `for (let k = 0; k < 50; k++) lib.record({ session_id: 'conc', hook_event_name: 'PreToolUse', n: ${i} * 1000 + k, tool_input: { command: 'x'.repeat(3000) } });`);
  const lines = read('4 - Archives/sessions/conc/events.jsonl').trim().split('\n');
  assert.equal(lines.length, 400);
  assert.equal(new Set(lines.map(l => JSON.parse(l).n)).size, 400);
});

test('identical sources captured concurrently are stored once', { timeout: 60000 }, async () => {
  W('0 - Inbox/same.txt', 'same bytes');
  const outs = await parallel(6, () => `process.stdout.write(lib.addSource('0 - Inbox/same.txt').raw);`);
  assert.equal(new Set(outs).size, 1);
  assert.equal(fs.readdirSync(lib.at(lib.DIR.raw)).length, 1);
});

test('concurrent session starts launch exactly one dashboard', { timeout: 60000 }, async () => {
  const outs = await parallel(4, () => `lib.ensureDashboard().then(d => process.stdout.write(String(d && d.pid)));`, { HARNESS_PORT: '0' });
  try {
    assert.equal(new Set(outs).size, 1, `pids: ${outs.join(', ')}`);
    assert.equal(String(lib.readJSON(lib.dashFile()).pid), outs[0]);
  } finally {
    for (const pid of new Set(outs)) { try { process.kill(Number(pid)); } catch {} }
  }
});
