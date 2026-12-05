'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync, execFileSync } = require('child_process');

const SRC = path.resolve(__dirname, '..');
const VAULT = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-test-'));
fs.cpSync(SRC, path.join(VAULT, '.claude', 'harness'), { recursive: true, filter: s => path.basename(s) !== 'test' });
execFileSync('git', ['init', '-q'], { cwd: VAULT });
const lib = require(path.join(VAULT, '.claude', 'harness', 'lib.js'));
const HOOK = path.join(VAULT, '.claude', 'harness', 'hook.js');
const ENV = { ...process.env, HARNESS_DASHBOARD: 'off' };
const W = (rel, text) => { const p = path.join(VAULT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
const note = (title, body, extra = '') => `---\ntype: question\ntitle: ${title}\nstatus: answered\ncreated: 2026-12-05\nupdated: 2026-12-05\ntags:\n  - test\n${extra}---\n\n# ${title}\n\n${body}\n`;
const hook = (event, input, env = ENV) => {
  const r = spawnSync(process.execPath, [HOOK, event], { input: JSON.stringify(input), env, encoding: 'utf8' });
  return r.stdout ? JSON.parse(r.stdout) : null;
};

test.after(() => { try { fs.rmSync(VAULT, { recursive: true, force: true, maxRetries: 5 }); } catch {} });

test('frontmatter round trip keeps lists, quotes and body', () => {
  const t = lib.setFM('---\ntitle: A\ntags:\n  - x\n---\nbody\n', { status: 'done', tags: ['y', 'z'], superseded_by: '[[B]]' });
  const { data, body } = lib.parseFM(t);
  assert.deepEqual(data, { title: 'A', tags: ['y', 'z'], status: 'done', superseded_by: '[[B]]' });
  assert.equal(body, 'body\n');
});

test('init, search and lint work on the wiki', () => {
  assert.ok(lib.init().includes('2 - Wiki/index.md'));
  W('2 - Wiki/questions/How do I ingest a source.md', note('How do I ingest a source', 'Drop the file in the inbox and run /wiki-ingest. See [[Missing note]].', 'aliases:\n  - ingest pdf\n'));
  W('2 - Wiki/questions/Big.md', note('Big', 'word '.repeat(450) + '\n\n## Empty\n\n## Next\n\ntext'));
  W('2 - Wiki/concepts/No frontmatter.md', '# Bare\n\ntext');
  const hits = lib.searchWiki('how can I ingest a pdf file?');
  assert.equal(hits[0].path, '2 - Wiki/questions/How do I ingest a source.md');
  assert.deepEqual(lib.searchWiki('unrelated banana'), []);
  assert.equal(lib.searchWiki('what about ingesting?')[0].path, '2 - Wiki/questions/How do I ingest a source.md');
  assert.deepEqual(lib.searchWiki('fix the build error in my source tree today'), []);
  const r = lib.lintWiki();
  assert.deepEqual(r.dead.filter(d => d.note.includes('/questions/')).map(d => d.target), ['Missing note']);
  assert.ok(r.orphans.includes('2 - Wiki/questions/Big.md'));
  assert.deepEqual(r.oversized.map(o => o.note), ['2 - Wiki/questions/Big.md']);
  assert.ok(r.empty.some(e => e.heading === 'Empty'));
  assert.ok(r.missing.some(m => m.note === '2 - Wiki/concepts/No frontmatter.md'));
});

const PROJECT_REPO = path.join(VAULT, '1 - Projects', 'demo', 'repo');
fs.mkdirSync(PROJECT_REPO, { recursive: true });
execFileSync('git', ['init', '-q'], { cwd: PROJECT_REPO });

test('guards enforce wiki persistence and PI agent git rules', () => {
  const g = (tool_name, tool_input, agent_type) => lib.guard({ tool_name, tool_input, agent_type, cwd: VAULT });
  const gp = (tool_name, tool_input, agent_type) => lib.guard({ tool_name, tool_input, agent_type, cwd: PROJECT_REPO });
  assert.match(g('Bash', { command: 'rm "2 - Wiki/questions/Big.md"' }), /permanent/);
  assert.match(g('PowerShell', { command: "Remove-Item -Recurse '2 - Wiki'" }), /permanent/);
  assert.match(g('Bash', { command: 'git clean -fdx' }), /git clean/);
  assert.equal(g('Bash', { command: 'git clean -fd' }), null);
  assert.equal(gp('Bash', { command: "cat > body.md <<'EOF'\nguards block `git clean -x` and rm on 2 - Wiki\nEOF\ngh pr create --body-file body.md" }), null, 'heredoc bodies are data');
  assert.equal(g('PowerShell', { command: "git commit -m @'\nrm \"2 - Wiki/a.md\"\n'@" }), null, 'here-strings are data');
  assert.equal(g('Bash', { command: 'git commit -m "docs: explain git clean -x and rm in 2 - Wiki"' }), null);
  assert.match(g('Bash', { command: 'cd "2 - Wiki" && rm old.md' }), /permanent/);
  assert.match(g('Bash', { command: 'find "2 - Wiki" -name "*.md" -delete' }), /permanent/);
  assert.match(g('Bash', { command: 'ls "2 - Wiki"/*.md | xargs rm' }), /permanent/);
  assert.equal(g('Bash', { command: 'ls "2 - Wiki" | grep rm' }), null);
  assert.match(g('Bash', { command: 'rm -rf dist && ls "2 - Wiki"' }), /permanent/, 'conservative: a destructive verb next to a protected path is denied');
  assert.match(g('Bash', { command: 'mv "0 - Inbox/a.pdf" "3 - Resources/raw/a.pdf"' }), /permanent/, 'sources enter raw only through cli.js source add');
  assert.equal(g('Bash', { command: 'node .claude/harness/cli.js source add "0 - Inbox/a.pdf" --move' }), null);
  assert.match(gp('Bash', { command: 'git push origin main' }, 'builder'), /Never push to main/);
  assert.match(gp('Bash', { command: 'git push origin HEAD:master' }, 'builder'), /Never push to main/);
  assert.match(gp('Bash', { command: 'git push -f origin step/01-x' }, 'builder'), /force/);
  assert.equal(gp('Bash', { command: 'git push --force-with-lease origin step/01-main-ui' }, 'builder'), null);
  assert.equal(gp('Bash', { command: 'git push origin main' }), null);
  assert.match(g('Bash', { command: 'git commit -m x' }, 'verifier'), /verifier/);
  assert.match(g('Edit', { file_path: path.join(VAULT, 'src/a.js') }, 'verifier'), /never edits/);
  assert.match(g('Write', { file_path: path.join(VAULT, '2 - Wiki/x.md'), content: '  ' }), /blank/);
  W('3 - Resources/raw/source.txt', 'original');
  assert.match(g('Write', { file_path: path.join(VAULT, '3 - Resources/raw/source.txt'), content: 'x' }), /immutable/);
  assert.equal(g('Write', { file_path: path.join(VAULT, '3 - Resources/raw/new.txt'), content: 'x' }), null);
  assert.match(g('Write', { file_path: path.join(VAULT, 'CLAUDE.md'), content: 'x' }, 'audit-tooling'), /Audits write only/);
  assert.equal(g('Write', { file_path: path.join(VAULT, '4 - Archives/audits/r.md'), content: 'x' }, 'audit-tooling'), null);
});

test('agents never push the vault or open PRs from it, only from project repos', () => {
  const git = (...a) => execFileSync('git', a, { cwd: VAULT, stdio: 'ignore' });
  const g = (command, cwd = VAULT, tool_name = 'Bash') => lib.guard({ tool_name, tool_input: { command }, cwd });
  const VAULT_RULE = /local vault, a clone of the harness template/;
  for (const c of ['git push', 'git push -u origin vault-branch', 'git -c core.x=1 push origin main', 'gh pr create --fill', 'gh pr merge 3 --merge', 'gh repo fork --clone=false', 'git add -A && git commit -m x && git push']) assert.match(g(c), VAULT_RULE, c);
  assert.match(g('git push', VAULT, 'PowerShell'), VAULT_RULE);
  assert.match(g('git push', path.join(VAULT, '2 - Wiki')), VAULT_RULE, 'any folder inside the vault');
  fs.mkdirSync(path.join(VAULT, '1 - Projects', 'loose', 'repo'), { recursive: true });
  assert.match(g('git -C "1 - Projects/loose/repo" push -u origin step/01'), VAULT_RULE, 'a project folder that is not its own repo falls back to the vault');
  assert.equal(g('cd "1 - Projects/demo/repo" && git push -u origin step/01-api'), null);
  assert.equal(g('git -C "1 - Projects/demo/repo" push -u origin step/01-api'), null);
  assert.equal(g('gh pr create --fill', PROJECT_REPO), null);
  for (const c of ['git status', 'git commit -m "push later"', 'git log --grep=push', 'gh pr list', 'gh pr view 3', 'echo "git push"']) assert.equal(g(c), null, c);
  const message = 'git commit -q -m "Guard pushes\n\n- blocks git push and gh pr create\n  gh repo fork/create/sync/edit from the vault\nrm -rf \\"2 - Wiki\\" is still blocked\ngit clean -fdx too"';
  assert.equal(g(message), null, 'a multi-line quoted commit message is data, not commands');
  assert.match(g(`${message} && git push`), VAULT_RULE, 'a real push after the message is still caught');
  git('remote', 'add', 'origin', 'https://github.com/example/Harness-Template.git');
  assert.match(g('gh pr create --repo example/harness-template --fill', PROJECT_REPO), VAULT_RULE, 'explicit --repo to the template');
  assert.match(g('git push https://github.com/example/Harness-Template.git HEAD', PROJECT_REPO), VAULT_RULE, 'explicit template URL');
  git('config', 'harness.allowPush', 'true');
  assert.equal(g('git push -u origin vault-branch'), null, 'maintainer switch');
  assert.equal(g('gh pr create --repo example/harness-template --fill', PROJECT_REPO), null);
  git('config', '--unset', 'harness.allowPush');
  git('remote', 'remove', 'origin');
  assert.match(g('git push'), VAULT_RULE);
});

test('path guards hold through links and letter case', () => {
  const LINK = VAULT + '-link';
  const ALIAS = path.join(VAULT, 'wiki-alias');
  fs.symlinkSync(VAULT, LINK, 'junction');
  fs.symlinkSync(path.join(VAULT, '2 - Wiki'), ALIAS, 'junction');
  try {
    const g = (tool_name, tool_input, cwd = LINK) => lib.guard({ tool_name, tool_input, cwd });
    assert.match(g('Write', { file_path: path.join(LINK, '2 - Wiki/x.md'), content: ' ' }), /blank/);
    assert.match(g('Write', { file_path: path.join(ALIAS, 'x.md'), content: '' }), /blank/);
    assert.match(g('Edit', { file_path: path.join(LINK, '3 - Resources/raw/source.txt') }), /immutable/);
    assert.match(g('Write', { file_path: path.join(LINK, '.claude/state/x.json'), content: '{}' }), /written only by the harness/);
    assert.match(g('Bash', { command: 'rm wiki-alias/questions/Big.md' }), /permanent/);
    assert.match(g('Bash', { command: 'rm Big.md' }, path.join(LINK, '2 - Wiki', 'questions')), /permanent/);
    assert.match(g('Bash', { command: 'git push' }), /local vault/);
    assert.equal(g('Write', { file_path: path.join(LINK, '1 - Projects/demo/repo/a.js'), content: 'x' }), null);
    assert.equal(g('Bash', { command: 'rm "1 - Projects/demo/repo/a.js"' }), null);
  } finally {
    fs.rmSync(ALIAS, { force: true });
    fs.rmSync(LINK, { force: true });
  }
  const g = (tool_name, tool_input) => !!lib.guard({ tool_name, tool_input, cwd: VAULT });
  const flip = p => path.join(VAULT, p.toUpperCase());
  assert.equal(g('Write', { file_path: flip('2 - Wiki/x.md'), content: ' ' }), lib.CASE_INSENSITIVE);
  assert.equal(g('Edit', { file_path: flip('3 - Resources/raw/source.txt') }), lib.CASE_INSENSITIVE);
  assert.equal(g('Write', { file_path: flip('.claude/state/x.json'), content: '{}' }), lib.CASE_INSENSITIVE);
  if (!lib.CASE_INSENSITIVE) return;
  const hookAs = path.join(VAULT.toUpperCase(), '.claude', 'harness', 'hook.js');
  const pre = tool => JSON.parse(spawnSync(process.execPath, [hookAs, 'PreToolUse'], { input: JSON.stringify({ session_id: 's-case', cwd: VAULT, ...tool }), env: ENV, encoding: 'utf8' }).stdout || 'null');
  assert.match(pre({ tool_name: 'Bash', tool_input: { command: 'git push' } }).hookSpecificOutput.permissionDecisionReason, /local vault/);
  assert.match(pre({ tool_name: 'Write', tool_input: { file_path: path.join(VAULT, '2 - Wiki/x.md'), content: '' } }).hookSpecificOutput.permissionDecisionReason, /blank/);
});

test('edit mode suspends the rules, and only the user can switch it', () => {
  const CLI = path.join(VAULT, '.claude', 'harness', 'cli.js');
  const g = (tool_name, tool_input, agent_type) => lib.guard({ tool_name, tool_input, agent_type, cwd: VAULT });
  const cli = (...a) => spawnSync(process.execPath, [CLI, 'edit', ...a], { encoding: 'utf8' }).stdout;
  for (const c of ['node .claude/harness/cli.js edit on', 'node ".claude/harness/cli.js" edit', 'echo {"on":true} > .claude/state/edit-mode.json', 'git config harness.allowPush true', 'git -C . config --local harness.editMode true']) assert.match(g('Bash', { command: c }), /switched only by the user/, c);
  assert.match(g('Write', { file_path: path.join(VAULT, '.claude/state/edit-mode.json'), content: '{"on":true}' }), /written only by the harness/);
  for (const c of ['node .claude/harness/cli.js edit off', 'node .claude/harness/cli.js edit status', 'git config --get harness.allowPush', 'git config --unset harness.allowPush']) assert.equal(g('Bash', { command: c }), null, c);
  assert.equal(lib.editMode(), null);

  assert.match(cli('on'), /edit mode is ON/);
  assert.ok(lib.editMode().since);
  for (const c of ['rm "2 - Wiki/questions/Big.md"', 'git clean -fdx', 'git push', 'node .claude/harness/cli.js edit on']) assert.equal(g('Bash', { command: c }), null, c);
  assert.equal(g('Write', { file_path: path.join(VAULT, '2 - Wiki/x.md'), content: ' ' }), null);
  assert.ok(lib.dashboardState(new lib.Records(), []).edit);
  const base = { session_id: 's-edit', transcript_path: path.join(VAULT, 'tx', 's-edit.jsonl'), cwd: VAULT };
  const start = hook('SessionStart', { ...base, source: 'startup' });
  assert.match(start.hookSpecificOutput.additionalContext, /edit mode is ON/);
  assert.match(start.systemMessage, /edit mode is ON/);
  assert.equal(hook('UserPromptSubmit', { ...base, prompt: 'How do I ingest a pdf?' }), null);
  assert.equal(hook('PostToolUse', { ...base, tool_name: 'Write', tool_use_id: 'e1', tool_input: { file_path: 'x.ts', content: '// 1\n// 2\n// 3\nconst a = 1;' }, tool_response: {} }), null);
  assert.equal(hook('SubagentStop', { ...base, agent_type: 'builder', agent_id: 'e-b', last_assistant_message: 'done' }), null);
  const ev = fs.readFileSync(path.join(lib.sessionDir('s-edit'), 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(ev.map(e => e.hook_event_name), ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'SubagentStop'], 'recording continues in edit mode');

  assert.match(cli('status'), /ON/);
  assert.match(cli('off'), /OFF/);
  assert.match(g('Bash', { command: 'git clean -fdx' }), /git clean/);
  assert.match(hook('UserPromptSubmit', { ...base, prompt: 'How do I ingest a pdf?' }).hookSpecificOutput.additionalContext, /ingest a source/);
  assert.match(cli(), /ON/);
  assert.match(cli(), /OFF/);
  assert.match(cli('maybe'), /usage/);
});

test('comment policy counts comments per language', () => {
  const js = Array.from({ length: 50 }, (_, i) => `const v${i} = ${i};`).join('\n');
  assert.equal(lib.commentCheck({ tool_name: 'Write', tool_input: { file_path: 'a.js', content: '// why\n' + js } }), null);
  assert.match(lib.commentCheck({ tool_name: 'Write', tool_input: { file_path: 'a.js', content: '// a\n// b\n/* c\n d */\n' + js } }), /comment lines/);
  assert.match(lib.commentCheck({ tool_name: 'Edit', tool_input: { file_path: 'a.py', old_string: 'x = 1', new_string: '# set x\n# to one\nx = 1' } }), /adds 2/);
  assert.equal(lib.countComments('"""Doc\nmore\n"""\nx = 1\n#!/usr/bin/env python', 'py').comments, 3);
  assert.equal(lib.commentCheck({ tool_name: 'Write', tool_input: { file_path: 'notes.md', content: '# a\n# b\n# c' } }), null);
});

test('sources enter raw create-only with a sha256', () => {
  W('0 - Inbox/paper.txt', 'evidence');
  const a = lib.addSource('0 - Inbox/paper.txt', { move: true });
  assert.match(a.raw, /^3 - Resources\/raw\/\d{4}-\d{2}-\d{2}-paper\.txt$/);
  assert.equal(a.sha256, require('crypto').createHash('sha256').update('evidence').digest('hex'));
  assert.equal(fs.existsSync(path.join(VAULT, '0 - Inbox/paper.txt')), false);
  W('0 - Inbox/paper.txt', 'evidence v2');
  assert.notEqual(lib.addSource('0 - Inbox/paper.txt').raw, a.raw);
});

test('subagent report contract blocks twice at most', () => {
  const input = { agent_type: 'builder', agent_id: 'b1', last_assistant_message: 'done' };
  assert.match(lib.reportCheck(input), /STEP:/);
  assert.match(lib.reportCheck(input), /missing/);
  assert.equal(lib.reportCheck(input), null);
  assert.equal(lib.reportCheck({ agent_type: 'verifier', agent_id: 'v1', last_assistant_message: 'VERDICT: PASS\nCOMMIT: abc\nEVIDENCE:\n- ok' }), null);
});

test('steps report readiness from dependencies', () => {
  const step = (id, status, deps = '[]') => W(`1 - Projects/demo/steps/${id}.md`, `---\ntype: step\ntitle: ${id}\nstatus: ${status}\ndepends_on: ${deps}\n---\n# ${id}\n`);
  W('1 - Projects/demo/plan.md', '---\ntype: project\ntitle: Demo\nstatus: approved\n---\n# Demo\n');
  step('01-schema', 'done');
  step('02-api', 'todo', '[01]');
  step('03-ui', 'todo', '[02-api]');
  const [p] = lib.projects();
  assert.deepEqual(p.steps.filter(s => s.ready).map(s => s.id), ['02-api']);
  lib.setFields('1 - Projects/demo/steps/02-api.md', { status: 'done' });
  assert.deepEqual(lib.projects()[0].steps.filter(s => s.ready).map(s => s.id), ['03-ui']);
});

test('hook records every event and returns decisions', () => {
  const base = { session_id: 's-hook', transcript_path: path.join(VAULT, 'tx', 's-hook.jsonl'), cwd: VAULT };
  const start = hook('SessionStart', { ...base, source: 'startup' });
  assert.match(start.hookSpecificOutput.additionalContext, /Harness status/);
  const ups = hook('UserPromptSubmit', { ...base, prompt: 'How do I ingest a pdf?' });
  assert.match(ups.hookSpecificOutput.additionalContext, /How do I ingest a source/);
  const pre = hook('PreToolUse', { ...base, tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'rm -r "2 - Wiki"' } });
  assert.equal(pre.hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(hook('PreToolUse', { ...base, tool_name: 'Bash', tool_use_id: 't2', tool_input: { command: 'ls' } }), null);
  const post = hook('PostToolUse', { ...base, tool_name: 'Write', tool_use_id: 't3', tool_input: { file_path: 'x.ts', content: '// 1\n// 2\n// 3\nconst a = 1;' }, tool_response: {} });
  assert.equal(post.decision, 'block');
  const ev = fs.readFileSync(path.join(lib.sessionDir('s-hook'), 'events.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.deepEqual(ev.map(e => e.hook_event_name), ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PreToolUse', 'PostToolUse']);
  assert.ok(ev.every(e => e.ts && e.session_id === 's-hook'));
});

test('records aggregate time, agents and tokens without double counting', () => {
  const tx = W('tx/s-tok.jsonl', [
    { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 } } },
    { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100, cache_creation_input_tokens: 20 } } },
    { type: 'user', message: {} },
  ].map(JSON.stringify).join('\n') + '\n');
  W('tx/s-tok/subagents/agent-a1.jsonl', JSON.stringify({ type: 'assistant', message: { id: 'x', usage: { input_tokens: 1, output_tokens: 2 } } }) + '\n');
  const ev = (name, extra) => lib.record({ session_id: 's-tok', transcript_path: tx, hook_event_name: name, ...extra });
  ev('UserPromptSubmit', { prompt: 'build it' });
  ev('SubagentStart', { agent_id: 'a1', agent_type: 'builder' });
  ev('PreToolUse', { tool_use_id: 'u1', tool_name: 'Bash', agent_id: 'a1', agent_type: 'builder' });
  ev('PostToolUseFailure', { tool_use_id: 'u1', tool_name: 'Bash', error: 'exit 1', agent_id: 'a1', agent_type: 'builder' });
  ev('SubagentStop', { agent_id: 'a1', agent_type: 'builder', last_assistant_message: 'STEP: x' });
  ev('Stop', { last_assistant_message: 'ok' });
  const s = new lib.Records().refresh().find(x => x.id === 's-tok');
  assert.deepEqual(s.tokens, { input: 10, output: 5, cacheRead: 100, cacheWrite: 20 });
  assert.equal(s.agents[0].type, 'builder');
  assert.deepEqual(s.agents[0].tokens, { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 });
  assert.equal(s.total, 138);
  assert.equal(s.failures, 1);
  assert.equal(s.status, 'idle');
});

test('wiki snapshots go to a private ref and track history', () => {
  const first = lib.snapshotWiki('t1');
  assert.ok(first);
  assert.equal(lib.snapshotWiki('t2'), null);
  W('2 - Wiki/questions/How do I ingest a source.md', note('How do I ingest a source', 'Changed answer.'));
  assert.ok(lib.snapshotWiki('t3'));
  assert.equal(lib.wikiHistory('ingest a source').log.split('\n').length, 2);
  assert.throws(() => execFileSync('git', ['rev-parse', '--verify', 'HEAD'], { cwd: VAULT, stdio: 'pipe' }));
});

test('dashboard serves state, guards tokens and routes approvals', { timeout: 30000 }, async () => {
  const dash = spawn(process.execPath, [path.join(VAULT, '.claude', 'harness', 'dashboard.js')], { env: { ...ENV, HARNESS_PORT: '0' }, stdio: 'ignore' });
  try {
    let info = null;
    for (let i = 0; i < 100 && !info; i++) { await new Promise(r => setTimeout(r, 100)); info = lib.readJSON(lib.dashFile()); }
    assert.ok(info && info.url);
    assert.equal((await fetch(`${info.url}/api/state`)).status, 401);
    const html = await (await fetch(info.url)).text();
    assert.ok(html.includes(info.token));
    const evil = await new Promise(r => http.get({ host: '127.0.0.1', port: info.port, path: '/', agent: false, headers: { host: 'evil.example' } }, res => { res.resume(); r(res.statusCode); }).on('error', () => {}));
    assert.equal(evil, 403);
    const headers = { 'content-type': 'application/json', 'x-harness-token': info.token };
    const none = await (await fetch(`${info.url}/api/approvals`, { method: 'POST', headers, body: '{}' })).json();
    assert.equal(none.id, null);

    const sse = await new Promise(r => http.get(`${info.url}/events?token=${info.token}`, { agent: false }, res => { res.on('error', () => {}); r(res); }).on('error', () => {}));
    const decide = async (command, decision) => {
      const req = spawn(process.execPath, [HOOK, 'PermissionRequest'], { env: { ...ENV, HARNESS_APPROVAL_WAIT: '10' } });
      let out = '';
      req.stdout.on('data', d => { out += d; });
      req.stdin.end(JSON.stringify({ session_id: 's-perm', tool_name: 'Bash', tool_input: { command } }));
      let pending = [];
      for (let i = 0; i < 50 && !pending.length; i++) { await new Promise(r => setTimeout(r, 100)); pending = (await (await fetch(`${info.url}/api/state`, { headers })).json()).approvals.permissions; }
      assert.equal(pending[0].tool_input.command, command);
      assert.equal((await fetch(`${info.url}/api/approvals/${pending[0].id}`, { method: 'POST', headers, body: JSON.stringify({ decision }) })).status, 200);
      await new Promise(r => req.on('close', r));
      return JSON.parse(out).hookSpecificOutput.decision;
    };
    assert.equal((await decide('echo test-deny', 'deny')).behavior, 'deny');
    assert.equal((await decide('echo test-allow', 'allow')).behavior, 'allow');
    const recorded = fs.readFileSync(path.join(lib.sessionDir('s-perm'), 'events.jsonl'), 'utf8');
    assert.ok(recorded.includes('"decision":"deny"') && recorded.includes('"decision":"allow"'));

    W('0 - Inbox/suggestion - x.md', '---\ntype: suggestion\ntitle: X\nstatus: open\n---\nwhy\n');
    const ok = await fetch(`${info.url}/api/action`, { method: 'POST', headers, body: JSON.stringify({ path: '0 - Inbox/suggestion - x.md', status: 'accepted', expect: 'open' }) });
    assert.equal(ok.status, 200);
    assert.equal(lib.parseFM(fs.readFileSync(path.join(VAULT, '0 - Inbox/suggestion - x.md'), 'utf8')).data.status, 'accepted');
    const stale = await fetch(`${info.url}/api/action`, { method: 'POST', headers, body: JSON.stringify({ path: '0 - Inbox/suggestion - x.md', status: 'dismissed', expect: 'open' }) });
    assert.equal(stale.status, 409);
    assert.match((await stale.json()).error, /expected status=open but found status=accepted/);
    assert.equal(lib.parseFM(fs.readFileSync(path.join(VAULT, '0 - Inbox/suggestion - x.md'), 'utf8')).data.status, 'accepted');
    const bad = await fetch(`${info.url}/api/action`, { method: 'POST', headers, body: JSON.stringify({ path: '../CLAUDE.md', status: 'accepted' }) });
    assert.equal(bad.status, 400);
    sse.destroy();
  } finally {
    dash.kill();
  }
});
