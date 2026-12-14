// Evolve checks each skill diff on examples before the human sees it (docs/sattva/2026-11-27-evolve-validate-edits):
// `evolved --checked` logs the outcome of the case check without closing the finding, `evolve` prints the self-report notes the
// findings cite, and the text of Mode skills carries the Check step.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, appendFileSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import * as fb from '../skills/feedback/scripts/feedback.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = join(root, 'skills/feedback/scripts/feedback.mjs');
const tmp = () => mkdtempSync(join(tmpdir(), 'ks-evv-'));
const envOf = (store) => {
  const e = { ...process.env, SATTVA_FEEDBACK_DIR: store, CLAUDE_CONFIG_DIR: store };
  for (const k of Object.keys(e)) if (/^(SATTVA_FEEDBACK$|CLAUDE_PLUGIN_OPTION_)/.test(k)) delete e[k];
  return e;
};
const g = (cwd, ...a) => spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...a], { cwd, encoding: 'utf8' });
const cli = (args, { env, cwd }) => spawnSync(process.execPath, [SCRIPT, ...args], { env, cwd, encoding: 'utf8' }).stdout.trim();
function repo() {
  const d = tmp();
  g(d, 'init', '-q');
  mkdirSync(join(d, '.claude-plugin'), { recursive: true });
  writeFileSync(join(d, '.claude-plugin/plugin.json'), JSON.stringify({ name: 'sattva', version: '0.9.1' }));
  mkdirSync(join(d, 'skills/verify'), { recursive: true });
  writeFileSync(join(d, 'skills/verify/SKILL.md'), '# Verify\n\n## Step 2 — run\nRun it.\n');
  g(d, 'add', '.'); g(d, 'commit', '-qm', 'init'); g(d, 'tag', 'v0.9.1');
  return d;
}
const SELF = '20261126-113757-verify-1ba9';
const item = (o) => ({ cause: 'skill-text', source: 'confirmed', skill: 'verify', section: 'Step 2 — run', cls: 'missing-rule', text: 't', evidence: 'e', ...o });
const rec = (kind, id, items) => ({ v: 1, id, date: '2026-11-26T10:00:00Z', plugin_version: '0.9.1', project: 'p1-aaaaaa', project_path: '/x', task: 't', skill: kind === 'judge' ? 'feedback' : 'verify', session: '-', kind, items });
const put = (store, recs) => {
  mkdirSync(join(store, 'p1-aaaaaa'), { recursive: true });
  appendFileSync(join(store, 'p1-aaaaaa', 'feedback.jsonl'), recs.map((r) => JSON.stringify(r)).join('\n') + '\n');
};
const keysOf = (out) => [...out.matchAll(/^\| (j\d+#\d+) \|/gm)].map((m) => m[1]);

test('I-8: evolved --checked logs `checked <outcome>` lines that never close a finding; accepted closes it', () => {
  const r = repo(), store = tmp(), env = envOf(store);
  put(store, [rec('judge', 'j1', [item(), item()])]);
  assert.equal(cli(['evolved', '--skill', 'verify', '--checked', 'j1#1=keep_old,j1#2=postpone'], { env, cwd: r }),
    'Sattva evolve: 0 accepted, 0 rejected, 2 checked → docs/sattva/evolve-log.md');
  const log = readFileSync(join(r, 'docs/sattva/evolve-log.md'), 'utf8');
  assert.match(log, /^- j1#1 · checked keep_old$/m);
  assert.match(log, /^- j1#2 · checked postpone$/m);
  assert.deepEqual([...fb.evolveLog(r)], [], 'a checked line is not a decision');
  assert.deepEqual(keysOf(fb.evolveReport({ skill: 'verify' }, env, r)), ['j1#1', 'j1#2'], 'both findings are still to take');
  cli(['evolved', '--skill', 'verify', '--accepted', 'j1#1', '--checked', 'j1#1=narrow-accept'], { env, cwd: r });
  const again = readFileSync(join(r, 'docs/sattva/evolve-log.md'), 'utf8').split('\n## ').pop();
  assert.match(again, /\n- j1#1 · checked narrow-accept\n- j1#1 · accepted\n/, 'the checked line comes before the decision');
  assert.deepEqual(keysOf(fb.evolveReport({ skill: 'verify' }, env, r)), ['j1#2']);
  assert.equal(cli(['evolved', '--skill', 'verify', '--accepted', 'j1#2', '--checked', 'j1#2=accept'], { env, cwd: r }), 'Sattva evolve: 1 accepted, 0 rejected, 1 checked → docs/sattva/evolve-log.md', 'the accepted key carries its outcome');
});

test('I-8: a bad check — unknown outcome, bad key, no `=` — is one error line and writes nothing', () => {
  const r = repo(), store = tmp(), env = envOf(store);
  for (const c of ['j1#1=maybe', 'nokey=accept', 'j1#1', 'j1#1=accept=x', 'j1#1=narrow'])
    assert.match(cli(['evolved', '--skill', 'verify', '--checked', c], { env, cwd: r }), /^Sattva evolve: error — not a check: /, c);
  assert.match(cli(['evolved', '--skill', 'verify', '--accepted', 'j1#1', '--checked', 'j1#1=bad'], { env, cwd: r }), /^Sattva evolve: error — not a check: /);
  assert.ok(!existsSync(join(r, 'docs/sattva/evolve-log.md')), 'no log written');
});

test('I-4: evolve prints the notes of the self-reports the findings cite — only those on this skill; none cited → no section', () => {
  const r = repo(), store = tmp(), env = envOf(store);
  put(store, [rec('self', SELF, [{ kind: 'unclear', skill: 'verify', section: 'Step 2 — run', text: 'which command | runs' }, { kind: 'extra', skill: 'plan', section: 'x', text: 'not this skill' }]),
    rec('judge', 'j1', [item({ evidence: `self-report ${SELF}, verify/SKILL.md Step 2` })])]);
  const out = fb.evolveReport({ skill: 'verify' }, env, r);
  assert.match(out, /\n### Evidence notes — self-reports the findings cite\n\| self-report \| kind \| address \| text \|\n/);
  assert.match(out, new RegExp(`^\\| ${SELF} \\| unclear \\| verify § Step 2 — run \\| which command \\\\\\| runs \\|$`, 'm'));
  assert.doesNotMatch(out, /not this skill/);
  const store2 = tmp();
  put(store2, [rec('judge', 'j1', [item()])]);
  assert.doesNotMatch(fb.evolveReport({ skill: 'verify' }, envOf(store2), r), /Evidence notes/);
});

const read = (f) => readFileSync(join(root, f), 'utf8').replace(/\r\n/g, '\n');
const mode = read('skills/evolve/SKILL.md').split('\n## ').find((s) => s.startsWith('Mode skills'));
const steps = Object.fromEntries(mode.split(/\n(?=\d+\. \*\*)/).slice(1).map((s) => [s.match(/\*\*([^.*]+)/)[1], s.replace(/\s+/g, ' ')]));
const has = (name, ...ss) => { for (const s of ss) assert.ok((steps[name] ?? '').includes(s), `step ${name}: ${s}`); };

test('I-1…I-9, I-12: Mode skills checks each diff before Show; only accept reaches Accept / Reject; every outcome is logged', () => {
  has('Check', 'CASE-CHECK.md', 'at most 3', 'newest', '`not run`', 'counterexample', '`model:`', '`no model:`', 'no project code',
    'Agent is unavailable', '`checked postpone`', 'each diff alone', 'before the first run');
  has('Show', 'counterexample', 'model assessment, not a run', '`not run`');
  has('Ask', '`Accept` / `Reject`', '`keep_old`', '`Keep open`', '`postpone`', 'its `checked` line does not close it',
    'only the `checked` lines are logged', 'not logged', 'exactly one outcome');
  has('Write', '--checked', 'no accepted, rejected or checked key', 'No key to log');
  assert.match(read('skills/evolve/SKILL.md').split('\n---')[0], /^allowed-tools:.*\bAgent\b/m);
});

test('I-2, I-5, I-6, I-11: CASE-CHECK.md — blind runs, ordered outcomes, model assessment, privacy', () => {
  const c = read('skills/evolve/references/CASE-CHECK.md');
  for (const s of ['`accept`', '`keep_old`', '`narrow-accept`', '`narrow-keep_old`', '`narrow-postpone`', '`postpone`', 'the first rule that fits decides',
    'once', 'did not improve', 'model assessment, not a run', 'neutral label', 'before the first run', 'one run per version', 'do not read files',
    '## Privacy', 'only in the chat', 'checked alone'])
    assert.ok(c.includes(s), s);
  const rules = c.split('## Outcome')[1].split('\n## ')[0].match(/^\d\. .*/gm);
  assert.deepEqual(rules.map((l) => l.match(/→ (?:in the first round )?`?([\w-]+)`?/)?.[1]), ['postpone', 'keep_old', 'keep_old', 'narrow', 'accept'], 'the order of the outcome rules');
});
