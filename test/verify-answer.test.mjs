// answer.mjs: the last answer of a subagent from its journal (plan verify-infra, Task 8).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'skills', 'verify', 'scripts', 'answer.mjs');
const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

// a config folder, a project folder (the cwd of every run) and the journal folder name Claude Code derives from that cwd
function world() {
  const config = mkdtempSync(join(tmpdir(), 'ks-ans-cfg-'));
  const proj = mkdtempSync(join(tmpdir(), 'ks-ans-proj-'));
  dirs.push(config, proj);
  const cwd = spawnSync(process.execPath, ['-e', 'process.stdout.write(process.cwd())'], { cwd: proj, encoding: 'utf8' }).stdout;
  const name = cwd.replace(/[^A-Za-z0-9]/g, '-');
  const run = (args, c = proj) => spawnSync(process.execPath, [SCRIPT, ...args], { cwd: c, encoding: 'utf8', env: { ...process.env, CLAUDE_CONFIG_DIR: config } });
  return { config, proj, name, run };
}
const asst = (id, content, stop) => JSON.stringify({ type: 'assistant', message: { id, role: 'assistant', content, stop_reason: stop } });
const user = (t) => JSON.stringify({ type: 'user', message: { role: 'user', content: t } });
const text = (t) => ({ type: 'text', text: t });
// a journal + meta of one agent
function agent(w, id, type, lines, { project = w.name, nested = false, mtime } = {}) {
  const dir = join(w.config, 'projects', project, 'sess1', 'subagents', ...(nested ? ['workflows', 'wf_x'] : []));
  mkdirSync(dir, { recursive: true });
  const f = join(dir, `agent-${id}.jsonl`);
  writeFileSync(f, lines.join('\n') + '\n');
  writeFileSync(join(dir, `agent-${id}.meta.json`), JSON.stringify({ agentType: type }));
  if (mtime) utimesSync(f, mtime, mtime);
  return f;
}
const done = (id, t) => asst(id, [text(t)], 'end_turn');
const VMD = (extra = '') => `# Verify: x\n## Checks\nbuild: ok\n${extra}\n## Report\n<!--answer:report-->\n## Verdict\nPASS\n`;
const mdFile = (w, body) => { const f = join(w.proj, 'verify.md'); writeFileSync(f, body); return f; };

test('(1) one block: fill puts the answer in place of the marker, # and ## become ###, the rest is kept; a fenced answer too', () => {
  const w = world();
  const ans = '# Title\n## Sec\n### Keep\n#### Deeper\nplain text with $& and $1\n- Task 1 — ok — `a.js:1`';
  agent(w, 'abcdef123456', 'sattva:verifier', [done('m1', ans)]);
  const f = mdFile(w, VMD());
  const r = w.run(['fill', f, 'report=abcdef123456']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^answer: report ← agent-abcdef123456 \(\d+ bytes\)$/m);
  const out = readFileSync(f, 'utf8');
  const report = out.split('## Report\n')[1].split('\n## Verdict')[0];
  assert.equal(report, ans.replace(/^#{1,2} /gm, '### '));
  assert.ok(report.includes('plain text with $& and $1'));
  assert.ok(out.endsWith('\n') && !out.endsWith('\n\n'));
  const fenced = '```text\n## Inside\nsome\n```';
  agent(w, 'fenced123456', 'sattva:verifier', [done('m1', fenced)]);
  const g = mdFile(w, VMD());
  w.run(['fill', g, 'report=fenced123456']);
  assert.ok(readFileSync(g, 'utf8').includes('```text\n### Inside\nsome\n```'));
});

test('(2) several assistant lines: the last message wins', () => {
  const w = world();
  agent(w, 'multi1234567', 'sattva:verifier', [
    user('go'), asst('m1', [{ type: 'thinking', thinking: 'hm' }], null), asst('m2', [text('let me check'), { type: 'tool_use', id: 't', name: 'Read', input: {} }], 'tool_use'),
    user('result'), asst('m3', [text('half')], null), asst('m3', [text('the end')], 'end_turn')]);
  const r = w.run(['print', 'multi1234567']);
  assert.equal(r.stdout.trim(), 'half\nthe end');
});

test('(3) the last line is tool_use: not found, marker and ## Checks untouched, exit 0', () => {
  const w = world();
  agent(w, 'tooluse12345', 'sattva:verifier', [done('m1', 'first'), asst('m2', [text('now reading'), { type: 'tool_use', id: 't', name: 'Read', input: {} }], 'tool_use')]);
  const f = mdFile(w, VMD());
  const before = readFileSync(f, 'utf8');
  const r = w.run(['fill', f, 'report=tooluse12345']);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /^answer: report — not found \(no final answer \(tool_use\)\) — keep the marker, retype the answer from the agent's reply and write "report source: retyped" into ## Checks$/m);
  assert.equal(readFileSync(f, 'utf8'), before);
});

test('(4)(5) a bad id is refused without touching the disk; an unknown id has no journal', () => {
  const w = world();
  assert.match(w.run(['print', '../x']).stdout, /^not found \(bad agent id\)/);
  assert.match(w.run(['print', 'short']).stdout, /^not found \(bad agent id\)/);
  assert.match(w.run(['print', 'zzzzzzzzzzzz']).stdout, /^not found \(no journal\)/);
  assert.equal(w.run([]).status, 2);
  assert.equal(w.run(['fill', 'x.md', 'broken']).status, 2);
});

test('(6) type: the newest journal of that type in this project — not another type, not another project', () => {
  const w = world();
  const t0 = Date.now();
  for (const type of ['sattva:verifier', 'general-purpose', 'sattva:review-validator']) {
    const slug = type.replace(/\W/g, '');
    agent(w, `${slug}old11111`, type, [done('m1', `old ${type}`)], { mtime: new Date(t0 - 20_000) });
    agent(w, `${slug}new11111`, type, [done('m1', `new ${type}`)], { mtime: new Date(t0 - 5_000) });
    agent(w, `${slug}other111`, type, [done('m1', `other project ${type}`)], { project: 'some-other-project', mtime: new Date(t0) });
    agent(w, `${slug}wrong111`, 'unrelated-type', [done('m1', 'wrong type')], { mtime: new Date(t0) });
    assert.equal(w.run(['print', `type:${type}`]).stdout.trim(), `new ${type}`);
  }
});

test('(7) a resumed agent: the last answer', () => {
  const w = world();
  agent(w, 'resumed12345', 'sattva:verifier', [user('first'), done('m1', 'first answer'), user('second'), done('m2', 'second answer')]);
  assert.equal(w.run(['print', 'resumed12345']).stdout.trim(), 'second answer');
});

test('(8) print does not demote headings', () => {
  const w = world();
  agent(w, 'headings1234', 'sattva:verifier', [done('m1', '# One\n## Two')]);
  assert.equal(w.run(['print', 'headings1234']).stdout.trim(), '# One\n## Two');
});

test('(9) the source line ends ## Checks; two markers give a line each; a missing marker is said', () => {
  const w = world();
  agent(w, 'reportagent1', 'sattva:verifier', [done('m1', 'R')]);
  agent(w, 'sweepagent12', 'general-purpose', [done('m1', 'S')]);
  const f = mdFile(w, VMD('cost: n/a').replace('## Verdict', '## Sweep\n<!--answer:sweep-->\n## Verdict'));
  const r = w.run(['fill', f, 'report=reportagent1', 'sweep=sweepagent12', 'extra=reportagent1']);
  assert.match(r.stdout, /^answer: extra — no marker$/m);
  const out = readFileSync(f, 'utf8');
  assert.ok(out.includes('cost: n/a\nreport source: journal reportagent1\nsweep source: journal sweepagent12\n## Report'), out);
});

test('(10) a journal in subagents/workflows/<wf>/', () => {
  const w = world();
  agent(w, 'nested123456', 'sattva:verifier', [done('m1', 'nested answer')], { nested: true });
  assert.equal(w.run(['print', 'nested123456']).stdout.trim(), 'nested answer');
  assert.equal(w.run(['print', 'type:sattva:verifier']).stdout.trim(), 'nested answer');
});

test('(11) refs: lines of files are checked; wrong rows and unresolved ok rows are opened; addresses are not places', () => {
  const w = world();
  mkdirSync(join(w.proj, 'src'));
  writeFileSync(join(w.proj, 'src', 'a.js'), 'one\ntwo\nthree\n');
  const f = mdFile(w, [
    '# Verify: x', '## Report',
    '- Task 1 — ok — `src/a.js:2` has it',
    '- Task 2 — ok — `src/a.js:99` has it',
    '- Task 3 — ok — `src/missing.js:1` has it',
    '- Task 4 — wrong — `src/a.js:1` is not it. Repro: x',
    '- Task 5 — ok — listens on 127.0.0.1:8080 and localhost:3000',
    '- Task 6 — ok — `src/a.js:1-3` range',
    '## Verdict', 'FAIL', ''].join('\n'));
  const r = w.run(['refs', f]);
  assert.equal(r.status, 0, r.stderr);
  const out = r.stdout.trim().split('\n');
  assert.equal(out[0], 'refs: 5 places, 2 unresolved');
  assert.ok(out.includes('unresolved: Task 2 — ok — src/a.js:99 — line 99 > 3'), r.stdout);
  assert.ok(out.includes('unresolved: Task 3 — ok — src/missing.js:1 — file missing'), r.stdout);
  assert.equal(out.at(-1), 'open: Task 2, Task 3, Task 4');
  const none = mdFile(w, '# V\n## Report\n- Task 1 — ok — `src/a.js:1`\n## Verdict\nPASS\n');
  assert.equal(w.run(['refs', none]).stdout.trim().split('\n').at(-1), 'open: none');
});
