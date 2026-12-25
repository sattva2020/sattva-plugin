// A rush stage is a fresh subagent on every run: what the human already answered has to reach the next run through the
// plan, and one stop asks everything that can be asked at once. Text contract of RUSH.md and the plan skill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const flat = (p) => readFileSync(join(ROOT, p), 'utf8').replace(/\s+/g, ' ');
const RUSH = flat('skills/implement/references/RUSH.md');
const part = (from, to) => { const s = RUSH.split(` ## ${from} `)[1]; assert.ok(s, from); return s.split(` ## ${to} `)[0]; };
const STAGE = part('Stage rules', 'Early check');
const has = (s, ...needles) => { for (const n of needles) assert.ok(s.includes(n), `missing: ${n}`); };

test('every stage: all independent questions in one RUSH: question, numbered', () => {
  has(STAGE, 'all open questions that do not depend on each other go in one `RUSH: question` line',
    '`RUSH: question — 1) <question> — <option 1> / <option 2>; 2) <question> — …`');
});

test('every stage: an answer is written into the plan first, and an answered question is not asked again', () => {
  has(STAGE, '`Answer:` line in your prompt', 'before any other work', '- <YYYY-MM-DD> answer — <question> → «<answer>»',
    'never asked again', 'the newest line wins');
  // decisions about the moment are not remembered
  assert.match(STAGE, /plan owner `taken` and `check после 2 кругов`[^.]*asked each time/);
});

test('plan stage: the draft plan.md exists before the first question, and the full plan keeps the answers', () => {
  has(STAGE, 'save a draft `plan.md` next to the intent before that `RUSH: question`', '`Status: draft`', 'A draft without `## Tasks`',
    'keep its `answer —` lines');
  const clar = flat('skills/plan/SKILL.md').split('### Clarifications')[1].split('### Requirements Reconciliation Gate')[0];
  has(clar, 'all independent questions in one line', 'a question that has an `answer —` line in the draft is not asked again');
  has(flat('skills/plan/references/PLAN-FORMAT.md'), 'the plan stage of agent mode keeps its `answer —` lines here');
});

test('driver: passes every answer of the line, with a parent and without one', () => {
  const driver = part('Driver', 'Stage prompt');
  has(driver, 'ask the human every question of the line', 'one `Answer: <question> → <the pick>` line per answer');
  const agent = part('Agent', 'Driver');
  has(agent, 'all questions of the line in one message', 'A question left without an answer is asked again by the stage');
});
