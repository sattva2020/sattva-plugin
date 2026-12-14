// Class: a subagent launched by a skill text without a model (it silently takes the session's model).
// Limit: only the launch forms in LAUNCH are seen; a launch in other words ("ask a helper to check") is not, nor is a
// table row without `subagent_type`, `Task(` or `Agent(`, nor a heading.
// So write every new launch with `subagent_type` and the model right after it (sattva:* agents: `model:` in the agent file).
// A false alarm → reword the text. A new phrase in NOT_A_CALL may describe only a missing or failed tool, and comes with
// a control line (no violation) and a broken copy (the phrase plus a launch without a model).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8').replace(/\r/g, '');
const flat = (s) => s.replace(/\s+/g, ' ');

const LAUNCH = /subagent_type|\b(?:Task|Agent)\(|\bgeneral-purpose\b|\bExplore\b["`]* (?:sub)?agents?\b|\b(?:Task|Agent)\b`? (?:tool|with)\b|\b(?:[Ll]aunch|[Ss]pawn|[Dd]ispatch an?)\b[^.]{0,60}?\b(?:sub)?agents?\b/;
const NOT_A_CALL = /\bno\s+`?(?:Task|Agent)`?\s+tool\b|\b(?:Task|Agent)`?\s+tool\s+(?:is\s+unavailable|returned\s+an\s+error)\b/g;
const TYPED = /subagent_type:?\s*["'`]*([A-Za-z][\w:-]*)|\b(general-purpose)\b|\b(Explore)\b["`]* (?:sub)?agents?\b/g;
const NEXT_MODEL = /^["'`*]*(?: (?:sub)?agents?\b)?[ "'`*,(]*(?:model:? ?["'`]*|on )(haiku|sonnet|opus)\b/i; // right after the type
const MODEL = /\bmodel:?\s*["'`]*(haiku|sonnet|opus)\b|\bon (haiku|sonnet|opus)\b/gi;
const SENTENCE = /\b(?:[Ll]aunch|[Ss]pawn|[Dd]ispatch|[Uu]se|[Rr]un|[Cc]all)\b(?:[^.]|\.(?!["'`*)\]]*(?:\s|$)))*/g; // from a launch verb to the sentence end
const AGENT = /\b(?:sub)?agents?\b/g;
const EXCEPTION = 'skills/evolve/references/CASE-CHECK.md';

const files = Object.fromEntries(
  readdirSync(join(root, 'skills'), { recursive: true })
    .map((f) => `skills/${f.replace(/\\/g, '/')}`)
    .filter((f) => f.endsWith('.md'))
    .map((f) => [f, read(f)]),
);
const agents = Object.fromEntries(readdirSync(join(root, 'agents')).filter((f) => f.endsWith('.md')).map((f) => [`sattva:${f.slice(0, -3)}`, read(`agents/${f}`)]));

// Blocks: a list item, a paragraph, a table row with a call, one Task(/Agent( call of a code block.
// `code` is the code block that follows a paragraph or an item: it can carry that block's model.
function units(text) {
  const lines = text.replace(/\r/g, '').split('\n');
  let start = 0;
  if (lines[0] === '---') start = lines.indexOf('---', 1) + 1;
  const out = [];
  let cur = null; // the open paragraph or item
  let prev = null; // the paragraph or item a code block belongs to
  let fence = null;
  const open = (line, text) => { cur = prev = { line, text, code: '' }; out.push(cur); };
  const closeFence = () => {
    const code = fence.lines.join('\n');
    if (prev) prev.code = code;
    prev = null;
    let line = fence.line + 1;
    for (const part of code.split(/(?=\b(?:Task|Agent)\()/)) {
      out.push({ line, text: part, code: '' });
      line += part.split('\n').length - 1;
    }
    fence = null;
  };
  for (let i = start; i < lines.length; i++) {
    const l = lines[i];
    const mark = l.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (mark && mark[1].startsWith(fence.mark) && !mark[2].trim()) closeFence();
      else fence.lines.push(l);
    } else if (mark) {
      fence = { mark: mark[1], line: i + 1, lines: [] };
      cur = null;
    } else if (!l.trim()) cur = null;
    else if (/^#{1,6}\s/.test(l)) cur = prev = null;
    else if (/^\s*\|/.test(l)) {
      cur = prev = null;
      if (/subagent_type|\b(?:Task|Agent)\(/.test(l)) out.push({ line: i + 1, text: l, code: '' });
    } else if (!cur || /^\s*(?:[-*+]|\d+[.)])\s/.test(l)) open(i + 1, l);
    else cur.text += `\n${l}`;
  }
  if (fence) closeFence();
  return out;
}

// Every launch of a text: `typed` — each named type with the model right after it, `untyped` — is there a LAUNCH form
// that neither holds a type nor stands right before one. Nothing else in the block can cover a launch.
function launches(text) {
  const typed = [...text.matchAll(TYPED)].map((m) => {
    const end = m.index + m[0].length;
    return { type: m[1] ?? m[2] ?? m[3], explicit: m[1] !== undefined, start: m.index, end, model: text.slice(end).match(NEXT_MODEL)?.[1].toLowerCase() };
  });
  const form = new RegExp(LAUNCH, 'g');
  let untyped = false;
  for (let m; (m = form.exec(text)); form.lastIndex = m.index + 1) { // + 1: one form can hold another
    const end = m.index + m[0].length;
    const inside = typed.findLast((t) => t.start < end && t.end > m.index);
    const next = typed.find((t) => t.start >= end);
    if (inside ? !/^["'`*]* ?(?:(?:sub)?agents?)?$/.test(text.slice(inside.end, end)) : !next || !/^[ "'`*,:(]*(?:with [ "'`*]*)?$/.test(text.slice(end, next.start))) untyped = true;
  }
  // every agent word of a launch sentence, not only the first one LAUNCH reaches: each must belong to a type
  for (const s of text.matchAll(SENTENCE)) {
    for (const a of s[0].matchAll(AGENT)) {
      const start = s.index + a.index;
      const end = start + a[0].length;
      const typedHere = typed.some((t) => (t.start < end && t.end > start) || (t.end <= start && /^["'`*]* ?$/.test(text.slice(t.end, start))));
      const next = typed.find((t) => t.start >= end);
      if (!typedHere && !(next && /^[ "'`*,:(]*(?:(?:with|`?(?:Agent|Task)`? tool,?) [ "'`*]*)?$/.test(text.slice(end, next.start)))) untyped = true;
    }
  }
  return { typed, untyped };
}

function check(texts, agentFiles = agents) {
  const bad = [];
  const used = [];
  for (const [path, body] of Object.entries(texts)) {
    for (const u of units(body)) {
      const own = flat(u.text).replace(NOT_A_CALL, ' ');
      if (!LAUNCH.test(own)) continue;
      const at = `${path}:${u.line}`;
      const { typed, untyped } = launches(own);
      if (untyped) bad.push(`${at} ?: a launch without an agent type`);
      for (const { type } of typed) {
        if (!type.startsWith('sattva:')) continue;
        const head = agentFiles[type]?.match(/^---\n([\s\S]*?)\n---/)?.[1];
        if (head === undefined) bad.push(`${at} ${type}: no agent file`);
        else if (!/^model:[ \t]*\S/m.test(head)) bad.push(`${at} ${type}: no model: in the agent file`);
      }
      const other = typed.filter((t) => !t.type.startsWith('sattva:'));
      const types = [...new Set(other.map((t) => t.type))];
      if (types.length > 1) bad.push(`${at} ${types.join(' + ')}: two agent types in one block`);
      // the calls of the code block carry the model only of the launch that introduces it: the last one, in the
      // sentence that ends with ':'
      const last = typed.at(-1);
      if (last && !last.model && own.trimEnd().endsWith(':') && !/[.!?]\s/.test(own.slice(last.end))) last.model = launches(flat(u.code)).typed.find((c) => c.explicit && c.type === last.type)?.model;
      for (const { type, model } of other) {
        if (!model && path === EXCEPTION && type === 'general-purpose') used.push(at);
        else if (!model) bad.push(`${at} ${type}: no model`);
      }
      const models = [...flat(`${u.text}\n${u.code}`).matchAll(MODEL)].map((m) => (m[1] ?? m[2]).toLowerCase());
      if (types.includes('Explore') && models.some((m) => m !== 'haiku')) bad.push(`${at} Explore: ${models.join(', ')} instead of haiku`);
    }
  }
  return { bad, used };
}

test('every launch: each subagent launch in the skills has a model', () => {
  assert.ok(Object.keys(files).length > 0);
  assert.deepEqual(check(files).bad, []);
});

test('one exception: only the case check of evolve runs without a fixed model', () => {
  const { used } = check(files);
  assert.equal(used.length, 1, used.join('\n'));
  assert.ok(used[0].startsWith(`${EXCEPTION}:`), used[0]);
  assert.ok(flat(files[EXCEPTION]).includes('the value of `model:` in the frontmatter of the checked skill'));
});

test('broken copies: a launch that loses its model or a new launch without one is found', () => {
  const found = (path, body, what) => {
    const { bad } = check({ [path]: body });
    assert.ok(bad.length && bad.every((b) => b.startsWith(`${path}:`)), `${path}: not found — ${what} (${bad.join('; ')})`);
  };
  const broken = (path, from, to) => {
    assert.ok(files[path]?.includes(from), `${path}: nothing to break — ${from}`);
    found(path, files[path].replace(from, () => to), `${from} → ${to}`);
  };
  broken('skills/fix/SKILL.md', ', `model: haiku`', '');
  broken('skills/qa/references/CHANGE-SUMMARY.md', ', `model: "haiku"`', '');
  broken('skills/qa/references/CHANGE-SUMMARY.md', '`model: "haiku"`', '`model: "opus"`');
  broken('skills/plan/SKILL.md', 'Task(subagent_type: Explore, model: haiku,', 'Task(subagent_type: Explore,');
  broken('skills/verify/references/SWEEP.md', ', `model: "opus"`', '');
  broken('skills/implement/references/RUSH.md', ', `model: "opus"`', '');
  broken('skills/grill/SKILL.md', 'model haiku, ', '');

  const docs = 'skills/docs/SKILL.md';
  const plus = (line) => `${files[docs]}\n\n${line}\n`;
  for (const line of [
    'subagent_type: "general-purpose"',
    'Call the Agent tool and wait.',
    'Launch a fresh agent for the audit.',
    'Spawn two subagents in parallel.',
    'Dispatch a fresh agent for it.',
    'Use an Explore subagent.',
    'subagent_type: "sattva:nope"',
    'Use the `Task` tool to inspect the callers.',
    'Call `Agent` with this prompt.',
    'Launch a fresh agent for the audit. If the Agent tool is unavailable, do it yourself.',
    '| Review | Agent, subagent_type: "general-purpose" |',
    'First `subagent_type: "general-purpose"`, `model: "opus"`, then `subagent_type: "general-purpose"`.',
    '```\nAgent(subagent_type: Plan, prompt: "x")\n```',
    // another launch, its model or other text in the block does not cover a launch
    'Launch `subagent_type: "sattva:verifier"`. Then launch a fresh agent for the audit.',
    'Launch `subagent_type: "sattva:verifier"`, then a fresh agent for the audit.',
    'Launch a fresh agent for the audit, then `subagent_type: "Explore"`, `model: haiku`.',
    'Launch an Explore agent on haiku. Then launch a fresh agent for the audit.',
    'Use `subagent_type: "Explore"`, `model: haiku`. Then call the Agent tool again for the audit.',
    'Launch the Agent tool and then an Explore agent on haiku.',
    '`subagent_type: "sattva:verifier"`, `model: "opus"`, then `subagent_type: "general-purpose"`.',
    '`subagent_type: "general-purpose"`; you stay on Opus and judge its answer.',
    'Call `subagent_type: "general-purpose"` with no model; it must not run on opus.',
    'Dispatch an Explore agent on haiku, then use another Explore agent.',
    'Launch a general-purpose agent, `model: "opus"`. Then launch a second general-purpose agent.',
    'Use `subagent_type: "general-purpose"`:\n\n```\nTask(subagent_type: Explore, model: haiku, prompt: "x")\n```',
    'Launch a general-purpose agent for the review:\n\n```text\nThe reviewed skill has model: opus.\n```',
    'Use an Explore agent for A. Then launch an Explore agent on haiku:\n\n```\nTask(subagent_type: Explore, model: haiku, prompt: "x")\n```',
    'Use an Explore agent for A. Launch an Explore agent for B:\n\n```\nTask(subagent_type: Explore, model: haiku, prompt: "x")\n```',
    'Use an Explore agent.\n\n```\nTask(subagent_type: Explore, model: haiku, prompt: "x")\n```',
    // a second agent word of the same launch sentence, past the first one or far from the verb
    'Launch an Explore agent on haiku, then a fresh agent for the audit.',
    'Launch a general-purpose agent, `model: "opus"`, and a fresh agent for the audit.',
    'Launch `subagent_type: "general-purpose"`, `model: "opus"`, and a fresh agent for the audit.',
    'Launch `subagent_type: "sattva:verifier"` and, in parallel, a fresh agent for the audit.',
    'Use an Explore agent on haiku for A, then a fresh agent for the audit.',
    'Run a general-purpose agent, `model: "opus"`, and a second agent.',
    'Call `subagent_type: "sattva:verifier"` and a fresh agent.',
    // the code block's model goes only to a launch of the sentence that introduces the block
    'Use an Explore agent for A. Then run these calls:\n\n```\nTask(subagent_type: Explore, model: haiku, prompt: "x")\n```',
  ]) found(docs, plus(line), line);
  // the same inside the real blocks that already hold a typed launch
  for (const [path, end] of [
    ['skills/check/SKILL.md', '`rule-violation`), dependency lines `D1…`, and the `I-n status:` lines.'],
    ['skills/qa/references/CHANGE-SUMMARY.md', 'risks and side effects are your conclusions.'],
  ]) broken(path, end, `${end} Then launch a fresh agent for the audit.`);
  for (const line of [
    'Launch an Explore agent:\n\n```\nTask(subagent_type: Explore, model: haiku, prompt: "x")\n```',
    'Launch two general-purpose agents, `model: "opus"`.',
    '- `subagent_type: "general-purpose"`, `model: "sonnet"` — ok',
    'If the `Agent` tool is unavailable, read the files directly.',
    'You have no `Agent` tool (`no Agent tool`).',
    'The `Agent` tool returned an error.',
    '| Review | subagent_type: "general-purpose", model: "opus" |',
    'Otherwise: call the agent (Agent tool, `subagent_type: "sattva:verifier"`).',
    '**Use the Agent tool with `subagent_type: "Explore"`, `model: "haiku"`.** The agents report facts only.',
    'Return the blocks; start no agents, write no files.',
  ]) assert.deepEqual(check({ [docs]: plus(line) }).bad, [], line);

  const sattva = { [docs]: plus('`subagent_type: "sattva:verifier"`') };
  assert.deepEqual(check(sattva).bad, []);
  assert.match(check(sattva, { 'sattva:verifier': '---\nname: verifier\n---\nmodel: opus\n' }).bad.join(), /no model: in the agent file/);
});

test('Explore facts only: fix and qa leave the conclusions to the main model', () => {
  const you = 'You, not the agents, draw the conclusions';
  for (const [path, late, gone] of [
    ['skills/fix/SKILL.md', 'what else might break'],
    ['skills/qa/references/CHANGE-SUMMARY.md', 'what side effects are possible', 'adjacent functionality might be affected'],
  ]) {
    const s = flat(files[path]);
    assert.ok(s.includes('facts only'), path);
    const [before, after, ...rest] = s.split(you);
    assert.ok(after !== undefined && !rest.length, `${path}: "${you}" must be there once`);
    assert.ok(after.includes(late), `${path}: "${late}" must follow "${you}"`);
    assert.ok(!before.includes(late), `${path}: "${late}" before "${you}"`);
    if (gone) assert.ok(!s.includes(gone), `${path}: ${gone}`);
  }
});

const EN = "A skill's `model` applies only when a person runs the skill with `/name`, and only for that turn. When Claude runs the skill itself, the session keeps its model. Set a subagent's model in the call or in its agent file.";
const RU = 'Поле `model` скилла действует, только когда человек запускает скилл через `/имя`, и только на этот ход. Если скилл запускает сама Claude, сессия остаётся на своей модели. Модель субагента задаётся в вызове или в файле агента.';

// The private README.md is Russian, the public one is English.
const readmeHasRule = (text) => flat(text).includes(/^## Уровни$/m.test(text) ? RU : EN);

test('model field: the five texts say when `model` of a skill applies', () => {
  for (const [path, rule] of [
    ['skills/start/SKILL.md', EN],
    ['docs/skills.md', EN],
    ['README.ru.md', RU],
    ['docs/skills.ru.md', RU],
  ]) assert.ok(flat(read(path)).includes(rule), path);
  assert.ok(readmeHasRule(read('README.md')), 'README.md');
  assert.ok(!readmeHasRule(`## Уровни\n\n${EN}\n`), 'a Russian README without RU');
  assert.ok(!readmeHasRule(`## Levels\n\n${RU}\n`), 'an English README without EN');
});

test('changelog: both changes are in one section (Unreleased, or the version a release moved them to)', () => {
  const sections = read('CHANGELOG.md').split(/^(?=## \[)/m).slice(1).map(flat);
  assert.ok(sections.some((s) => [
    "- **The model docs say when a skill's `model` applies.** Only when a person runs the skill with `/name`, and only for that turn; when Claude runs the skill, the session keeps its model (README, `docs/skills*.md`, `/sattva:start`).",
    '- **`/sattva:fix` and `/sattva:qa`: Explore runs on Haiku and collects facts only.** The main model draws the conclusions. A test checks the model of every subagent launch in the skills; the only exception is the case check of `/sattva:evolve`.',
  ].every((line) => s.includes(line))));
});
