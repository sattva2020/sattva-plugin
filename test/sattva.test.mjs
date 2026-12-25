import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8').replace(/\r/g, '');
const json = (p) => JSON.parse(read(p));
const front = (p) => read(p).split('---')[1];
// verify text moved into references/ (plan verify-infra, Task 2): a phrase may live in any of these
const VERIFY_TEXT = ['skills/verify/SKILL.md', 'skills/verify/references/JUDGE.md', 'skills/verify/references/GATES.md', 'skills/verify/references/AFTER-CHOICE.md'];
const readVerify = () => VERIFY_TEXT.map(read).join('\n');
const body = (p) => read(p).split('\n').filter((l) => !l.includes('derived from ai-factory@')).join('\n');
const SKILLS = ['architecture', 'ask', 'check', 'ci', 'distill', 'dockerize', 'docs', 'evolve', 'feedback', 'fix', 'grill', 'implement', 'intent', 'optimize', 'pentest', 'plan', 'qa', 'qa-check', 'reference', 'review', 'roadmap', 'security', 'sessions', 'setup', 'start', 'transfer', 'verify'];
const AGENTS = ['analyzer.md', 'feedback-judge.md', 'fix-reader.md', 'review-validator.md', 'validator.md', 'verifier.md'];
const allSkillFiles = () => SKILLS.flatMap((s) => {
  const refs = existsSync(join(root, 'skills', s, 'references')) ? readdirSync(join(root, 'skills', s, 'references')).map((f) => `skills/${s}/references/${f}`) : [];
  return [`skills/${s}/SKILL.md`, ...refs];
});

test('0.9.31: no skill or agent description has <angle-bracket> text — claude.ai rejects it as XML tags', () => {
  // claude.ai plugin validation: "SKILL.md description cannot contain XML tags"; one such skill blocks the whole plugin
  // from the account marketplace, so cloud sessions keep the last version that passed.
  for (const f of [...SKILLS.map((s) => `skills/${s}/SKILL.md`), ...AGENTS.map((a) => `agents/${a}`)]) {
    const description = front(f).match(/^description:\s*(.*)$/m)?.[1] ?? '';
    assert.ok(description, `${f}: description`);
    assert.doesNotMatch(description, /<[^<>]+>/, `${f}: description has <…> text`);
  }
});

test('plugin: sattva manifest, marketplace, one version, hooks wired', () => {
  const p = json('.claude-plugin/plugin.json');
  assert.equal(p.name, 'sattva');
  assert.equal(p.version, '0.10.11');
  assert.equal(json('package.json').version, p.version);
  assert.deepEqual(json('.claude-plugin/marketplace.json').plugins.map((x) => [x.name, x.source]), [['sattva', './']]);
  assert.ok(existsSync(join(root, 'hooks/hooks.json')));
  const ups = json('hooks/hooks.json').hooks.UserPromptSubmit?.[0]?.hooks?.[0];
  assert.deepEqual([ups?.command, ups?.args], ['node', ['${CLAUDE_PLUGIN_ROOT}/hooks/sessions-event.mjs']]);
});

test('sessions: family only, three groups, text never changed, read-only without session tools, no prompt to archive', () => {
  const s = read('skills/sessions/SKILL.md');
  for (const p of ['{"linked": true}', 'unarchive_session', '**Archived**', '**Messaged**', '**Waiting for you**',
    'A group with no items is not printed', '**exactly as given** — nothing is added', 'triage.mjs git', 'read-only view',
    "in the user's language", '[title](#<sessionId>)']) assert.ok(s.includes(p), p);
  const fm = front('skills/sessions/SKILL.md');
  for (const tool of ['list_sessions', 'get_session', 'archive_session', 'send_message']) assert.match(fm, new RegExp(`^allowed-tools:.*mcp__ccd_session_mgmt__${tool}`, 'm'), tool);
  assert.doesNotMatch(fm, /disable-model-invocation/);
});

test('sessions: the «too early» mark is set before a step is sent, and a marked session gets none', () => {
  const s = read('skills/sessions/SKILL.md');
  const step4 = s.indexOf('## Step 4');
  const mark = s.indexOf('## Too early');
  assert.ok(mark > s.indexOf('## Step 2') && mark < step4);
  for (const cmd of ['panel.mjs early <sessionId> "<reason>"', 'panel.mjs early`', 'panel.mjs early <sessionId> --clear'])
    assert.ok(s.slice(mark, step4).includes(cmd), cmd);
  assert.match(s.slice(step4, s.indexOf('## Step 5')), /«too early» mark is never in `message`: the script puts it in waiting/);
});

test('I-2: exactly the 27 skills and six agents; name = file', () => {
  assert.deepEqual(readdirSync(join(root, 'skills')).sort(), SKILLS);
  assert.deepEqual(readdirSync(join(root, 'agents')).sort(), AGENTS);
  for (const s of SKILLS) assert.equal(front(`skills/${s}/SKILL.md`).match(/^name:\s*(\S+)/m)?.[1], s);
  for (const a of AGENTS) {
    const fm = front(`agents/${a}`);
    assert.equal(fm.match(/^name:\s*(\S+)/m)?.[1], a.replace('.md', ''));
    const judge = ['analyzer.md', 'verifier.md', 'review-validator.md'].includes(a);
    assert.match(fm, judge ? /^model: opus$/m : /^model: sonnet$/m, a);
    assert.doesNotMatch(fm, /^tools:.*\b(Write|Edit)\b/m, `${a} is read-only`);
  }
});

test('frontmatter values containing ": " are quoted (valid YAML)', () => {
  for (const f of [...SKILLS.map((s) => `skills/${s}/SKILL.md`), ...AGENTS.map((a) => `agents/${a}`)])
    for (const l of front(f).trim().split('\n')) {
      const m = l.match(/^([a-z-]+): (.+)$/);
      if (m && m[2].includes(': ')) assert.match(m[2], /^".*"$/, `${f}: ${m[1]}`);
    }
});

test('plan, implement, fix run only on explicit /sattva:* (no clash with aif-* triggers)', () => {
  for (const s of ['plan', 'implement', 'fix']) assert.match(front(`skills/${s}/SKILL.md`), /^disable-model-invocation: true$/m, s);
});

test('I-15: no AI Factory leftovers in skills (attribution lines excepted)', () => {
  for (const f of allSkillFiles()) {
    const t = body(f);
    assert.doesNotMatch(t, /\/aif-|HANDOFF_MODE|Handoff|TaskList|TaskGet|ultra|spec.md/, f);
    if (f !== 'skills/implement/SKILL.md') assert.doesNotMatch(t, /TaskCreate|TaskUpdate/, `${f}: live task list only in implement`);
  }
});

test('I-15/I-18: every ported file carries the attribution and is listed in THIRD_PARTY_NOTICES', () => {
  const notices = read('THIRD_PARTY_NOTICES.md');
  assert.match(read('LICENSE'), /MIT License/);
  const ported = ['skills/plan/SKILL.md', 'skills/plan/references/PLAN-FORMAT.md', 'skills/check/SKILL.md',
    'skills/check/references/ANALYZE.md', 'skills/check/references/VALIDATOR.md', 'agents/analyzer.md', 'agents/validator.md',
    'skills/implement/SKILL.md', 'skills/implement/references/LOGGING.md', 'skills/fix/SKILL.md', 'skills/verify/SKILL.md',
    'skills/verify/references/CHECKS.md', 'skills/verify/references/ACCEPT.md', 'skills/verify/references/AFTER-CHOICE.md',
    'agents/verifier.md'];
  for (const f of ported) {
    assert.ok(existsSync(join(root, f)), f);
    assert.match(read(f), /derived from ai-factory@2\.19\.0 .*\(MIT\)/, f);
    assert.ok(notices.includes('`' + f + '`'), `${f} listed in NOTICES`);
  }
});

// Key phrases of the blocks the plan ports verbatim; cross-checked against upstream when it is installed.
const VERBATIM = [
  ['skills/plan/SKILL.md', 'aif-plan/SKILL.md', 'do not silently choose between conflicting sources'],
  ['skills/plan/SKILL.md', 'aif-plan/SKILL.md', 'speculative Cartesian product'],
  ['skills/plan/SKILL.md', 'aif-plan/SKILL.md', 'wording, casing'],
  ['skills/plan/references/PLAN-FORMAT.md', 'aif-plan/references/ULTRA-FORMAT.md', 'blocking open question'],
  ['skills/check/references/ANALYZE.md', 'aif-improve/SKILL.md', 'Code that already partially implements what a task describes'],
  ['skills/check/references/VALIDATOR.md', 'aif-improve/references/VALIDATOR.md', 'You are an independent validator of plan-refinement findings produced by another agent'],
  ['skills/check/SKILL.md', 'aif-improve/references/CHECK-MODE.md', 'malformed, kept as-is'],
  ['skills/implement/SKILL.md', 'aif-implement/SKILL.md', 'ERROR [requirement-conflict]'],
  ['skills/implement/SKILL.md', 'aif-implement/SKILL.md', 'Do not infer a restriction on one dimension from a rule about another'],
  ['skills/implement/SKILL.md', 'aif-implement/SKILL.md', 'but the corresponding code is missing'],
  ['skills/fix/SKILL.md', 'aif-fix/SKILL.md', 'Execute the check before implementation and confirm it fails or reproduces the reported problem'],
  ['skills/fix/SKILL.md', 'aif-fix/SKILL.md', 'Do not tailor the test to the implementation you plan to write'],
  ['skills/fix/SKILL.md', 'aif-fix/SKILL.md', 'treat it as a reproduction mismatch'],
  ['agents/verifier.md', 'aif-verify/SKILL.md', 'Separate tests for each dimension do not prove their interaction'],
  ['skills/verify/references/CHECKS.md', 'aif-verify/SKILL.md', 'Only lint the changed files to keep output focused'],
];
test('I-15: verbatim blocks kept (and match upstream when installed)', () => {
  const up = join(homedir(), '.claude', 'skills');
  const flat = (s) => s.replace(/\s+/g, ' ');
  for (const [f, src, phrase] of VERBATIM) {
    assert.ok(flat(read(f)).includes(phrase), `${f}: ${phrase}`);
    const u = join(up, src);
    if (existsSync(u)) assert.ok(flat(readFileSync(u, 'utf8')).includes(phrase), `upstream ${src}: ${phrase}`);
  }
});

test('I-3: plan infers Settings, never asks', () => {
  const t = read('skills/plan/SKILL.md') + read('skills/plan/references/PLAN-FORMAT.md');
  assert.match(t, /Settings:/);
  assert.match(t, /infer|inferred/i);
  assert.doesNotMatch(t, /AskUserQuestion[^\n]*(tests|logging|docs)/i);
  assert.match(read('skills/implement/SKILL.md'), /Settings/);
  assert.match(read('agents/verifier.md') + read('skills/verify/SKILL.md'), /Settings: ?(ok|violated)/);
});

test('plan: header contract, Reconciliation, Rules check, Risks, check before Approve, baseline commit', () => {
  const t = read('skills/plan/SKILL.md') + read('skills/plan/references/PLAN-FORMAT.md');
  for (const s of ['Status: draft', 'Status: approved', '| Decision | Source | Verification evidence |', 'intent — I-',
                   'Project rules check:', '## Risks', '/sattva:check', 'What could this change break', 'Approve',
                   'not `/compact`', 'docs/sattva/'])
    assert.ok(t.includes(s), s);
});

test('check: analyzer + mandatory validator, intent coverage, applies only after the human answers', () => {
  const t = read('skills/check/SKILL.md');
  assert.doesNotMatch(front('skills/check/SKILL.md'), /context: fork/);
  for (const s of ['sattva:analyzer', 'sattva:validator', 'intent-gap', 'rule-violation', 'Coverage:', 'AskUserQuestion', 'Original Request is immutable'])
    assert.ok(t.includes(s), s);
});

test('I-8: implement keeps the Sattva execution rules', () => {
  const i = read('skills/implement/SKILL.md');
  for (const r of [/Baseline first/i, /same commit/, /git diff --cached --stat/, /BLOCKED: <reason>/, /never `?\[x\]`?|stays `\[ \]`/,
                   /pass \| fail \| not run \| BLOCKED/, /a \+ b \+ c \+ d/, /Status: implementing/, /cost: not measured/, /\/sattva:verify/])
    assert.match(i, r);
});

test('I-5: fix is regression-first, S starts implementing, existing tests untouched', () => {
  const f = read('skills/fix/SKILL.md');
  for (const r of [/Mode: fix/, /Status: implementing/, /new file/i, /existing test/i, /## Root cause/, /## Prevention/]) assert.match(f, r);
});

test('I-9/I-7: verify verdicts, accept with sign-off, read-only verifier, /code-review', () => {
  const v = readVerify();
  for (const s of ['PASS-UNPROVEN', 'Accepted unproven by', 'Status: verified', 'docs(verify)', '/code-review', 'sattva:verifier', 'not evidence'])
    assert.ok(v.includes(s), s);
  assert.doesNotMatch(front('skills/verify/SKILL.md'), /context: fork/);
  const a = read('agents/verifier.md');
  for (const s of ['unrequested', 'not proven', 'BLOCKED', 'Sattva Chain:']) assert.ok(a.includes(s), s);
});

test('I-17: grill goes all the way down', () => {
  const g = read('skills/grill/SKILL.md');
  for (const s of ['relentless', 'every branch', 'silently assumed', 'edge cases', 'frontier', 'Recommended',
                   'Never ask the user for a fact', 'explicit confirmation', 'Writes nothing to disk', 'never recommend an answer that widens'])
    assert.ok(g.toLowerCase().includes(s.toLowerCase()), s);
});

test('intent: IDs, decisions log, paths (docs/sattva only), no spec stage', () => {
  const i = read('skills/intent/SKILL.md');
  for (const s of ['- I-1 ', 'never renumbered', '## Decisions log', 'Written after plan:', 'docs/sattva/', 'no separate spec stage'])
    assert.ok(i.includes(s), s);
});

test('start routes to the Sattva skills and handles a lingering active plan', () => {
  const t = read('skills/start/SKILL.md');
  for (const s of ['/sattva:plan', '/sattva:implement', '/sattva:verify', '/sattva:fix', 'Status: abandoned', 'Any single L sign makes it L'])
    assert.ok(t.includes(s), s);
});

test('I-19…I-23: Done means, keep going / stop, three-part summary, Repro/Unconfirmed, effort', () => {
  const plan = read('skills/plan/SKILL.md') + read('skills/plan/references/PLAN-FORMAT.md');
  assert.match(plan, /Done means:/);
  const v = read('skills/verify/SKILL.md') + read('agents/verifier.md');
  for (const s of ['Done means:', 'Repro:', 'Unconfirmed', 'Blocked on me:', 'Changed:', 'Found:']) assert.ok(v.includes(s), `verify: ${s}`);
  for (const s of ['implement', 'fix']) {
    const t = read(`skills/${s}/SKILL.md`);
    assert.match(t, /Keep going without asking/i, s);
    for (const h of ['Blocked on me:', 'Changed:', 'Found:']) assert.ok(t.includes(h), `${s}: ${h}`);
  }
  for (const s of ['grill', 'intent', 'plan', 'check', 'fix', 'verify']) assert.match(front(`skills/${s}/SKILL.md`), /^effort: high$/m, s);
  assert.doesNotMatch(front('skills/implement/SKILL.md'), /^effort:/m);
  assert.match(read('skills/start/SKILL.md'), /Effort/);
});

test('stand 12.10 fixes: verify never edits intent, accept re-checks freshness, fix path, BLOCKED in fix, grill coverage table', () => {
  const v = VERIFY.map(read).join('\n');
  assert.match(v, /\/sattva:intent/);
  assert.match(v, /changed after the last `?verify\.md/i);
  assert.match(read('skills/fix/SKILL.md'), /docs\/sattva/);
  assert.match(read('skills/fix/SKILL.md'), /BLOCKED: <reason>/);
  assert.match(read('skills/implement/SKILL.md'), /## Open questions \(implement\)/);
  assert.match(read('skills/check/SKILL.md'), /not re-checked/);
  const g = read('skills/grill/SKILL.md');
  assert.match(g, /n\/a \(user\)/);
  assert.match(g, /coverage/i);
});

test('implementation notes: plan template section, implement appends why-lines, verify checks deviations', () => {
  assert.match(read('skills/plan/references/PLAN-FORMAT.md'), /## Implementation notes/);
  const i = read('skills/implement/SKILL.md');
  assert.match(i, /## Implementation notes \(decision journal\)/);
  assert.match(i, /append-only/);
  assert.match(i, /Task <n> — <decision> — why: <reason> — evidence:/);
  assert.match(readVerify(), /unexplained deviations/);
});

test('README: memlab is a separate plugin with install commands; adapter only for /aif-plan users', () => {
  for (const f of ['README.md', 'README.ru.md'].filter((f) => existsSync(join(root, f)) && read(f).includes('Integrations'))) {
    const t = read(f);
    assert.match(t, /github\.com\/sattva2020\/memlab/, f);
    assert.match(t, /\/plugin install memlab@memlab/, f);
  }
});

test('mod: hooks.json loads the sattva module next to the settings hooks', () => {
  const h = json('hooks/hooks.json');
  assert.deepEqual(h.modules, ['./sattva.ts']);
  assert.ok(h.hooks.PreToolUse && h.hooks.Stop);
  const m = read('hooks/sattva.ts');
  for (const s of ["name: 'sattva-status'", "on('turn.complete'", "on('prompt.submit'", '$.session.usage()', 'Sattva cost meter', "on('prompt.suggest'", 'export function nextCommand'])
    assert.ok(m.includes(s), s);
});

// 0.9.5 — buttons, links, handoff (docs/sattva/2026-10-14-mod-next-buttons-file-links/plan.md)
test('0.9.5 mod: one module imports the band and the links; buttons without a model; handoff clears only on the marker', () => {
  const m = read('hooks/sattva.ts');
  for (const s of ["from './next.tsx'", "from './links.ts'", 'export function nextButtons', "name: 'sattva-handoff'", "command: 'clear'", 'MARKER'])
    assert.ok(m.includes(s), s);
  const n = read('hooks/next.tsx');
  for (const s of ["component: 'AbovePrompt'", '$.prompt.fill', "'classic.SessionStart'", "'session.measure'"]) assert.ok(n.includes(s), s);
  assert.ok(!n.includes('$.model.') && !m.includes('$.model.'), 'no model call behind the buttons');
  assert.ok(read('hooks/links.ts').includes("component: 'AssistantMessage'"));
  assert.ok(json('.claude-plugin/plugin.json').types === './types/index.d.ts');
});

// 0.8.0 — project context and toolbox (docs/sattva/2026-10-12-project-context-and-toolbox/intent.md)
test('0.8 I-1/I-10: setup writes only after a yes, never overwrites, secrets as ${VAR}, no skills.sh installs', () => {
  const s = read('skills/setup/SKILL.md');
  for (const x of ['CLAUDE.md', '.claude/rules/base.md', '.mcp.json', '${', 'enabledPlugins', 'Never overwrite', 'at most 60 lines', 'skills.sh'])
    assert.ok(s.includes(x), x);
  assert.match(front('skills/setup/SKILL.md'), /^disable-model-invocation: true$/m);
  for (const x of ['/sattva:architecture', '/sattva:docs', '/sattva:dockerize', '/sattva:ci']) assert.ok(s.includes(x), `setup offers ${x}`);
  assert.match(s, /`@AGENTS\.md` \(import\)/, 'a new CLAUDE.md must not switch off an existing AGENTS.md');
});

test('0.8 I-2/I-13: plan, check, implement, fix, verify, review, security read the native project context', () => {
  for (const s of ['plan', 'check', 'implement', 'fix', 'verify', 'review', 'security']) {
    const t = read(`skills/${s}/SKILL.md`);
    for (const x of ['CLAUDE.md', '.claude/rules', 'docs/architecture.md']) assert.ok(t.includes(x), `${s}: ${x}`);
  }
});

test('0.8 I-3: security — ignore list with reason, pass/warn/fail gate, audit script by skill dir, wired into plan/verify', () => {
  const s = read('skills/security/SKILL.md');
  for (const x of ['docs/sattva/security-ignores.md', 'Security gate: pass | warn | fail', '${CLAUDE_SKILL_DIR}/scripts/audit.sh'])
    assert.ok(s.includes(x), x);
  for (const r of ['AUTH.md', 'PROMPT-INJECTION.md', 'RACE.md', 'CHECKLIST.md']) assert.ok(existsSync(join(root, 'skills/security/references', r)), r);
  assert.match(read('skills/security/SKILL.md').replace(/\s+/g, ' '), /do \*\*NOT\*\* flag it as a finding/);
  assert.match(read('skills/plan/SKILL.md'), /Threats:/);
  assert.match(read('skills/verify/SKILL.md'), /unignored `?Security gate: fail/);
});

test('0.8 I-4: architecture writes docs/architecture.md with checkable rules; verify runs the architecture gate', () => {
  const a = read('skills/architecture/SKILL.md');
  for (const x of ['docs/architecture.md', 'Codebase Alignment Check', 'MUST NOT:', 'check: grep']) assert.ok(a.includes(x), x);
  assert.match(readVerify(), /Architecture gate: pass \| fail/);
});

test('0.8 I-5/I-9: docs update from implement; implement proposes rules into .claude/rules only after a yes', () => {
  assert.match(read('skills/docs/SKILL.md'), /README is a landing page, not a manual/);
  assert.match(front('skills/docs/SKILL.md'), /^disable-model-invocation: false$/m);
  const i = read('skills/implement/SKILL.md');
  assert.match(i, /\/sattva:docs update/);
  assert.match(front('skills/implement/SKILL.md'), /^allowed-tools:.*\bSkill\b/m);
  assert.match(i, /\.claude\/rules\//);
  assert.match(i, /to 3 new rules/);
});

test('0.8 I-6: review always runs the clean-context validator (keep / modify / drop) and keeps Unconfirmed', () => {
  const r = read('skills/review/SKILL.md');
  for (const x of ['sattva:review-validator', '`keep`', '`modify`', '`drop`', 'Unconfirmed']) assert.ok(r.includes(x), x);
  assert.match(read('skills/review/references/VALIDATOR.md'), /Never treat a finding as fabricated just because the cited code is absent from disk/);
  assert.match(read('skills/verify/SKILL.md'), /\/sattva:review/);
});

test('0.8 I-7/I-8/I-12: dockerize, ci, research mode; S stays light', () => {
  assert.match(read('skills/dockerize/SKILL.md') + read('skills/dockerize/references/SECURITY-CHECKLIST.md'), /Production hardening overlay|NO `ports:` on infrastructure services/);
  assert.match(read('skills/ci/SKILL.md'), /one workflow per concern/i);
  assert.match(read('skills/intent/SKILL.md'), /research\.md/);
  assert.match(read('skills/start/SKILL.md'), /on S add nothing else/);
});

test('0.8 I-11: every new ported .md carries the attribution and its skill is listed in THIRD_PARTY_NOTICES', () => {
  const notices = read('THIRD_PARTY_NOTICES.md');
  const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
  for (const s of ['setup', 'security', 'architecture', 'docs', 'review', 'dockerize', 'ci', 'qa', 'qa-check', 'roadmap', 'reference', 'distill', 'evolve', 'transfer', 'ask']) {
    for (const f of walk(`skills/${s}`).filter((f) => f.endsWith('.md'))) assert.match(read(f), /derived from ai-factory@2\.19\.0 .*\(MIT\)|^<!-- original Sattva file \(MIT\) -->/, f);
    assert.ok(notices.includes('`skills/' + s + '/`'), `skills/${s}/ in NOTICES`);
  }
  assert.match(read('agents/review-validator.md'), /derived from ai-factory@2\.19\.0/);
  assert.ok(notices.includes('`agents/review-validator.md`'));
});

// qa-roadmap-lessons (docs/sattva/2026-10-12-qa-roadmap-lessons/intent.md)
const has = (f, ...xs) => { const t = [].concat(f).map(read).join(' ').replace(/\s+/g, ' '); for (const x of xs) assert.ok(t.includes(x), `${f}: ${x}`); };
// verify keeps its rare branches (accept, gates, after the choice, context drift) in references, read on demand
const VERIFY = [...VERIFY_TEXT, 'skills/verify/references/ACCEPT.md'];

test('qa/qa-check: files in <task>/qa/, evidence before pass, Playwright replay', () => {
  has('skills/qa/SKILL.md', 'qa/', 'MUST NOT create a `test-plan` without a `change-summary` artifact');
  has('skills/qa-check/SKILL.md', 'MUST NOT mark a case passed in agent mode without concrete evidence', 'replay/', 'Playwright');
});

test('roadmap, reference, distill: stable milestone ids, Context7 first, output location asked', () => {
  has('skills/roadmap/SKILL.md', 'docs/roadmap.md', 'Never remove milestones silently');
  has('skills/intent/SKILL.md', 'Roadmap: M-<n>');
  has(VERIFY_TEXT, '/sattva:roadmap', '/sattva:evolve');
  has('skills/reference/SKILL.md', 'docs/references/', 'Context7');
  has('skills/distill/SKILL.md', 'Distill, do not copy.', '${CLAUDE_SKILL_DIR}/scripts/material-prep.py', '~/.claude/skills');
});

test('evolve/transfer: lessons become .claude/rules after a yes, evolve-log, read-only source, no skill-context', () => {
  for (const f of ['skills/evolve/SKILL.md', 'skills/transfer/SKILL.md']) {
    has(f, '.claude/rules/', 'docs/sattva/evolve-log.md');
    assert.doesNotMatch(read(f), /skill-context/, f);
  }
  has('skills/evolve/SKILL.md', 'One prevention point = one rule.');
  has('skills/transfer/SKILL.md', 'The source project is read-only for the whole run.');
});

test('evolve: per-point verdicts with confounded, cue and confidence, NO_ENTRY', () => {
  has('skills/evolve/SKILL.md', '| Verdict — evidence |', '`helped`', '`hurt`', '`no observed effect`',
    '`confounded` — **prefer it**', '**Verdicts decide.**', 'Cue:', 'Confidence:',
    '`NO_ENTRY — <why', '### Declined');
});

test('ask: 100/100 or INSUFFICIENT INFORMATION, read-only', () => {
  has('skills/ask/SKILL.md', 'Only provide the final answer if confidence is 100/100 based on evidence available.', 'Result: INSUFFICIENT INFORMATION (no guessing)', 'Context7');
  assert.doesNotMatch(front('skills/ask/SKILL.md'), /^allowed-tools:.*\b(Write|Edit)\b/m);
});

test('output is Markdown, not a code-block wall: grill summary table, rendering rule in report skills', () => {
  has('skills/grill/SKILL.md', '| # | Decision | Answer |', 'never inside a code block');
  for (const s of SKILLS) {
    const t = read(`skills/${s}/SKILL.md`);
    if ((t.includes('Blocked on me') || /```text/.test(t)) && s !== 'grill') assert.ok(t.includes('**Output rendering.**'), `${s}: rendering rule`);
  }
});

test('setup proposes the Dokploy MCP by signal, with ${VAR} only', () => {
  has('skills/setup/references/STACK-SIGNALS.md', '@sattva/dokploy-mcp@latest', 'DOKPLOY_API_KEY');
  has('skills/dockerize/SKILL.md', 'github.com/sattva2020/dokploy-mcp');
});

test('setup proposes docs/sattva/** in .prettierignore under Prettier and reports it in the end table', () => {
  has('skills/setup/SKILL.md', '### 3.6 `.prettierignore` — only when the project runs Prettier', '`docs/sattva/**` in `.prettierignore`',
    '| .prettierignore | already there / added / skipped (no Prettier) |');
});

test('stand 12.10 K6: setup writes CLAUDE.md last with links to written files only; review reads a digit-only hash as a ref', () => {
  has('skills/setup/SKILL.md', '`CLAUDE.md` last', 'never retry the same write');
  has('skills/review/SKILL.md', 'abbreviated commit hash → ref');
});

test('security P0: Top 10:2025, agent/supply-chain, Refs, UNASSESSED, mapping references', () => {
  const s = read('skills/security/SKILL.md');
  assert.doesNotMatch(s, /2021/);
  for (const x of ['agent', 'supply-chain', 'Refs:', 'UNASSESSED', 'Security gate: pass | warn | fail']) assert.ok(s.includes(x), `SKILL.md: ${x}`);
  for (const f of ['MAPPING', 'AGENT-MCP', 'SUPPLY-CHAIN']) assert.ok(existsSync(join(root, `skills/security/references/${f}.md`)), f);
  has('skills/security/references/CHECKLIST.md', 'A03:2025', 'A10:2025');
  has('skills/security/references/PROMPT-INJECTION.md', 'LLM08:2026');
  has('skills/security/scripts/audit.sh', 'sk-ant-', 'UNASSESSED');
});

test('session audit 12.10: check accepts a D-list intent; start keeps grilled decisions at L', () => {
  has('skills/check/SKILL.md', 'reconstructed from the plan', 'never directly');
  has('skills/start/SKILL.md', 'Decisions already closed in a grill', 'Production, secrets');
});

test('every skill ends with an explicit Next: line; grill run directly routes its decisions; status shows Next', () => {
  for (const s of SKILLS) has(`skills/${s}/SKILL.md`, '**Next step (mandatory).**');
  for (const d of readdirSync(join(root, 'skills'))) has(`skills/${d}/SKILL.md`, 'the next session (after `/clear`) starts there', 'its absolute path');
  has('skills/grill/SKILL.md', 'Run directly by the user', 'Next: /sattva:intent <topic>');
  has('hooks/sattva.ts', 'Next: ${next ??');
  for (const f of ['docs/scenarios.md', 'docs/scenarios.ru.md']) has(f, '/sattva-status', '/sattva:verify accept');
});

test('audit.sh behaviour: provider and uppercase env secrets found, ${VAR} and plain words clean', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const script = join(root, 'skills/security/scripts/audit.sh');
  const run = (file, body) => {
    const d = mkdtempSync(join(tmpdir(), 'ks-audit-'));
    writeFileSync(join(d, file), body);
    return spawnSync('bash', [script], { cwd: d, encoding: 'utf8' }).stdout;
  };
  assert.match(run('.mcp.json', '{"env":{"GITHUB_TOKEN":"ghp_' + 'A'.repeat(36) + '"}}'), /\.mcp\.json:1/);
  assert.match(run('.mcp.json', '{"env":{"BRAVE_API_KEY":"BSAq7Zx9LmN2pR4tV6wY8"}}'), /\.mcp\.json:1/);
  assert.doesNotMatch(run('.mcp.json', '{"env":{"GITHUB_TOKEN":"${GITHUB_TOKEN}"}}'), /\.mcp\.json:1/);
  assert.doesNotMatch(run('a.js', 'const s = "see risk-assessmentframeworkversion2";'), /a\.js:1/);
  assert.match(run('.mcp.json', '{"env":{"OPENAI_API_KEY":"${OPENAI_API_KEY:-sk-AbCdEfGhIjKlMnOpQrStUvWx}"}}'), /\.mcp\.json:1/);
  assert.match(run('config.yml', 'OPENAI_API_KEY: sk-proj-Ab_Cd-EfGhIjKlMnOpQrStUvWxYz012345\n'), /config\.yml:1/);
});

test('security P1', () => {
  has('skills/security/SKILL.md', 'Confidence:', 'Entry point:', '## Needs verification', 'SEVERITY.md', 'DO-NOT-FLAG.md', 'A05:2025');
  for (const f of ['SEVERITY.md', 'DO-NOT-FLAG.md']) {
    assert.ok(read(`skills/security/references/${f}`).startsWith('<!-- original Sattva file (MIT) -->'), f);
  }
  assert.match(read('skills/security/references/PROMPT-INJECTION.md'), /^\| RAG/m);
  has('skills/security/references/SUPPLY-CHAIN.md', 'AGENTS.md');
  has('skills/security/references/CHECKLIST.md', 'CWE-73');
});

test('pentest skill, authorized and scoped', () => {
  assert.match(front('skills/pentest/SKILL.md'), /^disable-model-invocation:\s*true$/m);
  has('skills/pentest/SKILL.md', 'Scope gate', 'localhost', 'production', 'brute', 'DoS', 'Not reproduced', 'OWASP WSTG');
  for (const f of ['SCOPE', 'PASSIVE-CHECKS', 'CONFIRM']) {
    assert.ok(read(`skills/pentest/references/${f}.md`).startsWith('<!-- original Sattva file (MIT) -->'), f);
  }
  has('skills/pentest/references/SCOPE.md', 'third-party');
});

test('writing skills ask before they write (yes-gates)', () => {
  has('skills/evolve/SKILL.md', 'write only after "yes"');
  has('skills/transfer/SKILL.md', 'write only after "yes"', 'Nothing is written without a yes.');
  has('skills/roadmap/SKILL.md', 'After the yes');
  has('skills/distill/SKILL.md', 'after the yes only');
  has('skills/reference/SKILL.md', 'added only on a yes');
  has('skills/qa-check/SKILL.md', 'replay/');
  has('skills/roadmap/SKILL.md', 'abandoned-only means not done');
  has(VERIFY_TEXT, 'its validator always runs');
});

test('pentest is wired: security offers it for Needs verification, verify recommends it on warn', () => {
  has('skills/security/SKILL.md', '/sattva:pentest <your target URL> <this report>');
  has(VERIFY_TEXT, '/sattva:pentest <your');
});

test('optimize skill measures before and after', () => {
  assert.match(front('skills/optimize/SKILL.md'), /disable-model-invocation: true/);
  has('skills/optimize/SKILL.md', 'perf', 'simplify', 'before', 'after', 'noise', 'revert', '3+', 'production');
  assert.ok(read('skills/optimize/references/MEASURE.md').startsWith('<!-- original Sattva file (MIT) -->'));
  has('skills/optimize/references/MEASURE.md', 'EXPLAIN ANALYZE');
  has('skills/review/SKILL.md', '/sattva:optimize perf');
});

test('security severity rubric is consistent; ids carry the year; pentest/optimize rules', () => {
  const sev = read('skills/security/references/SEVERITY.md');
  assert.ok(!/off by default\*\*/.test(sev) && !/capped at/.test(sev));
  has('skills/security/references/SEVERITY.md', 'only with a traced exploit path', 'one rule', 'not a finding');
  has('skills/security/references/CHECKLIST.md', 'request/user input', 'env-only values are not a finding');
  assert.doesNotMatch(read('skills/security/references/PROMPT-INJECTION.md').split('\n').slice(5, 15).join('\n'), /\bLLM\d\d\b(?!:)/);
  assert.doesNotMatch(read('skills/security/references/AGENT-MCP.md'), /\(LLM\d\d(?!:)/);
  assert.doesNotMatch(read('skills/security/references/MAPPING.md'), /bare `A05:2025`/);
  has('skills/security/SKILL.md', 'for the S-n findings too');
  has('skills/pentest/references/SCOPE.md', 'expected answer', 'masked', 'outside the target origin');
  has('skills/pentest/references/PASSIVE-CHECKS.md', 'lowest accepted version is out of scope');
  assert.doesNotMatch(front('skills/optimize/SKILL.md'), /allowed-tools:.*Agent/);
  has('skills/optimize/SKILL.md', 'Tests red after the change', 'Net lines must go down');
});

test('security: hardening without an exploit path is never a finding (one rule everywhere)', () => {
  has('skills/security/SKILL.md', '## Hardening suggestions', 'not in the gate');
  has('skills/security/references/SEVERITY.md', 'A traced exploit path with small impact');
  has('skills/security/references/CHECKLIST.md', 'Low only with a traced exploit path');
  assert.doesNotMatch(read('skills/security/SKILL.md'), /hardening suggestion, severity low/);
});

test('pentest: one hardening rule, one refusal rule, browser stays on the target', () => {
  has('skills/pentest/references/PASSIVE-CHECKS.md', 'hardening suggestion, not a finding');
  has('skills/pentest/SKILL.md', 'expected answer, not a refusal', 're-rated with');
  has('skills/pentest/references/SCOPE.md', 'never follow links or call endpoints outside the target origin');
  assert.doesNotMatch(read('skills/pentest/SKILL.md'), /\(403, 429/);
});

test('security severity: criteria decide over examples; references defer no-path items to SEVERITY.md', () => {
  has('skills/security/references/SEVERITY.md', 'The **Criteria** column decides');
  assert.ok(!read('skills/security/references/SEVERITY.md').includes('every user sees; financial double-spend'));
  assert.doesNotMatch(read('skills/security/references/AGENT-MCP.md'), /\| low — Claude Code ignores/);
  has('skills/security/references/SUPPLY-CHAIN.md', 'a hardening suggestion, not a finding');
});

test('Next step tells skills to put the command in a fenced code block (copy button), never ```bash', () => {
  for (const s of SKILLS) {
    const t = read(`skills/${s}/SKILL.md`);
    assert.ok(t.includes('fenced code block **with no language tag**'), `${s}: fenced Next`);
    assert.ok(t.includes('Never tag it ```bash'), `${s}: no bash tag`);
  }
});

test('release gap: release steps live in ## Release, verify ignores them, implement runs them on a verified plan', () => {
  has('skills/plan/references/PLAN-FORMAT.md', '## Release', 'Release steps are never tasks.');
  has('skills/plan/SKILL.md', 'Release (only when the change ships');
  has('skills/implement/SKILL.md', 'release mode', 'The Status stays `verified`', 'one step per question');
  has('skills/verify/SKILL.md', 'never block PASS', 'PASS with open `## Release` steps');
  has('agents/verifier.md', '`## Release` lines');
  has('docs/scenarios.md', 'release mode');
  has('docs/scenarios.ru.md', 'режим релиза');
});

test('goal substitution guard: original goal kept verbatim, limits are not decisions, check and verify compare with it', () => {
  has('skills/intent/SKILL.md', '## Original goal', 'Goal check:', 'stays undone', 'A limit of the agent');
  has('skills/grill/SKILL.md', 'Goal and today', 'A limit is not a decision.', 'Words against a decision.', 'is context, not a fact');
  has('skills/check/references/ANALYZE.md', 'K.3: `goal-drift`');
  has('skills/check/SKILL.md', 'no kept `goal-drift`');
  has('agents/verifier.md', 'Original goal: met | partially | not met');
  has('skills/verify/SKILL.md', 'Original goal: met | partially | not met');
});

test('file links: every skill writes inside the session working directory and links relative to it', () => {
  for (const d of readdirSync(join(root, 'skills'))) has(`skills/${d}/SKILL.md`, '**File links.**', 'relative to that directory', 'never the main checkout');
});

test('release mode: ticks ride the next push, no separate push question for them', () => {
  has('skills/implement/SKILL.md', 'never ask a separate push just for ticks');
});

test('no $<digit> in skills: Claude Code reads it as an argument placeholder and substitutes the user\'s words', () => {
  for (const d of readdirSync(join(root, 'skills'))) assert.doesNotMatch(read(`skills/${d}/SKILL.md`), /\$\d/, d);
});

test('verify/fix loop: Rules gate lists every rule and violation; fix verify takes all findings in one pass', () => {
  has('agents/verifier.md', 'One line per rule', 'never stop at the first violation');
  has('skills/verify/SKILL.md', '/sattva:fix verify', 'references/LOOP.md');
  has('skills/verify/references/LOOP.md', 'Code unchanged since the last FAIL');
  has('skills/fix/SKILL.md', '### Verify findings mode', 'fix all of them in one pass');
});

test('verify choice: menu after the verdict, prove before accept, security never accept-first, RLS without Threats not n/a', () => {
  has(VERIFY, '## Step 6 — the choice (AskUserQuestion)', 'Prove now: <check>',
    '**Accept is never first**', 'the click is the confirmation', 'never `n/a`');
});

test('0.9.8: every skill ends with a menu and carries out the pick; status colors; verify fix-here / critical; check groups', () => {
  for (const d of readdirSync(join(root, 'skills'))) {
    has(`skills/${d}/SKILL.md`, '**Choice at the end (menu).**', '**carry it out**', '**Status colors.**');
    assert.match(front(`skills/${d}/SKILL.md`), /allowed-tools:.*AskUserQuestion/, d);
  }
  has(VERIFY, 'Fix directly here', 'Fix critical only', '../fix/SKILL.md');
  has('skills/fix/SKILL.md', '`verify critical`', 'Write this test now');
  has('skills/check/references/VALIDATOR.md', 'Group: missing | improvements | removals | out_of_scope | intent-gap | goal-drift | rule-violation');
  has('skills/check/SKILL.md', 'in group order (goal-drift, missing');
});

test('0.9.9: implement live task list mirrors the checkboxes', () => {
  assert.match(front('skills/implement/SKILL.md'), /allowed-tools:.*TaskCreate TaskUpdate/);
  has('skills/implement/SKILL.md', '**Live task list — a mirror of the checkboxes.**', 'the list is never read back to decide what is done',
    'the plan wins', 'Mark its live task `in_progress`', 'then mark its live task `completed`');
});

test('0.9.9: review rules — rules check without a plan, verifier format, suggested updates for evolve', () => {
  has('skills/review/SKILL.md', '## Step R — Rules check without a plan (`/sattva:review rules [ref]`)',
    '`rule <source:line> — pass | fail — <file:line>; <file:line>; … | n/a — <why>`', 'never stop at the first violation',
    '### Suggested rule updates', '/sattva:evolve');
  assert.match(front('skills/review/SKILL.md'), /argument-hint:.*rules \[ref\]/);
  has('agents/verifier.md', '`rule <source:line> — pass | fail — <file:line>; <file:line>; … | n/a — <why>`');
  has('skills/evolve/SKILL.md', '`### Suggested rule updates` from a `/sattva:review rules` run');
});

test('AIF 2.20: review coverage-first with confidence markers; PR review pinned to the head SHA', () => {
  has('skills/review/SKILL.md', '**Coverage over filtering.**', '`(confidence: low)`', 'only the validator moves an item to `Unconfirmed`',
    'headRefOid', 'git show <headRefOid>:<path>', 'PR moved: <old7>→<new7>', 'Sources:');
  assert.doesNotMatch(read('skills/review/SKILL.md'), /Do not pad/);
  has('skills/review/references/CHECK-MODE.md', '**Unresolved marker = validation failure.**', 'remove the marker');
  has('skills/review/references/VALIDATOR.md', 'The marker is not evidence either way', 'pinned head SHA');
  has('skills/review/references/SEVERITY.md', '## Confidence markers');
  assert.match(read('THIRD_PARTY_NOTICES.md'), /ai-factory@2\.20\.0/);
});

test('evolve add: one dictated rule — dedupe, topic file, checked paths:, diff before yes, log without Sources', () => {
  assert.match(front('skills/evolve/SKILL.md'), /argument-hint:.*add <rule text>/);
  has('skills/evolve/SKILL.md', '## Mode add — one rule you dictate (`/sattva:evolve add <rule text>`)',
    '`MUST` / `MUST NOT`', 'Glob each one', '**Covered** → quote the existing rule', '`Write` / `Change topic or paths` / `Cancel`',
    '`## <date> — evolve add`', 'no `Sources:` line');
});

test('0.9.9: fix loads past lessons before changing code', () => {
  has('skills/fix/SKILL.md', '**Past lessons — before any code change.**', '`search_decisions`', '`.claude/rules/**/*.md`',
    '10 newest `Mode: fix` plans', '`Lessons: <note or rule>');
});

test('0.9.9: check takes a free-text request and ends with Plan refined', () => {
  assert.match(front('skills/check/SKILL.md'), /argument-hint:.*<request/);
  has('skills/check/SKILL.md', 'free-text **request**', 'Request: <text | none>', '`Plan refined: <a> added / <c> changed / <r> removed`');
  has('skills/check/references/ANALYZE.md', "**4.7: The user's request", '`(from request)`');
  has('skills/check/references/VALIDATOR.md', 'items marked `(from request)`');
  has('agents/analyzer.md', "the user's request (or \"none\")");
});

test('0.9.9: verify asks about context drift and offers the owning command', () => {
  has(VERIFY, '**Context drift (a second question, only when found).**', '`/sattva:architecture`',
    '`/sattva:setup`', '`.claude/rules` → `/sattva:evolve`', 'Context drift: <file — what is stale, owning command> | none');
});

test('0.9.10: every committing skill honours a commitlint scope-enum', () => {
  for (const s of ['verify', 'implement', 'intent', 'plan', 'fix', 'setup'])
    has(`skills/${s}/SKILL.md`, '**Commit scope.**', '`commitlint.config.*`', '`scope-enum`', 'never a scope the hook rejects');
});

test('0.9.11: no skill or agent reads AI Factory skill-context or SECURITY.md', () => {
  for (const f of [...allSkillFiles(), ...AGENTS.map((a) => `agents/${a}`)]) assert.doesNotMatch(read(f), /skill-context|\.ai-factory\/SECURITY\.md/, f);
});

test('0.9.12: verify flags weakened tests and contradicted prior decisions', () => {
  has('agents/verifier.md', '## 5a. Weakened tests and prior decisions', '`Weakened test: <file:line> — <what was loosened>',
    'satisfies a test\'s wording but not its meaning', '`docs/sattva/*/intent.md` with `Status: accepted`',
    '`Decision: <intent path:I-n | note path> — contradicted by <file:line> — <how>`', 'Weakened tests: <Weakened test: … lines> | none', 'Decisions: <Decision: … lines> | none');
  has(VERIFY_TEXT, 'A green test run proves nothing about a test the diff loosened', '`Weakened tests: none` (or each tied to a task); `Decisions: none`',
    'or a `Weakened test` line no task asks for', 'a `Decision:` line,');
});

test('0.9.17: a file outside the working directory is never a link — plain text in the mod and in every skill', () => {
  for (const d of readdirSync(join(root, 'skills'))) has(`skills/${d}/SKILL.md`, 'is **never a link**', 'absolute path as plain', 'Link only a file you checked exists');
  has('hooks/links.ts', 'export function outsideAsText', 'resolveFile');
});

test('0.9.17: Sattva never reads or writes .ai-factory — skills, agents and hooks', () => {
  const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
  for (const f of [...walk('skills'), ...walk('agents'), ...walk('hooks')].filter((x) => /\.(md|ts|tsx|mjs)$/.test(x) && !/\.test\./.test(x)))
    assert.doesNotMatch(read(f), /\.ai-factory|paths\.specs/, f);
});

test('security 0.9.18: comparison gaps closed — SSRF ranges, starters, severity, A04/A09, API, auth, IaC, own MCP server', () => {
  const R = 'skills/security/references/';
  has(R + 'CHECKLIST.md', '172.16.0.0/12', '192.168.0.0/16', 'fd00::/8', 'git filter-repo', '[no-image-digest]',
    '## Cryptographic Failures [A04:2025]', '## Security Logging and Alerting Failures [A09:2025]', '600 000',
    'Mass assignment', 'GraphQL', 'introspection', 'XXE', 'Not a finding: XML only', 'Not a finding: a socket authenticated by a token',
    'ALLOWED_HOSTS', 'trust proxy', '(static IV / nonce)', '(TLS versions in server config)', '__proto__', 'Access-Control-Allow-Credentials', 'Open redirect', 'IAC.md');
  assert.ok(!read(R + 'CHECKLIST.md').includes('filter-branch'));
  assert.match(read(R + 'CHECKLIST.md'), /^\| `pull_request_target` \+ PR-head checkout \[no-ci-hardening\] \| Critical \|/m);
  has(R + 'SUPPLY-CHAIN.md', '## Models and weights (LLM04:2026)', 'extra-index-url', 'workflow_run', 'persist-credentials: false');
  assert.ok(!read(R + 'SUPPLY-CHAIN.md').includes('Base images pinned by tag or digest'));
  const pi = read(R + 'PROMPT-INJECTION.md');
  assert.ok(!pi.includes('✅ SAFE: Separate system and user messages'));
  has(R + 'PROMPT-INJECTION.md', '## LLM09:2026 Vector and Embedding Weaknesses', 'stripInvisible', 'U+E0000', 'logits');
  assert.ok(pi.includes(String.raw`/\bsk-(?:proj-|ant-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g`));
  has(R + 'AUTH.md', "algorithms: ['RS256']", '`kid`', '`jku`', '## OAuth 2.0 / OIDC', 'redirect_uri', 'PKCE', 'CWE-204');
  assert.ok(read(R + 'IAC.md').startsWith('<!-- original Sattva file (MIT) -->'));
  has(R + 'IAC.md', 'privileged: true', 'allowPrivilegeEscalation', 'http_tokens', 'cluster-admin', '## Not a finding');
  has(R + 'AGENT-MCP.md', "## The project's own MCP server and agent tools", 'tool description', '0.0.0.0', 'fail-closed', "uvx --from 'pkg==1.4.2' pkg");
  has(R + 'MAPPING.md', 'IMDSv1', 'CWE-611', 'CWE-915', 'CWE-1321', 'CWE-347', 'CWE-1427', 'CWE-295', 'CWE-532');
  for (const x of ['crypto', 'logging', 'iac']) assert.match(front('skills/security/SKILL.md'), new RegExp(String.raw`argument-hint:.*\b${x}\b`), x);
  has('skills/security/SKILL.md', '`iac` (`references/IAC.md`)', '`IAC.md`');
  for (const f of ['docs/skills.md', 'docs/skills.ru.md', 'README.ru.md']) has(f, 'iac');
});

test('security files carry no control characters (a lost backslash once turned a word boundary into a backspace)', () => {
  const dir = join(root, 'skills/security');
  const files = ['SKILL.md', 'scripts/audit.sh', ...readdirSync(join(dir, 'references')).map((f) => `references/${f}`)];
  for (const f of files) {
    const bad = [...readFileSync(join(dir, f), 'utf8')].filter((c) => c < ' ' && !'\t\n\r'.includes(c));
    assert.equal(bad.length, 0, f);
  }
});

test('audit.sh behaviour 0.9.18: whole-tree console scan, .gitignore lines, python UNASSESSED, value-only placeholder filter; starters', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, mkdirSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const script = join(root, 'skills/security/scripts/audit.sh');
  const run = (files) => {
    const d = mkdtempSync(join(tmpdir(), 'ks-audit-'));
    for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), body); }
    return spawnSync('bash', [script], { cwd: d, encoding: 'utf8' }).stdout;
  };
  assert.match(run({ 'app/x.js': 'console.log("x")\n' }), /app\/x\.js:1/);
  assert.match(run({ '.gitignore': '.env.example\n' }), /\.env not in \.gitignore/);
  assert.match(run({ '.gitignore': '.env\n!.env\n' }), /re-included/);
  assert.match(run({ '.gitignore': '.env\n' }), /\.env in \.gitignore/);
  const verdict = (eco) => new RegExp(`UNASSESSED: dependency audit: ${eco}|No known vulnerabilities \\(${eco}|Vulnerabilities found \\(${eco}`, 'g');
  assert.match(run({ 'requirements.txt': 'flask\n' }), verdict('python'));
  assert.equal(run({ 'requirements.txt': 'flask\n', 'requirements-dev.txt': 'pytest\n' }).match(verdict('python')).length, 2, 'every requirements*.txt is audited');
  assert.match(run({ 'Cargo.lock': '' }), verdict('rust'));
  assert.match(run({ 'go.mod': 'module x\n' }), verdict('go'));
  assert.match(run({ '.gitignore': '.env.*\n' }), /\.env not in \.gitignore/, '.env.* does not ignore .env');
  assert.match(run({ '.gitignore': '.env*\n' }), /\.env in \.gitignore/);
  assert.doesNotMatch(run({ '.env.example': 'API_KEY="abcdefghijklmnop"\n' }), /\.env\.example:1/, 'DO-NOT-FLAG: .env.example');
  assert.doesNotMatch(run({ 'examples/conf.py': 'token = "abcdefghijklmnop"\n' }), /conf\.py:1/, 'DO-NOT-FLAG: examples/');
  assert.match(run({ 'a.py': 'token = "Zx9LmN2pR4tV6wY8qA"  # example\n' }), /a\.py:1/);
  assert.doesNotMatch(run({ 'a.py': 'token = "your-token-here-xxxx"\n' }), /a\.py:1/);

  const d = mkdtempSync(join(tmpdir(), 'ks-wf-'));
  mkdirSync(join(d, '.github/workflows'), { recursive: true });
  writeFileSync(join(d, '.github/workflows/ci.yml'), [
    '    - uses: a/b@0.28.0', `    - uses: a/b@${'0123456789abcdef'.repeat(2)}01234567 # v1`, '    - uses: ./local',
    '      run: npm install', '      run: npm ci', ''].join('\n'));
  const sc = read('skills/security/references/SUPPLY-CHAIN.md');
  const starter = (re) => sc.match(re)[1];
  const sh = (cmd) => spawnSync('bash', ['-c', cmd], { cwd: d, encoding: 'utf8' }).stdout;
  const pin = sh(starter(/`(grep -rnE "uses:[^`]+)`/));
  assert.match(pin, /@0\.28\.0/);
  assert.doesNotMatch(pin, /01234567 # v1|\.\/local/);
  const npm = sh(starter(/`(grep -rnE "npm \(install[^`]+)`/));
  assert.match(npm, /npm install/);
  assert.doesNotMatch(npm, /npm ci/);
});

test('skills, agents, hooks and tests carry no control characters (a bash heredoc turns \\b into 0x08)', () => {
  const walk = (d) => readdirSync(join(root, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
  const files = [...walk('skills'), ...walk('agents'), ...walk('hooks'), ...walk('test')].filter((x) => /\.(md|json|ts|tsx|mjs|js)$/.test(x));
  for (const f of files) assert.doesNotMatch(read(f), /[\x00-\x08\x0b\x0c\x0e-\x1f]/, f);
});

test('the ask read-only check really tests allowed-tools (fails if Write is added)', () => {
  const re = /^allowed-tools:.*\b(Write|Edit)\b/m;
  assert.match('allowed-tools: Read, Write', re);
  assert.doesNotMatch(front('skills/ask/SKILL.md'), re);
});

test('0.9.19: verify — orchestrator on the mid model, judge on Opus, report written once, mechanics in collect.mjs', () => {
  assert.match(front('skills/verify/SKILL.md'), /^model: sonnet$/m);
  assert.match(front('agents/verifier.md'), /^model: opus$/m);
  const v = read('skills/verify/SKILL.md');
  assert.ok(!v.includes('Then print its output'), 'the line-by-line report is not printed in the chat');
  has('skills/verify/SKILL.md', 'scripts/collect.mjs', '**Write `verify.md` once**', 'Do not print the line-by-line report in the chat',
    'references/ACCEPT.md', 'references/AFTER-CHOICE.md', '**Roles.**');
  // bytes as committed (LF): a CRLF checkout (core.autocrlf=true on Windows) must not change the budget
  assert.ok(Buffer.byteLength(read('skills/verify/SKILL.md')) <= 22000, 'verify SKILL.md ≤ 22000 bytes');
  for (const f of ['skills/verify/scripts/collect.mjs', 'skills/verify/references/ACCEPT.md', 'skills/verify/references/AFTER-CHOICE.md'])
    assert.ok(existsSync(join(root, f)), f);
});

// verify-fix-convergence (docs/sattva/2026-11-01-verify-fix-convergence/intent.md)
test('0.9.26: verifier judges only judge/uncarried rows, fixed ids, Advisory and Minor, Decisions first', () => {
  has('agents/verifier.md', 'Advisory:', 'Minor:', 'judge:', 'rules scope:', 'carried ids:', '`Done means <n>`', '`Row <n>`',
    'Do not read a past `verify.md`', 'no past verdicts, no past evidence', 'in doubt → not minor', 'MUST → not minor',
    'Advisory never applies to them');
  const out = read('agents/verifier.md').split('## Output')[1];
  const at = (s) => out.indexOf(s);
  assert.ok(at('Decisions:') > 0 && at('Decisions:') < at('Original goal:') && at('Original goal:') < at('<Task n'), 'Decisions → Original goal → rows');
});

test('0.9.26: verify carries rows into ## Carried, records the cost, keeps Advisory/Minor out of the verdict, ceiling (0.9.31)', () => {
  has(VERIFY_TEXT, 'above the record-only marker', '0 files changed', 'recomputed with carried rows', 'before asking',
    'Sattva cost meter', 'cost: verify+fix', 'counts as 0.00', '--history', '--full', '## Carried', 'Advisory', 'Minor',
    'Carried:', 'ceiling: reached', 'Strictness: **L is strict by default**');
  has('skills/verify/references/LOOP.md', 'Decide each open finding', 'cycle cost', '(this run not included)', 'Sattva cost meter', 'cost: verify+fix n/a');
  has('skills/verify/references/AFTER-CHOICE.md', 'Prove now: <check>', '**Accept is never first**', 'read before the Step 6 menu');
  has('skills/verify/references/CHECKS.md', 'delta:', 'carried:', 'judge:', 'rules scope:', 'release refs:', '## Debt', 'history:', 'ceiling: reached', 'cost:');
  assert.match(front('skills/verify/SKILL.md'), /argument-hint:.*--full/);
});

test('0.9.31: the ceiling menu routes — decide each open finding or back to the plan (replaces the 0.9.26 trend menu, intent D9)', () => {
  has('skills/verify/references/AFTER-CHOICE.md', 'Decide each open finding', 'Decide at the ceiling', 'Back to the plan',
    'Next: /sattva:plan <plan>', 'Next: /sattva:fix verify');
});

test('0.9.26: fix verify leaves Advisory, Minor and carried rows alone', () => {
  const sentence = read('skills/fix/SKILL.md').replace(/\s+/g, ' ').split('. ').find((s) => s.includes('not defects')) || '';
  for (const x of ['Advisory', 'Minor', '## Carried']) assert.ok(sentence.includes(x), x);
});

test('0.9.26: check finds a contradiction with an accepted decision before Approve, memlab or not', () => {
  has('skills/check/references/ANALYZE.md', 'docs/notes/*.md', 'Status: accepted', 'Decision:');
});

// verify-fix-class-sweep (docs/sattva/2026-11-03-verify-fix-class-sweep/intent.md)
test('0.9.28 I-1/I-15/I-16: the verifier names the class and every place of it; rule lines carry sites to cover and Class', () => {
  has('agents/verifier.md', 'Class:', 'every place of the class', 'left the plan:', '— Class: <', 'sites to cover:', 'shared point',
    'only on lines the diff added or changed', 'One line per rule', 'never stop at the first violation',
    'Do not read a past `verify.md`', 'no past verdicts, no past evidence');
  const out = read('agents/verifier.md').split('## Output')[1];
  assert.match(out, /— wrong — Class: <class> — <file:line>; … — <evidence> Repro:/);
  assert.match(out, /rule <source:line> — fail — <file:line>; … — sites to cover: <file:line>; … — Class: <class>/);
});

test('0.9.28 I-5/I-6/I-17/I-20: verify stops without a judge, marks late findings, counts accepted violations, rules menu first', () => {
  const flat = (f) => read(f).replace(/\s+/g, ' ');
  const v = flat('skills/verify/SKILL.md') + ' ' + flat('skills/verify/references/JUDGE.md');
  for (const s of ['verifier: not called', 'Late:', 'late watch:', 'accepted violations:', 'rules menu: on this FAIL',
    '`Accepted violation by …`', 'ids in `left the plan:` excepted', 'not after a `verifier: not called` run', 'one per line'])
    assert.ok(v.includes(s), s);
  assert.ok(!v.includes('every row it covers is at best'));
  const step6 = v.split('## Step 6')[1];
  assert.ok(step6.includes('ceiling: reached') && step6.indexOf('ceiling: reached') < step6.indexOf('rules menu: on this FAIL'),
    'the ceiling is checked before the rules menu (0.9.31)');
  const loop = flat('skills/verify/references/LOOP.md');
  for (const s of ['not judged', 'verifier not called', 'Rules-only FAIL twice', 'Fix the whole class, then one last verify',
    'Accept the violation consciously', 'Late', '/sattva:fix verify']) assert.ok(loop.includes(s), s);
  const acc = flat('skills/verify/references/ACCEPT.md');
  for (const s of ['Accepted violation by', 'docs(verify): accept violation', 'at any line', 'Security gate']) assert.ok(acc.includes(s), s);
  assert.match(acc.split('## Accept — ')[1].split('### ')[0], /PASS-UNPROVEN[^.]*Accepted violation by/, 'a recomputed PASS-UNPROVEN may be accepted');
  has('skills/verify/references/AFTER-CHOICE.md', 'Fix the whole class', 'Accept the violation consciously');
  const checks = flat('skills/verify/references/CHECKS.md');
  for (const s of ['verifier: not called', 'plan header changed', 'left the plan:', 'edited:', 'late watch:', 'accepted violations:',
    'rules menu: on this FAIL', '· late <l>', 'check: <kind> failed', 'sites to cover:', '`Accepted violation by` lines are not a run',
    '`## Release` and `## Debt` are never edits']) assert.ok(checks.includes(s), s);
  for (const s of ['plan changed`', 'intent changed`', 'checks failed`']) assert.ok(!checks.includes(s), s);
});

test('0.9.28 I-2/I-3/I-4/I-14/I-15/I-17/I-18/I-19: fix verify closes the whole class, proves it, asks before rules and decisions', () => {
  has('skills/fix/SKILL.md', 'Class', 'every place of its class', 'shared point', 'Repro before:', 'red on revert', 'Decision:',
    'supersedes <path> I-a, I-b, I-c', '/sattva:evolve', 'rules self-check', 'new work', '/sattva:plan <plan path>', 'not judged',
    'accepted violations:', 'sites to cover:', 'every `Unrequested:` item', '### Verify findings mode', 'fix all of them in one pass');
  const mode = read('skills/fix/SKILL.md').split('### Verify findings mode')[1].split('\n### ')[0];
  const six = mode.split('6. **The same class again.**')[1].split('7. **')[0];
  assert.ok(six && !/subject/i.test(six), 'the past run is found by its content, never by the commit subject');
  assert.ok(mode.indexOf('2. **New work') < mode.indexOf('3. **The whole class'), 'new work is sorted out before fixing');
});

test('0.9.27 I-1/I-2/I-3: the verifier gives pending R<k> to rows proved by an open release step', () => {
  has('agents/verifier.md', 'pending R<k>', 'release refs', 'Repro: release refs', 'pending <f>', 'a + b + c + d + e + f = n',
    'means nothing: judge that line as usual');
});

test('0.9.27 I-1/I-5/I-6/I-8/I-10: verify passes with pending rows, shows Pending and Debt, accept writes and closes debt', () => {
  has('skills/verify/SKILL.md', 'Pending:', 'Debt:', 'pending f', 'never block PASS', "the plan's `## Debt` lines", 'release refs:');
  assert.match(front('skills/verify/SKILL.md'), /argument-hint:.*accept \[<plan path>\] D<k>/);
  const v = read('skills/verify/SKILL.md');
  assert.ok(v.indexOf('`accept …` → read') < v.indexOf('Active plan ='), 'accept is routed before the active-plan lookup');
  has('skills/verify/references/ACCEPT.md', '## Debt', 'prove by:', 'D<k>', 'closed <YYYY-MM-DD>', '(accept)',
    'docs(verify): close debt', 'only inside `## Debt` is not a change', 'set `Status: verified`', '`Status` does not change');
});

test('0.9.27 I-2/I-3/I-5: plans mark release-proved rows, ## Debt in the template, check finds a broken release ref', () => {
  has('skills/plan/references/PLAN-FORMAT.md', 'proved by R<n>', '## Debt', 'prove by:', 'no checkbox');
  has('skills/plan/SKILL.md', 'proved by R<n>');
  has('skills/check/references/ANALYZE.md', 'Release ref:', 'proved by R<n>');
});

test('0.9.27 I-4: release mode writes the proof into the row, or a debt line when the check fails', () => {
  has('skills/implement/SKILL.md', 'proved by R<n>', '— proved <YYYY-MM-DD>:', '## Debt', 'release R<n> check failed',
    'by R<n> check', 'Never touch `## Tasks` or code in release mode');
});

test('0.9.27 I-7/I-8: qa makes a case per open debt line, qa-check closes it when the case passes', () => {
  for (const f of ['skills/qa/SKILL.md', 'skills/qa-check/SKILL.md']) has(f, '`verified` with an open `## Debt` line', 'Covers: D<k>');
  has('skills/qa/SKILL.md', 'Debt: <n of m open lines covered');
  has('skills/qa-check/SKILL.md', 'by qa-check TC-NNN', 'Debt: closed', '## Debt', 'and the plan file', '(closing only)');
});

// agent feedback (docs/sattva/2026-11-12-agent-feedback-judge/plan.md)
test('feedback judge: read-only sonnet agent that confirms or doubts claims and adds what was left unsaid', () => {
  has('agents/feedback-judge.md', 'confirmed', 'added', 'unconfirmed', 'skill-text', 'agent', 'environment', '§');
  assert.match(front('agents/feedback-judge.md'), /^tools: Read, Grep, Glob$/m);
  assert.match(front('agents/feedback-judge.md'), /^effort: medium$/m);
});

test('feedback skill: modes, judge call, storage, off line, silent when called by another skill', () => {
  has('skills/feedback/SKILL.md', 'summary', 'judge <plan path>', 'auto <plan path>', '--auto', 'session:', 'sattva:feedback-judge', '--kind judge',
    'Level: M', 'feedback is off', 'Sattva feedback judge: error', 'no `Next:` and no menu', 'Sattva feedback judge: not needed');
  assert.doesNotMatch(front('skills/feedback/SKILL.md'), /disable-model-invocation/);
  assert.match(front('skills/feedback/SKILL.md'), /^model: sonnet$/m);
  assert.match(front('skills/feedback/SKILL.md'), /^allowed-tools:.*Bash\(node \*feedback\.mjs\*\)/m);
});

test('feedback wiring: the 8 chain skills carry the Feedback line and the Bash rule, no other skill does', () => {
  const chain = ['start', 'intent', 'plan', 'check', 'implement', 'verify', 'fix', 'review'];
  const line = '**Feedback.** If the context has a `Sattva feedback: on` line';
  for (const s of SKILLS) {
    const t = read(`skills/${s}/SKILL.md`), f = front(`skills/${s}/SKILL.md`);
    if (chain.includes(s)) {
      assert.ok(t.includes(line), `${s}: Feedback line`);
      assert.ok(t.includes(`(skill: \`${s}\`)`), `${s}: own name`);
      assert.match(f, /^allowed-tools:.*Bash\(node \*feedback\.mjs\*\)/m, s);
      assert.ok(t.indexOf('**Next step (mandatory).**') < t.indexOf(line), `${s}: after the Next step paragraph`);
    } else {
      assert.ok(!t.includes('**Feedback.**'), `${s}: no Feedback line`);
      if (!['feedback', 'evolve'].includes(s)) assert.doesNotMatch(f, /feedback\.mjs/, s);
    }
  }
});

test('feedback option: SessionStart hook in exec form, other hooks untouched, userConfig boolean off by default, benchmarks switch it off', () => {
  const h = json('hooks/hooks.json').hooks;
  assert.deepEqual(Object.keys(h).sort(), ['PreToolUse', 'SessionStart', 'Stop', 'UserPromptSubmit']);
  const ss = h.SessionStart[0].hooks[0];
  assert.deepEqual([ss.type, ss.command, ss.args, ss.timeout], ['command', 'node', ['${CLAUDE_PLUGIN_ROOT}/skills/feedback/scripts/feedback.mjs', 'hook'], 5]);
  assert.equal(h.PreToolUse[0].matcher, 'Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell');
  for (const e of ['PreToolUse', 'Stop']) assert.deepEqual(h[e][0].hooks[0].args, ['${CLAUDE_PLUGIN_ROOT}/hooks/gate.mjs'], e);
  assert.deepEqual(h.UserPromptSubmit[0].hooks[0].args, ['${CLAUDE_PLUGIN_ROOT}/hooks/sessions-event.mjs']);
  const fb = json('.claude-plugin/plugin.json').userConfig.feedback;
  assert.equal(fb.type, 'boolean');
  assert.equal(fb.default, false);
  assert.equal(fb.title, 'Agent feedback');
  has('benchmarks/agentic/run.py', '"SATTVA_FEEDBACK": "off"');
  has('test/harness/drive.mjs', "SATTVA_FEEDBACK: 'off'");
});

test('economy option: boolean, off by default; the mod, its band and the i18n rows exist in every language', () => {
  const ec = json('.claude-plugin/plugin.json').userConfig.economy;
  assert.equal(ec.type, 'boolean');
  assert.equal(ec.default, false);
  has('hooks/sattva.ts', "registerEconomyBand(on, options)");
  has('hooks/economy-band.tsx', "key: 'economyModel'");
  for (const w of ['economy · ', 'экономия · ', 'Sparmodus · ', 'économie · ', 'economía · ']) has('hooks/i18n.ts', w);
});

test('feedback judge: a contradicted claim is unconfirmed, the reply language comes from the caller', () => {
  has('agents/feedback-judge.md', 'a claim that the traces', 'contradict is `unconfirmed`, never `confirmed`', '`Language:` line', 'never `unconfirmed`');
  has('skills/feedback/SKILL.md', 'Language: <the language of this conversation>');
});

test('feedback judge: source says where a finding comes from (never "cause uncertain"); the address is never a placeholder', () => {
  has('agents/feedback-judge.md', 'is never used for «the cause is uncertain»', 'a signal the reports are silent about → `added`, always', 'Never a\n   placeholder'.replace('\n   ', ' '), 'leave the finding out');
});

test('feedback judge: findings of one class at several places stay one line, the script stores one item per address', () => {
  has('agents/feedback-judge.md', 'Findings of one class at several', 'all addresses joined by `, `');
  has('skills/feedback/scripts/feedback.mjs', 'one item per address');
});

test('plan Settings: tests — tdd and commits — task|end are in the format and honoured by implement', () => {
  for (const f of ['skills/plan/references/PLAN-FORMAT.md', 'skills/fix/SKILL.md']) {
    assert.match(read(f), /Settings: tests — <yes\|tdd\|no>.*· commits — <task\|end>/, f);
  }
  const impl = read('skills/implement/SKILL.md');
  assert.match(impl, /`tests — tdd`: as `yes`, but test first/);
  assert.match(impl, /`commits — end`: no commit/);
});

test('rush early check: the verifier judges only the tasks named in early:, no verdict', () => {
  has('agents/verifier.md', '## Early check (rush)', '`early: <ids>`', 'only the tasks named in');
  const v = read('agents/verifier.md');
  assert.ok(v.indexOf('## Early check (rush)') < v.indexOf('## Output (exactly this shape)'), 'early section before Output');
});

test('rush driver: RUSH.md carries every rule of the Design, implement enters it only on Pace: rush', () => {
  const R = 'skills/implement/references/RUSH.md';
  has(R, 'Sattva rush stage:', 'RUSH: done', 'RUSH: question', 'RUSH: stop', 'model: "opus"', 'effort: "high"', '$ARGUMENTS',
    'the active plan in this file means', 'Fix directly here', 'menu:', 'start with the fix stage', 'tool denied', 'early:',
    'never writes verify.md', 'ceiling:', 'rules menu: on this FAIL', 'nothing to judge', 'Rush остановлен на', 'nothing changed',
    'build or test failed twice', 'Next: nothing now — waiting for', 'no conclusions', 'rush недоступен', '/fast', 'rush.mjs summary',
    'subagent_tokens', '/sattva-status', 'Accept', 'Approve', '/sattva:review');
  assert.doesNotMatch(read(R), /max-budget|mode:|trend menu/);
  assert.match(read(R).split('\n')[0], /^<!-- original Sattva file \(MIT\) -->$/);
  assert.match(front('skills/implement/SKILL.md'), /allowed-tools:.*\bAgent\b/);
  has('skills/implement/SKILL.md', 'Sattva rush stage:', 'never `verified`', 'references/RUSH.md');
});

test('rush entry points: start routes --rush, intent and plan write Pace: rush, plan runs the chain on Approve', () => {
  assert.match(front('skills/start/SKILL.md'), /--rush/);
  has('skills/start/SKILL.md', 'M → `/sattva:plan <task> --rush`', 'L → `/sattva:intent --rush <idea>`', 'rush не нужен на S', 'The level question stays one');
  assert.match(front('skills/intent/SKILL.md'), /--rush/);
  has('skills/intent/SKILL.md', '`Pace: rush` right after `Goal check:`', '<Pace: rush — only with --rush>', 'the whole frontier',
    'mandatory edge-case pass', 'eleven areas', 'in the same batch', 'only for questions whose answer depends on ones already asked',
    'The `Goal check` confirmation is the only separate question before accept');
  assert.match(front('skills/plan/SKILL.md'), /allowed-tools:.*\bAgent\b/);
  assert.match(front('skills/plan/SKILL.md'), /rush\.mjs/);
  has('skills/plan/SKILL.md', 'the line `Pace: rush` in the plan header right after `Done means:`', 'all questions of this stage go in one round',
    'read `${CLAUDE_SKILL_DIR}/../implement/references/RUSH.md` and run the chain now, in this turn', 'unless `Pace: rush`', 'level token and `--rush` are removed');
  has('skills/plan/references/PLAN-FORMAT.md', 'Pace: rush', 'plus `Pace: rush` when the plan runs in rush mode');
});

test('rush docs: README and the skills reference describe --rush', () => {
  has('README.ru.md', '--rush', '## Режим rush', 'Pace: rush');
  has('README.md', '--rush', '## Rush mode');
  has('docs/skills.md', '--rush');
  has('docs/skills.ru.md', '--rush');
});

test('Why line: intent and plan templates carry it, and readPlan reads the header the same with it', async () => {
  has('skills/intent/SKILL.md', 'Why: <one plain sentence: why this is needed, up to 160 characters, no paths and no abbreviations>',
    '`Why:` is written from the user\'s words, not from decisions');
  has('skills/plan/references/PLAN-FORMAT.md', 'Why: <one plain sentence, up to 160 characters: copied from the intent\'s `Why:` line',
    'plus `Pace: rush` when the plan runs in rush mode, and the `Why:` line after them');
  has('skills/plan/SKILL.md', 'then `Why:` — one plain sentence, on L copied from the intent');
  const { readPlan } = await import('../skills/sessions/scripts/triage.mjs');
  const plan = (why) => `# Plan: x\n\nLevel: L · Mode: feature · Status: implementing\nDone means: it works\n${why}\n## Tasks\n- [x] 1. a\n- [ ] 2. b\n`;
  const a = readPlan(plan(''));
  const b = readPlan(plan('Why: so that the user sees what is going on'));
  assert.deepEqual(b, a);
  assert.equal(b.status, 'implementing');
  assert.equal(b.open, 1);
  assert.equal(b.total, 2);
});
