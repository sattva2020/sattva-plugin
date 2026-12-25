// answer.mjs: Claude Code hands a subagent's answer in by the tool call SubagentHandback, not by a closing text (plan verify-cost, Task 1).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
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
const back = (id, message) => asst(id, [{ type: 'tool_use', id: 't9', name: 'SubagentHandback', input: { message } }], 'tool_use');
const result = () => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't9', content: 'ok' }] } });

test('handback ends the journal: its message is the answer', () => {
  const w = world();
  agent(w, 'handback1234', 'sattva:verifier', [user('go'), back('m1', '- Task 1 — ok'), result()]);
  assert.equal(w.run(['print', 'handback1234']).stdout.trim(), '- Task 1 — ok');
});
test('a short text after the handback does not replace it', () => {
  const w = world();
  agent(w, 'handtext1234', 'sattva:verifier', [user('go'), back('m1', 'the report'), result(), done('m2', 'Report sent.')]);
  assert.equal(w.run(['print', 'handtext1234']).stdout.trim(), 'the report');
});
test('a resumed agent: the last turn wins, whichever way it answered', () => {
  const w = world();
  agent(w, 'resumeback12', 'sattva:verifier', [user('a'), back('m1', 'first'), result(), user('b'), back('m2', 'second'), result()]);
  agent(w, 'resumetext12', 'sattva:verifier', [user('a'), back('m1', 'first'), result(), user('b'), done('m2', 'second')]);
  assert.equal(w.run(['print', 'resumeback12']).stdout.trim(), 'second');
  assert.equal(w.run(['print', 'resumetext12']).stdout.trim(), 'second');
});
test('an empty handback message is not an answer', () => {
  const w = world();
  agent(w, 'emptyback123', 'sattva:verifier', [user('go'), back('m1', '  ')]);
  assert.match(w.run(['print', 'emptyback123']).stdout, /^not found \(no final answer \(tool_use\)\)/);
});
