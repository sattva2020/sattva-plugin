// Defect 2026-12-23: a subagent's report quoted `<side-sessions-event>` mid-text, and a session with no children was told
// to run sattva:sessions (the mod would also have marked it an orchestrator for good). The event is a prompt that starts
// with the tag, after the system reminders the app puts in front of it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isOrchSignal } from '../hooks/economy.ts';

const HOOK = join(dirname(fileURLToPath(import.meta.url)), '..', 'hooks', 'sessions-event.mjs');

const TAG = '<side-sessions-event>a child session ended a turn</side-sessions-event>';
const NOTE = '<system-reminder>\nThe session "x" finished a turn.\n</system-reminder>';
const EVENTS = [TAG, `\n\n${TAG}`, `${NOTE}\n\n${TAG}`, `${NOTE}\n${NOTE}\n\n${TAG}`];
const QUOTES = [
  `Another Claude session sent a message:\n<agent-message from="a1">\n  the hook matches ${TAG}\n</agent-message>`,
  `This session is being continued from a previous conversation.\n\n${NOTE}\n\n- the prompt held ${TAG}`,
  `${NOTE}\n\nwhy did this fire: ${TAG}`,
  `${NOTE}\n\nwhy did this fire? I got:\n${NOTE}\n\n${TAG}`, // a pasted whole event behind the prompt's own reminder
];

test('a side-sessions event is told from a quote of its tag: mod and hook alike', () => {
  const { SATTVA_SESSIONS: _, ...env } = process.env;
  const asked = (prompt) => spawnSync('node', [HOOK], { input: JSON.stringify({ prompt }), encoding: 'utf8', env }).stdout !== '';
  const seen = (prompts) => prompts.map((p) => [isOrchSignal(p), asked(p)]);
  assert.deepEqual(seen(EVENTS), EVENTS.map(() => [true, true]));
  assert.deepEqual(seen(QUOTES), QUOTES.map(() => [false, false]));
});
