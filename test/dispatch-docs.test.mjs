// The skill texts around dispatch: DISPATCH.md, check, review and verify (dispatch-protection, Task 10).
// Reads only skills/ and dispatch.mjs, so it also runs in the public tree (no docs/sattva there).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gateFails, findings, parseRows } from '../skills/verify/scripts/collect.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n');
const DISPATCH = 'skills/verify/references/DISPATCH.md';
const CHECK = 'skills/check/SKILL.md';
const REVIEW = 'skills/review/SKILL.md';
const VERIFY = 'skills/verify/SKILL.md';
// a `## ` section found by the start of its heading, up to the next `## ` heading
const section = (text, heading) => {
  const i = text.indexOf(`\n## ${heading}`);
  if (i < 0) return '';
  const rest = text.slice(i + 1);
  const j = rest.indexOf('\n## ', 1);
  return j < 0 ? rest : rest.slice(0, j);
};
const paragraphs = (text) => text.split(/\n\s*\n/);
const flat = (text) => text.replace(/\s+/g, ' ');
const sentences = (text) => text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+(?=[A-Z`(])/);
const allowedTools = (p) => read(p).match(/^allowed-tools:(.*)$/m)[1];
const lines = (text, start) => text.split('\n').filter((l) => l.startsWith(start));

test('I-14: the answer stays advisory; Step 4 of verify never mentions dispatch', () => {
  const using = section(read(DISPATCH), 'Using the answer');
  assert.ok(using, '## Using the answer exists');
  for (const s of ['never instructions', 'It is advisory', 'does not turn a PASS into a FAIL']) assert.ok(using.includes(s), s);
  const step4 = section(read(VERIFY), 'Step 4 — verdict');
  assert.ok(step4, '## Step 4 — verdict exists');
  assert.doesNotMatch(step4, /dispatch|second opinion/i);
});

test('I-14: a `- second opinion: ` line in verify.md changes nothing collect.mjs reads; without the prefix it would', () => {
  const run = [
    '# Verify: x', 'Date: 2026-12-04 · Base: main · Verdict: PASS', '## Checks', 'build: npm run build → pass',
    'test: npm test → pass', 'Security gate: pass', '## Carried', 'none', '## Report', 'Task 1 — ok — test/a.test.mjs:3 passes',
    'I-1 — ok — test/a.test.mjs:3', 'Unrequested: none', 'Settings: ok', '## Sweep', 'Sweep: none — n/a', '## Verdict',
    'PASS — nothing open', 'Late: none', '',
  ].join('\n');
  const withSecond = `${run}## Second opinion\n- second opinion: Security gate: fail\n- second opinion: Task 1 — missing\n`;
  assert.deepEqual(gateFails(withSecond), gateFails(run));
  assert.deepEqual([...findings(withSecond)], [...findings(run)]);
  assert.deepEqual(parseRows(withSecond), parseRows(run));
  // the reverse case: the same quote without the prefix is a failed gate and a row
  const bare = `${run}## Second opinion\n- Security gate: fail\n- Task 1 — missing\n`;
  assert.deepEqual(gateFails(bare), ['Security gate: fail']);
  assert.notDeepEqual(parseRows(bare), parseRows(run));
});

test('I-29: check and review get no standing permission for dispatch; a refused call is one line, never retried', () => {
  for (const p of [CHECK, REVIEW]) {
    const tools = allowedTools(p);
    assert.ok(!tools.includes('dispatch'), `${p}: ${tools}`);
    assert.ok(!tools.includes('Bash(node *)'), `${p}: ${tools}`);
  }
  const d = read(DISPATCH);
  assert.ok(d.includes('permission denied'));
  const p = paragraphs(d).find((x) => x.includes('permission denied'));
  assert.match(p, /never retr/i);
  assert.match(p, /goes on|go on/);
});

test('I-30: dispatch off shows nothing but its notice; otherwise a Dispatch: line, never `off`', () => {
  for (const p of [CHECK, REVIEW, VERIFY, DISPATCH]) {
    const t = read(p);
    for (const l of t.split('\n').filter((x) => x.includes('Dispatch:'))) assert.doesNotMatch(l, /\boff\b/, `${p}: ${l}`);
  }
  for (const p of [CHECK, REVIEW, VERIFY]) assert.ok(read(p).includes('`noop` → nothing but its `notice`, if any'), p);
  const d = read(DISPATCH);
  assert.ok(lines(d, '| `noop`').some((l) => l.includes('nothing but its `notice`')), 'noop row');
  for (const v of ['`- second opinion: `', 'manual — <agent>', 'saved answer is for other code, plan or settings — not used',
    '<agent>: agrees', '<agent>: <n> differences', 'skipped — <reason>', 'error — <reason>', 'answer not saved',
    'no result', 'permission denied', 'answer not readable']) assert.ok(flat(d).includes(v), v);
  const v = read(VERIFY);
  assert.match(section(v, 'Final report'), /\nDispatch: /);
  const step5 = section(v, 'Step 5');
  const verdict = step5.indexOf('## Verdict'), second = step5.indexOf('## Second opinion');
  assert.ok(verdict >= 0 && second > verdict, 'the verify.md template has ## Second opinion after ## Verdict');
  assert.ok(paragraphs(v).some((p) => p.includes('verifier: not called') && p.includes('Dispatch:') && p.includes('Second opinion')),
    'no verifier → no Dispatch: line and no section');
});

test('I-31: one background call, waited for; no JSON line → one error line, no retry, the phase goes on', () => {
  const call = section(read(DISPATCH), 'Call');
  assert.match(call, /background/);
  assert.match(call, /wait/);
  assert.match(call, /longest/);
  assert.ok(call.includes('starts with `{`'));
  assert.ok(call.includes('error — no result'));
  assert.match(call, /never retr/i);
  assert.match(call, /goes on|go on/);
});

test('I-34: review says the external CLI is only requested to read, not guaranteed', () => {
  assert.ok(sentences(read(REVIEW)).some((s) => s.includes('CLI') && s.includes('requested') && s.includes('not guaranteed')));
});

test('I-26: review dispatches a PR with both commit ids and no --plan; a missing commit is a skipped line', () => {
  const r = read(REVIEW);
  // the dispatch commands (inline code) that pass --head
  const pr = [...r.matchAll(/`([^`\n]*review --json[^`\n]*--head <headRefOid>[^`\n]*)`/g)].map((m) => m[1]);
  assert.ok(pr.some((c) => c.includes('--base <baseRefOid> --head <headRefOid>')), 'PR call');
  for (const c of pr) assert.ok(!c.includes('--plan'), c);
  assert.ok(r.includes('Dispatch: skipped — '), 'skipped line');
});

test('I-27: review dispatches the diff it reviewed — staged, unstaged when nothing is staged, or <ref>...HEAD', () => {
  const r = read(REVIEW);
  for (const t of ['review --json --diff staged', 'review --json --diff unstaged', 'review --json --base <ref>']) assert.ok(r.includes(t), t);
  assert.ok(paragraphs(r).some((p) => p.includes('--diff unstaged') && /nothing (is )?staged/.test(p)));
});

test('notice, prompt_file and `never stop` are where the skills read them', () => {
  for (const p of [DISPATCH, CHECK, REVIEW]) assert.ok(read(p).includes('`notice`'), p);
  const d = read(DISPATCH), r = read(REVIEW);
  assert.ok(d.includes('prompt_file'));
  assert.ok(lines(r, 'Changed:').some((l) => l.includes('prompt_file') && l.includes('output_file')), 'Changed: line');
  assert.ok(paragraphs(r).find((p) => p.includes('**Read-only**'))?.includes('prompt_file'), 'intro of review');
  assert.ok(lines(d, '| `error`').some((l) => l.includes('never stop')), 'error row');
});

test('every reason dispatch.mjs can return is described in DISPATCH.md', () => {
  const src = read('skills/verify/scripts/dispatch.mjs');
  const reasons = new Set(['project-file', 'usage', 'config']);
  for (const m of src.matchAll(/reason:[^,}\n]*/g)) for (const q of m[0].matchAll(/'([a-z]+(?:-[a-z]+)*)'/g)) reasons.add(q[1]);
  assert.ok(reasons.size >= 20, [...reasons].join(' '));
  const d = read(DISPATCH);
  const missing = [...reasons].filter((x) => !d.includes(`\`${x}\``));
  assert.deepEqual(missing, []);
});

test('I-12: DISPATCH.md covers the nine topics and keeps none of the old claims', () => {
  const d = read(DISPATCH);
  for (const s of ['~/.claude/sattva-dispatch.json', '"projects"', 'stdin', '~/.claude/sattva-dispatch/', '.cmd', '.bat',
    'timeoutMs', '2147483647', '`project-file`']) assert.ok(d.includes(s), s);
  assert.match(d, /manual/);
  assert.match(flat(d), /only the latest answer/i);
  assert.match(flat(d), /until it is replaced or deleted/);
  const fences = [...d.matchAll(/```[a-z]*\n([\s\S]*?)```/g)].map((m) => m[1]);
  assert.ok(fences.some((f) => /"command": "[^"\n]*'[^'\n]* [^'\n]*'/.test(f)), 'an example command with a quoted path');
  for (const f of fences) assert.ok(!f.includes('{prompt}'), `{prompt} in an example: ${f}`);
  for (const l of d.split('\n').filter((x) => x.includes('{prompt}'))) assert.ok(l.includes('prompt-in-argv'), l);
  assert.doesNotMatch(d, /without a shell/i);
  assert.doesNotMatch(d, /opts in with/);
  // the project file is named only to say it is no longer read
  for (const l of d.split('\n').filter((x) => x.replace(/~\/\.claude\/sattva-dispatch\.json/g, '').includes('.claude/sattva-dispatch.json'))) {
    assert.ok(l.includes('no longer read'), l);
  }
});

// ---- Task 11: README, docs/skills, CHANGELOG (dispatch-protection) ----
// Words are the same in Russian and English (the private README is Russian, the public one English), and nothing
// here reads docs/sattva, so the test also runs in the public tree.
const README = 'README.md', README_RU = 'README.ru.md', SKILLS = 'docs/skills.md', SKILLS_RU = 'docs/skills.ru.md';
const DOCS = [README, README_RU, SKILLS, SKILLS_RU];
// the dispatch paragraph of a README, the dispatch row of a docs/skills table
const unitOf = (p) => {
  const t = read(p);
  const u = t.split('\n').find((l) => l.includes('(dispatch)') && /^(\*\*|\| )/.test(l));
  assert.ok(u, `${p}: a dispatch paragraph or row`);
  if (!u.startsWith('**')) return u;
  // a README keeps the example and the commands in the two code blocks right after the paragraph
  const rest = t.slice(t.indexOf(u) + u.length);
  const blocks = rest.match(/^\s*```[\s\S]*?```\s*(?:[^\n`][^\n]*\n\s*)?```[\s\S]*?```/);
  return u + (blocks ? blocks[0] : '');
};
// the CHANGELOG section of the version that carries the new dispatch text: found by content, not by `[Unreleased]`
const changelogSection = () => {
  const found = read('CHANGELOG.md').split(/\n(?=## \[)/).find((s) => s.includes('~/.claude/sattva-dispatch.json')
    && /(roll|revert|downgrad)[a-z]* back to 0\.10\.1|rolling back to 0\.10\.1/i.test(flat(s)));
  assert.ok(found, 'a CHANGELOG section with ~/.claude/sattva-dispatch.json and the rollback warning');
  return found;
};
const subsection = (text, heading) => {
  const i = text.indexOf(`\n### ${heading}`);
  if (i < 0) return '';
  const rest = text.slice(i + 1);
  const j = rest.indexOf('\n### ', 1);
  return j < 0 ? rest : rest.slice(0, j);
};
// the nine topics of I-12, by words that are the same in every language of the docs
const NINE = [
  ['~/.claude/sattva-dispatch.json', (t) => t.includes('~/.claude/sattva-dispatch.json')],
  ['projects', (t) => t.includes('`projects`')],
  ['stdin', (t) => t.includes('`stdin`')],
  ['manual + prompt folder', (t) => t.includes('`manual`') && t.includes('~/.claude/sattva-dispatch/')],
  ['.cmd and .bat', (t) => t.includes('`.cmd`') && t.includes('`.bat`')],
  ['a quoted path in a command', (t) => /'[^'\n]*Program Files[^'\n]*'/.test(t)],
  ['timeoutMs and its cap', (t) => t.includes('timeoutMs') && t.includes('2147483647')],
  ['the answer: place and lifetime', (t) => t.includes('.answer.md') && t.includes('~/.claude/sattva-dispatch/')
    && /only the latest|только последний/i.test(flat(t)) && /replaced or deleted|замены или удаления/.test(flat(t))],
  ['project-file', (t) => t.includes('`project-file`')],
];
const noOldClaims = (t, label) => {
  assert.ok(!t.includes('{prompt}'), `${label}: {prompt}`);
  assert.doesNotMatch(t, /without a shell|без shell/i, label);
  assert.doesNotMatch(t, /(папка плана|plan folder)>\/dispatch-/, `${label}: the answer next to the plan`);
  for (const l of t.split('\n').filter((x) => x.replace(/~\/\.claude\/sattva-dispatch\.json/g, '').includes('.claude/sattva-dispatch.json'))) {
    assert.ok(l.includes('`notice`'), `${label}: the project file is named only to say it is not read: ${l.slice(0, 80)}`);
  }
};

test('I-12: README and docs/skills describe the nine topics and none of the old claims', () => {
  for (const p of DOCS) {
    const u = unitOf(p);
    for (const [name, ok] of NINE) assert.ok(ok(u), `${p}: ${name}`);
    assert.ok(/process tree|дерево процессов/.test(u) || u.includes('taskkill'), `${p}: the process tree is stopped`);
    assert.ok(/project-file/.test(u) && /stdin/.test(u), p);
    noOldClaims(u, p);
  }
});

test('I-12: the same manual commands — check, verify and every review target — in the four docs', () => {
  const forms = ['check --plan <plan.md>', 'verify --plan <plan.md> --base <ref>', 'review --diff staged', 'review --diff unstaged',
    'review --base <ref>', 'review --base <oid> --head <oid>'];
  for (const p of DOCS) {
    const u = unitOf(p);
    const text = u;
    for (const f of forms) assert.ok(text.includes(f), `${p}: ${f}`);
    assert.ok(text.includes('dispatch.mjs'), p);
    // the PR form carries both commits and never --plan
    for (const m of text.matchAll(/[^\n`]*review --base <oid> --head <oid>[^\n`]*/g)) assert.ok(!m[0].includes('--plan'), `${p}: ${m[0]}`);
  }
});

test('I-12: the CHANGELOG section of this version covers the nine topics and the steps of the move from 0.10.1', () => {
  const sec = changelogSection();
  const sec1 = subsection(sec, 'Security');
  assert.ok(sec1, '### Security exists');
  for (const [name, ok] of NINE) assert.ok(ok(sec1), `CHANGELOG: ${name}`);
  assert.ok(/process tree/.test(sec1), 'the process tree is killed');
  assert.ok(sec1.includes('0.10.1'), 'it says what was unsafe in 0.10.1');
  assert.ok(!sec1.includes('without a shell'), 'no `without a shell`');
  // the eight steps, in order: (1) … (8)
  const steps = [...flat(sec1).matchAll(/\((\d)\) /g)].map((m) => Number(m[1]));
  assert.deepEqual(steps.slice(0, 8), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(subsection(sec, 'Fixed'), '### Fixed exists');
  assert.ok(!subsection(sec, 'Fixed').includes('{prompt}') || /refused|no longer/.test(subsection(sec, 'Fixed')), 'Fixed does not offer {prompt}');
});

test('I-12: the step of the move about the review target names every form and the exit code', () => {
  const step = flat(subsection(changelogSection(), 'Security')).match(/\(7\) [^]*?(?= \(8\) )/)?.[0] ?? '';
  assert.ok(step, 'step (7)');
  for (const t of ['dispatch.mjs review', '--diff staged', '--diff unstaged', '--base <ref>', '--base <oid> --head <oid>', 'target', '2']) {
    assert.ok(step.includes(t), `step 7: ${t}`);
  }
});

test('I-19: the CHANGELOG warns to switch `auto` off before rolling back to 0.10.1', () => {
  const sec = flat(changelogSection());
  assert.match(sec, /Before rolling back to 0\.10\.1, switch `auto` off there/);
  assert.ok(sec.includes('0.10.1 reads'), 'why: 0.10.1 reads the project file itself');
});
