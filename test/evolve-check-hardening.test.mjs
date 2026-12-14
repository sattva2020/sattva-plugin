// Evolve case check, hardened (docs/sattva/2026-11-30-evolve-check-hardening): `evolved` logs `accepted` only with the key's own
// accept outcome and refuses contradictory keys; `evolve` lists the other addresses of a finding; Mode skills and CASE-CHECK.md
// say what a section is, which findings a diff answers and which text a subagent gets.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as fb from '../skills/feedback/scripts/feedback.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(root, 'skills/feedback/scripts/feedback.mjs');
const dirs = [];
after(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), 'ks-evh-')); dirs.push(d); return d; };
const envOf = (store) => {
  const e = { ...process.env, SATTVA_FEEDBACK_DIR: store, CLAUDE_CONFIG_DIR: store };
  for (const k of Object.keys(e)) if (/^(SATTVA_FEEDBACK$|CLAUDE_PLUGIN_OPTION_)/.test(k)) delete e[k];
  return e;
};
const g = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
function repo(files = { 'skills/verify/SKILL.md': '# Verify\n\n## Step 2 — run\nRun it.\n' }) {
  const d = tmp();
  g(d, 'init', '-q');
  for (const [f, text] of Object.entries({ '.claude-plugin/plugin.json': JSON.stringify({ name: 'sattva', version: '0.9.1' }), ...files })) {
    mkdirSync(dirname(join(d, f)), { recursive: true });
    writeFileSync(join(d, f), text);
  }
  g(d, 'add', '.'); g(d, 'commit', '-qm', 'init'); g(d, 'tag', 'v0.9.1');
  return d;
}
const item = (o) => ({ cause: 'skill-text', source: 'confirmed', skill: 'verify', section: 'Step 2 — run', cls: 'missing-rule', text: 't', evidence: 'e', ...o });
const judge = (id, items) => ({ v: 1, id, date: '2026-11-26T10:00:00Z', plugin_version: '0.9.1', project: 'p1-aaaaaa', project_path: '/secret-path', task: 'secret-task', skill: 'feedback', session: '-', kind: 'judge', items });
const put = (store, recs) => {
  mkdirSync(join(store, 'p1-aaaaaa'), { recursive: true });
  writeFileSync(join(store, 'p1-aaaaaa', 'feedback.jsonl'), recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
};

// --- Task 1: evolved ---

const LOG = 'docs/sattva/evolve-log.md';
const K = 'j1#1', K2 = 'j1#2', R = 'j1#3';
const evolved = (cwd, accepted, rejected, checked) => fb.evolved({ skill: 'verify', accepted, rejected, checked }, envOf(tmp()), cwd);

// one error line; no log before → none after; a log before → the same bytes
let none, full;
function refused(want, ...args) {
  const label = JSON.stringify(args);
  none ??= repo(); full ??= repo();
  assert.equal(evolved(none, ...args), `Sattva evolve: error — ${want}`, label);
  assert.ok(!existsSync(join(none, 'docs')), `${label}: nothing is created`);
  mkdirSync(join(full, 'docs/sattva'), { recursive: true });
  const before = Buffer.from('# Evolve log\r\n\r\n## 2026-11-25 — evolve skills [verify]\r\n- j0#1 · accepted\r\n');
  writeFileSync(join(full, LOG), before);
  assert.equal(evolved(full, ...args), `Sattva evolve: error — ${want}`, label);
  assert.ok(readFileSync(join(full, LOG)).equals(before), `${label}: the log keeps its bytes`);
}
function written(answer, lines, ...args) {
  const d = repo(), label = JSON.stringify(args);
  assert.equal(evolved(d, ...args), `Sattva evolve: ${answer} → ${LOG}`, label);
  assert.deepEqual(readFileSync(join(d, LOG), 'utf8').split('\n').filter((l) => l.startsWith('- ')), lines.map((l) => `- ${l}`), label);
}
const OUTCOMES = ['accept', 'keep_old', 'postpone', 'narrow-accept', 'narrow-keep_old', 'narrow-postpone'];

test('accepted: logged only with the key\'s own accept or narrow-accept in the same call', () => {
  for (const o of ['accept', 'narrow-accept'])
    written('1 accepted, 0 rejected, 1 checked', [`${K} · checked ${o}`, `${K} · accepted`], K, undefined, `${K}=${o}`);
  const want = `accepted without an accept outcome: ${K}`;
  refused(want, K);
  for (const o of OUTCOMES.filter((x) => !x.endsWith('accept'))) refused(want, K, undefined, `${K}=${o}`);
  refused(want, K, undefined, `${K2}=accept`);
});

test('accepted: every accepted key is checked, in any order, and a refusal drops the valid keys of the call too', () => {
  for (const acc of [`${K},${K2}`, `${K2},${K}`])
    for (const chk of [`${K}=accept`, `${K}=accept,${K2}=keep_old`]) refused(`accepted without an accept outcome: ${K2}`, acc, R, chk);
  written('2 accepted, 1 rejected, 2 checked',
    [`${K} · checked accept`, `${K2} · checked narrow-accept`, `${K} · accepted`, `${K2} · accepted`, `${R} · rejected`],
    `${K},${K2}`, R, `${K}=accept,${K2}=narrow-accept`);
});

test('contradictions: a repeated key, two outcomes, or a key both accepted and rejected → one error line, the log untouched', () => {
  const pairs = [undefined, ...OUTCOMES.map((o) => `${K}=${o}`)];
  for (const chk of pairs) {
    refused(`both accepted and rejected: ${K}`, K, K, chk);
    refused(`repeated key: ${K}`, `${K},${K}`, undefined, chk);
    refused(`repeated key: ${K}`, undefined, `${K},${K}`, chk);
  }
  for (const [acc, rej] of [[undefined, undefined], [K, undefined], [undefined, K], [K, K]])
    for (const chk of [`${K}=accept,${K}=accept`, `${K}=accept,${K}=keep_old`]) refused(`repeated key: ${K}`, acc, rej, chk);
});

test('contradictions: a rejected key needs no outcome and may carry any; a checked key needs no decision', () => {
  written('0 accepted, 1 rejected', [`${K} · rejected`], undefined, K);
  for (const o of OUTCOMES) {
    written('0 accepted, 1 rejected, 1 checked', [`${K} · checked ${o}`, `${K} · rejected`], undefined, K, `${K}=${o}`);
    written('0 accepted, 0 rejected, 1 checked', [`${K} · checked ${o}`], undefined, undefined, `${K}=${o}`);
  }
});

test('contradictions: the older errors still come first, and the CLI prints the same line', () => {
  const plain = tmp();
  g(plain, 'init', '-q');
  assert.equal(evolved(plain, K), 'Sattva evolve: error — not the Sattva repository');
  assert.equal(evolved(repo(), `${K},${K},bad key`), 'Sattva evolve: error — not a key: bad key');
  const cli = spawnSync(process.execPath, [SCRIPT, 'evolved', '--skill', 'verify', '--accepted', K, '--checked', `${K}=keep_old`], { env: envOf(tmp()), cwd: repo(), encoding: 'utf8' });
  assert.equal(cli.stdout.trim(), `Sattva evolve: error — accepted without an accept outcome: ${K}`);
});

// --- Task 2: evolve lists the other addresses of a finding ---

const HEAD = '### Other addresses of the same finding';
const keysOf = (out) => [...out.matchAll(/^\| (j\d+#\d+) \|/gm)].map((m) => m[1]);

test('siblings: evolve lists the other addresses of a finding — another skill, possibly fixed, already logged — and nothing else', () => {
  const verify = '# Verify\n\n## Step 2 — run\nRun it.\n\n## Step 3 — old\nOld text.\n\n## Step 4 — done\nDone.\n\n## Step 5 — other\nOther.\n';
  const r = repo({ 'skills/verify/SKILL.md': verify, 'skills/check/SKILL.md': '# Check\n\n## Step 1 — a\nA.\n' });
  writeFileSync(join(r, 'skills/verify/SKILL.md'), verify.replace('Old text.', 'New text.'));
  mkdirSync(join(r, 'docs/sattva'), { recursive: true });
  writeFileSync(join(r, LOG), '# Evolve log\n\n## 2026-11-25 — evolve skills [verify]\n- j1#4 · checked accept\n- j1#4 · accepted\n');
  const variants = [{ cause: 'agent' }, { source: 'added' }, { cls: 'contradiction' }, { text: 'another' }, { evidence: 'another' }]
    .map((o) => item({ section: 'Step 5 — other', ...o }));
  const items = (text) => [item(), item({ skill: 'check', section: 'Step 1 — a', text }), item({ section: 'Step 3 — old', text }),
    item({ section: 'Step 4 — done', text }), item({ skill: 'Not a skill', section: 'x', text }), ...variants];
  const report = (text, skill) => {
    const store = tmp(), env = envOf(store);
    put(store, [judge('j1', items(text)), judge('j2', [item({ section: 'Step 5 — other' })])]);
    return fb.evolveReport({ skill }, env, r);
  };
  const out = report('t', 'verify'), line = '- j1#1: j1#2 check § Step 1 — a; j1#3 verify § Step 3 — old; j1#4 verify § Step 4 — done';
  assert.ok(out.includes(`\n\n${HEAD}\n${line}\n\n### Possibly fixed`), out);
  assert.equal(out.split('\n').filter((l) => /^- j\d/.test(l)).length, 1, 'no line for a finding with one address');
  // the same items without a shared finding: the counters and both tables are the same, the list is gone
  const alone = report('only the other items', 'verify');
  assert.ok(!alone.includes(HEAD));
  assert.equal(out.replace(`\n${HEAD}\n${line}\n`, ''), alone);
  assert.match(out, /^## Sattva evolve — verify\n6 to take · 1 possibly fixed · 1 already in the evolve log\n/);
  assert.deepEqual(keysOf(out), ['j1#1', 'j1#7', 'j1#8', 'j1#9', 'j1#10', 'j2#1', 'j1#3']);
  assert.ok(report('t', 'check').includes(`${HEAD}\n- j1#2: j1#1 verify § Step 2 — run; j1#3 verify § Step 3 — old; j1#4 verify § Step 4 — done`));
  assert.ok(!/secret-task|secret-path|p1-aaaaaa/.test(out), 'no project or task names');
});

test('siblings: the list comes before the evidence notes; the same address twice is not another address', () => {
  const r = repo({ 'skills/verify/SKILL.md': '# Verify\n\n## Step 2 — run\nRun it.\n', 'skills/check/SKILL.md': '# Check\n\n## Step 1 — a | b\nA.\n' });
  const store = tmp(), env = envOf(store), id = '20261126-113757-verify-1ba9', evidence = `self-report ${id}`;
  const self = { ...judge(id, [{ kind: 'unclear', skill: 'verify', section: 'Step 2 — run', text: 'n' }]), kind: 'self', skill: 'verify' };
  put(store, [self, judge('j1', [item({ evidence }), item({ evidence, skill: 'check', section: 'Step 1 — a | b' })]), judge('j2', [item(), item()])]);
  const out = fb.evolveReport({ skill: 'verify' }, env, r);
  assert.ok(out.includes(`\n\n${HEAD}\n- j1#1: j1#2 check § Step 1 — a \\| b\n\n### Evidence notes`), out);
  assert.ok(!/^- j2/m.test(out));
});

// --- Task 3: the texts ---

const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
const flat = (s) => s.replace(/\s+/g, ' ');
const mode = read('skills/evolve/SKILL.md').split('\n## ').find((s) => s.startsWith('Mode skills'));
const steps = Object.fromEntries(mode.split(/\n(?=\d+\. \*\*)/).slice(1).map((s) => [s.match(/\*\*([^.*]+)/)[1], flat(s)]));
const caseCheck = read('skills/evolve/references/CASE-CHECK.md');
const parts = Object.fromEntries(caseCheck.split('\n## ').map((s, n) => [n ? s.split('\n')[0] : 'intro', flat(s)]));
const inText = (text, label, ss) => { for (const s of ss) assert.ok((text ?? '').includes(s), `${label}: ${s}`); };
const step = (name, ...ss) => inText(steps[name], `step ${name}`, ss);
const part = (name, ...ss) => inText(parts[name], `CASE-CHECK ${name}`, ss);
// the same rules stand in step Draft and in CASE-CHECK.md § Cases
const ANSWERS = [
  'A contradiction between this section and another section, file or skill counts as said about this section: the diff answers it only if, with the other place as it is now, its new text alone removes the contradiction.',
  'What concerns only another place belongs to that place\'s key when there is one.',
  'No such key and the place is outside this skill\'s text → the diff does not answer the finding until that part is fixed: `needs a script`, name the file.',
  'No such key and the place is in this skill\'s text → the card names that part as `not covered`.',
  '`### Other addresses of the same finding`',
  'Diffs of one run that answer the same contradiction should state the same rule: each must remove the contradiction alone and also agree with the other diff\'s new text. After narrowing, compare them again before Ask.',
  'The check outcomes do not change, and there is no second narrowing. Both cards say that the diffs do not agree. If both diffs reach Ask, both questions say that accepting both creates a new contradiction, so at most one should be accepted.',
  'not a combined run',
];

test('section: step Draft defines a section as the script does, and one diff for a heading with an item inside it', () => {
  step('Draft', '**Section** = what the script counts: a `##`–`####` heading, or a line that starts with bold text (also after a number or a bullet).',
    'A bold line ends at the next such heading or bold line; a heading ends at the next heading of the same or a higher level.',
    'A heading or a bold line inside a code block counts too, as in the script.',
    'A heading and an item inside its section (also under a nested heading) both need a diff → one diff, one check.',
    '; its section is the one the same rule gives there');
});

test('section: takeable splits headings, items and code-block lines by that rule; a checked postpone line keeps nothing back', () => {
  const F = '`'.repeat(3);
  const text = ['# V', '', '## Step 1 — a', 'intro', '', '1. **One.** one', '2. **Two.** two', '', '### Sub', 'subtext', '- **Three.** three', '',
    '## Step 2 — b', 'btext', F, '## Template', '**Field:** x', F, 'tail', ''].join('\n');
  const names = ['Step 1 — a', 'One', 'Two', 'Sub', 'Three', 'Step 2 — b', 'Template', 'Field'];
  const r = repo({ 'skills/verify/SKILL.md': text }), store = tmp(), env = envOf(store);
  put(store, [judge('j1', names.map((section) => item({ section })))]);
  const log = join(r, LOG);
  const cases = [['intro', 'intro', []], ['** two', '** 2', ['Step 1 — a', 'Two']], ['subtext', 'changed', ['Step 1 — a', 'Sub']],
    ['** three', '** 3', ['Step 1 — a', 'Sub', 'Three']], ['tail', 'changed', ['Template', 'Field']]];
  for (const [from, to, want] of cases) {
    assert.equal(text.split(from).length, 2, `${from}: one place`);
    writeFileSync(join(r, 'skills/verify/SKILL.md'), text.replace(from, to));
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, from === 'subtext' ? '# Evolve log\n\n## 2026-11-30 — evolve skills [verify]\n- j1#1 · checked postpone\n' : '# Evolve log\n');
    const got = fb.takeable(env, r), list = (l) => l.map((f) => f.address.replace('verify § ', ''));
    assert.deepEqual(list(got.fixed), want, `${from}: possibly fixed`);
    assert.deepEqual(list(got.take.get('verify')), names.filter((n) => !want.includes(n)), `${from}: to take`);
    assert.ok(got.take.get('verify').every((f) => f.note === ''), `${from}: every section is found`);
  }
});

test('cases: only findings the diff answers, the same rules in step Draft and CASE-CHECK.md', () => {
  step('Draft', 'A diff answers a finding when it changes everything the finding says about this section; each key is judged by the change of its own section.',
    'The contradiction rule comes first.',
    'A diff that can change only part of this does not answer the finding: `needs a script` when the rest must change outside this skill\'s text, `propose reject` when a partial change would be wrong.',
    ...ANSWERS);
  part('Cases', 'The findings the diff answers (step Draft), at most 3, the newest first', 'A finding marked `propose reject` or `needs a script` is never a case.',
    'The other findings the diff answers get its outcome and are marked `not run`.', ...ANSWERS);
  step('Check', 'at most 3 newest findings it answers', 'the other findings it answers get its outcome and are marked `not run`',
    'a finding marked `propose reject` or `needs a script` is never a case and gets no outcome of the diff', 'the findings it answers are logged `checked postpone`');
  part('Run', 'the findings they answer are logged');
  part('Outcome', 'every finding the diff answers (those marked `not run` included)', 'never to a finding marked `propose reject` or `needs a script`');
  step('Write', '`--checked` for every finding a checked diff answers, those `not run` included, and for no other');
  const all = flat(read('skills/evolve/SKILL.md') + caseCheck);
  for (const s of ['newest findings of its section', 'The findings of its section', 'every finding of every checked diff', 'every finding of the diff']) assert.ok(!all.includes(s), s);
});

test('cases: the output list is named and every place a finding names is read', () => {
  step('Findings', '`### Other addresses of the same finding`', 'also in another skill, in "Possibly fixed" or already in the log', 'for reference only');
  step('Read', 'every other place a finding names (another section, file or skill)', 'read-only', 'edits stay in this skill\'s files');
  assert.ok(!steps.Read.includes('**Read** only the cited'), 'Read is no longer limited to the cited sections');
});

test('cases: after narrowing a finding no longer answered stays open and is named in the card and the question', () => {
  part('Outcome', 'After narrowing, apply the answer rule again to the keys `not run`: a finding the narrower diff no longer answers gets no outcome of it and no `checked` line; it stays open, is marked `not answered after narrowing` and is named in the card.',
    'set only after narrowing', 'no question of its own');
  for (const s of ['`not answered after narrowing`', '`not covered`', 'the same contradiction', 'the keys it answers']) { step('Show', s); part('Card', s); }
  step('Show', '(a finding without a diff is in neither list)', 'the diff that answers it as a unified diff',
    'A marked finding always shows its mark and reason, even when its section has a diff.');
  assert.ok(!steps.Show.includes('the diff of its section as a unified diff'));
  step('Ask', 'The `Accept` / `Reject` question on a narrowed diff names every key `not answered after narrowing` and says that after `Accept` it may move to "Possibly fixed" and not be offered again.',
    'Open — kept open, postponed, `not answered after narrowing`,');
  step('Write', 'a key `not answered after narrowing` goes into none of the three lists');
});

test('cases: Ask warns about every open finding an accepted diff would hide', () => {
  assert.equal(steps.Ask.split('the findings it answers').length, 3, 'both branches: keep_old and postpone');
  assert.ok(!steps.Ask.includes('its findings'));
  step('Ask', 'The `Accept` / `Reject` question on a diff also names every key of a postponed diff (`postpone` or `narrow-postpone`) whose section contains the changed text, and says that after `Accept` it may move to "Possibly fixed" and not be offered again. Keys noted `not checked` or `section not found` are exempt.',
    'checked again next run, unless an accepted diff of this run changed the text of their section',
    'Say so in the question when a diff of this run changes any text of the finding\'s section (for a heading, also an item or a nested heading inside it), whichever section the diff is for.',
    'the other diff that answers the same contradiction', 'when the two do not agree');
});

test('subagent text: the whole text under the nearest heading, with every fallback; the counterexample comes from it', () => {
  step('Read', 'the Section text that step Check needs (CASE-CHECK.md § Run)');
  step('Check', 'the whole text under the nearest `##`–`####` heading', 'no heading above → the file up to the first one', 'no such heading at all → the whole file',
    'a merged diff → the whole section of its topmost heading');
  part('intro', 'the old and the new text around its section (§ Run)');
  part('Cases', 'within the same Section text (§ Run)');
  part('Run', 'to the next heading of the same or a higher level', 'from the start of the file to the first one', 'the whole file',
    'the whole section of its topmost heading', 'A heading inside a code block neither starts nor ends the Section text (unlike the Section rule)',
    'the old version is the Section text (below) as it is in the working tree', 'with only this diff applied');
  part('Prompt', 'The Section text of § Run goes under the neutral label `Section text`',
    'Section text (<skill> § <the heading, start of file or whole file it covers>): <the Section text of this version, § Run>');
  for (const s of ['the old text of the section', 'The section goes under', 'situation of the same section', '<the section text of this version>']) assert.ok(!flat(caseCheck).includes(s), s);
});

test('refusal: an outcome is never changed to get accepted logged; only a slip in the call is corrected, once', () => {
  step('Write', 'correct the call once', 'Correct only a slip in the call', 'never change an outcome to get `accepted` logged', 'An `accepted` key whose outcome in the card is not `accept` or `narrow-accept` → no second call', 'the edits stay uncommitted',
    'name the keys that were not logged', 'Sattva evolve: error');
  const src = read('skills/feedback/scripts/feedback.mjs');
  for (const s of ['repeated key: ', 'both accepted and rejected: ', 'accepted without an accept outcome: ']) assert.ok(src.includes(`return \`\${E}: error — ${s}`), s);
});
