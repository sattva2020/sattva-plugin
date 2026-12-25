// Economy mode, pure logic (hooks/economy.ts): the table against the skills' own frontmatter, the level rules,
// the off switch and the subagent models. Node 24 strips the TypeScript types; CI runs Node 24 for this reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { STAGE_MODEL, AGENT_MODEL, stageOfPrompt, stageOfSkill, stageOfRead, nextLevel, decideModel, pickerShown, isOrchestratorCall, isAgentStart, isOrchSignal, agentModel } from '../hooks/economy.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const frontModel = (file) => /^model:\s*(\S+)/m.exec(readFileSync(file, 'utf8').split('\n---')[0])?.[1];

test('the table matches every skill with a model: line, except the verify-driven fix', () => {
  for (const name of readdirSync(join(root, 'skills'))) {
    const f = join(root, 'skills', name, 'SKILL.md');
    if (!existsSync(f)) continue;
    const m = frontModel(f);
    if (!m) continue;
    assert.equal(STAGE_MODEL[name], m, `skills/${name}: table ${STAGE_MODEL[name]} vs frontmatter ${m}`);
  }
  assert.equal(STAGE_MODEL['fix-verify'], 'sonnet'); // the one row with no frontmatter of its own
  for (const v of Object.values(STAGE_MODEL)) assert.ok(['opus', 'sonnet'].includes(v)); // haiku never runs the main session
});

test('named subagents match their agent files, values stay inside opus/sonnet/haiku', () => {
  for (const f of readdirSync(join(root, 'agents'))) {
    const name = `sattva:${f.replace(/\.md$/, '')}`;
    assert.equal(AGENT_MODEL[name], frontModel(join(root, 'agents', f)), name);
  }
  for (const v of Object.values(AGENT_MODEL)) assert.ok(['opus', 'sonnet', 'haiku'].includes(v));
  assert.equal(AGENT_MODEL.Explore, 'haiku');
});

test('stage from a typed prompt: qa-check stays whole, fix splits by its argument', () => {
  assert.equal(stageOfPrompt('/sattva:qa-check'), 'qa-check');
  assert.equal(STAGE_MODEL[stageOfPrompt('/sattva:qa-check')], 'sonnet');
  assert.equal(stageOfPrompt('/sattva:fix verify docs/sattva/x/plan.md'), 'fix-verify');
  assert.equal(stageOfPrompt('/sattva:fix the login bug'), 'fix');
  assert.equal(stageOfPrompt('hello'), undefined);
  assert.equal(stageOfPrompt('/other:plan'), undefined);
  assert.equal(stageOfPrompt('/sattva:nonsense'), undefined);
});

test('stage from the Skill tool: only sattva: skills count; fix after verify is fix-verify', () => {
  assert.equal(stageOfSkill('sattva:plan', ''), 'plan');
  assert.equal(stageOfSkill('other:plan', ''), undefined);
  assert.equal(stageOfSkill('plan', ''), undefined);
  assert.equal(stageOfSkill('sattva:fix', 'verify x', undefined), 'fix-verify');
  assert.equal(stageOfSkill('sattva:fix', 'a bug', 'verify'), 'fix-verify');
  assert.equal(stageOfSkill('sattva:fix', 'a bug', 'plan'), 'fix');
});

test('stage from a Read of SKILL.md: normalised, inside the plugin root only', () => {
  const root = 'C:/p/sattva';
  assert.equal(stageOfRead('C:/p/sattva/skills/start/../plan/SKILL.md', root), 'plan');
  assert.equal(stageOfRead('C:\\p\\sattva\\skills\\start\\..\\plan\\SKILL.md', root), 'plan');
  assert.equal(stageOfRead('C:/p/sattva/skills/verify/../fix/SKILL.md', root, 'verify'), 'fix-verify');
  assert.equal(stageOfRead('C:/elsewhere/skills/plan/SKILL.md', root), undefined);
  assert.equal(stageOfRead('C:/p/sattva/skills/plan/references/X.md', root), undefined);
});

const run = (stages) => {
  let l;
  return stages.map((s) => (l = nextLevel(l, s)));
};

test('defect 21.12: plan → implement in one session runs implement on sonnet', () => {
  assert.deepEqual(run(['plan', 'implement']), ['opus', 'sonnet']);
  assert.deepEqual(run(['plan', 'fix-verify']), ['opus', 'sonnet']);
  assert.deepEqual(run(['plan', 'verify']), ['opus', 'opus']); // only implement and fix-verify go down (I-11)
  assert.deepEqual(run(['plan', 'docs']), ['opus', 'opus']);
});

test('level: the first stage sets it; a top-level opus stage raises, implement brings it back', () => {
  assert.deepEqual(run(['implement', 'plan', 'implement']), ['sonnet', 'opus', 'sonnet']);
  assert.deepEqual(run(['plan', 'implement', 'verify']), ['opus', 'sonnet', 'sonnet']);
  assert.deepEqual(run(['start', 'plan']), [undefined, 'opus']); // start has no model of its own
  assert.equal(nextLevel('opus', 'start'), 'opus');
});

test('a repeated verify FAIL never raises the level (I-12), nested skill calls never change it (F1, I-3 of 2026-12-21)', () => {
  let l;
  for (const s of ['implement', 'verify', 'fix-verify', 'verify', 'fix-verify']) l = nextLevel(l, s);
  assert.equal(l, 'sonnet');
  assert.equal(nextLevel('sonnet', 'security', true), 'sonnet'); // verify calls /sattva:security
  assert.equal(nextLevel('opus', 'implement', true), 'opus'); // a nested implement does not lower it
  assert.equal(nextLevel('opus', 'fix-verify', true), 'opus');
  assert.equal(nextLevel(undefined, 'security', true), 'opus'); // an empty level still takes the first stage
});

test('decideModel: off switch, picker pin and plain chats leave the session alone', () => {
  const on = { economy: true, level: 'opus' };
  assert.equal(decideModel(on), 'opus');
  for (const stage of [undefined, ...Object.keys(STAGE_MODEL)]) {
    assert.equal(decideModel({ economy: false, level: stage && STAGE_MODEL[stage] }), undefined, 'option off');
  }
  assert.equal(decideModel({ ...on, off: true }), undefined);
  assert.equal(decideModel({ ...on, pinned: true }), undefined);
  assert.equal(decideModel({ economy: true }), undefined); // no stage yet: a plain chat
  assert.equal(pickerShown('sonnet', 'claude-opus-5-5'), 'opus'); // the band names the picker when the step differs (F1)
  assert.equal(pickerShown('opus', 'claude-sonnet-5-5[1m]'), 'sonnet');
  assert.equal(pickerShown('sonnet', 'claude-sonnet-5-5'), '');
  assert.equal(pickerShown('sonnet', 'default'), ''); // an unknown picker string gives no pair
  assert.equal(pickerShown('sonnet', ''), '');
  assert.equal(pickerShown(undefined, 'claude-opus-5-5'), '');
});

test('orchestrator and agent driver stay on sonnet, with or without the option (defect 21.12)', () => {
  assert.equal(decideModel({ economy: true, orchestrator: true }), 'sonnet');
  assert.equal(decideModel({ economy: true, orchestrator: true, level: 'opus' }), 'sonnet');
  assert.equal(decideModel({ economy: false, orchestrator: true }), 'sonnet');
  assert.equal(decideModel({ economy: false, driver: true, level: 'opus' }), 'sonnet');
  assert.equal(decideModel({ economy: false, orchestrator: true, pinned: true }), undefined); // the picker wins (F5)
  assert.equal(isAgentStart('/sattva:start --agent docs/x/intent.md'), true);
  assert.equal(isAgentStart('/sattva:start fix it'), false);
  assert.equal(isOrchSignal('<side-sessions-event>…'), true);
  assert.equal(isOrchSignal('hello'), false);
  assert.equal(isOrchestratorCall('mcp__ccd_session__start_session', { prompt: '/sattva:implement plan.md' }), true);
  assert.equal(isOrchestratorCall('mcp__ccd_session__start_session', { prompt: 'fix my printer' }), false); // I-10
  assert.equal(isOrchestratorCall('Bash', { prompt: '/sattva:plan' }), false);
});

test('subagent model: named agents, rush stages by the table, others untouched', () => {
  assert.equal(agentModel('sattva:analyzer', 'x'), 'opus');
  assert.equal(agentModel('Explore', 'x'), 'haiku');
  assert.equal(agentModel('general-purpose', 'Sattva rush stage: implement · docs/sattva/x/plan.md\nRead ...'), 'sonnet');
  assert.equal(agentModel('general-purpose', 'Sattva rush stage: plan · docs/sattva/x/plan.md'), 'opus');
  assert.equal(agentModel('general-purpose', 'Sattva rush stage: fix · docs/sattva/x/plan.md'), 'sonnet'); // a rush fix means verify
  assert.equal(agentModel('general-purpose', 'search the repo'), undefined);
  assert.equal(agentModel('Plan', 'x'), undefined);
});

test('economy.ts is pure: no imports, no files (I-15)', () => {
  const src = readFileSync(join(root, 'hooks', 'economy.ts'), 'utf8');
  assert.doesNotMatch(src, /^\s*import\s(?!type)/m);
  assert.doesNotMatch(src, /node:fs|writeFile|appendFile/);
});
