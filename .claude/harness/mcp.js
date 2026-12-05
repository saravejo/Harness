#!/usr/bin/env node
'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

// Windows refuses to spawn npx.cmd without a shell, and apps opened from the macOS Dock often lack npx on PATH.
function npx(node = process.execPath) {
  const dir = path.dirname(node);
  const cli = [path.join(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js'), path.join(dir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npx-cli.js')].find(f => fs.existsSync(f));
  if (cli) return { command: node, args: [cli] };
  if (process.platform === 'win32') return { command: process.env.ComSpec || 'cmd.exe', args: ['/d', '/c', 'npx'] };
  return { command: 'npx', args: [] };
}

if (require.main === module) {
  const [pkg, ...rest] = process.argv.slice(2);
  if (!pkg) {
    console.error('usage: node .claude/harness/mcp.js <package@version> [server args...]');
    process.exit(2);
  }
  const { command, args } = npx();
  const child = spawn(command, [...args, '-y', pkg, ...rest], { stdio: 'inherit', windowsHide: true });
  child.on('error', e => {
    console.error(`mcp.js: could not start npx (${e.message}). Install Node.js 20+ with npm, then run /setup in Claude Code.`);
    process.exit(1);
  });
  child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => child.kill(s));
}

module.exports = { npx };
