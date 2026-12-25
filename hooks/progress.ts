// The overall progress and the stage trail of the side panel, pure: what stage a task is at, and how a bar and a trail look
// as a picture (the desktop) and as text (everywhere else).
// segSvg and trailSvg follow kevinmedeiros/claude-mods plugins/roadmap/hooks/roadmap.ts (MIT); see THIRD_PARTY_NOTICES.md
import type { Station, Step, Trail } from '../types'
import type { Strings } from './i18n.ts'
import { HEX } from './next.tsx' // a cycle (next.tsx → panel.tsx → here): read inside functions only

// The stages of one task. A stage the task does not have (no intent.md, no release steps) is left out; an unknown or
// abandoned status has no trail.
export function trailOf(t: Trail): Step[] {
  const all = t.total > 0 && t.done === t.total
  const fail = t.verdict === 'FAIL' && !t.stale
  let s: Step['state'][] // plan, code, check, release
  switch (t.status) {
    case null: s = [t.intent === 'accepted' ? 'now' : 'todo', 'todo', 'todo']; break
    case 'draft': s = ['now', 'todo', 'todo', 'todo']; break
    case 'approved': s = ['done', 'now', 'todo', 'todo']; break
    case 'implementing': s = ['done', all ? 'done' : 'now', fail ? 'fail' : all ? 'now' : 'todo', 'todo']; break
    case 'verified': s = ['done', 'done', 'done', t.release > 0 ? 'now' : 'done']; break
    default: return []
  }
  const [plan, code, check, release] = s
  return [
    ...(t.intent ? [{ key: 'intent', state: t.status === null && t.intent === 'draft' ? 'now' : 'done' } as Step] : []),
    { key: 'plan', state: plan },
    { key: 'code', state: code, ...(t.total > 0 ? { count: `${t.done}/${t.total}` } : {}) },
    { key: 'check', state: check },
    ...(release && t.steps > 0 ? [{ key: 'release', state: release } as Step] : []),
  ]
}

// the one stage a single word can name
export const currentStep = (steps: Step[]): Step | null =>
  steps.find((s) => s.state === 'fail') ?? steps.find((s) => s.state === 'now') ?? steps.at(-1) ?? null

const NAME = { intent: 'sIntent', plan: 'sPlan', code: 'sCode', check: 'sCheck', release: 'sRelease' } as const
export const stepName = (s: Step, t: Strings): string => (s.state === 'fail' ? t.checkFailed : t[NAME[s.key]])

const MARK = { done: '✓', now: '●', fail: '✗', todo: '○' } as const
export const trailText = (steps: Step[], t: Strings): string =>
  steps.map((s) => `${MARK[s.state]} ${stepName(s, t)}${s.count ? ` ${s.count}` : ''}`).join(' → ')

// Where each part ends on a scale of `size`: rounded on the running sum, so the parts never drift from the whole.
const ends = (parts: number[], total: number, size: number): number[] => {
  let sum = 0
  return parts.map((n) => Math.round((total > 0 ? Math.min(1, (sum += n) / total) : 0) * size))
}

// A text bar, one glyph per part: done, in progress, waiting, the rest.
export const segText = (parts: number[], total: number, cells = 24): string => {
  const to = ends(parts, total, cells)
  return to.map((x, i) => '█▓▒░'[i].repeat(x - (to[i - 1] ?? 0))).join('').padEnd(cells, '░')
}

export const segSvg = (parts: { n: number; color: string }[], total: number, width: number): string => {
  const to = ends(parts.map((p) => p.n), total, width)
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="8" viewBox="0 0 ${width} 8">` +
    `<defs><clipPath id="c"><rect width="${width}" height="8" rx="4"/></clipPath></defs><g clip-path="url(#c)">` +
    `<rect width="${width}" height="8" fill="#8888884d"/>` +
    parts.map((p, i) => [to[i - 1] ?? 0, to[i], p.color] as const).filter(([a, b]) => b > a)
      .map(([a, b, color]) => `<rect x="${a}" width="${b - a}" height="8" fill="${color}"/>`).join('') +
    '</g></svg>'
  )
}

// one circle per stage, a line between them, the name below and the code's count under its name
export const TRAIL_HEIGHT = 48
export const trailSvg = (steps: Step[], t: Strings, width: number): string => {
  const color = { done: HEX.success, now: HEX.suggestion, fail: HEX.error, todo: '#888888' }
  const slot = width / Math.max(1, steps.length)
  const x = (i: number) => Math.round(slot * (i + 0.5))
  const label = (i: number, y: number, text: string, fill: string) =>
    `<text x="${x(i)}" y="${y}" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="11" fill="${fill}">${text}</text>`
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${TRAIL_HEIGHT}" viewBox="0 0 ${width} ${TRAIL_HEIGHT}">` +
    steps.slice(1).map((_, i) => `<line x1="${x(i) + 11}" y1="10" x2="${x(i + 1) - 11}" y2="10" stroke="${steps[i].state === 'done' ? color.done : color.todo}" stroke-width="2"/>`).join('') +
    steps.map((s, i) =>
      `<circle cx="${x(i)}" cy="10" r="8" ${s.state === 'todo' ? `fill="none" stroke="${color.todo}" stroke-width="2"` : `fill="${color[s.state]}"`}/>` +
      label(i, 32, t[NAME[s.key]], color[s.state]) + (s.count ? label(i, 45, s.count, color[s.state]) : ''),
    ).join('') +
    '</svg>'
  )
}

// The task map (hooks/panel.tsx): a station is a dot on a vertical line, the title and a word at its side.
export type StationState = Station['state'] | 'ahead'
export type StationPos = 'first' | 'mid' | 'last' | 'only'
const GREY = '#888888'
export const stationColor = (state: StationState): string =>
  ({ done: HEX.success, doing: HEX.suggestion, waits: HEX.warning, unknown: GREY, ahead: GREY })[state]

// one 16-wide cell of the line: the line through the middle (none above the first dot, none below the last), the dot on it.
// unknown is a grey filled dot with a question mark, ahead is an empty grey ring: unknown never looks done or ahead.
export const stationSvg = (state: StationState, pos: StationPos, height: number): string => {
  const cy = Math.round(height / 2)
  const from = pos === 'first' || pos === 'only' ? cy : 0
  const to = pos === 'last' || pos === 'only' ? cy : height
  const c = stationColor(state)
  const dot = state === 'ahead'
    ? `<circle cx="8" cy="${cy}" r="5" fill="none" stroke="${c}" stroke-width="2"/>`
    : `<circle cx="8" cy="${cy}" r="6" fill="${c}"/>` +
      (state === 'unknown' ? `<text x="8" y="${cy + 3}" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,sans-serif" font-size="9" font-weight="700" fill="#ffffff">?</text>` : '')
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="${height}" viewBox="0 0 16 ${height}">` +
    (to > from ? `<line x1="8" y1="${from}" x2="8" y2="${to}" stroke="${GREY}" stroke-width="2"/>` : '') +
    dot + '</svg>'
  )
}

// the word at a station: done → "done"; else the stage the task is at (and the code count); no stage to name → "unknown"
export const stationWord = (s: Pick<Station, 'state' | 'steps'>, t: Strings): string => {
  if (s.state === 'done') return t.stReady
  const steps = s.steps ? trailOf(s.steps) : []
  const cur = s.state === 'unknown' ? null : currentStep(steps)
  return cur ? `${stepName(cur, t)}${cur.count ? ` ${cur.count}` : ''}` : t.stUnknown
}

const DOT = { done: '●', doing: '●', waits: '●', unknown: '?', ahead: '○' } as const
export const stationText = (state: StationState, word: string, title: string, pos: StationPos): string =>
  `${pos === 'last' || pos === 'only' ? '╰─' : '├─'} ${DOT[state]} ${title} — ${word}`
