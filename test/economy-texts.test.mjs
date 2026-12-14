// Economy mode, the texts and the child-session rule (verify 2026-12-12, Task 5 and I-3, I-5, I-16): what the
// orchestrator and /sattva:start read must say the same thing the mod does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { childModel } from '../hooks/economy.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const economy = (text) => text.slice(text.indexOf('economy'));

test('skills/start and skills/sessions: economy, Sonnet children, an Opus subagent for conflicts and release', () => {
  for (const file of ['skills/start/SKILL.md', 'skills/sessions/SKILL.md']) {
    const t = economy(read(file));
    assert.match(t, /model: "?sonnet"?/, `${file}: Sonnet for implement and fix-verify children`);
    assert.match(t, /subagent_type: "general-purpose"`?, `?model: "opus"/, `${file}: the Opus subagent`);
    assert.match(t, /conflict/i, `${file}: merge conflicts`);
    assert.match(t, /release/i, `${file}: the release decision`);
    assert.doesNotMatch(t, /Never set a model here/, `${file}: the old rule is gone`);
  }
  assert.match(read('skills/start/SKILL.md'), /\/sattva-economy off/);
  assert.match(economy(read('skills/start/SKILL.md')), /[Rr]e-runs of verify/, 'the I-16 line');
  assert.match(read('CHANGELOG.md'), /[Rr]e-runs of verify are unchanged/, 'the I-16 line');
});

test('childModel: sonnet for implement and fix-verify children only; forks, set models and other prompts untouched', () => {
  const t = 'mcp__ccd_session__start_session';
  assert.equal(childModel(t, { prompt: '/sattva:implement p' }), 'sonnet');
  assert.equal(childModel(t, { prompt: '/sattva:fix verify p' }), 'sonnet');
  assert.equal(childModel(t, { prompt: '/sattva:fix the bug' }), undefined);
  assert.equal(childModel(t, { prompt: '/sattva:plan p' }), undefined);
  assert.equal(childModel(t, { prompt: '/sattva:implement p', context: 'fork' }), undefined);
  assert.equal(childModel(t, { prompt: '/sattva:implement p', model: 'haiku' }), undefined);
  assert.equal(childModel(t, { prompt: 'tidy the docs' }), undefined);
  assert.equal(childModel('Bash', { prompt: '/sattva:implement p' }), undefined);
});
