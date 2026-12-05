'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, execFileSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const VAULT = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-doctor-'));
fs.cpSync(SRC, path.join(VAULT, '.claude', 'harness'), { recursive: true, filter: s => path.basename(s) !== 'test' });
execFileSync('git', ['init', '-q'], { cwd: VAULT });
const HARNESS = path.join(VAULT, '.claude', 'harness');
const W = (rel, text) => { const p = path.join(VAULT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const doctor = (env = {}, ...flags) => {
  const r = spawnSync(process.execPath, [path.join(HARNESS, 'cli.js'), 'doctor', ...flags], { encoding: 'utf8', timeout: 120000, env: { ...process.env, HARNESS_DASHBOARD: 'off', CLAUDECODE: '', CLAUDE_CODE_SESSION_ID: '', ...env } });
  const out = flags.includes('--json') ? JSON.parse(r.stdout) : { text: r.stdout };
  return { code: r.status, ...out, get: name => (out.checks || []).find(c => c.name === name) };
};
const IN_SESSION = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 's-doc' };

test.after(() => { try { fs.rmSync(VAULT, { recursive: true, force: true, maxRetries: 5 }); } catch {} });

test('doctor fails when no hook recorded this session, and gives a fix for every problem', () => {
  const r = doctor(IN_SESSION, '--quick', '--json');
  assert.deepEqual(r.checks.map(c => c.name), ['node', 'hooks', 'hook errors', 'git', 'gh', 'chrome', 'npx', 'dashboard', 'tests']);
  assert.equal(r.get('node').level, 'ok');
  assert.equal(r.get('hooks').level, 'fail');
  assert.match(r.get('hooks').fix, process.platform === 'darwin' ? /launchctl config user path/ : /node/);
  assert.equal(r.get('tests').level, 'skip');
  assert.equal(r.get('dashboard').level, 'skip');
  for (const c of r.checks.filter(x => x.level === 'fail' || x.level === 'warn')) assert.ok(c.fix, c.name);
  assert.equal(r.code, 1);
});

test('hooks pass once this session has records; outside Claude Code they are skipped', () => {
  W('4 - Archives/sessions/s-doc/events.jsonl', '{"hook_event_name":"SessionStart"}\n{"hook_event_name":"UserPromptSubmit"}\n');
  const r = doctor(IN_SESSION, '--quick', '--json');
  assert.equal(r.get('hooks').level, 'ok');
  assert.match(r.get('hooks').text, /2 event/);
  assert.equal(r.code, r.checks.some(c => c.level === 'fail') ? 1 : 0);
  assert.equal(doctor({}, '--quick', '--json').get('hooks').level, 'skip');
});

test('recent hook errors and edit mode show as warnings', () => {
  W('.claude/state/hook-errors.log', `2020-01-01T00:00:00.000Z PreToolUse old\n${new Date().toISOString()} PreToolUse Error: boom\n    at stack line\n`);
  spawnSync(process.execPath, [path.join(HARNESS, 'cli.js'), 'edit', 'on']);
  const r = doctor(IN_SESSION, '--quick', '--json');
  assert.equal(r.get('hook errors').level, 'warn');
  assert.match(r.get('hook errors').text, /^1 hook error.*boom/);
  assert.equal(r.get('edit mode').level, 'warn');
  spawnSync(process.execPath, [path.join(HARNESS, 'cli.js'), 'edit', 'off']);
  assert.equal(doctor(IN_SESSION, '--quick', '--json').get('edit mode'), undefined);
});

test('the tests check runs the harness suite and reports failures', () => {
  W('.claude/harness/test/ok.test.js', "require('node:test')('ok', () => {});\n");
  const pass = doctor(IN_SESSION, '--json');
  assert.equal(pass.get('tests').level, 'ok');
  assert.match(pass.get('tests').text, /Tests pass \(1\)/);
  W('.claude/harness/test/bad.test.js', "require('node:test')('bad', () => { throw new Error('x'); });\n");
  const fail = doctor(IN_SESSION, '--json');
  assert.equal(fail.get('tests').level, 'fail');
  assert.match(fail.get('tests').text, /^1 of 2 harness tests fail/);
  assert.equal(fail.code, 1);
  const text = doctor(IN_SESSION).text;
  assert.match(text, /^✕ 1 of 2 harness tests fail/m);
  assert.match(text, /^ {4}fix: See which with: node --test/m);
});
