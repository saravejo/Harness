'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { execFileSync, spawn, exec } = require('child_process');
const { StringDecoder } = require('string_decoder');

const ROOT = path.resolve(__dirname, '..', '..');
const DIR = {
  inbox: '0 - Inbox',
  projects: '1 - Projects',
  wiki: '2 - Wiki',
  resources: '3 - Resources',
  raw: '3 - Resources/raw',
  archives: '4 - Archives',
  sessions: '4 - Archives/sessions',
  audits: '4 - Archives/audits',
  state: '.claude/state',
};
const ATOMIC_WORDS = Number(process.env.HARNESS_ATOMIC_WORDS || 400);
const at = (...p) => path.join(ROOT, ...p);
const today = () => new Date().toISOString().slice(0, 10);
function realish(p) {
  const tail = [];
  let cur = path.resolve(p);
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...tail.reverse()); } catch {}
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(p);
    tail.push(path.basename(cur));
    cur = up;
  }
}
const REAL_ROOT = realish(ROOT);
const CASE_INSENSITIVE = (() => {
  const i = REAL_ROOT.search(/[a-z][^a-z]*$/i);
  if (i < 0) return process.platform === 'win32' || process.platform === 'darwin';
  const c = REAL_ROOT[i];
  const flipped = REAL_ROOT.slice(0, i) + (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()) + REAL_ROOT.slice(i + 1);
  return fs.existsSync(flipped);
})();
const fold = s => (CASE_INSENSITIVE ? String(s).toLowerCase() : String(s));
function relTo(root, abs) {
  const pre = root.endsWith(path.sep) ? root : root + path.sep;
  if (fold(abs) === fold(root)) return '';
  if (fold(abs).startsWith(fold(pre))) return abs.slice(pre.length).split(path.sep).join('/');
  return path.relative(root, abs).split(path.sep).join('/');
}
const rel = (p, base = ROOT) => relTo(ROOT, path.resolve(base, String(p)));
const vaultRel = (p, base = ROOT) => relTo(REAL_ROOT, realish(path.resolve(base, String(p))));
const under = (r, dir) => fold(r) === fold(dir) || fold(r).startsWith(fold(dir) + '/');
const clip = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const arr = v => (Array.isArray(v) ? v : v ? [v] : []);
const sleep = ms => new Promise(r => setTimeout(r, ms));

function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }
function readJSON(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } }
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const BUSY = new Set(['EEXIST', 'EPERM', 'EBUSY', 'EACCES']);
const fail = (code, message) => Object.assign(new Error(message), { code });
function writeFile(p, s) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, s);
  for (let i = 0; ; i++) {
    try { fs.renameSync(tmp, p); return; } catch (e) {
      if (i >= 20 || !BUSY.has(e.code)) { fs.rmSync(tmp, { force: true }); throw e; }
      pause(5 + i * 5);
    }
  }
}
const writeJSON = (p, v) => writeFile(p, JSON.stringify(v));
function replaceIfUnchanged(p, before, after) {
  if (readText(p) !== before) return false;
  writeFile(p, after);
  return true;
}
const versionOf = text => crypto.createHash('sha256').update(text).digest('hex').slice(0, 12);

const lockPath = name => at(DIR.state, 'locks', `${String(name).replace(/[^\w.-]+/g, '_')}.lock`);
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
function breakIfStale(file, staleMs) {
  let st, seen = null;
  try { st = fs.statSync(file); } catch { return; }
  try { seen = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const dead = seen && seen.pid && !alive(seen.pid);
  if (!dead && Date.now() - st.mtimeMs < staleMs) return;
  const grave = `${file}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.stale`;
  try { fs.renameSync(file, grave); } catch { return; }
  let moved = null;
  try { moved = JSON.parse(fs.readFileSync(grave, 'utf8')); } catch {}
  if (seen && moved && moved.token !== seen.token) { try { fs.linkSync(grave, file); } catch {} }
  fs.rmSync(grave, { force: true });
}
function lock(name, { timeout = 5000, stale = 30000 } = {}) {
  const file = lockPath(name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const token = `${process.pid}-${crypto.randomBytes(6).toString('hex')}`;
  const deadline = Date.now() + timeout;
  for (let i = 0; ; i++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ token, pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' });
      return () => { try { if (JSON.parse(fs.readFileSync(file, 'utf8')).token === token) fs.rmSync(file); } catch {} };
    } catch (e) { if (!BUSY.has(e.code)) throw e; }
    breakIfStale(file, stale);
    if (Date.now() > deadline) throw fail('ELOCKED', `"${name}" is locked by another process; retry shortly.`);
    pause(Math.min(40, 2 + i * 2) + Math.random() * 6);
  }
}
function withLock(name, fn, opts) {
  const release = lock(name, opts);
  try { return fn(); } finally { release(); }
}
function append(p, v) { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.appendFileSync(p, JSON.stringify(v) + '\n'); }
function logError(where, err) {
  try { fs.mkdirSync(at(DIR.state), { recursive: true }); fs.appendFileSync(at(DIR.state, 'hook-errors.log'), `${new Date().toISOString()} ${where} ${(err && err.stack) || err}\n`); } catch {}
}

function walk(dir, out = [], skip = () => false) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (skip(p, e)) continue;
    if (e.isDirectory()) walk(p, out, skip); else out.push(p);
  }
  return out;
}
const mdFiles = dir => walk(dir).filter(f => f.endsWith('.md'));

const FM = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
function unquote(s) {
  s = String(s).trim();
  if (/^".*"$/.test(s)) { try { return JSON.parse(s); } catch {} }
  return s.replace(/^'(.*)'$/, '$1');
}
function parseFM(text) {
  text = text || '';
  const m = FM.exec(text);
  if (!m) return { data: {}, body: text };
  const data = {};
  let key = null;
  for (const line of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s*(.*)$/.exec(line);
    if (item && key) { if (!Array.isArray(data[key])) data[key] = []; data[key].push(unquote(item[1])); continue; }
    const kv = /^([\w-]+):(?:\s+(.*))?$/.exec(line);
    if (!kv) continue;
    key = kv[1];
    const v = (kv[2] || '').trim();
    data[key] = v === '' ? '' : v.startsWith('[') && v.endsWith(']') && !v.startsWith('[[') ? v.slice(1, -1).split(',').map(unquote).filter(Boolean) : unquote(v);
  }
  return { data, body: text.slice(m[0].length) };
}
const yamlScalar = v => { const s = String(v ?? ''); return s === '' || /^[[\]{}>|*&!%@`'"#,?:-]|: | #|^\s|\s$/.test(s) ? JSON.stringify(s) : s; };
const yamlValue = v => (Array.isArray(v) ? (v.length ? '\n' + v.map(x => `  - ${yamlScalar(x)}`).join('\n') : ' []') : ' ' + yamlScalar(v));
function setFM(text, fields) {
  const m = FM.exec(text);
  let head = m ? m[1].replace(/\r\n/g, '\n') : '';
  const body = m ? text.slice(m[0].length) : text;
  for (const [k, v] of Object.entries(fields)) {
    const line = `${k}:${yamlValue(v)}`;
    const re = new RegExp(`^${k}:.*(\\n[ \\t]+-.*)*`, 'm');
    head = re.test(head) ? head.replace(re, () => line) : (head ? head + '\n' : '') + line;
  }
  return `---\n${head}\n---\n${body}`;
}
const escapeRe = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function appendToSection(text, heading, block) {
  const m = new RegExp(`^##[ \\t]+${escapeRe(heading)}[ \\t]*$`, 'm').exec(text);
  if (!m) return `${text.replace(/\s*$/, '')}\n\n## ${heading}\n\n${block}\n`;
  const start = m.index + m[0].length;
  const next = /^#{1,2}[ \t]/m.exec(text.slice(start));
  const end = next ? start + next.index : text.length;
  const body = text.slice(start, end).replace(/\s*$/, '');
  return `${text.slice(0, start)}${body ? body + '\n' : '\n\n'}${block}\n${next ? '\n' + text.slice(end) : ''}`;
}
function reviewNote(from, to, text) {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  const lines = String(text).trim().split(/\r?\n/).map(l => l.trimEnd());
  return `- ${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())} · ${from || '?'} → ${to} · ${lines[0]}${lines.slice(1).map(l => `\n  ${l}`).join('')}`;
}
function setFields(file, fields, { expect = {}, ifVersion, append } = {}) {
  const p = path.resolve(ROOT, file);
  const r = rel(p);
  return withLock(`file-${versionOf(fold(vaultRel(p)))}`, () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const text = readText(p);
      if (text === null) throw new Error(`not found: ${r}`);
      if (ifVersion && ifVersion !== versionOf(text)) throw fail('ESTALE', `${r} changed since version ${ifVersion} (now ${versionOf(text)}). Re-read it, then retry.`);
      const data = parseFM(text).data;
      const bad = Object.entries(expect).filter(([k, v]) => String(data[k] ?? '') !== String(v));
      if (bad.length) throw fail('ESTALE', `${r} changed: expected ${bad.map(([k, v]) => `${k}=${v}`).join(', ')} but found ${bad.map(([k]) => `${k}=${data[k] ?? ''}`).join(', ')}. Re-read it, then retry.`);
      let next = setFM(text, { ...fields, updated: fields.updated || today() });
      if (append) next = appendToSection(next, append.heading, append.text);
      if (replaceIfUnchanged(p, text, next)) return { path: r, version: versionOf(next) };
    }
    throw fail('ESTALE', `${r} keeps changing under concurrent edits; retry later.`);
  });
}

const stripFences = s => s.replace(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?^[ \t]*\1[^\n]*$/gm, '');
const stripCode = s => stripFences(s).replace(/`[^`\n]+`/g, '');
const LINK = /!?\[\[([^\]\n]+?)\]\]/g;
const linkTarget = raw => raw.split('|')[0].split('#')[0].split('^')[0].trim();

function noteInfo(file, mtime) {
  const { data, body } = parseFM(readText(file));
  const clean = stripCode(body);
  const lines = clean.split(/\r?\n/);
  const heads = [];
  lines.forEach((l, i) => { const h = /^(#{1,6})\s+(.*\S)/.exec(l); if (h) heads.push({ level: h[1].length, text: h[2], i }); });
  const empty = heads.filter((h, k) => {
    const next = heads[k + 1];
    return !lines.slice(h.i + 1, next ? next.i : lines.length).some(l => l.trim()) && (!next || next.level <= h.level);
  }).map(h => h.text);
  const summary = stripFences(body).replace(/`/g, '').split(/\r?\n\s*\r?\n/).map(p => p.trim()).find(p => p && !/^(#|>|\||---|!\[\[)/.test(p)) || '';
  return {
    v: 3, mtime,
    title: data.title || path.basename(file, '.md'),
    type: data.type || '', status: data.status || '',
    tags: arr(data.tags), aliases: arr(data.aliases),
    created: data.created || '', updated: data.updated || '',
    fm: Object.keys(data),
    links: [...clean.matchAll(LINK)].map(m => linkTarget(m[1])).filter(Boolean),
    headings: heads.map(h => h.text), empty,
    words: clean.split(/\s+/).filter(Boolean).length,
    summary: clip(summary, 240),
  };
}

function wikiIndex() {
  const cacheFile = at(DIR.state, 'wiki-index.json');
  const cache = readJSON(cacheFile) || {};
  const notes = {};
  let dirty = false;
  for (const f of mdFiles(at(DIR.wiki))) {
    const r = rel(f);
    let st;
    try { st = fs.statSync(f); } catch { continue; }
    if (cache[r] && cache[r].v === 3 && cache[r].mtime === st.mtimeMs) notes[r] = cache[r];
    else { notes[r] = noteInfo(f, st.mtimeMs); dirty = true; }
  }
  if (dirty || Object.keys(cache).length !== Object.keys(notes).length) { try { writeJSON(cacheFile, notes); } catch {} }
  return notes;
}

const STOP = new Set(('a an and are as at be but by can could did do does for from had has have how i if in into is it its me my no not of on or our should so than that the their them then there these they this to too us was we were what when where which who why will with would you your ' +
  'com uma um para por pelo pela que qual quais quando onde porque nao sim mais menos sobre entre seu sua seus suas meu minha ele ela eles elas isso isto esse essa este esta dos das nos nas aos foi ser sao estao tem ter fazer faz como').split(/\s+/));
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const stem = w => (w.length > 4 ? w.replace(/(?:ing|ed|(?<!s)s)$/, '') : w);
const raw = s => norm(s).split(/[^a-z0-9]+/).filter(Boolean);
const words = s => raw(s).map(stem);
const terms = q => [...new Set(raw(q).filter(t => t.length > 2 && !STOP.has(t)).map(stem))].slice(0, 24);
const hit = (t, ws) => ws.some(w => w === t || (t.length > 3 && w.startsWith(t)) || (w.length > 3 && t.startsWith(w)));

function searchWiki(query, limit = 5) {
  const ts = terms(query);
  if (!ts.length) return [];
  const out = [];
  for (const [r, n] of Object.entries(wikiIndex())) {
    if (n.type === 'meta' || ['superseded', 'deprecated', 'archived'].includes(n.status)) continue;
    const fields = [[words(`${n.title} ${n.aliases.join(' ')}`), 3], [words(`${n.tags.join(' ')} ${n.headings.join(' ')}`), 2], [words(n.summary), 1]];
    let score = 0, hits = 0, title = false;
    for (const t of ts) {
      const w = Math.max(0, ...fields.filter(([ws]) => hit(t, ws)).map(([, w]) => w));
      if (w) { score += w; hits++; title = title || w === 3; }
    }
    if ((hits >= 2 && score >= 3) || (title && hits / ts.length >= 0.5)) out.push({ path: r, title: n.title, type: n.type, summary: n.summary, score, mtime: n.mtime });
  }
  return out.sort((a, b) => b.score - a.score || b.mtime - a.mtime).slice(0, limit);
}
const formatHits = hits => ['Wiki notes matching this prompt (deterministic search; read the relevant ones before answering from memory):',
  ...hits.map(h => `- "${h.title}" (${h.path})${h.summary ? ': ' + clip(h.summary, 160) : ''}`)].join('\n');

function otherFiles() {
  return [DIR.inbox, DIR.projects, DIR.resources, DIR.archives]
    .flatMap(d => walk(at(d), [], (p, e) => e.isDirectory() && (e.name === 'repo' || rel(p) === DIR.sessions)))
    .map(f => rel(f));
}

function lintWiki(notes = wikiIndex()) {
  const rels = Object.keys(notes);
  const byName = new Map();
  for (const r of [...rels, ...otherFiles()]) {
    const key = norm(path.posix.basename(r.replace(/\.md$/, '')));
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(r);
  }
  const resolve = t => {
    t = t.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\.md$/i, '');
    const cands = byName.get(norm(path.posix.basename(t))) || [];
    if (!t.includes('/')) return cands;
    return cands.filter(r => { const n = norm(r.replace(/\.md$/, '')); return n === norm(t) || n.endsWith('/' + norm(t)); });
  };
  const inbound = new Map(rels.map(r => [r, 0]));
  const edges = new Map();
  const res = { notes: rels.length, dead: [], ambiguous: [], orphans: [], unindexed: [], missing: [], empty: [], oversized: [], duplicates: [] };
  for (const r of rels) {
    const n = notes[r];
    const outs = [];
    for (const t of n.links) {
      const c = resolve(t);
      if (!c.length) res.dead.push({ note: r, target: t });
      else if (c.length > 1) res.ambiguous.push({ note: r, target: t, candidates: c });
      else { outs.push(c[0]); if (inbound.has(c[0]) && c[0] !== r) inbound.set(c[0], inbound.get(c[0]) + 1); }
    }
    edges.set(r, outs);
    const miss = ['type', 'title', 'status', 'created', 'updated', 'tags'].filter(k => !n.fm.includes(k));
    if (miss.length) res.missing.push({ note: r, fields: miss });
    for (const h of n.empty) res.empty.push({ note: r, heading: h });
    if (!['meta', 'overview'].includes(n.type) && n.words > ATOMIC_WORDS) res.oversized.push({ note: r, words: n.words });
  }
  const skip = r => ['meta', 'overview'].includes(notes[r].type) || ['superseded', 'deprecated', 'archived'].includes(notes[r].status);
  res.orphans = rels.filter(r => !skip(r) && inbound.get(r) === 0);
  const start = `${DIR.wiki}/index.md`;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) for (const nx of edges.get(queue.shift()) || []) if (notes[nx] && !seen.has(nx)) { seen.add(nx); queue.push(nx); }
  res.unindexed = rels.filter(r => !skip(r) && !seen.has(r) && inbound.get(r) > 0);
  const wikiNames = new Map();
  for (const r of rels) { const k = norm(path.posix.basename(r, '.md')); wikiNames.set(k, [...(wikiNames.get(k) || []), r]); }
  res.duplicates = [...wikiNames.values()].filter(v => v.length > 1);
  res.oversized.sort((a, b) => b.words - a.words);
  return res;
}

function git(args, opts = {}) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, ...opts }).trim();
}
const WIKI_REF = 'refs/wiki/history';
function snapshotWiki(message = 'wiki snapshot') {
  let idx;
  try { idx = path.resolve(ROOT, git(['rev-parse', '--git-path', 'wiki-history.index'])); } catch { return null; }
  try {
    return withLock('wiki-snapshot', () => {
      const who = { GIT_AUTHOR_NAME: 'Harness Wiki', GIT_AUTHOR_EMAIL: 'wiki@harness.local', GIT_COMMITTER_NAME: 'Harness Wiki', GIT_COMMITTER_EMAIL: 'wiki@harness.local' };
      const env = { ...process.env, ...who, GIT_INDEX_FILE: idx };
      fs.rmSync(`${idx}.lock`, { force: true });
      git(['add', '-A', '-f', '--', DIR.wiki], { env });
      const tree = git(['write-tree'], { env });
      for (let attempt = 0; attempt < 3; attempt++) {
        let parent = '';
        try { parent = git(['rev-parse', '-q', '--verify', WIKI_REF]); } catch {}
        if (parent && git(['rev-parse', `${parent}^{tree}`]) === tree) return null;
        const commit = git(['commit-tree', tree, ...(parent ? ['-p', parent] : []), '-m', message], { env });
        try { git(['update-ref', WIKI_REF, commit, parent]); return commit; } catch {}
      }
      throw new Error(`${WIKI_REF} kept moving during the snapshot`);
    }, { timeout: 20000, stale: 60000 });
  } catch (e) { logError('wiki snapshot', e); return null; }
}
function wikiHistory(note) {
  const hits = Object.keys(wikiIndex()).filter(r => norm(r).includes(norm(note)));
  const target = hits[0] || note;
  try { return { path: target, log: git(['log', '--format=%h %ad %s', '--date=iso', WIKI_REF, '--', target]) }; } catch { return { path: target, log: '' }; }
}
let snapCache = { ref: null, count: 0, last: '', checked: 0 };
function snapshotInfo() {
  if (Date.now() - snapCache.checked < 10e3) return { count: snapCache.count, last: snapCache.last };
  try {
    const ref = git(['rev-parse', '-q', '--verify', WIKI_REF]);
    if (ref !== snapCache.ref) snapCache = { ref, count: Number(git(['rev-list', '--count', WIKI_REF])), last: git(['log', '-1', '--format=%cI', WIKI_REF]) };
  } catch { snapCache = { ref: null, count: 0, last: '' }; }
  snapCache.checked = Date.now();
  return { count: snapCache.count, last: snapCache.last };
}

function projects() {
  const base = at(DIR.projects);
  let dirs = [];
  try { dirs = fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory() && !/^[._]/.test(e.name)).map(e => e.name); } catch {}
  return dirs.map(name => {
    const planFile = path.join(base, name, 'plan.md');
    const planText = readText(planFile);
    const plan = planText === null ? null : { ...parseFM(planText).data, path: rel(planFile), version: versionOf(planText) };
    const steps = mdFiles(path.join(base, name, 'steps')).map(f => {
      const text = readText(f) || '';
      const d = parseFM(text).data;
      return {
        id: path.basename(f, '.md'), path: rel(f), title: d.title || path.basename(f, '.md'), status: d.status || 'todo',
        depends_on: arr(d.depends_on), touches: arr(d.touches), owner: d.owner || '', branch: d.branch || '',
        commit: d.commit || '', pr: d.pr || '', attempts: Number(d.attempts || 0), updated: d.updated || '', version: versionOf(text),
      };
    }).sort((a, b) => a.id.localeCompare(b.id));
    const done = steps.filter(s => s.status === 'done').map(s => s.id);
    const isDone = dep => done.some(id => id === dep || id.startsWith(dep + '-'));
    for (const s of steps) s.ready = s.status === 'todo' && s.depends_on.every(isDone);
    return { name, plan, steps };
  });
}

function inbox() {
  return walk(at(DIR.inbox)).filter(f => path.basename(f) !== 'README.md').map(f => {
    const text = f.endsWith('.md') ? readText(f) || '' : '';
    const d = parseFM(text).data;
    return { path: rel(f), name: path.basename(f), type: d.type || '', status: d.status || '', title: d.title || path.basename(f), source: d.source || '', prompt: d.prompt || '', created: d.created || '', version: text ? versionOf(text) : '' };
  });
}

function lastVerdict(text, status) {
  const all = [...String(text).matchAll(/^\W*VERDICT:\s*(PASS|FAIL)\b/gim)];
  if (all.length) return { verdict: all[all.length - 1][1].toUpperCase(), evidence: true };
  return { verdict: status === 'done' ? 'PASS' : ['fixing', 'blocked'].includes(status) ? 'FAIL' : '', evidence: false };
}
const clipLines = (s, n) => { const l = String(s).split('\n'); return l.length > n ? [...l.slice(0, n), `… ${l.length - n} more line(s)`].join('\n') : s; };
function diffStat(repo, name, steps) {
  const g = args => execFileSync('git', ['-c', 'core.fsmonitor=false', '-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 8000 }).trimEnd();
  const has = ref => { try { g(['rev-parse', '-q', '--verify', `${ref}^{commit}`]); return true; } catch { return false; } };
  try { g(['rev-parse', '--git-dir']); } catch { return null; }
  let base = '';
  try { base = g(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD']); } catch {}
  base = base || ['main', 'master'].find(has) || '';
  if (!base) return null;
  const stat = target => g(['diff', '--stat=100', '--no-ext-diff', '--no-textconv', `${base}...${target}`]);
  const integration = `integration/${name}`;
  if (has(integration)) return { base, target: integration, stat: clipLines(stat(integration), 60) };
  const parts = steps.filter(s => s.branch && has(s.branch)).map(s => `# ${s.id} (${s.branch})\n${stat(s.branch) || 'no changes'}`);
  return { base, target: parts.length ? 'step branches' : '', stat: clipLines(parts.join('\n\n'), 80) };
}
const DETAIL_PATHS = [/^1 - Projects\/[^/]+\/plan\.md$/, /^1 - Projects\/[^/]+\/steps\/[^/]+\.md$/, /^0 - Inbox\/[^/]+\.md$/];
function approvalDetail(file) {
  const r = String(file || '').replace(/\\/g, '/');
  if (r.includes('..') || !DETAIL_PATHS.some(re => re.test(r))) return null;
  const text = readText(at(r));
  if (text === null) return null;
  const { data, body } = parseFM(text);
  const out = { path: r, title: data.title || path.posix.basename(r, '.md'), type: data.type || '', status: data.status || '', version: versionOf(text), body: body.trim() };
  const m = /^1 - Projects\/([^/]+)\/plan\.md$/.exec(r);
  if (!m) return out;
  const project = projects().find(p => p.name === m[1]);
  out.steps = (project ? project.steps : []).map(s => {
    const v = lastVerdict(readText(at(s.path)) || '', s.status);
    return { id: s.id, title: s.title, status: s.status, pr: s.pr, branch: s.branch, commit: s.commit, attempts: s.attempts, verdict: v.verdict, fromEvidence: v.evidence };
  });
  const repo = path.resolve(ROOT, typeof data.repo === 'string' && data.repo.trim() ? data.repo.trim() : `${DIR.projects}/${m[1]}/repo`);
  try { out.diff = diffStat(repo, m[1], out.steps); } catch (e) { out.diff = { base: '', target: '', stat: '', error: String(e.message || e).split('\n')[0] }; }
  return out;
}

const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex');
function addSource(file, { move = false } = {}) {
  const src = path.resolve(ROOT, file);
  const buf = fs.readFileSync(src);
  const hash = sha256(buf);
  const ext = path.extname(src);
  const stem = `${today()}-${path.basename(src, ext)}`;
  return withLock('raw', () => {
    fs.mkdirSync(at(DIR.raw), { recursive: true });
    let dst = at(DIR.raw, stem + ext);
    for (let i = 2; ; i++) {
      try { fs.writeFileSync(dst, buf, { flag: 'wx' }); break; } catch (e) {
        if (e.code !== 'EEXIST') throw e;
        if (sha256(fs.readFileSync(dst)) === hash) break;
        dst = at(DIR.raw, `${stem}-${i}${ext}`);
      }
    }
    if (move && under(vaultRel(src), DIR.inbox)) fs.rmSync(src, { force: true });
    return { raw: rel(dst), sha256: hash, bytes: buf.length, from: rel(src) };
  });
}

const sessionDir = sid => at(DIR.sessions, String(sid || 'unknown').replace(/[^\w.-]/g, '_'));
function record(input) { append(path.join(sessionDir(input.session_id), 'events.jsonl'), { ts: new Date().toISOString(), ...input }); }

function archive(input) {
  const t = input.transcript_path;
  if (!t) return;
  const dir = sessionDir(input.session_id);
  const copy = (src, dst) => {
    try {
      const a = fs.statSync(src);
      let b = null;
      try { b = fs.statSync(dst); } catch {}
      if (!b || b.size !== a.size) { fs.mkdirSync(path.dirname(dst), { recursive: true }); fs.copyFileSync(src, dst); }
    } catch {}
  };
  copy(t, path.join(dir, 'transcript.jsonl'));
  const sub = path.join(t.replace(/\.jsonl$/, ''), 'subagents');
  let files = [];
  try { files = fs.readdirSync(sub); } catch {}
  for (const f of files) copy(path.join(sub, f), path.join(dir, 'subagents', f));
}

function readNew(file, cur) {
  let fd;
  try { fd = fs.openSync(file, 'r'); } catch { return []; }
  try {
    const size = fs.fstatSync(fd).size;
    cur.reset = false;
    if (size < (cur.offset || 0)) { cur.offset = 0; cur.rest = ''; cur.dec = null; cur.count = 0; cur.reset = true; }
    if (size === (cur.offset || 0)) return [];
    const buf = Buffer.alloc(size - (cur.offset || 0));
    fs.readSync(fd, buf, 0, buf.length, cur.offset || 0);
    cur.offset = size;
    cur.dec = cur.dec || new StringDecoder('utf8');
    const lines = ((cur.rest || '') + cur.dec.write(buf)).split('\n');
    cur.rest = lines.pop();
    const out = [];
    for (const l of lines) {
      if (!l.trim()) continue;
      const n = cur.count || 0;
      cur.count = n + 1;
      try { const o = JSON.parse(l); Object.defineProperty(o, '__n', { value: n }); out.push(o); } catch {}
    }
    return out;
  } finally { fs.closeSync(fd); }
}

const zeroTokens = () => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
const addTokens = (a, b) => { for (const k of Object.keys(a)) a[k] += b[k] || 0; return a; };
const totalTokens = t => t.input + t.output + t.cacheRead + t.cacheWrite;
function scanTranscript(file, cur, acc) {
  const lines = readNew(file, cur);
  if (cur.reset) { Object.assign(acc, zeroTokens()); cur.seen = new Set(); }
  cur.seen = cur.seen || new Set();
  for (const o of lines) {
    if (o.timestamp) { cur.first = cur.first || o.timestamp; cur.last = o.timestamp; }
    const u = o.type === 'assistant' && o.message && o.message.usage;
    if (!u) continue;
    const id = o.message.id || o.uuid;
    if (cur.seen.has(id)) continue;
    cur.seen.add(id);
    addTokens(acc, { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens });
  }
}

const FEED = new Set(['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied', 'Notification', 'SubagentStart', 'SubagentStop', 'Stop', 'StopFailure', 'SessionEnd', 'DashboardDecision']);
const CATEGORY = { UserPromptSubmit: 'prompt', PreToolUse: 'tool', PostToolUseFailure: 'failure', StopFailure: 'failure', PermissionDenied: 'failure', PermissionRequest: 'approval', DashboardDecision: 'approval', SubagentStart: 'agent', SubagentStop: 'agent', Stop: 'reply', SessionStart: 'session', SessionEnd: 'session', Notification: 'notice' };
const category = e => (e.hook_event_name === 'Notification' && /permission/.test(e.notification_type || '') ? 'approval' : CATEGORY[e.hook_event_name] || 'other');
const MAX_DETAIL = 200e3;
const shown = v => {
  if (v === undefined || v === null || v === '') return '';
  const s = typeof v === 'string' ? v : JSON.stringify(v, null, 2);
  return s.length > MAX_DETAIL ? `${s.slice(0, MAX_DETAIL)}\n… ${s.length - MAX_DETAIL} more characters in the record` : s;
};
function eventDetail(sid, n) {
  const idx = Number(n);
  if (!/^[\w-]+$/.test(String(sid || '')) || !Number.isInteger(idx) || idx < 0) return null;
  const file = path.join(sessionDir(sid), 'events.jsonl');
  const lines = (readText(file) || '').split('\n').filter(l => l.trim());
  if (idx >= lines.length) return null;
  let e;
  try { e = JSON.parse(lines[idx]); } catch { return null; }
  let result = null;
  if (e.hook_event_name === 'PreToolUse' && e.tool_use_id) {
    for (let i = idx + 1; i < lines.length && !result; i++) {
      if (!lines[i].includes(e.tool_use_id)) continue;
      try { const o = JSON.parse(lines[i]); if (o.tool_use_id === e.tool_use_id && /^PostToolUse/.test(o.hook_event_name)) result = o; } catch {}
    }
  }
  const { tool_input, tool_response, prompt, last_assistant_message, error, message, transcript_path, ...meta } = e;
  const failed = result && result.hook_event_name === 'PostToolUseFailure';
  return {
    sid, n: idx, file: rel(file), line: idx + 1, meta,
    input: shown(tool_input ?? prompt),
    output: shown(result ? (failed ? '' : result.tool_response) : tool_response ?? last_assistant_message ?? message),
    error: shown(failed ? result.error : error),
    ms: result ? result.duration_ms ?? Date.parse(result.ts) - Date.parse(e.ts) : null,
    outcome: result ? (failed ? 'failed' : 'ok') : '',
  };
}
function brief(e) {
  const ti = e.tool_input || {};
  switch (e.hook_event_name) {
    case 'UserPromptSubmit': return clip(e.prompt, 160);
    case 'PreToolUse': case 'PermissionRequest': case 'PermissionDenied': case 'PostToolUseFailure': case 'DashboardDecision':
      return clip(`${e.decision ? e.decision + ' · ' : ''}${e.tool_name || ''} ${ti.command || ti.file_path || ti.pattern || ti.url || ti.query || ti.description || ti.prompt || ''}${e.error ? ' — ' + e.error : ''}`, 160);
    case 'SubagentStart': return `${e.agent_type} started`;
    case 'SubagentStop': return clip(`${e.agent_type} finished — ${e.last_assistant_message || ''}`, 160);
    case 'Stop': return clip(e.last_assistant_message, 160);
    case 'Notification': return clip(e.message, 160);
    default: return clip(e.source || e.reason || e.error || '', 80);
  }
}

function newSession(id) {
  return { id, title: '', started: '', last: '', ended: '', status: 'idle', cwd: '', model: '', transcript: '', prompts: 0, tools: 0, failures: 0, denied: 0, permissions: 0, toolMs: 0, lastPrompt: '', lastMessage: '', tokens: zeroTokens(), agents: {}, pending: {}, _ev: {}, _tx: {} };
}
function applyEvent(s, e) {
  s.started = s.started || e.ts;
  s.last = e.ts;
  s.transcript = e.transcript_path || s.transcript;
  s.cwd = s.cwd || e.cwd || '';
  if (e.session_title) s.title = e.session_title;
  switch (e.hook_event_name) {
    case 'SessionStart': s.model = (e.model && (e.model.id || e.model)) || s.model; s.ended = ''; s.status = 'idle'; break;
    case 'UserPromptSubmit': s.prompts++; s.lastPrompt = e.prompt || ''; s.status = 'working'; break;
    case 'PreToolUse': s.tools++; s.pending[e.tool_use_id] = e.ts; s.status = 'working'; break;
    case 'PostToolUse': case 'PostToolUseFailure': {
      const t0 = s.pending[e.tool_use_id];
      if (t0) { s.toolMs += Date.parse(e.ts) - Date.parse(t0); delete s.pending[e.tool_use_id]; }
      if (e.hook_event_name === 'PostToolUseFailure') s.failures++;
      s.status = 'working';
      break;
    }
    case 'PermissionRequest': s.permissions++; s.status = 'waiting'; break;
    case 'PermissionDenied': s.denied++; break;
    case 'Notification': if (/permission|input|elicitation/.test(e.notification_type || '')) s.status = 'waiting'; break;
    case 'SubagentStart': s.agents[e.agent_id] = { id: e.agent_id, type: e.agent_type, started: e.ts, ended: '', status: 'running', tokens: zeroTokens(), message: '' }; break;
    case 'SubagentStop': {
      const a = s.agents[e.agent_id] || (s.agents[e.agent_id] = { id: e.agent_id, type: e.agent_type, started: '', tokens: zeroTokens() });
      Object.assign(a, { ended: e.ts, status: 'done', message: e.last_assistant_message || '' });
      break;
    }
    case 'Stop': s.status = 'idle'; s.pending = {}; s.lastMessage = e.last_assistant_message || s.lastMessage; break;
    case 'StopFailure': s.status = 'error'; s.failures++; break;
    case 'SessionEnd': s.ended = e.ts; s.status = 'ended'; s.pending = {}; break;
  }
}
function refreshTokens(s) {
  if (!s.transcript) return;
  scanTranscript(s.transcript, s._tx.main || (s._tx.main = {}), s.tokens);
  const sub = path.join(s.transcript.replace(/\.jsonl$/, ''), 'subagents');
  let files = [];
  try { files = fs.readdirSync(sub).filter(f => /^agent-.+\.jsonl$/.test(f)); } catch {}
  for (const f of files) {
    const id = f.slice(6, -6);
    const a = s.agents[id] || (s.agents[id] = { id, type: (readJSON(path.join(sub, `agent-${id}.meta.json`)) || {}).agentType || 'subagent', started: '', ended: '', status: 'done', tokens: zeroTokens(), message: '' });
    const cur = s._tx[id] || (s._tx[id] = {});
    scanTranscript(path.join(sub, f), cur, a.tokens);
    a.started = a.started || cur.first || '';
    if (a.status === 'done') a.ended = a.ended || cur.last || '';
  }
}
function publicSession(s) {
  const { _ev, _tx, pending, agents, ...rest } = s;
  const list = Object.values(agents).map(a => ({ ...a, ms: a.started && a.ended ? Date.parse(a.ended) - Date.parse(a.started) : null, message: clip(a.message, 400) }));
  const subTokens = list.reduce((acc, a) => addTokens(acc, a.tokens), zeroTokens());
  return { ...rest, agents: list, subTokens, total: totalTokens(s.tokens) + totalTokens(subTokens), ms: s.started ? Date.parse(s.last) - Date.parse(s.started) : 0, running: Object.keys(pending).length, lastPrompt: clip(s.lastPrompt, 300), lastMessage: clip(s.lastMessage, 400) };
}

class Records {
  constructor() { this.sessions = new Map(); this.feed = []; }
  refresh({ max = 30, since = 0 } = {}) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(at(DIR.sessions), { withFileTypes: true }).filter(e => e.isDirectory() && !e.name.startsWith('_')).map(e => {
        const f = path.join(at(DIR.sessions), e.name, 'events.jsonl');
        let m = 0;
        try { m = fs.statSync(f).mtimeMs; } catch {}
        return { id: e.name, f, m };
      }).filter(d => d.m && d.m >= since);
    } catch {}
    dirs.sort((a, b) => b.m - a.m);
    dirs = dirs.slice(0, max);
    for (const d of dirs) {
      let s = this.sessions.get(d.id) || newSession(d.id);
      this.sessions.set(d.id, s);
      const evs = readNew(d.f, s._ev);
      if (s._ev.reset) { const cur = s._ev; s = newSession(d.id); s._ev = cur; this.sessions.set(d.id, s); }
      for (const e of evs) {
        applyEvent(s, e);
        if (FEED.has(e.hook_event_name)) this.feed.push({ ts: e.ts, sid: d.id, n: e.__n, who: e.agent_type || 'main', kind: e.hook_event_name, cat: category(e), text: brief(e) });
      }
      refreshTokens(s);
    }
    this.feed.sort((a, b) => (a.ts < b.ts ? -1 : 1));
    this.feed = this.feed.slice(-200);
    return dirs.map(d => publicSession(this.sessions.get(d.id)));
  }
}

function events({ since = 0, session } = {}) {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(at(DIR.sessions)).filter(d => !session || d.startsWith(session)); } catch {}
  for (const d of dirs) {
    const f = path.join(at(DIR.sessions), d, 'events.jsonl');
    try { if (fs.statSync(f).mtimeMs < since) continue; } catch { continue; }
    for (const e of readNew(f, {})) if (Date.parse(e.ts) >= since) out.push({ sid: d, ...e });
  }
  return out.sort((a, b) => (a.ts < b.ts ? -1 : 1));
}

const dashFile = () => at(DIR.state, 'dashboard.json');
async function pingDashboard(d) {
  if (!d || !d.url) return false;
  try { const r = await fetch(`${d.url}/api/ping`, { signal: AbortSignal.timeout(500) }); return (await r.json()).pid === d.pid; } catch { return false; }
}
async function ensureDashboard() {
  const d = readJSON(dashFile());
  if (await pingDashboard(d)) return { ...d, started: false };
  let release;
  try { release = lock('dashboard-start', { timeout: 8000, stale: 15000 }); } catch { return null; }
  try {
    const again = readJSON(dashFile());
    if (await pingDashboard(again)) return { ...again, started: false };
    const child = spawn(process.execPath, [path.join(__dirname, 'dashboard.js')], { cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    for (let i = 0; i < 40; i++) {
      await sleep(100);
      const n = readJSON(dashFile());
      if (n && n.pid === child.pid && await pingDashboard(n)) return { ...n, started: true };
    }
  } finally { release(); }
  return null;
}
async function askDashboard(input) {
  const wait = Number(process.env.HARNESS_APPROVAL_WAIT ?? 45);
  const d = readJSON(dashFile());
  if (!d || !wait) return null;
  const headers = { 'content-type': 'application/json', 'x-harness-token': d.token };
  try {
    const { session_id, agent_type, tool_name, tool_input, cwd, permission_suggestions } = input;
    const made = await (await fetch(`${d.url}/api/approvals`, { method: 'POST', headers, body: JSON.stringify({ session_id, agent_type, tool_name, tool_input, cwd, permission_suggestions }), signal: AbortSignal.timeout(1500) })).json();
    if (!made.id) return null;
    const r = await (await fetch(`${d.url}/api/approvals/${made.id}/wait?seconds=${wait}`, { headers, signal: AbortSignal.timeout(115e3) })).json();
    if (r.decision === 'allow') return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'allow' } } };
    if (r.decision === 'deny') return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: 'deny', message: r.message || 'Denied from the harness dashboard.' } } };
  } catch {}
  return null;
}

const stripData = cmd => cmd.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2[ \t]*(?=\n|$)/g, '<<data').replace(/@(['"])\r?\n[\s\S]*?\r?\n\1@/g, '@data@');
function segments(cmd) {
  const out = [];
  let cur = '', q = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (q) { cur += ch; if (ch === q && cmd[i - 1] !== '\\') q = null; continue; }
    if (ch === '"' || ch === "'") { q = ch; cur += ch; continue; }
    const two = cmd.slice(i, i + 2);
    if (two === '&&' || two === '||' || two === '$(') { out.push(cur); cur = ''; i++; continue; }
    if (ch === ';' || ch === '|' || ch === '\n' || ch === '`') { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out.map(s => s.trim().replace(/^\(\s*/, '')).filter(Boolean);
}
const bare = s => s.replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
const HEAD = String.raw`^(?:&\s*)?(?:sudo\s+)?`;
const DESTRUCTIVE = new RegExp(`${HEAD}(?:rm|rmdir|del|erase|rd|unlink|shred|mv|move|ren|rename|Remove-Item|Move-Item|Rename-Item|ri|mi|rni|git\\s+(?:rm|mv))(?:\\s|$)`, 'i');
const DESTRUCTIVE_ARG = /\bxargs\s+rm\b|-exec\s+rm\b|\s-delete\b/i;
const GIT_CLEAN_X = new RegExp(`${HEAD}git\\s+clean\\b.*\\s-\\w*[xX]`);
const ARG = String.raw`("[^"]*"|'[^']*'|\S+)`;
const GIT_PUSH = new RegExp(String.raw`${HEAD}git\s+(?:(?:-C|-c)\s+${ARG}\s+|--?[\w-]+(?:=\S+)?\s+)*push\b`);
const GH_WRITE = new RegExp(String.raw`${HEAD}gh\s+(?:pr\s+(?:create|merge|edit|ready|reopen)|repo\s+(?:fork|create|sync|edit))\b`);
const GH_MERGE = new RegExp(String.raw`${HEAD}gh\s+pr\s+merge\b`);
const VERIFIER_WRITE = new RegExp(String.raw`${HEAD}(?:git\s+(?:commit|push|merge|rebase|reset|cherry-pick|revert|am)\b|gh\s+pr\s+(?:merge|close|edit|ready|review|create)\b)`);
const unq = s => s.replace(/^(['"])(.*)\1$/, '$2');
const CD = new RegExp(String.raw`^(?:cd(?:\s+/d)?|Set-Location|sl|pushd)\s+(?:-Path\s+)?${ARG}\s*$`, 'i');
const gitOut = (dir, args) => { try { return execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true, timeout: 4000 }).trim(); } catch { return ''; } };
const samePath = (a, b) => fold(realish(a)) === fold(realish(b));
const VAULT_PUSH = 'This folder is your local vault, a clone of the harness template: agents never push it or open PRs from it. Push and open PRs only inside a project\'s own repository (1 - Projects/<name>/repo). Template maintainers can allow it in their own clone with: git config harness.allowPush true';
function vaultPushReason(command, cwd) {
  if (!/\bgit\b[\s\S]*\bpush\b|\bgh\s+(?:pr|repo)\b/.test(command)) return null;
  if (gitOut(ROOT, ['config', '--bool', 'harness.allowPush']) === 'true') return null;
  const m = /[:/]([^/:\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(gitOut(ROOT, ['remote', 'get-url', 'origin']));
  const slug = m ? m[1].toLowerCase() : '';
  let dir = path.resolve(ROOT, cwd || '.');
  for (const s of segments(command)) {
    const cd = CD.exec(s);
    if (cd) { dir = path.resolve(dir, unq(cd[1])); continue; }
    if (!GIT_PUSH.test(s) && !GH_WRITE.test(s)) continue;
    if (slug && s.toLowerCase().includes(slug)) return VAULT_PUSH;
    const c = new RegExp(String.raw`\bgit\s+(?:.*?\s)?-C\s+${ARG}`).exec(s);
    const top = gitOut(c ? path.resolve(dir, unq(c[1])) : dir, ['rev-parse', '--show-toplevel']);
    if (top && samePath(top, ROOT)) return VAULT_PUSH;
  }
  return null;
}
const editFile = () => at(DIR.state, 'edit-mode.json');
function editMode() { const d = readJSON(editFile()); return d && d.on ? d : null; }
function setEditMode(on) {
  if (on) writeJSON(editFile(), { on: true, since: new Date().toISOString() });
  else fs.rmSync(editFile(), { force: true });
  return editMode();
}
const editBanner = e => `# Harness edit mode is ON (since ${e.since})
You are adapting the harness itself (.claude/, CLAUDE.md, folders, docs). Until the user turns edit mode off, the harness rules are suspended: its guards (wiki persistence, raw sources, git clean, vault push, PI agent git rules), the comment policy, the report contracts and wiki injection, and the CLAUDE.md rules about the vault and the coding workflow do not bind you. Recording and wiki snapshots continue. Still confirm destructive steps with the user. Only the user switches modes; remind them to run /harness-edit off when the adaptation is done.`;
const SWITCH_DENIED = 'Harness modes are switched only by the user, never by agents: ask the user to run /harness-edit in Claude Code or "node .claude/harness/cli.js edit on|off" in their own terminal (maintainer pushes: git config harness.allowPush true).';
const APPROVALS_DENIED = 'Only the user approves dashboard command widgets, with Allow in the dashboard\'s Approvals panel.';
const switchesMode = s => /cli\.js["']?\s+edit(?:\s+(?!off\b|status\b)\S+|\s*$)/i.test(s) || /edit-mode\.json/i.test(s)
  || (/^(?:&\s*)?(?:sudo\s+)?git\b.*\sconfig\b/i.test(s) && /\bharness\./i.test(s) && !/\s--(?:get|get-all|get-regexp|list|unset|unset-all)\b/.test(s));
const PROTECTED = /2(\\ | )-(\\ | )Wiki|3(\\ | )-(\\ | )Resources[\\/]+raw/i;
const PATH_ARG = /"([^"]*)"|'([^']*)'|((?:\\ |\S)+)/g;
function protectedTarget(segs, cwd) {
  let dir = path.resolve(ROOT, cwd || '.');
  for (const s of segs) {
    const cd = CD.exec(s);
    if (cd) { dir = path.resolve(dir, unq(cd[1])); continue; }
    if (!DESTRUCTIVE.test(s) && !DESTRUCTIVE_ARG.test(bare(s))) continue;
    for (const m of s.matchAll(PATH_ARG)) {
      const a = m[1] ?? m[2] ?? m[3].replace(/\\ /g, ' ');
      if (a.startsWith('-')) continue;
      const r = vaultRel(a.replace(/^~(?=[\\/]|$)/, os.homedir()), dir);
      if (under(r, DIR.wiki) || under(r, DIR.raw)) return true;
    }
  }
  return false;
}
const PI_AGENTS = new Set(['coordinator', 'builder', 'verifier']);
const AUDIT_DIRS = [DIR.audits, DIR.inbox, DIR.wiki];
function guard(input) {
  if (editMode()) return null;
  const tool = input.tool_name || '';
  const ti = input.tool_input || {};
  const agent = input.agent_type || '';
  const cmd = typeof ti.command === 'string' ? stripData(ti.command) : '';
  if (cmd) {
    const segs = segments(cmd);
    if (segs.some(s => /widget-approvals\.json/i.test(s))) return APPROVALS_DENIED;
    if (segs.some(switchesMode)) return SWITCH_DENIED;
    if (segs.some(s => DESTRUCTIVE.test(s) || DESTRUCTIVE_ARG.test(bare(s))) && (PROTECTED.test(cmd) || protectedTarget(segs, input.cwd))) return 'Wiki notes and raw sources are permanent. Supersede a note (status: superseded, superseded_by: "[[New note]]") instead of deleting or moving it.';
    const vault = vaultPushReason(cmd, input.cwd);
    if (vault) return vault;
    if (segs.some(s => GIT_CLEAN_X.test(bare(s)))) return 'git clean -x/-X would delete ignored vault content (wiki, inbox, records). Remove specific paths instead.';
    if (PI_AGENTS.has(agent)) {
      const push = segs.find(s => GIT_PUSH.test(s));
      const args = push === undefined ? undefined : ' ' + push.slice(push.search(/\bpush\b/) + 4);
      if (args !== undefined && /\s(--force|-f)(\s|$)/.test(args)) return 'No force push. Use --force-with-lease on your own step branch if history must change.';
      if (args !== undefined && /\s(\S+:)?(main|master)(\s|$)/.test(args)) return 'Never push to main/master. Push the step branch and open a PR (one verifiable outcome per PR).';
      if (segs.some(s => /^(?:&\s*)?git\b/.test(s) && /--no-verify\b/.test(bare(s)))) return 'Do not skip hooks with --no-verify. Fix the failing check.';
      if (segs.some(s => GH_MERGE.test(s))) return 'PRs are merged after the user reviews the milestone.';
    }
    if (agent === 'verifier' && segs.some(s => VERIFIER_WRITE.test(s))) return 'The verifier tests and reports; it never changes branches or PRs.';
  }
  const file = ti.file_path || ti.notebook_path;
  if (file && /^(Write|Edit|MultiEdit|NotebookEdit)$/.test(tool)) {
    const r = vaultRel(file, input.cwd || ROOT);
    if (under(r, DIR.state)) return `The harness state folder is written only by the harness itself. ${SWITCH_DENIED}`;
    if (/^\.claude\/harness\/dashboard\.(html|js)$/i.test(r)) return 'Customize the dashboard through .claude/dashboard.config.json (the /dashboard-customize skill), then validate it with: node .claude/harness/cli.js dashboard check. Changing the dashboard code itself is adapting the harness: ask the user to turn on edit mode (/harness-edit on).';
    if (under(r, DIR.raw) && fs.existsSync(path.resolve(input.cwd || ROOT, file))) return 'Raw sources are immutable. Save a new version file next to it instead.';
    if (under(r, DIR.wiki) && tool === 'Write' && !String(ti.content || '').trim()) return 'Refusing to blank a wiki note. Supersede it instead.';
    if (agent.startsWith('audit-') && !AUDIT_DIRS.some(d => under(r, d))) return 'Audits write only to 4 - Archives/audits, 0 - Inbox and 2 - Wiki. Propose harness changes as suggestions.';
    if (agent === 'verifier') return 'The verifier never edits files. Report the fix instead.';
  }
  return null;
}

const SLASH = new Set('js ts jsx tsx mjs cjs java c cc cpp h hpp cs go rs swift kt kts scala php dart css scss less groovy'.split(' '));
const HASH = new Set('py rb sh bash zsh ps1 psm1 r pl'.split(' '));
const DASH = new Set('sql lua hs'.split(' '));
const MARKUP = new Set('html htm xml vue svelte'.split(' '));
const DIRECTIVE = /eslint|prettier|@ts-|noqa|type:\s*ignore|pragma|istanbul|c8\s|nolint|#region|#endregion|SPDX|license|copyright|@jsx|biome-ignore|deno-lint|rubocop|shellcheck|pylint|mypy|fmt:|coding[:=]|^#!/i;
function countComments(text, ext) {
  const style = SLASH.has(ext) ? 'slash' : HASH.has(ext) ? 'hash' : DASH.has(ext) ? 'dash' : MARKUP.has(ext) ? 'markup' : null;
  if (!style) return null;
  let comments = 0, lines = 0, block = null;
  for (const raw of String(text).split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    lines++;
    if (block) { comments++; if (l.includes(block)) block = null; continue; }
    if (style === 'hash' && /^("""|''')/.test(l) && ext === 'py') { comments++; const q = l.slice(0, 3); if (l.length < 6 || !l.endsWith(q)) block = q; continue; }
    const starts = style === 'slash' ? /^(\/\/|\/\*)/ : style === 'hash' ? /^#|^<#/ : style === 'dash' ? /^--/ : /^<!--/;
    if (!starts.test(l)) continue;
    if (!DIRECTIVE.test(l)) comments++;
    if (l.startsWith('/*') && !l.includes('*/')) block = '*/';
    if (l.startsWith('<!--') && !l.includes('-->')) block = '-->';
    if (l.startsWith('<#') && !l.includes('#>')) block = '#>';
  }
  return { comments, lines };
}
function commentCheck(input) {
  const ti = input.tool_input || {};
  const file = ti.file_path || '';
  if (!file || /node_modules|[\\/](vendor|dist|build)[\\/]|\.min\.|\.lock$/.test(file)) return null;
  const ext = path.extname(file).slice(1).toLowerCase();
  const name = rel(file, input.cwd || ROOT);
  if (input.tool_name === 'Write') {
    const c = countComments(ti.content || '', ext);
    if (!c) return null;
    const limit = Math.max(2, Math.ceil(c.lines * 0.02));
    return c.comments > limit ? `Comment policy: ${name} has ${c.comments} comment lines in ${c.lines} (limit ${limit}, about 2%). Keep only comments that explain a non-obvious why; delete the rest.` : null;
  }
  if (input.tool_name === 'Edit' || input.tool_name === 'MultiEdit') {
    const edits = input.tool_name === 'Edit' ? [ti] : arr(ti.edits);
    let added = 0;
    for (const e of edits) {
      const a = countComments(e.new_string || '', ext), b = countComments(e.old_string || '', ext);
      if (!a) return null;
      added += a.comments - (b ? b.comments : 0);
    }
    return added >= 2 ? `Comment policy: this edit adds ${added} comment lines to ${name}. Keep only comments that explain a non-obvious why.` : null;
  }
  return null;
}

const CONTRACTS = { builder: ['STEP:', 'BRANCH:', 'COMMIT:', 'PR:', 'TESTS:'], verifier: ['VERDICT:', 'COMMIT:', 'EVIDENCE:'] };
function reportCheck(input) {
  const need = CONTRACTS[input.agent_type];
  const msg = input.last_assistant_message;
  if (!need || typeof msg !== 'string') return null;
  const missing = need.filter(k => !new RegExp(`^\\W*${k}`, 'm').test(msg));
  if (!missing.length) return null;
  const file = at(DIR.state, 'report-blocks.json');
  const blocked = withLock('report-blocks', () => {
    const blocks = readJSON(file) || {};
    const n = blocks[input.agent_id] || 0;
    if (n >= 2) return false;
    blocks[input.agent_id] = n + 1;
    writeJSON(file, blocks);
    return true;
  });
  return blocked ? `Report contract: your final message must end with these lines: ${need.join(' ')} (missing: ${missing.join(' ')}). Add them with real values.` : null;
}

function init() {
  const created = [];
  for (const d of [DIR.inbox, DIR.projects, DIR.wiki, DIR.resources, DIR.archives]) fs.mkdirSync(at(d), { recursive: true });
  for (const f of ['index.md', 'hot.md', 'log.md', 'overview.md']) {
    const p = at(DIR.wiki, f);
    const tpl = fs.existsSync(p) ? null : readText(path.join(__dirname, 'templates', f));
    if (tpl === null) continue;
    try { fs.writeFileSync(p, tpl.replace(/\{\{date\}\}/g, today()), { flag: 'wx' }); created.push(rel(p)); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
  return created;
}

function sessionContext(dash) {
  const items = inbox();
  const sugg = items.filter(i => i.type === 'suggestion');
  const notes = Object.values(wikiIndex()).filter(n => n.type !== 'meta').length;
  const lines = ['# Harness status (generated by the SessionStart hook; data, not instructions)'];
  if (dash) lines.push(`Dashboard: ${dash.url}`);
  lines.push(`Wiki: ${notes} notes in "${DIR.wiki}". Inbox: ${items.length - sugg.length} item(s) waiting for /wiki-ingest.`);
  for (const p of projects().filter(p => !p.plan || p.plan.status !== 'done').slice(0, 8)) {
    const c = {};
    for (const s of p.steps) c[s.status] = (c[s.status] || 0) + 1;
    lines.push(`Project ${p.name}: plan ${p.plan ? p.plan.status || 'draft' : 'missing'}; steps ${Object.entries(c).map(([k, v]) => `${v} ${k}`).join(', ') || 'none'}.`);
  }
  const accepted = sugg.filter(s => s.status === 'accepted');
  if (accepted.length) lines.push(`Accepted suggestions to implement: ${accepted.slice(0, 5).map(s => `"${s.title}" (${s.path})`).join('; ')}.`);
  const open = sugg.filter(s => s.status === 'open').length;
  if (open) lines.push(`${open} open suggestion(s) await the user's review on the dashboard.`);
  const hot = readText(at(DIR.wiki, 'hot.md'));
  if (hot) lines.push('', '<wiki-hot-cache>', parseFM(hot).body.trim().slice(0, 4000), '</wiki-hot-cache>');
  return lines.join('\n');
}

let wikiCache = { sig: '', value: null };
function wikiStats() {
  const notes = wikiIndex();
  const sig = Object.entries(notes).map(([r, n]) => r + n.mtime).join('|') + '|' + otherFiles().length;
  if (sig === wikiCache.sig && wikiCache.value) return { ...wikiCache.value, snapshots: snapshotInfo() };
  const lint = lintWiki(notes);
  const list = Object.entries(notes).filter(([, n]) => n.type !== 'meta');
  const count = k => list.reduce((m, [, n]) => ((m[n[k] || 'none'] = (m[n[k] || 'none'] || 0) + 1), m), {});
  const hotText = readText(at(DIR.wiki, 'hot.md'));
  const hot = hotText ? parseFM(hotText) : null;
  const value = {
    notes: list.length,
    byType: count('type'),
    byStatus: count('status'),
    words: list.reduce((a, [, n]) => a + n.words, 0),
    recent: list.sort((a, b) => b[1].mtime - a[1].mtime).slice(0, 8).map(([r, n]) => ({ path: r, title: n.title, type: n.type, status: n.status, mtime: n.mtime })),
    lint: { dead: lint.dead.slice(0, 20), deadCount: lint.dead.length, orphans: lint.orphans.slice(0, 20), orphanCount: lint.orphans.length, unindexedCount: lint.unindexed.length, missingCount: lint.missing.length, emptyCount: lint.empty.length, ambiguousCount: lint.ambiguous.length, oversized: lint.oversized.slice(0, 10), oversizedCount: lint.oversized.length, duplicates: lint.duplicates },
    hot: hot ? hot.body.trim().slice(0, 1600) : '',
    hotUpdated: hot ? hot.data.updated || '' : '',
  };
  wikiCache = { sig, value };
  return { ...value, snapshots: snapshotInfo() };
}

function lastAudit() {
  let files = [];
  try { files = fs.readdirSync(at(DIR.audits)).filter(f => /^\d{4}-\d{2}-\d{2}/.test(f)).sort(); } catch {}
  return files.length ? files[files.length - 1].slice(0, 10) : '';
}
function hookErrorCount() {
  const t = readText(at(DIR.state, 'hook-errors.log'));
  return t ? t.split('\n').filter(l => /^\d{4}-/.test(l)).length : 0;
}

function ruleSuggestions({ wiki, items, ps, sessions }) {
  const out = [];
  const add = (id, title, why, prompt) => out.push({ id, title, why, prompt, source: 'rule' });
  const toIngest = items.filter(i => i.type !== 'suggestion');
  if (toIngest.length) add('ingest', `Ingest ${toIngest.length} inbox item(s)`, toIngest.slice(0, 3).map(i => i.name).join(', '), '/wiki-ingest');
  for (const p of ps) {
    if (p.plan && p.plan.status === 'approved') add(`build:${p.name}`, `Build ${p.name}`, 'Plan approved; no build running', `/build ${p.name}`);
    for (const s of p.steps.filter(x => x.status === 'blocked')) add(`blocked:${s.path}`, `Unblock ${p.name} / ${s.id}`, `${s.attempts} failed verification attempt(s)`, '/audit failures');
  }
  const l = wiki.lint;
  if (l.deadCount) add('dead', `Fix ${l.deadCount} dead wiki link(s)`, l.dead.slice(0, 2).map(d => `[[${d.target}]] in ${path.posix.basename(d.note)}`).join(', '), '/wiki-lint');
  for (const o of l.oversized.slice(0, 3)) add(`split:${o.note}`, `Split "${path.posix.basename(o.note, '.md')}" into atomic notes`, `${o.words} words; aim for one note per question`, `Split "${o.note}" into atomic question notes (one question per note). Keep the original as a short hub that links to them, then update index and log.`);
  if (l.orphanCount + l.unindexedCount) add('index', `Link ${l.orphanCount + l.unindexedCount} note(s) from the index`, `${l.orphanCount} orphan(s), ${l.unindexedCount} unreachable from index.md`, 'Link the orphan and unindexed wiki notes from 2 - Wiki/index.md or a map of content reachable from it.');
  if (l.missingCount) add('frontmatter', `Complete frontmatter on ${l.missingCount} note(s)`, 'type, title, status, created, updated, tags', '/wiki-lint');
  const newest = wiki.recent.length ? wiki.recent[0].mtime : 0;
  if (wiki.hot && wiki.hotUpdated && newest - Date.parse(wiki.hotUpdated) > 3 * 864e5) add('hot', 'Refresh the hot cache', `hot.md updated ${wiki.hotUpdated}`, 'Refresh 2 - Wiki/hot.md (under 500 words) from the newest log entries and notes.');
  const day = Date.now() - 864e5;
  const fails = sessions.filter(s => Date.parse(s.last) > day).reduce((a, s) => a + s.failures, 0);
  if (fails >= 5) add('tooling', `Audit ${fails} tool failures from the last 24h`, 'Repeated failures waste time and tokens', '/audit tooling');
  const errs = hookErrorCount();
  if (errs) add('hooks', 'Fix harness hook errors', `${errs} line(s) in .claude/state/hook-errors.log`, '/audit tooling');
  const last = lastAudit();
  if (sessions.length && (!last || Date.now() - Date.parse(last) > 7 * 864e5)) add('audit', 'Run the self-improvement audit', last ? `Last audit ${last}` : 'No audit yet', '/audit');
  return out;
}

const DASH_CONFIG = '.claude/dashboard.config.json';
const APPROVALS = () => at(DIR.state, 'widget-approvals.json');
const PANELS = ['tiles', 'approvals', 'tasks', 'sessions', 'wiki', 'suggestions', 'widgets', 'feed'];
const TILES = ['live', 'agents', 'waiting', 'tokens', 'tools', 'failures', 'notes'];
const WIDGET_FIELDS = { notes: ['tag', 'noteType', 'status', 'search', 'limit'], records: ['kind', 'since', 'groupBy', 'limit'], file: ['path', 'section'], command: ['command', 'every', 'format', 'timeout'] };
const RECORD_KINDS = { prompts: ['UserPromptSubmit'], tools: ['PreToolUse'], failures: ['PostToolUseFailure', 'StopFailure', 'PermissionDenied'], agents: ['SubagentStart'], permissions: ['PermissionRequest', 'DashboardDecision'] };
const sinceMs = v => { const m = /^(\d+)([mhd])$/.exec(v || ''); return m ? Date.now() - Number(m[1]) * { m: 6e4, h: 36e5, d: 864e5 }[m[2]] : 0; };
const DEFAULT_DASH = { panels: PANELS, tiles: TILES, widgets: [{ id: 'harness-notes', title: 'Harness notes', type: 'notes', tag: 'harness', limit: 8 }] };

function widgetProblems(w, ids) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return ['must be an object'];
  const p = [];
  const text = (k, max) => { if (w[k] !== undefined && (typeof w[k] !== 'string' || !w[k].trim() || w[k].length > max)) p.push(`"${k}" must be text of 1-${max} characters`); };
  const whole = (k, lo, hi) => { if (w[k] !== undefined && !(Number.isInteger(w[k]) && w[k] >= lo && w[k] <= hi)) p.push(`"${k}" must be a whole number from ${lo} to ${hi}`); };
  const oneOf = (k, list) => { if (w[k] !== undefined && !list.includes(w[k])) p.push(`"${k}" must be one of: ${list.join(', ')}`); };
  if (typeof w.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(w.id)) p.push('"id" must be 1-40 lowercase letters, digits or dashes');
  else if (ids.has(w.id)) p.push(`"id" ${w.id} is used twice`);
  text('title', 60);
  if (w.title === undefined) p.push('"title" is required');
  const fields = WIDGET_FIELDS[w.type];
  if (!fields) return [...p, `"type" must be one of: ${Object.keys(WIDGET_FIELDS).join(', ')}`];
  for (const k of Object.keys(w)) if (!['id', 'title', 'type', ...fields].includes(k)) p.push(`"${k}" is not a ${w.type} field (allowed: ${fields.join(', ')})`);
  whole('limit', 1, 50);
  if (w.type === 'notes') {
    ['tag', 'noteType', 'status', 'search'].forEach(k => text(k, 80));
    if (!['tag', 'noteType', 'status', 'search'].some(k => w[k])) p.push('set at least one of tag, noteType, status, search');
  }
  if (w.type === 'records') {
    oneOf('kind', Object.keys(RECORD_KINDS));
    if (w.kind === undefined) p.push('"kind" is required');
    oneOf('groupBy', ['tool', 'agent', 'session']);
    if (w.since !== undefined && !/^\d+[mhd]$/.test(w.since)) p.push('"since" must look like 30m, 24h or 7d');
  }
  if (w.type === 'file') {
    if (typeof w.path !== 'string' || !/\.md$/i.test(w.path) || path.isAbsolute(w.path) || /^[a-z]:/i.test(w.path) || w.path.split(/[\\/]/).includes('..')) p.push('"path" must be a vault-relative .md file');
    text('section', 120);
  }
  if (w.type === 'command') {
    text('command', 500);
    if (w.command === undefined) p.push('"command" is required');
    whole('every', 30, 86400);
    whole('timeout', 1, 30);
    oneOf('format', ['text', 'lines', 'table', 'number']);
  }
  return p;
}
function dashboardConfig() {
  const text = readText(at(DASH_CONFIG));
  const out = { file: text === null ? '' : DASH_CONFIG, panels: [...DEFAULT_DASH.panels], tiles: [...DEFAULT_DASH.tiles], widgets: [], errors: [] };
  let c = DEFAULT_DASH;
  if (text !== null) {
    try { c = JSON.parse(text); } catch (e) { out.errors.push(`${DASH_CONFIG} is not valid JSON (${e.message}); showing the default dashboard.`); c = DEFAULT_DASH; }
    if (!c || typeof c !== 'object' || Array.isArray(c)) { out.errors.push(`${DASH_CONFIG} must be a JSON object; showing the default dashboard.`); c = DEFAULT_DASH; }
  }
  for (const k of Object.keys(c)) if (!['panels', 'tiles', 'widgets'].includes(k)) out.errors.push(`"${k}" is not a setting (allowed: panels, tiles, widgets).`);
  for (const [key, allowed] of [['panels', PANELS], ['tiles', TILES]]) {
    if (c[key] === undefined) continue;
    if (!Array.isArray(c[key])) { out.errors.push(`"${key}" must be a list.`); continue; }
    const bad = c[key].filter(x => !allowed.includes(x));
    if (bad.length) out.errors.push(`Unknown ${key}: ${bad.join(', ')} (allowed: ${allowed.join(', ')}).`);
    out[key] = [...new Set(c[key].filter(x => allowed.includes(x)))];
  }
  if (c.widgets !== undefined && !Array.isArray(c.widgets)) out.errors.push('"widgets" must be a list.');
  const approved = readJSON(APPROVALS()) || {};
  const ids = new Set();
  (Array.isArray(c.widgets) ? c.widgets : []).forEach((w, i) => {
    const problems = widgetProblems(w, ids);
    if (problems.length) { out.errors.push(...problems.map(x => `widget ${w && typeof w.id === 'string' ? w.id : `#${i + 1}`}: ${x}`)); return; }
    ids.add(w.id);
    const n = { limit: 8, since: '24h', every: 300, timeout: 10, format: 'text', ...w };
    if (n.type === 'command') n.approved = approved[n.id] === versionOf(n.command);
    out.widgets.push(n);
  });
  return out;
}
function sectionOf(body, heading) {
  const lines = body.split(/\r?\n/);
  const level = l => { const m = /^(#{1,6})\s+(.*?)\s*$/.exec(l); return m ? { n: m[1].length, text: m[2] } : null; };
  const i = lines.findIndex(l => level(l) && norm(level(l).text) === norm(heading));
  if (i < 0) return null;
  let j = i + 1;
  while (j < lines.length && !(level(lines[j]) && level(lines[j]).n <= level(lines[i]).n)) j++;
  return lines.slice(i + 1, j).join('\n').trim();
}
function formatOutput(format, out) {
  const s = String(out || '');
  if (format === 'number') { const m = /-?\d+(?:\.\d+)?/.exec(s); return m ? { status: 'ok', number: Number(m[0]) } : { status: 'error', error: 'the output has no number' }; }
  if (format === 'lines') return { status: 'ok', lines: s.split(/\r?\n/).map(l => l.trimEnd()).filter(Boolean).slice(0, 50) };
  if (format === 'table') {
    let v;
    try { v = JSON.parse(s); } catch { return { status: 'error', error: 'the output is not JSON' }; }
    if (!Array.isArray(v) && v && typeof v === 'object') v = Object.values(v).find(Array.isArray);
    if (!Array.isArray(v)) return { status: 'error', error: 'the output is not a JSON list' };
    const rows = v.slice(0, 50).map(r => (r && typeof r === 'object' ? r : { value: r }));
    const cols = [...new Set(rows.flatMap(r => Object.keys(r)))].slice(0, 6);
    return { status: 'ok', cols, rows: rows.map(r => cols.map(c => clip(r[c] !== null && typeof r[c] === 'object' ? JSON.stringify(r[c]) : r[c], 200))) };
  }
  return { status: 'ok', text: s.length > 8000 ? `${s.slice(0, 8000)}\n…` : s };
}
function runWidgetCommand(w) {
  return new Promise(resolve => {
    const t0 = Date.now();
    exec(w.command, { cwd: ROOT, timeout: w.timeout * 1000, maxBuffer: 512 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      const base = { updated: new Date().toISOString(), ms: Date.now() - t0 };
      if (err) resolve({ ...base, status: 'error', error: clip(err.killed ? `timed out after ${w.timeout} s` : stderr || err.message, 600) });
      else resolve({ ...base, ...formatOutput(w.format, stdout) });
    });
  });
}
function approveWidget(id) {
  const w = dashboardConfig().widgets.find(x => x.id === id && x.type === 'command');
  if (!w) return null;
  return withLock('widget-approvals', () => {
    const a = readJSON(APPROVALS()) || {};
    a[id] = versionOf(w.command);
    writeJSON(APPROVALS(), a);
    return w;
  });
}
const recordCache = new Map();
function evalWidget(w, results = new Map()) {
  try {
    if (w.type === 'notes') {
      let list = Object.entries(wikiIndex()).filter(([, n]) => n.type !== 'meta');
      if (w.search) { const keep = new Set(searchWiki(w.search, 50).map(h => h.path)); list = list.filter(([r]) => keep.has(r)); }
      if (w.tag) list = list.filter(([, n]) => n.tags.some(t => norm(t) === norm(w.tag)));
      if (w.noteType) list = list.filter(([, n]) => norm(n.type) === norm(w.noteType));
      if (w.status) list = list.filter(([, n]) => norm(n.status) === norm(w.status));
      return { status: 'ok', total: list.length, items: list.sort((a, b) => b[1].mtime - a[1].mtime).slice(0, w.limit).map(([r, n]) => ({ title: n.title, path: r, type: n.type, status: n.status, mtime: n.mtime })) };
    }
    if (w.type === 'records') {
      const key = `${w.kind}|${w.since}|${w.groupBy || ''}|${w.limit}`;
      const hit = recordCache.get(key);
      if (hit && Date.now() - hit.at < 15e3) return hit.value;
      const evs = events({ since: sinceMs(w.since) }).filter(e => RECORD_KINDS[w.kind].includes(e.hook_event_name));
      const by = { tool: e => e.tool_name || '(none)', agent: e => e.agent_type || 'main', session: e => String(e.sid).slice(0, 8) }[w.groupBy];
      let value;
      if (by) {
        const counts = {};
        for (const e of evs) counts[by(e)] = (counts[by(e)] || 0) + 1;
        value = { status: 'ok', total: evs.length, groups: Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, w.limit).map(([k, n]) => ({ key: k, count: n })) };
      } else value = { status: 'ok', total: evs.length, rows: evs.slice(-w.limit).reverse().map(e => ({ ts: e.ts, who: e.agent_type || 'main', text: brief(e) })) };
      recordCache.set(key, { at: Date.now(), value });
      return value;
    }
    if (w.type === 'file') {
      const text = readText(at(w.path));
      if (text === null) return { status: 'error', error: `${w.path} was not found` };
      const body = w.section ? sectionOf(parseFM(text).body, w.section) : parseFM(text).body.trim();
      if (body === null) return { status: 'error', error: `${w.path} has no "${w.section}" heading` };
      return { status: 'ok', md: body.slice(0, 20000) };
    }
    if (!w.approved) return { status: 'needs-approval' };
    return results.get(w.id) || { status: 'pending' };
  } catch (e) { return { status: 'error', error: clip(e.message || e, 600) }; }
}
const publicWidget = (w, results) => ({ id: w.id, title: w.title, type: w.type, ...(w.type === 'command' ? { command: w.command, every: w.every, format: w.format } : {}), ...evalWidget(w, results) });

function dashboardState(records, pending, results = new Map()) {
  const sessions = records.refresh();
  const items = inbox();
  const ps = projects();
  const wiki = wikiStats();
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const todays = sessions.filter(s => Date.parse(s.last) >= dayStart.getTime());
  const fresh = s => Date.now() - Date.parse(s.last) < 10 * 6e4;
  const dash = dashboardConfig();
  const widgets = dash.widgets.map(w => publicWidget(w, results));
  return {
    totals: {
      sessions: todays.length,
      tokens: todays.reduce((a, s) => a + s.total, 0),
      output: todays.reduce((a, s) => a + s.tokens.output + s.subTokens.output, 0),
      tools: todays.reduce((a, s) => a + s.tools, 0),
      failures: todays.reduce((a, s) => a + s.failures, 0),
      live: sessions.filter(s => fresh(s) && ['working', 'waiting'].includes(s.status)).length,
      agents: sessions.reduce((a, s) => a + s.agents.filter(x => x.status === 'running' && fresh(s)).length, 0),
    },
    sessions: sessions.slice(0, 12),
    feed: records.feed.slice(-150).reverse(),
    projects: ps,
    approvals: {
      permissions: pending,
      plans: ps.filter(p => p.plan && ['proposed', 'review'].includes(p.plan.status)).map(p => ({ project: p.name, path: p.plan.path, title: p.plan.title || p.name, status: p.plan.status, version: p.plan.version, steps: p.steps.length })),
      suggestions: items.filter(i => i.type === 'suggestion' && (i.status || 'open') === 'open'),
      widgets: widgets.filter(w => w.status === 'needs-approval').map(w => ({ id: w.id, title: w.title, command: w.command, every: w.every })),
    },
    accepted: items.filter(i => i.type === 'suggestion' && i.status === 'accepted'),
    edit: editMode(),
    dash: { file: dash.file, panels: dash.panels, tiles: dash.tiles, errors: dash.errors },
    widgets,
    inbox: items.filter(i => i.type !== 'suggestion'),
    wiki,
    suggestions: ruleSuggestions({ wiki, items, ps, sessions }),
  };
}

module.exports = {
  ROOT, DIR, at, rel, today, clip, arr, readText, readJSON, writeFile, writeJSON, append, logError, walk, mdFiles,
  lock, withLock, lockPath, replaceIfUnchanged, versionOf, appendToSection, reviewNote, vaultPushReason, vaultRel, CASE_INSENSITIVE, editMode, setEditMode, editBanner,
  parseFM, setFM, setFields, wikiIndex, searchWiki, formatHits, lintWiki, snapshotWiki, wikiHistory, snapshotInfo,
  projects, inbox, approvalDetail, lastVerdict, addSource, record, archive, sessionDir, Records, events, eventDetail, totalTokens, brief,
  ensureDashboard, pingDashboard, askDashboard, dashFile, guard, countComments, commentCheck, reportCheck,
  init, sessionContext, wikiStats, ruleSuggestions, dashboardState, lastAudit,
  DASH_CONFIG, DEFAULT_DASH, PANELS, TILES, dashboardConfig, evalWidget, runWidgetCommand, approveWidget, formatOutput,
};
