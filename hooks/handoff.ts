// Sattva handoff, the pure part: when to offer moving the task to a clean session, and what the agent is asked to do.
// The plan already holds the task's state, so there is no separate handoff document.
import { strings, type Lang, type Strings } from './i18n.ts'

export type Thresholds = { soft: number; firm: number; last: number }

export const MARKER = 'SATTVA HANDOFF READY'

export const thresholdsFor = (window: number): Thresholds =>
  window >= 500000 ? { soft: 350000, firm: 600000, last: 800000 } : { soft: 100000, firm: 150000, last: 170000 }

export const levelFor = (tokens: number | undefined, t: Thresholds): number =>
  tokens === undefined ? 0 : tokens >= t.last ? 3 : tokens >= t.firm ? 2 : tokens >= t.soft ? 1 : 0

export const kTokens = (n: number) => (n >= 1000000 ? `${Math.round(n / 100000) / 10}M` : `${Math.round(n / 1000)}k`)

// the prompt cache's life, from the plugin option `cacheTtl`: 1 hour (the default) or 5 minutes; the band comes a little
// before the end (5 min of an hour, 1 min of five), so the offer is up when the cache has gone or is about to
export type CacheTtl = '1h' | '5m'
export const COLD_MS = 55 * 60 * 1000
export const COLD_MS_5M = 4 * 60 * 1000
export const coldMsFor = (ttl: unknown) => (ttl === '5m' ? COLD_MS_5M : COLD_MS)
export const MIN_TOKENS = 30000 // below this, re-reading the history costs less than losing what the plan lacks

// After a pause past the cache's life the next answer re-reads the whole context at full price.
export const isCold = (last: number | undefined, now: number, tokens: number, coldMs: number = COLD_MS) =>
  last !== undefined && now - last >= coldMs && tokens >= MIN_TOKENS

const ago = (ms: number, t: Strings) => {
  const m = Math.floor(ms / 60000)
  return m >= 60 ? `${Math.floor(m / 60)} ${t.h}${m % 60 ? ` ${m % 60} ${t.min}` : ''}` : `${m} ${t.min}`
}

export const coldText = (ms: number, tokens: number, lang: Lang = 'en') => {
  const t = strings(lang)
  return t.cold(ago(ms, t), kTokens(tokens))
}

// for the agent, not for people: English whatever the interface language
export const handoffPrompt = (planFile: string) =>
  `Sattva handoff: the context has grown, the task continues in a clean session. In \`${planFile}\` tick [x] the finished tasks; ` +
  'under `## Implementation notes` add dated lines: decisions of this session that are not in the plan; uncommitted files ' +
  '(`git status --short`); background processes and servers still running; the next action. Do not commit or push. ' +
  `Answer with one line: ${MARKER}.`
