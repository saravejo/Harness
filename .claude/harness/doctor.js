'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const lib = require('./lib');
const { npx } = require('./mcp');

const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, timeout: 20000, ...opts });
const check = (name, level, text, fix) => ({ name, level, text, ...(fix && { fix }) });
const DAY = 864e5;
const RECENT = 15 * 6e4;
const NODE_FIX = 'Install Node.js 20 or newer from https://nodejs.org (macOS: brew install node), then quit and reopen Claude Code.';

const which = name => (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  .map(d => path.join(d, process.platform === 'win32' ? `${name}.exe` : name)).find(f => fs.existsSync(f));

function nodeCheck() {
  const where = which('node');
  const r = where && run(where, ['-p', 'process.versions.node']);
  if (!r || r.status !== 0) return check('node', 'fail', '`node` is not on the PATH that Claude Code gives its commands.', NODE_FIX);
  const version = r.stdout.trim();
  if (Number(version.split('.')[0]) < 20) return { ...check('node', 'fail', `Node ${version} at ${where} is too old: the harness needs Node 20+.`, NODE_FIX), where };
  return { ...check('node', 'ok', `Node ${version} at ${where}`), where };
}

function recentEvents() {
  try {
    return fs.readdirSync(lib.at(lib.DIR.sessions)).some(d => {
      try { return Date.now() - fs.statSync(path.join(lib.at(lib.DIR.sessions), d, 'events.jsonl')).mtimeMs < RECENT; } catch { return false; }
    });
  } catch { return false; }
}

function hooksCheck(node) {
  if (process.env.CLAUDECODE !== '1') return check('hooks', 'skip', 'Run /setup inside Claude Code to check that its hooks fire.');
  const sid = process.env.CLAUDE_CODE_SESSION_ID;
  const text = sid ? lib.readText(path.join(lib.sessionDir(sid), 'events.jsonl')) : null;
  const n = text ? text.split('\n').filter(Boolean).length : 0;
  if (n) return check('hooks', 'ok', `Hooks are firing: ${n} event(s) recorded for this session`);
  if (!sid && recentEvents()) return check('hooks', 'ok', 'Hooks are firing: a session was recorded in the last 15 minutes');
  const dir = node && node.where ? path.dirname(node.where) : '/opt/homebrew/bin';
  const fix = {
    darwin: `Apps opened from the Dock often can't see Homebrew or nvm, so Claude Code can't find \`node\`. Make it visible to apps, then restart the Mac:\n  sudo launchctl config user path "${dir}:/usr/bin:/bin:/usr/sbin:/sbin"\nOr start Claude Code from Terminal with: claude`,
    win32: `Make sure \`node\` (Node.js 20+, https://nodejs.org) is on your user PATH, then quit and reopen Claude Code.`,
  }[process.platform] || 'Make sure `node` (Node.js 20+) is on the PATH of the shell that starts claude, then restart Claude Code.';
  return check('hooks', 'fail', 'No hook has recorded this session, so the guards and the session records are off.', `${fix}\nIf node is fine, check that you trusted this folder when Claude Code asked: hooks never run in an untrusted folder.`);
}

function hookErrorsCheck() {
  const lines = (lib.readText(lib.at(lib.DIR.state, 'hook-errors.log')) || '').split('\n').filter(l => /^\d{4}-/.test(l) && Date.now() - Date.parse(l.slice(0, 24)) < DAY);
  if (!lines.length) return check('hook errors', 'ok', 'No hook errors in the last 24 h');
  return check('hook errors', 'warn', `${lines.length} hook error(s) in the last 24 h, latest: ${lib.clip(lines[lines.length - 1].slice(25), 160)}`, 'Read .claude/state/hook-errors.log; /audit (tooling) turns recurring errors into fixes.');
}

function gitCheck() {
  const r = run('git', ['--version']);
  if (r.status === 0) return check('git', 'ok', r.stdout.trim());
  return check('git', 'fail', 'Git is missing: wiki history and project repositories need it.', 'Install Git from https://git-scm.com (macOS: xcode-select --install), then restart Claude Code.');
}

function ghCheck() {
  const r = run('gh', ['auth', 'status']);
  if (r.error && r.error.code === 'ENOENT') return check('gh', 'warn', 'GitHub CLI (gh) is not installed: /build cannot open pull requests.', 'Install it from https://cli.github.com (macOS: brew install gh), then run: gh auth login');
  if (r.status !== 0) return check('gh', 'warn', `GitHub CLI is not signed in${r.error ? ` (${r.error.message})` : ''}.`, 'Run: gh auth login');
  return check('gh', 'ok', 'GitHub CLI is signed in');
}

function chromeCheck() {
  const e = process.env;
  const candidates = {
    darwin: ['/Applications/Google Chrome.app', path.join(os.homedir(), 'Applications', 'Google Chrome.app')],
    win32: [e.ProgramFiles, e['ProgramFiles(x86)'], e.LOCALAPPDATA].filter(Boolean).map(d => path.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')),
  }[process.platform] || ['/opt/google/chrome/chrome'];
  const found = candidates.find(p => fs.existsSync(p));
  if (found) return check('chrome', 'ok', `Chrome at ${found}`);
  return check('chrome', 'warn', 'Google Chrome was not found, so browser testing with the chrome-devtools MCP server cannot run.', `Install Google Chrome from https://www.google.com/chrome/${process.platform === 'darwin' ? ' and drag it into /Applications' : ''}.`);
}

function npxCheck() {
  const n = npx();
  if (n.command === process.execPath) return check('npx', 'ok', `MCP servers start with ${n.args[0]}`);
  const r = run(n.command, [...n.args, '--version']);
  if (r.status === 0) return check('npx', 'ok', `MCP servers start with npx ${r.stdout.trim()} from PATH`);
  return check('npx', 'warn', 'npx was not found, so the chrome-devtools MCP server cannot start.', 'Install npm, which comes with Node.js from https://nodejs.org, then restart Claude Code.');
}

async function dashboardCheck() {
  if (process.env.HARNESS_DASHBOARD === 'off') return check('dashboard', 'skip', 'Dashboard auto-start is off (HARNESS_DASHBOARD=off); start it with /dashboard.');
  const d = lib.readJSON(lib.dashFile());
  if (d && await lib.pingDashboard(d)) return check('dashboard', 'ok', `Dashboard at ${d.url}`);
  return check('dashboard', 'warn', 'The dashboard is not running.', 'Start it with /dashboard (or: node .claude/harness/cli.js dashboard). New sessions start it too.');
}

function testsCheck(quick) {
  if (quick) return check('tests', 'skip', 'Tests skipped (--quick).');
  // Inside another test run, NODE_TEST_CONTEXT makes node --test report to that parent instead of printing a summary.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const r = run(process.execPath, ['--test', '--test-reporter=tap', path.join(__dirname, 'test')], { timeout: 600000, env: { ...env, HARNESS_DASHBOARD: 'off' } });
  const num = k => Number((new RegExp(`^# ${k} (\\d+)`, 'm').exec(r.stdout || '') || [])[1] || 0);
  if (r.status === 0 && num('tests')) return check('tests', 'ok', `Tests pass (${num('tests')})`);
  const bad = num('fail') + num('cancelled');
  return check('tests', 'fail', `${bad || 'Some'} of ${num('tests') || '?'} harness tests fail${r.error ? ` (${r.error.message})` : ''}.`, 'See which with: node --test .claude/harness/test/');
}

async function doctor({ quick = false } = {}) {
  const node = nodeCheck();
  const checks = [node, hooksCheck(node), hookErrorsCheck(), gitCheck(), ghCheck(), chromeCheck(), npxCheck(), await dashboardCheck(), testsCheck(quick)];
  const edit = lib.editMode();
  if (edit) checks.push(check('edit mode', 'warn', `Edit mode is ON (since ${edit.since}): the harness rules are suspended.`, 'Turn it off when you are done adapting the harness: /harness-edit off'));
  const failures = checks.filter(c => c.level === 'fail').length;
  const warnings = checks.filter(c => c.level === 'warn').length;
  const mark = { ok: '✓', warn: '!', fail: '✕', skip: '-' };
  const lines = [`Harness doctor · ${process.platform} ${process.arch} · ${lib.ROOT}`];
  for (const c of checks) {
    lines.push(`${mark[c.level]} ${c.text}`);
    if (c.fix) lines.push(...c.fix.split('\n').map((l, i) => `    ${i ? '' : 'fix: '}${l}`));
  }
  lines.push(failures ? `${failures} failure(s), ${warnings} warning(s). Fix the ✕ lines first, then run /setup again.`
    : warnings ? `No failures, ${warnings} warning(s): the harness works, and each ! line names a feature that is limited until fixed.`
      : 'All checks passed: the harness is ready.');
  return { checks, failures, warnings, text: lines.join('\n') };
}

module.exports = { doctor };
