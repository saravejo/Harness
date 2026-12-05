#!/usr/bin/env node
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const lib = require('./lib');

const ACTIONS = [
  { re: /^1 - Projects\/[^/]+\/plan\.md$/, statuses: ['approved', 'draft', 'building', 'done'] },
  { re: /^1 - Projects\/[^/]+\/steps\/[^/]+\.md$/, statuses: ['todo'] },
  { re: /^0 - Inbox\/[^/]+\.md$/, statuses: ['accepted', 'dismissed', 'open'], type: 'suggestion' },
];

function serve() {
  const token = crypto.randomBytes(16).toString('hex');
  const clients = new Set();
  const approvals = new Map();
  const records = new lib.Records();
  let stateJSON = '{}';

  const pending = () => [...approvals.values()].map(({ waiters, timer, ...a }) => a);
  const commands = new Map();
  const runDueCommands = () => {
    for (const w of lib.dashboardConfig().widgets) {
      if (w.type !== 'command' || !w.approved) continue;
      const key = lib.versionOf(`${w.command}|${w.format}|${w.timeout}`);
      let c = commands.get(w.id);
      if (!c || c.key !== key) { c = { key, ranAt: 0, running: false, result: null }; commands.set(w.id, c); }
      if (c.running || Date.now() - c.ranAt < w.every * 1000) continue;
      c.running = true;
      lib.runWidgetCommand(w).then(r => { c.result = r; c.ranAt = Date.now(); c.running = false; rebuild(); });
    }
  };
  const results = () => new Map([...commands].map(([id, c]) => [id, c.result || { status: 'pending' }]));
  let rebuilds = 0;
  const rebuild = force => {
    rebuilds++;
    try {
      runDueCommands();
      const json = JSON.stringify({ ...lib.dashboardState(records, pending(), results()), viewers: clients.size });
      if (!force && json === stateJSON) return;
      stateJSON = json;
      for (const c of clients) c.write(`event: state\ndata: ${json}\n\n`);
    } catch (e) { lib.logError('dashboard', e); }
  };
  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer' });
    res.end(typeof body === 'string' ? body : JSON.stringify(body));
  };
  const readBody = req => new Promise(resolve => {
    let s = '';
    req.on('data', c => { s += c; if (s.length > 1e6) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } });
  });
  const note = (sid, data) => { try { lib.record({ session_id: sid || '_dashboard', hook_event_name: 'DashboardDecision', ...data }); } catch {} };
  const settle = (a, decision, message = '') => {
    clearTimeout(a.timer);
    for (const w of a.waiters) if (!w.writableEnded) send(w, 200, { decision, message });
    approvals.delete(a.id);
    rebuild(true);
  };
  const MAX_HOLD = 110e3;
  const arm = (a, until) => {
    a.deadline = Math.min(a.start + MAX_HOLD, until);
    clearTimeout(a.timer);
    a.timer = setTimeout(() => settle(a, null), Math.max(0, a.deadline - Date.now()));
  };
  const reason = s => (typeof s === 'string' ? s.trim().slice(0, 4000) : '');

  const server = http.createServer(async (req, res) => {
    try {
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(req.headers.host || '')) return send(res, 403, { error: 'host' });
      const url = new URL(req.url, 'http://localhost');
      const p = url.pathname;
      if (req.method === 'GET' && p === '/') return send(res, 200, fs.readFileSync(path.join(__dirname, 'dashboard.html'), 'utf8').replace('__TOKEN__', token), 'text/html; charset=utf-8');
      if (p === '/api/ping') return send(res, 200, { ok: true, pid: process.pid, rebuilds, watchers: watchers.size, cpu: process.cpuUsage() });
      if ((req.headers['x-harness-token'] || url.searchParams.get('token')) !== token) return send(res, 401, { error: 'token' });

      if (req.method === 'GET' && p === '/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
        res.write(`retry: 2000\nevent: state\ndata: ${stateJSON}\n\n`);
        clients.add(res);
        res.on('close', () => { clients.delete(res); rebuild(); });
        return rebuild();
      }
      if (req.method === 'GET' && p === '/api/state') return send(res, 200, stateJSON);
      if (req.method === 'GET' && p === '/api/event') {
        const d = lib.eventDetail(url.searchParams.get('sid'), url.searchParams.get('n'));
        return d ? send(res, 200, d) : send(res, 404, { error: 'no such event' });
      }
      if (req.method === 'GET' && p === '/api/detail') {
        const d = lib.approvalDetail(url.searchParams.get('path'));
        return d ? send(res, 200, d) : send(res, 404, { error: 'not an approval file' });
      }

      if (req.method === 'POST' && p === '/api/approvals') {
        const b = await readBody(req);
        if (!clients.size) return send(res, 200, { id: null, viewers: 0 });
        const a = { id: crypto.randomUUID(), ts: new Date().toISOString(), start: Date.now(), session_id: b.session_id || '', agent_type: b.agent_type || '', tool_name: b.tool_name || '', tool_input: b.tool_input || {}, cwd: b.cwd || '', waiters: [], timer: null };
        approvals.set(a.id, a);
        arm(a, a.start + MAX_HOLD);
        rebuild(true);
        return send(res, 200, { id: a.id, viewers: clients.size });
      }
      let m = /^\/api\/approvals\/([\w-]+)\/wait$/.exec(p);
      if (req.method === 'GET' && m) {
        const a = approvals.get(m[1]);
        if (!a) return send(res, 200, { decision: null });
        const secs = Math.max(1, Number(url.searchParams.get('seconds')) || 45);
        a.waiters.push(res);
        if (!a.held) arm(a, Date.now() + secs * 1000);
        res.on('close', () => { if (approvals.has(a.id) && !res.writableEnded) settle(a, null); });
        return;
      }
      m = /^\/api\/approvals\/([\w-]+)\/hold$/.exec(p);
      if (req.method === 'POST' && m) {
        const a = approvals.get(m[1]);
        if (!a) return send(res, 404, { error: 'This request was already answered or timed out.' });
        a.held = true;
        arm(a, Date.now() + 90e3);
        rebuild(true);
        return send(res, 200, { ok: true, deadline: a.deadline });
      }
      m = /^\/api\/approvals\/([\w-]+)$/.exec(p);
      if (req.method === 'POST' && m) {
        const a = approvals.get(m[1]);
        const b = await readBody(req);
        if (!a) return send(res, 404, { error: 'This request was already answered or timed out.' });
        if (!['allow', 'deny'].includes(b.decision)) return send(res, 400, { error: 'decision must be allow or deny' });
        const why = b.decision === 'deny' ? reason(b.message) : '';
        note(a.session_id, { agent_type: a.agent_type, tool_name: a.tool_name, tool_input: a.tool_input, decision: b.decision, message: why });
        settle(a, b.decision, b.decision === 'deny' ? (why ? `Denied on the harness dashboard: ${why}` : 'Denied from the harness dashboard.') : '');
        return send(res, 200, { ok: true });
      }
      m = /^\/api\/widgets\/([a-z0-9-]+)\/approve$/.exec(p);
      if (req.method === 'POST' && m) {
        const w = lib.approveWidget(m[1]);
        if (!w) return send(res, 404, { error: 'No command widget with that id in .claude/dashboard.config.json.' });
        note('_dashboard', { decision: 'approve-widget', widget: w.id, command: w.command });
        rebuild(true);
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && p === '/api/action') {
        const b = await readBody(req);
        const r = String(b.path || '').replace(/\\/g, '/');
        const rule = ACTIONS.find(x => x.re.test(r));
        if (!rule || r.includes('..') || !rule.statuses.includes(b.status)) return send(res, 400, { error: 'action not allowed' });
        const text = lib.readText(lib.at(r));
        if (text === null) return send(res, 404, { error: 'file not found' });
        if (rule.type && lib.parseFM(text).data.type !== rule.type) return send(res, 400, { error: 'wrong note type' });
        const why = reason(b.note);
        try {
          lib.setFields(r, { status: b.status }, {
            expect: typeof b.expect === 'string' ? { status: b.expect } : {},
            append: why ? { heading: 'Review notes', text: lib.reviewNote(b.expect, b.status, why) } : undefined,
          });
        } catch (e) {
          if (e.code !== 'ESTALE' && e.code !== 'ELOCKED') throw e;
          rebuild(true);
          return send(res, e.code === 'ESTALE' ? 409 : 503, { error: e.message });
        }
        note('_dashboard', { path: r, decision: b.status, expected: b.expect || '', message: why });
        rebuild(true);
        return send(res, 200, { ok: true });
      }
      send(res, 404, { error: 'not found' });
    } catch (e) {
      lib.logError('dashboard request', e);
      if (!res.headersSent) send(res, 500, { error: 'internal error' });
    }
  });

  const base = process.env.HARNESS_PORT !== undefined ? Number(process.env.HARNESS_PORT) : 4317;
  let port = base;
  server.on('error', e => {
    if (e.code === 'EADDRINUSE' && base && port < base + 20) return server.listen(++port, '127.0.0.1');
    lib.logError('dashboard listen', e);
    process.exit(1);
  });
  server.on('listening', () => {
    const { port: actual } = server.address();
    const url = `http://127.0.0.1:${actual}`;
    lib.writeJSON(lib.dashFile(), { pid: process.pid, port: actual, url, token, started: new Date().toISOString() });
    rebuild(true);
    process.stdout.write(`Harness dashboard: ${url}\n`);
  });
  server.listen(port, '127.0.0.1');
  const IGNORE = /(^|[\\/])(wiki-index\.json|dashboard\.json|locks|node_modules|\.git|\.worktrees|repo)([\\/]|$)|\.(tmp|stale|lock)$/;
  const watchers = new Map();
  let debounce = null;
  const schedule = () => { clearTimeout(debounce); debounce = setTimeout(() => { syncWatchers(); rebuild(); }, 150); };
  function watchDir(dir, recursive, only) {
    const key = `${dir}|${recursive}`;
    if (watchers.has(key)) return;
    try {
      const w = fs.watch(lib.at(dir), { recursive }, (type, name) => { if (only ? String(name) === only : !name || !IGNORE.test(String(name))) schedule(); });
      w.on('error', () => { w.close(); watchers.delete(key); });
      watchers.set(key, w);
    } catch {}
  }
  function syncWatchers() {
    watchDir(lib.DIR.state, false);
    watchDir('.claude', false, path.basename(lib.DASH_CONFIG));
    for (const d of [lib.DIR.inbox, lib.DIR.wiki, lib.DIR.sessions]) watchDir(d, true);
    watchDir(lib.DIR.projects, false);
    let names = [];
    try { names = fs.readdirSync(lib.at(lib.DIR.projects), { withFileTypes: true }).filter(e => e.isDirectory() && !/^[._]/.test(e.name)).map(e => e.name); } catch {}
    for (const n of names) { watchDir(`${lib.DIR.projects}/${n}`, false); watchDir(`${lib.DIR.projects}/${n}/steps`, false); }
  }
  for (const d of [lib.DIR.state, lib.DIR.inbox, lib.DIR.projects, lib.DIR.wiki, lib.DIR.sessions]) fs.mkdirSync(lib.at(d), { recursive: true });
  syncWatchers();
  setInterval(() => { syncWatchers(); rebuild(); }, 10e3);
  setInterval(() => { for (const c of clients) c.write(': ping\n\n'); }, 20e3);
  process.on('exit', () => {
    const cur = lib.readJSON(lib.dashFile());
    if (cur && cur.pid === process.pid) { try { fs.rmSync(lib.dashFile()); } catch {} }
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(sig, () => process.exit(0));
}

if (process.argv.includes('--ensure')) lib.ensureDashboard().then(d => process.stdout.write(`${d ? d.url : 'dashboard failed to start'}\n`));
else serve();
