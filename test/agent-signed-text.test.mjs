// `rush.mjs agent` admits only the text the human signed: the newest accept commit is compared with the working tree.
// The two journals (Open questions, Decisions log) and header lines other than `Goal check:` may change after it.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const RUSH = join(ROOT, 'skills', 'implement', 'scripts', 'rush.mjs');
const INTENT = 'docs/sattva/2026-12-05-y/intent.md';
const READY = 'agent: ready';
const CHANGED = 'agent: refused — changed after accept';
const roots = [];
after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

function git(root, ...args) {
  const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' };
  const r = spawnSync('git', ['-C', root, ...args], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
}
const ACCEPT = '- 2026-12-05 accept: «/sattva:intent accept docs/sattva/2026-12-05-y» — эта сессия\n';
const SIGNED = `# Intent: y

Author: t · Created: 2026-12-05 · Status: accepted
Goal check: matches
Pace: agent

## Original goal
«цель»

## Problem
боль

## Desired outcome
- I-1 первый

## Affected users and systems
- Users/roles: оператор

## Constraints
- I-2 не ломать

## Open questions
- [ ] вопрос — владелец

## Decisions log
- 2026-12-05 Q: режим → A: agent (D1)
${ACCEPT}`;
function signed() {
  const root = mkdtempSync(join(tmpdir(), 'ks-sign-'));
  roots.push(root);
  git(root, 'init', '-q', '-b', 'main');
  put(root, SIGNED);
  return root;
}
const write = (root, text) => { mkdirSync(dirname(join(root, INTENT)), { recursive: true }); writeFileSync(join(root, INTENT), text); };
const put = (root, text) => { write(root, text); git(root, 'add', '-A'); git(root, 'commit', '-q', '--no-verify', '-m', 'x'); };
const agent = (root) => {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH;
  const r = spawnSync(process.execPath, [RUSH, 'agent', INTENT], { cwd: root, encoding: 'utf8', env });
  return (r.stdout + r.stderr).trim();
};

const EDITS = {
  'Goal check': (t) => t.replace('Goal check: matches', 'Goal check: narrowed — confirmed 2026-12-06: "да"'),
  'Original goal': (t) => t.replace('«цель»', '«другая цель»'),
  Problem: (t) => t.replace('боль', 'другая боль'),
  'Desired outcome': (t) => t.replace('- I-1 первый', '- I-1 другой'),
  'Desired outcome, a new line': (t) => t.replace('- I-1 первый', '- I-1 первый\n- I-3 новый'),
  'Affected users and systems': (t) => t.replace('оператор', 'админ'),
  Constraints: (t) => t.replace('- I-2 не ломать', '- ~~I-2 не ломать~~ dropped'),
  'a new section at the end': (t) => `${t}\n## More outcomes\n- I-3 новый\n`,
};
for (const [name, edit] of Object.entries(EDITS)) {
  test(`agent: ${name} changed after accept → refused, uncommitted and committed`, () => {
    const root = signed();
    assert.equal(agent(root), READY);
    const text = edit(SIGNED);
    assert.notEqual(text, SIGNED);
    write(root, text);
    assert.equal(agent(root), CHANGED);
    put(root, text);
    assert.equal(agent(root), CHANGED);
  });
}

test('agent: the journals, a Roadmap line and CRLF do not touch the signature', () => {
  const root = signed();
  put(root, SIGNED.replace('- [ ] вопрос — владелец', '- [x] вопрос — владелец: ответ')
    .replace(ACCEPT, `${ACCEPT}- 2026-12-06 Q: конфликт → A: supersedes x I-1 (причина)\n`)
    .replace('Goal check:', 'Roadmap: M-1\nGoal check:'));
  assert.equal(agent(root), READY);
  write(root, readFileSync(join(root, INTENT), 'utf8').replace(/\n/g, '\r\n'));
  assert.equal(agent(root), READY);
});

test('agent: signing again — one more accept line in a commit signs the new text', () => {
  const root = signed();
  const edited = EDITS['Desired outcome'](SIGNED);
  put(root, edited);
  assert.equal(agent(root), CHANGED);
  write(root, edited + ACCEPT); // the same command on the same day gives the same line: the count decides
  assert.equal(agent(root), CHANGED, 'an accept that is not committed signs nothing');
  put(root, edited + ACCEPT);
  assert.equal(agent(root), READY);
  put(root, SIGNED + ACCEPT);
  assert.equal(agent(root), CHANGED, 'back to the first text without a new accept');
});

test('agent: only a real accept line of the Decisions log signs', () => {
  const root = signed();
  const edited = EDITS['Desired outcome'](SIGNED);
  // a decision that only names the format, and an old line removed and put back
  put(root, `${edited}- 2026-12-06 Q: как выглядит подпись → A: строка accept: «…» в журнале (D2)\n`);
  assert.equal(agent(root), CHANGED);
  put(root, edited.replace(ACCEPT, ''));
  put(root, edited);
  assert.equal(agent(root), CHANGED);
  put(root, edited.replace('- [ ] вопрос — владелец', `- [ ] вопрос — владелец\n${ACCEPT.trim()}`));
  assert.equal(agent(root), CHANGED, 'an accept line outside the Decisions log');
});

test('agent: an accept given while the Status is draft, or without Pace: agent, does not start the mode', () => {
  const draft = signed();
  const edited = EDITS['Desired outcome'](SIGNED);
  put(draft, (edited + ACCEPT).replace('Status: accepted', 'Status: draft'));
  assert.equal(agent(draft), 'agent: refused — not accepted');
  const noPace = signed();
  put(noPace, (edited + ACCEPT).replace('Pace: agent\n', ''));
  put(noPace, edited + ACCEPT);
  assert.equal(agent(noPace), 'agent: refused — added after accept');
});

test('texts: accept signs again, RUSH.md re-checks the signature right before Approve and says how to go on', () => {
  const flat = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\s+/g, ' ');
  const accept = flat('skills/intent/SKILL.md').split('## `/sattva:intent accept')[1].split(' ## Rules')[0];
  assert.match(accept, /\*\*Signing again\.\*\*.*`changed after accept`.*one more `accept: «…»` line/);
  const rush = flat('skills/implement/references/RUSH.md');
  const agentSection = rush.split(' ## Agent ')[1].split(' ## Driver ')[0];
  assert.match(agentSection, /`agent: refused — changed after accept` → .*\/sattva:intent accept <intent>/);
  const stage = rush.split(' ## Stage rules ')[1].split(' ## Early check ')[0];
  assert.match(stage, /Right before you set `Status: approved` run `rush\.mjs" agent <intent>` again/);
  for (const f of ['README.md', 'README.ru.md']) assert.match(flat(f), /changed after accept/, f);
});
