'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const MCP = path.resolve(__dirname, '..', 'mcp.js');
const ROOT = path.resolve(__dirname, '..', '..', '..');
const { npx } = require(MCP);
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-mcp-'));
const PKG = path.join(TMP, 'fake-mcp');
fs.mkdirSync(PKG);
fs.writeFileSync(path.join(PKG, 'package.json'), JSON.stringify({ name: 'fake-mcp', version: '1.0.0', bin: { 'fake-mcp': 'index.js' } }));
fs.writeFileSync(path.join(PKG, 'index.js'), "#!/usr/bin/env node\nprocess.stdin.once('data', d => { process.stdout.write(JSON.stringify({ args: process.argv.slice(2), got: String(d).trim() })); process.exit(3); });\n");
const ENV = { ...process.env, npm_config_cache: path.join(TMP, 'cache'), npm_config_offline: 'true', npm_config_update_notifier: 'false' };
const run = (command, args, input) => spawnSync(command, args, { input, env: ENV, encoding: 'utf8', timeout: 60000, windowsHide: true });

test.after(() => { try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }); } catch {} });

test('the launcher starts an MCP package through npx with stdio and exit code intact', () => {
  const r = run(process.execPath, [MCP, PKG, '--flag', 'two words'], 'ping\n');
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { args: ['--flag', 'two words'], got: 'ping' });
  const usage = run(process.execPath, [MCP]);
  assert.equal(usage.status, 2);
  assert.match(usage.stderr, /usage/);
});

test('npx runs beside the running Node, else from PATH', t => {
  const near = npx();
  if (near.command === process.execPath) assert.ok(fs.existsSync(near.args[0]));
  const far = npx(path.join(TMP, 'bin', 'node'));
  assert.equal(far.command, process.platform === 'win32' ? process.env.ComSpec || 'cmd.exe' : 'npx');
  if (run(far.command, [...far.args, '--version']).status !== 0) return t.skip('npx is not on PATH');
  const r = run(far.command, [...far.args, '-y', PKG, 'x y'], 'pong\n');
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { args: ['x y'], got: 'pong' });
});

test('.mcp.json starts chrome-devtools through the launcher with node', t => {
  const s = JSON.parse(fs.readFileSync(path.join(ROOT, '.mcp.json'), 'utf8')).mcpServers['chrome-devtools'];
  if (!s) return t.skip('no chrome-devtools server configured');
  assert.equal(s.command, 'node');
  for (const dir of [ROOT, '.']) assert.equal(path.resolve(ROOT, s.args[0].replace('${CLAUDE_PROJECT_DIR:-.}', dir)), MCP);
});
