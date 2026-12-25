// The overall progress in the side panel: what the script is asked and what is kept between refreshes, and how the bars,
// the stage trail and the minimized line are drawn. The count itself: test/panel-progress.test.mjs.
import { test, expect, mock } from 'claude-code/testing'
import { bench, files, KID } from '../test/panel-bench.ts'
import { strings } from './i18n.ts'

const NAME = '2026-10-12-reminders'
const DIR = `docs/sattva/${NAME}`
const PLAN = files[`${DIR}/plan.md`]
const reset = () => { for (const f of Object.keys(files)) delete files[f]; files[`${DIR}/plan.md`] = PLAN }
const ru = strings('ru')

// ---- gathering
const row = (o: any = {}) => ({ ...KID, lastActivityAt: 't1', ...o })
const sent = (b: any, id: string) => b.w.stdin.at(-1).sessions.find((s: any) => s.sessionId === id)

test('archived sessions are looked up once: the answer of the script goes back with them', async () => {
  reset()
  const old = row({ sessionId: 'old', isArchived: true })
  const b = bench({}, { list: JSON.stringify([row(), old]), details: { createdAt: 't0' }, out: { looked: { old: ['a-task'], kid: null } } })
  await b.start()
  expect(b.w.asked).toEqual(['kid', 'old'])
  expect([sent(b, 'old').createdAt, 'tasks' in sent(b, 'old')]).toEqual(['t0', false])
  expect(b.w.stdin[0].own).toEqual([NAME])
  b.w.out = { looked: {} }
  await b.turn()
  expect(b.w.asked).toEqual(['kid', 'old'])
  expect(sent(b, 'old').tasks).toEqual(['a-task'])
  for (const answer of ['unknown', false]) {
    b.w.out = { looked: { old: answer } }
    await b.turn()
    await b.turn()
    expect(sent(b, 'old').tasks).toBe(answer)
  }
  // back from the archive: it may work on, so the answer is dropped
  b.w.out = {}
  b.w.list = JSON.stringify([row(), { ...old, isArchived: false }])
  await b.turn()
  expect('tasks' in sent(b, 'old')).toBe(false)
  b.w.list = JSON.stringify([row(), old])
  await b.turn()
  expect('tasks' in sent(b, 'old')).toBe(false)
})

test('the last live answer goes with the archived session', async () => {
  reset()
  const b = bench({}, { list: JSON.stringify([row()]), out: { looked: { kid: ['a-task'] } } })
  await b.start()
  b.w.out = {}
  b.w.list = JSON.stringify([row({ isArchived: true })])
  await b.turn()
  expect([sent(b, 'kid').last, 'tasks' in sent(b, 'kid')]).toEqual([{ tasks: ['a-task'], at: 't1' }, false])
  // [] is an answer too; null takes the earlier one away; no key leaves it
  for (const [answer, last] of [[{ kid: [] }, { tasks: [], at: 't2' }], [{}, { tasks: [], at: 't2' }], [{ kid: null }, undefined]] as const) {
    b.w.list = JSON.stringify([row({ lastActivityAt: 't2' })])
    b.w.out = { looked: answer }
    await b.turn()
    await b.turn()
    expect(sent(b, 'kid').last).toEqual(last)
  }
})

test('get_session fails: an archived session goes without details and is asked again, a live one makes the data stale', async () => {
  reset()
  const list = JSON.stringify([row(), row({ sessionId: 'old', isArchived: true })])
  const b = bench({}, { list, details: { createdAt: 't0' }, failDetail: 'old', out: { total: { done: 1, doing: 0, waits: 0, rest: 1 } } })
  await b.start()
  expect([(b.state.panel as any).stale, sent(b, 'old').createdAt]).toEqual([false, undefined])
  b.w.failDetail = ''
  await b.turn()
  expect([b.w.asked, sent(b, 'old').createdAt]).toEqual([['kid', 'old', 'old'], 't0'])
  const before = b.state.panel as any
  b.w.list = JSON.stringify([row({ sessionId: 'new' })])
  b.w.failDetail = 'new'
  await b.turn()
  expect(b.state.panel).toEqual({ ...before, stale: true }) // the count of the last good answer stays
  expect((b.state.panel as any).total.done).toBe(1)
})

test('the family goes below an archived child', async () => {
  reset()
  const b = bench({}, { list: JSON.stringify([row({ sessionId: 'old', isArchived: true }), row({ sessionId: 'grand', startedBy: 'old' }), row({ sessionId: 'alien', startedBy: 'boss' })]) })
  await b.start()
  expect(b.w.asked).toEqual(['old', 'grand'])
})

test('roadmap without children runs the script', async () => {
  reset()
  const none = { list: 'No other sessions found.', rows: [] }
  let b = bench({}, { ...none, noSattva: true }) // no children, no roadmap, no task folder: the script is not run
  await b.start()
  expect([b.w.runs, (b.state.panel as any).total, (b.state.panel as any).roadmap]).toEqual([0, null, null])
  files['docs/roadmap.md'] = '# Roadmap'
  const roadmap = { done: 2, doing: 1, total: 9 }
  b = bench({}, { ...none, out: { total: null, roadmap } })
  await b.start()
  expect([b.w.runs, (b.state.panel as any).roadmap, (b.state.panel as any).rows]).toEqual([1, roadmap, []])
  // an answer without the new fields
  b.w.out = {}
  await b.turn()
  expect([(b.state.panel as any).total, (b.state.panel as any).roadmap]).toEqual([null, null])
  // the roadmap alone does not open the panel
  delete files[`${DIR}/plan.md`]
  b = bench({}, { ...none, out: { roadmap } })
  await b.start()
  expect([b.w.runs, b.w.opened]).toEqual([1, 0])
  reset()
})

test("this session's trail: the plan, the verdict and the intent next to it", async () => {
  reset()
  const trail = async () => { const b = bench({}); await b.start(); return (b.state.panel as any).own.trail }
  expect(await trail()).toEqual({ intent: null, status: 'implementing', done: 1, total: 2, verdict: null, stale: false, release: 0, steps: 0 })
  files[`${DIR}/intent.md`] = '# Intent\n\nAuthor: a · Status: draft\n\n## X\nStatus: accepted\n'
  files[`${DIR}/verify.md`] = 'Verdict: FAIL\n'
  files[`${DIR}/plan.md`] = `${PLAN}\n## Release\n- [x] R1. a\n- [ ] R2. b\n`
  expect(await trail()).toEqual({ intent: 'draft', status: 'implementing', done: 1, total: 2, verdict: 'FAIL', stale: false, release: 1, steps: 2 })
  files[`${DIR}/intent.md`] = '# Intent\r\n\r\nAuthor: a · Status: accepted\r\n'
  expect((await trail()).intent).toBe('accepted')
  delete files[`${DIR}/plan.md`]
  expect(await trail()).toBe(null)
  reset()
})

// ---- drawing
const PANE = 'sattva-panel'
const TRAIL = { intent: 'accepted', status: 'implementing', done: 3, total: 7, verdict: null, stale: false, release: 2, steps: 2 }
const FAILED = { ...TRAIL, intent: null, done: 7, verdict: 'FAIL', release: 0, steps: 0 }
const CHILD = { id: 'kid', title: 'Kid', state: 'working', ready: false, trail: TRAIL, code: null, arg: '', next: null, wait: false }
const OWN = { plan: { file: 'p', level: 'L', status: 'implementing', done: 3, total: 7, blocked: 1, release: 2 }, trail: TRAIL, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }
const DATA = { rows: [CHILD], own: OWN, at: 0, stale: false, total: { done: 3, doing: 2, waits: 1, rest: 1 }, roadmap: { done: 2, doing: 2, total: 9 } }
const WORDS = 'готово 3 · в работе 2 · ждёт вас 1 · стоит или неизвестно 1'
const LINE = '✓ intent → ✓ план → ● код 3/7 → ○ проверка → ○ выпуск'

let kept: Record<string, unknown> = {}
const world = (on: any) => { mock.clock(on); on('state.get', ($: any, e: any) => { return { value: { value: kept[e.key] } } }) }
const draw = async ($: any, data: any, surface: any = 'terminal', placement = 'dock', bodyColumns = 37) => {
  kept = { lang: 'ru', panel: data }
  const ui = await $.ui.mount({ plugin: 'sattva', surface, component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns, placement, scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const texts = (await ui.findAll({ type: 'Text' })) as any[]
  const svgs = (await ui.findAll({ type: 'Svg' })) as any[]
  const has = async (key: string) => !!(await ui.find({ key }))
  const out = { t: texts.map((x) => x.text as string), texts, svgs: svgs.map((x) => x.props), total: await has('p-total'), roadmap: await has('p-roadmap') }
  await ui.unmount()
  return out
}
const color = (d: any, text: string) => d.texts.find((x: any) => x.text === text)?.props?.color

test('the overall bar is the first block, the roadmap the second; all four numbers in words, zeros too', async ($, on) => {
  world(on)
  const d = await draw($, DATA)
  expect(d.t.slice(0, 7)).toEqual(['Готово 3 из 7 · задачи этой сессии', '██████████▓▓▓▓▓▓▓▒▒▒▒░░░', WORDS, 'Дорожная карта: готово 2 из 9', '█████▓▓▓▓▓▓░░░░░░░░░░░░░', 'в работе 2', 'Ждут вас'])
  // the numbers wrap in a narrow panel instead of being cut
  expect(d.texts[2].props.wrap).toBe('wrap')
  const zero = await draw($, { ...DATA, total: { done: 0, doing: 0, waits: 0, rest: 1 } })
  expect(zero.t[2]).toBe('готово 0 · в работе 0 · ждёт вас 0 · стоит или неизвестно 1')
  // no child sessions: no overall bar, the roadmap stays; neither → neither
  const alone = await draw($, { ...DATA, rows: [], total: null })
  expect([alone.total, alone.roadmap, alone.t[0]]).toEqual([false, true, 'Дорожная карта: готово 2 из 9'])
  expect((await draw($, { ...DATA, total: null, roadmap: null })).t[0]).toBe('Ждут вас')
  // stale: the bars stay first, the mark follows
  const stale = await draw($, { ...DATA, stale: true })
  expect([stale.t[0], stale.t[3], stale.t[6].startsWith('устарело'), stale.t[7]]).toEqual(['Готово 3 из 7 · задачи этой сессии', 'Дорожная карта: готово 2 из 9', true, 'Ждут вас'])
})

test('the stage trail of this session and of a child session', async ($, on) => {
  world(on)
  const d = await draw($, DATA)
  const plan = d.t.slice(d.t.indexOf('План') + 1, d.t.indexOf('Проверки'))
  expect(plan).toEqual(['L · в работе · BLOCKED 1', LINE])
  expect(d.t.slice(d.t.indexOf('Субсессии') + 1, d.t.indexOf('План'))).toEqual(['🔄 работает · Kid', `  ${LINE}`])
  const line = d.texts.find((x: any) => x.text === `  ${LINE}`)
  expect([line.props.wrap, line.props.color]).toEqual(['wrap', undefined])

  const bad = await draw($, { ...DATA, rows: [{ ...CHILD, trail: FAILED }, { ...CHILD, id: 'b', title: 'Bare', trail: null }, { ...CHILD, id: 'c', title: 'Gone', trail: { ...TRAIL, status: 'abandoned' } }], own: { ...OWN, trail: FAILED } })
  const failed = '✓ план → ✓ код 7/7 → ✗ проверка не пройдена'
  expect(bad.t.slice(bad.t.indexOf('План') + 1, bad.t.indexOf('Проверки'))).toEqual(['L · в работе · BLOCKED 1', failed, 'проверка не пройдена'])
  expect([color(bad, 'проверка не пройдена'), color(bad, `  ${failed}`)]).toEqual(['error', 'error'])
  expect(bad.t.slice(bad.t.indexOf('Субсессии') + 1, bad.t.indexOf('План'))).toEqual(['🔄 работает · Kid', `  ${failed}`, '🔄 работает · Bare', '🔄 работает · Gone'])
})

test('a picture on the desktop, text everywhere else, the same words in both', async ($, on) => {
  world(on)
  for (const total of [DATA.total, null])
    for (const trail of [TRAIL, FAILED, null]) {
      const data = { ...DATA, total, own: { ...OWN, trail } }
      const alt = trail === null ? null : trail === FAILED ? '✓ план → ✓ код 7/7 → ✗ проверка не пройдена' : LINE
      const desktop = await draw($, data, 'desktop')
      expect(desktop.svgs.map((s) => s.alt)).toEqual([...(total ? [WORDS] : []), 'в работе 2', ...(alt ? [alt] : [])])
      expect(desktop.t.some((x) => /[█▓▒░]/.test(x))).toBe(false)
      for (const surface of ['terminal', 'vscode', 'mobile']) {
        const text = await draw($, data, surface)
        expect([surface, text.svgs.length, text.t.filter((x) => /[█▓▒░]/.test(x)).length, !alt || text.t.includes(alt)]).toEqual([surface, 0, total ? 2 : 1, true])
        expect(text.t.includes(WORDS)).toBe(!!total)
      }
    }
  // the picture is as wide as the panel, within limits
  for (const [cols, width] of [[10, 220], [40, 280], [200, 420]]) expect((await draw($, DATA, 'desktop', 'dock', cols)).svgs.map((s) => s.width)).toEqual([width, width, width])
})

test('widget: finished tasks with child sessions, the stage without them, nothing without a plan', async ($, on) => {
  world(on)
  const line = async (data: any) => (await draw($, data, 'desktop', 'widget')).t
  const waits = { ...CHILD, id: 'w', state: 'idle', wait: true, code: 'approve' }
  expect(await line({ ...DATA, rows: [CHILD, waits, { ...waits, id: 'x' }] })).toEqual(['⏳ 2 · 🔄 1 · ✅ 3/7'])
  const alone = { ...DATA, rows: [], total: null }
  expect(await line(alone)).toEqual(['⏳ 0 · 🔄 0 · код'])
  expect(await line({ ...alone, own: { ...OWN, trail: FAILED } })).toEqual([`⏳ 0 · 🔄 0 · ${ru.checkFailed}`])
  expect(await line({ ...alone, own: { ...OWN, plan: null, trail: null } })).toEqual(['⏳ 0 · 🔄 0'])
})

test('data kept by an earlier version of the plugin is drawn without the new blocks', async ($, on) => {
  world(on)
  const { trail: _a, ...own } = OWN
  const { trail: _b, ...child } = CHILD
  const old = { rows: [{ ...child, stage: 'implementing', done: 1, total: 3 }], own, at: 0, stale: false }
  for (const surface of ['desktop', 'terminal']) {
    const d = await draw($, old, surface)
    expect([d.total, d.roadmap, d.svgs.length, d.t.includes('🔄 работает · Kid'), d.t.includes('L · в работе · BLOCKED 1')]).toEqual([false, false, 0, true, true])
  }
  expect((await draw($, old, 'desktop', 'widget')).t).toEqual(['⏳ 0 · 🔄 1'])
})
