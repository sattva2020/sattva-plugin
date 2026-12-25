// sessions-triage-git: part of the test file split for speed (plan fast-tests, Task 9). Helpers shared by the parts: sessions-triage-git-kit.mjs; the tests and their assertions are unchanged.

import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, existsSync, readFileSync, rmSync, utimesSync, copyFileSync } from 'node:fs';
import { join, dirname, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decide, facts } from '../skills/sessions/scripts/triage.mjs';
import { show } from '../skills/implement/scripts/owner.mjs';
import { dirLink } from './dir-link.mjs';
import { OWNER, PLAN, TRIAGE, git, planText, planted, put, ran, repo, roots, sessionsFile, sh, stale, tmp, triage } from './sessions-triage-git-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

test('the trap works: owner show with the caller\'s own PATH starts the planted git', () => {
  const { wt, marker, env } = planted();
  try { show(PLAN, { cwd: wt, offline: true, env }); } catch { /* the planted git answers nothing */ }
  assert.match(ran(marker), /^ran /, 'the planted git did not run — the trap proves nothing');
});

test('I-36: `triage.mjs git` starts no planted git, the owner question included', () => {
  const { main, marker, env } = planted();
  const out = triage(main, ['git'], env);
  assert.match(out, /\/sattva:implement/, 'the session did not reach the owner question');
  assert.equal(ran(marker), '', 'the planted git ran');
});

test('I-36: `triage.mjs classify` starts no planted git, the owner question included', () => {
  const { main, wt, marker, env } = planted();
  const out = JSON.parse(triage(main, ['classify', sessionsFile(main, wt), '--self', 'me'], env));
  assert.equal(out.waiting[0]?.arg, `/sattva:implement ${PLAN}`);
  assert.equal(ran(marker), '', 'the planted git ran');
});

for (const place of ['worktree', 'super', 'super, the session outside it']) test(`I-36: nor one planted in another folder of the project: ${place}`, () => {
  const { main, wt, marker, env } = planted(place);
  assert.match(triage(main, ['git'], env), /\/sattva:implement/);
  assert.equal(ran(marker), '', '`git`: the planted git ran');
  const out = JSON.parse(triage(main, ['classify', sessionsFile(main, wt), '--self', 'me'], env));
  assert.equal(out.waiting[0]?.arg, `/sattva:implement ${PLAN}`);
  assert.equal(ran(marker), '', '`classify`: the planted git ran');
});

test('I-36: nor one in the superproject when the session path is a link from outside', () => {
  const { main, wt, marker, env } = planted('super');
  const link = join(tmp(), 'link');
  dirLink(wt, link);
  triage(main, ['classify', sessionsFile(main, link), '--self', 'me'], env);
  assert.equal(ran(marker), '', 'the planted git ran');
});

test('a repository above that does not hold the project as a submodule keeps its PATH folders (dotfiles in the home folder)', () => {
  const { main, marker, env } = planted('home');
  spawnSync(process.execPath, [TRIAGE, 'git'], { cwd: main, encoding: 'utf8', env });
  assert.match(ran(marker), /^ran /, 'the folder was taken off PATH');
});

test('I-36: classify reads the owner from origin and runs no filter or fsmonitor of the project', () => {
  const origin = tmp();
  git(origin, 'init', '-q', '--bare', '-b', 'main');
  const main = repo({ '.gitattributes': '* filter=x\n', 'a.txt': 'a\n' });
  git(main, 'remote', 'add', 'origin', origin.replace(/\\/g, '/'));
  git(main, 'push', '-q', 'origin', 'main');
  const wt = join(main, 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'claude/p', wt);
  put(wt, { [PLAN]: planText('implementing', ' ') });
  const other = join(tmp(), 'other'); // another computer takes the plan: only origin knows it
  git(tmp(), 'clone', '-q', origin.replace(/\\/g, '/'), other);
  put(other, { [PLAN]: planText('implementing', ' ') });
  const r = spawnSync(process.execPath, [OWNER, 'take', PLAN, '--stage', 'implement'], { cwd: other, encoding: 'utf8' });
  assert.match(r.stdout, /"remote":"pushed"/, r.stdout + r.stderr);
  const marker = join(tmp(), 'marker');
  git(main, 'config', 'filter.x.clean', `echo ran >> ${sh(marker)}; cat`);
  git(main, 'config', 'core.fsmonitor', `echo ran >> ${sh(marker)}`);
  stale(join(wt, 'a.txt'), 2001);
  const out = JSON.parse(triage(main, ['classify', sessionsFile(main, wt), '--self', 'me'], process.env));
  assert.equal(out.waiting[0]?.code, 'owner', JSON.stringify(out));
  assert.equal(ran(marker), '', 'a program from the repository config ran');
  spawnSync('git', ['-C', wt, 'status', '--porcelain'], { encoding: 'utf8' });
  assert.match(ran(marker), /^ran/, 'nothing ran under plain git — the trap proves nothing');
});
