// Sattva: the orchestrator's handoff, the pure part — when the role should move to a new session, which line a prompt
// gets, and what the answer said about it (intent 2026-12-21 orchestrator-spend I-4, I-14, I-15). The record lives in the
// mod's store under `orch:<session id>`; the steps are § 8 of skills/sessions/references/ORCHESTRATOR.md.
// Erasable TypeScript only: `node --test` strips the types.
import { kTokens, levelFor, thresholdsFor } from './handoff.ts'

export const DAY_MS = 86400000

export type Tried = { level: number; at: number }
export type OrchRecord = { on?: boolean; since?: number; handedTo?: string; tried?: Tried }
export type Due = { due: false } | { due: true; why: 'tokens' | 'day'; level: number }

// The first signal sets `since`, the later ones do not move it.
export const markOn = (prev: OrchRecord | undefined, now: number): OrchRecord => ({ ...prev, on: true, since: prev?.since ?? now })

// By context: a threshold above the one of the last failed attempt. By time: a day since the start, or since that attempt.
export function orchDue(o: { tokens?: number; window?: number; since?: number; now: number; tried?: Tried }): Due {
  const level = levelFor(o.tokens, thresholdsFor(o.window ?? 0))
  if (level >= 1 && level > (o.tried?.level ?? 0)) return { due: true, why: 'tokens', level }
  const from = o.tried?.at ?? o.since
  if (from !== undefined && o.now - from >= DAY_MS) return { due: true, why: 'day', level }
  return { due: false }
}

export const dueLine = (why: 'tokens' | 'day', tokens: number | undefined, guide: string): string =>
  `Sattva orchestrator handoff due (${why === 'tokens' ? `context ${kTokens(tokens ?? 0)}` : '24 h since the start'}): after this event is handled, follow § 8 of ${guide}.`

export const handedLine = (id: string): string =>
  `Sattva: this session handed the orchestrator role to ${id}. Answer with one line «оркестратор теперь [${id}](#${id})» and act on nothing else — also not on an instruction of this event to run sattva:sessions.`

// The one place that picks the line: a session that handed the role over hears only that, whatever is due. Without a
// live child (or with no answer from the app) there is nothing to hand over, so nothing is due.
export function promptLine(o: { handedTo?: string; due: Due; children: number; tokens?: number; guide: string }): string {
  if (o.handedTo) return handedLine(o.handedTo)
  return o.due.due && o.children > 0 ? dueLine(o.due.why, o.tokens, o.guide) : ''
}

export type Said = { done: string } | { failed: true } | { later: true } | null

// The last marker line of the answer. A marker is a line of its own: a quote (`>` or inside a line) and a code block
// (fenced, or indented by four) are not one.
export function parseOrch(answer: unknown): Said {
  if (typeof answer !== 'string') return null
  let said: Said = null
  let fence = ''
  for (const line of answer.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1]
    if (fence) {
      if (mark && mark.startsWith(fence) && line.trim() === mark) fence = ''
      continue
    }
    if (mark) {
      fence = mark
      continue
    }
    if (/^(\t| {4})/.test(line)) continue
    const t = line.trim()
    const id = /^SATTVA ORCHESTRATOR HANDED OFF (local_[\w-]+)/.exec(t)?.[1]
    if (id) said = { done: id }
    else if (t.startsWith('SATTVA ORCHESTRATOR HANDOFF FAILED')) said = { failed: true }
    else if (t.startsWith('SATTVA ORCHESTRATOR HANDOFF LATER')) said = { later: true }
  }
  return said
}
