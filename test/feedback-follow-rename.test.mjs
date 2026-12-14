// Class: the task folder is moved (git mv docs/keystone → docs/sattva) — the feedback signals must read the task's
// history across the rename: verify rounds made before the move count, and the transcript window starts when the
// plan was first added, not at the move.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import * as fb from '../skills/feedback/scripts/feedback.mjs';

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
const DAY = 86400;
const now = Math.floor(Date.now() / 1000);

function git(root, args, when = now) {
  const date = `@${when} +0000`;
  const r = spawnSync('git', ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args],
    { encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date } });
  if (r.status !== 0) throw new Error(r.stderr);
}
function commit(root, files, msg, when) {
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(root, f)), { recursive: true }); writeFileSync(join(root, f), body); }
  git(root, ['add', '-A'], when);
  git(root, ['commit', '-q', '--no-verify', '-m', msg], when);
}

// plan added 10 days ago, three verify rounds, then the folder is moved now
function movedTask() {
  const root = mkdtempSync(join(tmpdir(), 'ks-fb-follow-'));
  roots.push(root);
  git(root, ['init', '-q', '-b', 'main']);
  const old = 'docs/keystone/2026-11-18-zz-moved-task';
  commit(root, { [`${old}/plan.md`]: '# Plan: x\n' }, 'docs(plan)', now - 10 * DAY);
  for (const [i, v] of ['FAIL', 'FAIL', 'PASS'].entries()) commit(root, { [`${old}/verify.md`]: `Round ${i + 1}\nVerdict: ${v}\n` }, 'docs(verify)', now - (9 - i) * DAY);
  mkdirSync(join(root, 'docs/sattva'), { recursive: true });
  git(root, ['mv', old, 'docs/sattva/2026-11-18-zz-moved-task']);
  git(root, ['commit', '-q', '--no-verify', '-m', 'chore: move']);
  return { root, plan: 'docs/sattva/2026-11-18-zz-moved-task/plan.md', task: '2026-11-18-zz-moved-task' };
}

test('feedback signals count verify rounds made before a task folder move', () => {
  const { root, plan } = movedTask();
  const env = { ...process.env, SATTVA_FEEDBACK_DIR: join(root, '.store'), CLAUDE_CONFIG_DIR: join(root, '.cfg') };
  const out = fb.signals({ plan, transcripts: [] }, env, root);
  // three rounds before the move plus the move commit itself, which also touched verify.md
  assert.match(out, /^verify\.md commits: 4$/m);
});

test('the transcript window of a moved task starts when the plan was first added', () => {
  const { root, plan, task } = movedTask();
  const cfg = join(root, '.cfg');
  const f = join(cfg, 'projects', 'p', 's.jsonl');
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(f, `{"type":"user","message":{"content":"work on ${task}"}}\n`);
  utimesSync(f, now - 5 * DAY, now - 5 * DAY); // written between the plan's first commit and the move
  assert.ok(fb.taskTranscripts(plan, { ...process.env, CLAUDE_CONFIG_DIR: cfg }, root).includes(f));
});
