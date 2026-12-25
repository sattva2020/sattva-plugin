// collect.mjs and the judge's `silent` lines (docs/sattva/2026-12-16-judge-plan-silence, D-3): the area of the next run
// and which of these lines is a finding.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { collect, findBase, findings, history, trend } from '../skills/verify/scripts/collect.mjs';
import { INTENT, MARK, PLAN, VERIFY, commit, line, looped, put, repo, roots, taskPlan, vmd } from './verify-collect-kit.mjs';

after(() => { for (const r of roots) try { rmSync(r, { recursive: true, force: true }); } catch { /* Windows file locks */ } });

const OK = '- Task 1 — ok — src/a.js:1\n- Task 2 — ok — src/b.js:1\n';
const FOUR = 'Silence others-data: not found — src/a.js\nSilence lease: n/a — no lock\nSilence retry: found 1\nSilence limits: n/a — no reads\n';
const SILENT = 'silent `src/a.js:1` — critical — retry — Case: money — Class: a repeat pays again — `src/a.js:1` — pays twice Repro: a timeout → `src/b.js:1` → a second charge Impact: critical — money\n';
const KEY = 'silent src/a.js:1 money';
const SCOPE = /^silence scope:/;
const since = (v, files) => `silence scope: files changed since ${v.slice(0, 7)} + files on the last run's open silent lines: ${files}`;

// one committed verify with this report over the plan of the kit
function verified(report, opts, first = 'FAIL') {
  const { root, base } = looped({ verdict: first });
  const v = commit(root, { [VERIFY]: vmd(base, report, opts) }, 'docs: verify 2');
  return { root, base, v };
}

test('silence scope: the first run and a run after reports without Silence ask about every task file', () => {
  const root = repo();
  commit(root, { 'README.md': 'x', [INTENT]: 'I-1 a\n' }, 'start');
  commit(root, { [PLAN]: taskPlan() }, 'docs(plan)');
  commit(root, { 'src/a.js': '1' }, 'feat: a');
  const out = collect(root, PLAN).split('\n');
  const i = out.indexOf('silence scope: all task files');
  assert.ok(i > 0 && out[i - 1].startsWith('rules scope:') && i < out.indexOf(MARK), 'after rules scope, above the marker');

  // F1: a report of an older version — the area is whole, the history is as it was
  const old = looped();
  assert.equal(line(collect(old.root, PLAN), SCOPE), 'silence scope: all task files');
  assert.match(history(old.root, PLAN)[1], /^run 1 · .* · FAIL · open 1 · new 1 · closed 0 · /);
});

test('silence scope: after a run with Silence — only what changed and the open silent lines', () => {
  const { root, v } = verified(OK + FOUR + SILENT, undefined, 'PASS-UNPROVEN');
  assert.equal(line(collect(root, PLAN), SCOPE), since(v, '`src/a.js`'));
  assert.equal(line(collect(root, PLAN, undefined, { full: true }), SCOPE), 'silence scope: all task files');
  // a new header judges the rows again, not the whole code for silence
  put(root, { [PLAN]: taskPlan().replace('Settings: tests — yes', 'Settings: tests — yes · docs — no') });
  const out = collect(root, PLAN);
  assert.match(out, /^delta: full — plan header changed$/m);
  assert.equal(line(out, SCOPE), since(v, '`src/a.js`'));
  put(root, { [PLAN]: taskPlan().replace('Level: M', 'Level: S') });
  assert.equal(line(collect(root, PLAN), SCOPE), 'silence scope: n/a — level S');
});

test('silence scope: bold Silence lines count as asked', () => {
  const { root, v } = verified(OK + FOUR.replace(/^(Silence \S+:)/gm, '**$1**'));
  assert.equal(line(collect(root, PLAN), SCOPE), since(v, 'none'));
});

test('silence scope: every place of an open line stays in the area, files of its Repro do not', () => {
  const two = SILENT.replace('— `src/a.js:1` — pays', '— `src/a.js:1`; `src/c.js:7-9` — pays');
  const { root, v } = verified(OK + FOUR + two, undefined, 'PASS-UNPROVEN');
  commit(root, { 'src/a.js': '2' }, 'fix: a');
  assert.equal(line(collect(root, PLAN), SCOPE), since(v, '`src/a.js`, `src/c.js`'));
});

test('silent findings: one key for every spelling, n/a without a Case, none for Advisory', () => {
  const keys = (report) => [...findings(vmd('abcdef1', report))];
  assert.deepEqual(keys(SILENT), [KEY]);
  assert.deepEqual(keys(`- ${SILENT.replace(/`/g, '')}`.replace(/\n/g, '\r\n')), [KEY]); // F2
  assert.deepEqual(keys(SILENT.replace('`src/a.js:1`', '`src/a.js:1-4`').replace(' — Class:', '\n  — Class:')), [KEY]);
  assert.deepEqual(keys(SILENT.replace('— Case: money ', '')), ['silent src/a.js:1 n/a']); // F4
  assert.deepEqual(keys('Advisory: silent src/a.js:1 — retry — a critical word is not enough\nDeclined to judge: none\n'), []); // F5
});

test('silent findings: a critical line is not lost in another layout, and an advisory one does not become critical', () => {
  const keys = (report) => [...findings(vmd('abcdef1', report))];
  const s = SILENT.replace(/`/g, '').trim();
  for (const report of [`Silence retry: found 1\n  ${s}\n`, `Silence retry: found 1\n  - ${s}\n`, `1. ${s}\n`, `**S${s.slice(1)}**\n`,
    `${s.replace(/—/g, '-')}\n`, `${s.replace(' — critical', '\n— critical')}\n`, `${s.replace('Case: money', 'Case:money')}\n`,
    `${s.replace('— Case:', '—\nCase:')}\n`, `${s.replace('critical —', 'critical')}\n`, `${s.replace('critical —', 'critical:')}\n`])
    assert.deepEqual(keys(report), [KEY], report);
  assert.deepEqual(keys(`${s}\n  ${s.replace(/a\.js/g, 'c.js')}\n  Advisory: silent src/d.js:1 — lease — x\n`), [KEY, 'silent src/c.js:1 money']);
  assert.deepEqual(keys('silent src/a.js:1 — advisory — lease — critical section outlives the lock\n'), []);
});

test('silent findings: a new file on an accepted line is a finding again', () => {
  const two = SILENT.replace('— `src/a.js:1` — pays', '— `src/a.js:1`; `src/a.js:9`; `src/c.js:9` — pays');
  assert.deepEqual([...findings(vmd('abcdef1', two))], [KEY, 'silent src/c.js:9 money']);
  assert.deepEqual([...findings(vmd('abcdef1', two), new Set([KEY]))], ['silent src/c.js:9 money']);
  const both = [KEY, 'silent src/c.js:9 money'];
  for (const r of [two.replace('; `src/c.js', ';\n`src/c.js'), two.replace('; `src/c.js', ' and `src/c.js'), two.replace('pays twice', 'pays twice; lib/http.js:40 hides the error')])
    assert.deepEqual([...findings(vmd('abcdef1', r))], both, r); // a place in the explanation is not a place of the class
});

test('silent findings: an accepted one leaves the findings and the area', () => { // F3
  const { root, base, v } = verified(OK + FOUR + SILENT);
  const accept = `${vmd(base, OK + FOUR + SILENT)}Accepted finding by T 2026-12-17: ${KEY}\n`;
  commit(root, { [VERIFY]: accept }, 'docs: accept');
  assert.equal(line(collect(root, PLAN), SCOPE), since(v, 'none'));
  assert.match(history(root, PLAN)[2], / · open 0 · /);
  assert.deepEqual([...findings(accept, new Set([KEY]))], []);
});

test('silent findings: history shows it open, then closed; the rules menu does not appear next to it', () => {
  const rule = 'rule CLAUDE.md:1 — fail — src/b.js:1\n';
  const { root, base } = verified(OK + FOUR + SILENT + rule);
  commit(root, { [VERIFY]: vmd(base, OK + FOUR + SILENT + rule + '\n') + '\nrun 3\n' }, 'docs: verify 3');
  const menu = trend(root, PLAN);
  assert.match(menu[3], / · open 2 · new 0 · closed 0 · /);
  assert.ok(!menu.some((l) => l.startsWith('rules menu:')), menu.join('\n'));
  commit(root, { [VERIFY]: vmd(base, OK + FOUR, { verdict: 'PASS' }) }, 'docs: verify 4');
  assert.match(history(root, PLAN)[4], / · open 0 · new 0 · closed 2 · /);
});

test('silent findings: every place of a line becomes a key, whatever the path or the layout looks like', () => {
  const keys = (report) => [...findings(vmd('abcdef1', report))];
  const s = SILENT.replace(/`/g, '').trim();
  assert.deepEqual(keys(s.replace(/src\/a\.js:1/g, 'app/(shop)/page.tsx:12')), ['silent app/(shop)/page.tsx:12 money']); // a bracket in a path stays
  assert.deepEqual(keys(s.replace('— src/a.js:1 —', '— src/a.js:1; Dockerfile:12 —')), [KEY, 'silent Dockerfile:12 money']); // no dot, no slash
  assert.deepEqual(keys(s.replace('— src/a.js:1 —', '— src/a.js:1, 40; src/c.js:9 —')), [KEY, 'silent src/c.js:9 money']); // a line number alone
  assert.deepEqual(keys(s.replace('silent src/a.js:1 —', 'silent src/a.js:1; src/b.js:2 —')), [KEY, 'silent src/b.js:2 money']); // two places in the head
  assert.deepEqual(keys(s.replace(/src\/a\.js:1/g, '(shop)/page.tsx:12')), ['silent (shop)/page.tsx:12 money']); // a bracket first in a path
  assert.deepEqual(keys(s.replace('— src/a.js:1 —', '— src/a.js:1; makefile:3 (the build) —')), [KEY, 'silent makefile:3 money']); // lower case, no dot, a remark after the number
  assert.deepEqual(keys('silent src/a.js:1 — lease — the lock may expire\n- Unconfirmed — critical section under load — looked in src/a.js\n'), []); // a bullet ends the line
});

test('silent findings: an open critical line whose places did not change is carried by verify, never through the judge\'s prompt', () => {
  const { root, v } = verified(OK + FOUR + SILENT, undefined, 'PASS-UNPROVEN');
  commit(root, { 'src/b.js': '2' }, 'fix: b');
  const out = collect(root, PLAN);
  assert.equal(line(out, /^carried silent:/), `carried silent: ${SILENT.replace(/`/g, '').trim()}`);
  assert.ok(out.indexOf('carried silent:') > out.indexOf(MARK), 'only under the record-only marker');
  commit(root, { 'src/a.js': '3' }, 'fix: a'); // the place changed: the judge sees it and judges it again
  assert.equal(line(collect(root, PLAN), /^carried silent:/), '', v);
});
