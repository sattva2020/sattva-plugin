import { test, expect } from 'claude-code/testing'
import type { Trail } from '../types'
import { strings } from './i18n.ts'
import { parsePlan } from './plan.ts'
import { currentStep, segSvg, segText, stationColor, stationSvg, stationText, stationWord, trailOf, trailSvg, trailText } from './progress.ts'

const T = (o: Partial<Trail> = {}): Trail => ({ intent: null, status: 'implementing', done: 3, total: 7, verdict: null, stale: false, release: 0, steps: 0, ...o })
const says = (t: Trail) => trailOf(t).map((s) => `${s.key}:${s.state}`).join(' ')
const ru = strings('ru')

test('trailOf: every status × intent × release steps × the verdict', async () => {
  // status, task counts, open release steps → plan, code, check, release
  const rows: [Partial<Trail>, string[]][] = [
    [{ status: 'draft' }, ['now', 'todo', 'todo', 'todo']],
    [{ status: 'approved', done: 0 }, ['done', 'now', 'todo', 'todo']],
    [{ status: 'implementing' }, ['done', 'now', 'todo', 'todo']],
    [{ status: 'implementing', done: 0, total: 0 }, ['done', 'now', 'todo', 'todo']],
    [{ status: 'implementing', verdict: 'FAIL' }, ['done', 'now', 'fail', 'todo']],
    [{ status: 'implementing', verdict: 'FAIL', stale: true }, ['done', 'now', 'todo', 'todo']],
    [{ status: 'implementing', verdict: 'PASS-UNPROVEN' }, ['done', 'now', 'todo', 'todo']],
    [{ status: 'implementing', done: 7 }, ['done', 'done', 'now', 'todo']],
    [{ status: 'implementing', done: 7, verdict: 'FAIL' }, ['done', 'done', 'fail', 'todo']],
    [{ status: 'implementing', done: 7, verdict: 'FAIL', stale: true }, ['done', 'done', 'now', 'todo']],
    [{ status: 'verified', done: 7, release: 2 }, ['done', 'done', 'done', 'now']],
    [{ status: 'verified', done: 7, release: 0 }, ['done', 'done', 'done', 'done']],
  ]
  const keys = ['plan', 'code', 'check', 'release']
  for (const [o, want] of rows)
    for (const intent of [null, 'draft', 'accepted'] as const)
      for (const steps of [0, 3]) {
        const line = keys.map((k, i) => `${k}:${want[i]}`).slice(0, steps ? 4 : 3)
        expect([o, intent, steps, says(T({ ...o, intent, steps }))]).toEqual([o, intent, steps, [...(intent ? ['intent:done'] : []), ...line].join(' ')])
      }
  // no plan yet: the intent is the current stage until it is signed, then the plan; no release stage
  const none = { status: null, done: 0, total: 0 }
  expect(says(T({ ...none, intent: 'draft' }))).toBe('intent:now plan:todo code:todo check:todo')
  expect(says(T({ ...none, intent: 'accepted' }))).toBe('intent:done plan:now code:todo check:todo')
  expect(says(T({ ...none, intent: 'accepted', steps: 2 }))).toBe('intent:done plan:now code:todo check:todo')
  for (const status of ['abandoned', 'unknown', 'constructor']) expect(trailOf(T({ status, intent: 'accepted' }))).toEqual([])
})

test('parsePlan counts all release steps and the open ones', async () => {
  const p = parsePlan('p', 'Level: L · Status: verified\n\n## Tasks\n- [x] 1. a\n\n## Release\n- [x] R1. a, then "- [ ]"\n- [X] R2. b\n- [ ] R3. c\n')
  expect([p?.steps, p?.release, p?.total]).toEqual([3, 1, 1])
})

test('trailOf: the count belongs to the code stage only, and only when there are tasks', async () => {
  expect(trailOf(T({ intent: 'accepted', steps: 1 })).map((s) => s.count)).toEqual([undefined, undefined, '3/7', undefined, undefined])
  expect(trailOf(T({ total: 0, done: 0 })).map((s) => s.count)).toEqual([undefined, undefined, undefined])
})

test('currentStep: a failed check first, then the stage in progress, then the last one', async () => {
  const at = (o: Partial<Trail>) => { const s = currentStep(trailOf(T(o))); return s && `${s.key}:${s.state}` }
  expect(at({ verdict: 'FAIL' })).toBe('check:fail')
  expect(at({})).toBe('code:now')
  expect(at({ status: 'verified' })).toBe('check:done')
  expect(at({ status: 'verified', steps: 2 })).toBe('release:done')
  expect(at({ status: 'abandoned' })).toBe(null)
})

test('trailText: the line from the design; a failed check is named in words', async () => {
  expect(trailText(trailOf(T({ intent: 'accepted', release: 2, steps: 2 })), ru)).toBe('✓ intent → ✓ план → ● код 3/7 → ○ проверка → ○ выпуск')
  expect(trailText(trailOf(T({ done: 7, verdict: 'FAIL' })), ru)).toBe('✓ план → ✓ код 7/7 → ✗ проверка не пройдена')
  expect(trailText([], ru)).toBe('')
})

test('segText: the parts fill the whole line; nothing to count gives an empty bar', async () => {
  expect(segText([3, 2, 1, 1], 7)).toBe('██████████▓▓▓▓▓▓▓▒▒▒▒░░░')
  expect(segText([7, 0, 0, 0], 7)).toBe('█'.repeat(24))
  expect(segText([2, 2], 9, 9)).toBe('██▓▓░░░░░')
  for (const total of [0, 1, 3, 10, 97]) for (const cells of [1, 24]) expect(segText([total, 0, 0, 0], total, cells).length).toBe(cells)
  for (const parts of [[1, 1, 1], [5, 3, 2, 1], [1, 0, 0, 96], [0, 0, 0, 0]]) expect(segText(parts, parts.reduce((a, b) => a + b, 0)).length).toBe(24)
  expect(segText([0, 0, 0, 0], 0)).toBe('░'.repeat(24))
})

test('segSvg: the parts add up to the width and follow each other; a zero total draws the empty bar', async () => {
  const bars = (svg: string) => [...svg.matchAll(/<rect x="(\d+)" width="(\d+)" height="8" fill="(\w+)"/g)].map((m) => [Number(m[1]), Number(m[2]), m[3]] as const)
  const parts = (...n: number[]) => n.map((x, i) => ({ n: x, color: `c${i}` }))
  for (const n of [[3, 2, 1, 1], [1, 1, 1], [1, 0, 0, 2]]) {
    const total = n.reduce((a, b) => a + b, 0)
    const got = bars(segSvg(parts(...n), total, 259))
    expect(got.length).toBe(n.filter(Boolean).length) // a zero part is not drawn
    let x = 0
    for (const [from, w] of got) { expect(from).toBe(x); x += w }
    expect(x).toBe(259)
  }
  expect(bars(segSvg(parts(2, 2), 9, 90))).toEqual([[0, 20, 'c0'], [20, 20, 'c1']])
  const empty = segSvg(parts(0, 0), 0, 220)
  expect([bars(empty).length, empty.includes('NaN'), empty.includes('clip-path')]).toEqual([0, false, true])
})

test('trailSvg: a circle and a name per stage, a line between them, the count under the code', async () => {
  const steps = trailOf(T({ intent: 'accepted', release: 1, steps: 1, verdict: 'FAIL' }))
  const svg = trailSvg(steps, ru, 250)
  expect([(svg.match(/<circle/g) ?? []).length, (svg.match(/<line/g) ?? []).length]).toEqual([5, 4])
  expect([...svg.matchAll(/<text x="(\d+)"[^>]*>([^<]*)</g)].map((m) => [Number(m[1]), m[2]])).toEqual([[25, 'intent'], [75, 'план'], [125, 'код'], [125, '3/7'], [175, 'проверка'], [225, 'выпуск']])
  expect((svg.match(/fill="#dc2626"/g) ?? []).length).toBe(2) // the failed check: its circle and its name
  expect(trailSvg([], ru, 250).includes('NaN')).toBe(false)
})

test('station: five inputs, three colours from HEX and grey; unknown is not shaped like ahead; the line stops at the ends', async () => {
  expect(['done', 'doing', 'waits', 'unknown', 'ahead'].map((s) => stationColor(s as never))).toEqual(['#2da44e', '#3b82f6', '#d97706', '#888888', '#888888'])
  const dot = (svg: string) => svg.match(/<circle[^>]*>/)![0]
  expect(dot(stationSvg('done', 'mid', 40))).toContain('fill="#2da44e"')
  expect(dot(stationSvg('ahead', 'mid', 40))).toContain('fill="none"') // an empty ring
  expect(dot(stationSvg('unknown', 'mid', 40))).toContain('fill="#888888"') // filled, and carries a question mark
  expect(stationSvg('unknown', 'mid', 40)).toContain('>?</text>')
  expect(stationSvg('ahead', 'mid', 40)).not.toContain('<text')
  const line = (pos: 'first' | 'mid' | 'last' | 'only') => [...stationSvg('doing', pos, 40).matchAll(/<line x1="8" y1="(\d+)" x2="8" y2="(\d+)"/g)].map((m) => [Number(m[1]), Number(m[2])])
  expect([line('first'), line('mid'), line('last'), line('only')]).toEqual([[[20, 40]], [[0, 40]], [[0, 20]], []])
  expect(stationSvg('waits', 'mid', 40).includes('NaN')).toBe(false)
})

test('stationWord and stationText: the stage in words, "done" for a finished task, "unknown" where no stage can be named', async () => {
  const en = strings('en')
  const word = (state: 'done' | 'doing' | 'waits' | 'unknown', o: Partial<Trail> | null) => stationWord({ state, steps: o ? T(o) : undefined }, ru)
  expect(word('doing', { status: 'implementing' })).toBe('код 3/7')
  expect(word('waits', { status: 'draft' })).toBe('план')
  expect(word('doing', { status: 'implementing', done: 7, verdict: 'FAIL' })).toBe('проверка не пройдена')
  expect(word('unknown', { status: 'implementing' })).toBe('неизвестно')
  expect(word('unknown', null)).toBe('неизвестно')
  expect(word('doing', { status: 'abandoned' })).toBe('неизвестно') // a trail with no stage
  expect(word('done', { status: 'verified', done: 7 })).toBe('готово') // the last done stage is "check": a finished task says done
  expect(stationWord({ state: 'done' }, en)).toBe('done')
  expect(stationText('doing', 'код 3/7', 'Карта', 'first')).toBe('├─ ● Карта — код 3/7')
  expect(stationText('unknown', 'неизвестно', 'X', 'last')).toBe('╰─ ? X — неизвестно')
  expect(stationText('ahead', 'впереди', 'M-3', 'mid')).toBe('├─ ○ M-3 — впереди')
})
