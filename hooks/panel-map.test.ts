// The task map in the side panel: the block, its stations, what a click keeps open, the marks for old or partial data.
// The data itself (which task is done, which copy counts): test/panel-map.test.mjs.
import { test, expect, mock } from 'claude-code/testing'
import { bench, files } from '../test/panel-bench.ts'
import { strings } from './i18n.ts'

const PANE = 'sattva-panel'
const PANEL = { plugin: 'sattva', key: 'panel' } as const
const ru = strings('ru')
const TRAIL = { intent: 'accepted', status: 'implementing', done: 3, total: 7, verdict: null, stale: false, release: 0, steps: 0 }
const OWN = { plan: null, trail: null, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }
const st = (n: number, o: any = {}) => ({ name: `2026-12-${String(n).padStart(2, '0')}-t${n}`, date: `2026-12-${String(n).padStart(2, '0')}`, title: `Задача ${n}`, state: 'doing', steps: TRAIL, ...o })
const done = (n: number) => st(n, { state: 'done', steps: { ...TRAIL, status: 'verified', done: 7, release: 0 } })
const DATA = (map: any, o: any = {}) => ({ rows: [], own: OWN, at: 0, stale: false, total: null, roadmap: null, map, mapAt: 0, ...o })
const MAP = (o: any = {}) => ({ done: { n: 0, last: [] }, tasks: [], ahead: [], ...o })

// The panel data come from an event answer; what a click writes (mapOpen) goes to the engine's own state, which draws the panel again.
const cur: { data: any } = { data: null }
const world = (on: any) => {
  mock.clock(on)
  on('state.get', ($: any, e: any, next: any) => (e.plugin === 'sattva' && e.key === PANEL.key ? { value: { value: cur.data, version: 1 } } : e.plugin === 'sattva' && e.key === 'lang' ? { value: { value: 'ru', version: 1 } } : next(e)))
}
const mount = async ($: any, data: any, surface: any = 'desktop', opened: string[] = []) => {
  cur.data = data
  const ui = await $.ui.mount({ plugin: 'sattva', surface, component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns: 37, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  for (const k of opened) await ui.press({ key: k })
  return ui
}
const words = async (ui: any) => ((await ui.findAll({ type: 'Text' })) as any[]).map((x) => x.text as string)
const labels = async (ui: any) => ((await ui.findAll({ type: 'Button' })) as any[]).map((x) => x.props.label as string)
const keys = async (ui: any) => ((await ui.findAll({ type: 'Button' })) as any[]).map((x) => x.key as string)
const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5)

test('order of blocks: the map is after «Ждут вас» and before the sessions; the bar says whose tasks it counts', async ($, on) => {
  world(on)
  const ui = await mount($, DATA(MAP({ tasks: [st(1)] }), { total: { done: 3, doing: 2, waits: 1, rest: 1 } }), 'terminal')
  const t = await words(ui)
  expect(t[0]).toBe('Готово 3 из 7 · задачи этой сессии')
  expect(t.indexOf('Ждут вас') < t.indexOf(ru.mapTitle)).toBe(true)
  expect(t.indexOf(ru.mapTitle) < t.indexOf('Субсессии')).toBe(true)
  expect(ru.mapTitle).toBe('Карта задач · весь проект')
  await ui.unmount()
})

test('no map: no block — null, absent, or no station at all', async ($, on) => {
  world(on)
  for (const data of [DATA(null), { ...DATA(null), map: undefined }]) {
    const ui = await mount($, data)
    expect(await words(ui)).not.toContain(ru.mapTitle)
    await ui.unmount()
  }
})

// the state of a pane stays between mounts of one test, so every surface and every case is a test of its own
for (const surface of ['desktop', 'terminal'] as const) {
  test(`cap (${surface}): 11 stations show 8 and the button «ещё 3»; a click shows all of them and keeps it`, async ($, on) => {
    world(on)
    const tasks = Array.from({ length: 11 }, (_, i) => st(i + 1))
    const ui = await mount($, DATA(MAP({ tasks })), surface)
    expect((await keys(ui)).filter((k) => k.startsWith('m-'))).toHaveLength(8)
    expect(await labels(ui)).toContain('ещё 3')
    await ui.press({ key: 'map-more' })
    expect((await keys(ui)).filter((k) => k.startsWith('m-'))).toHaveLength(11)
    expect(await keys(ui)).not.toContain('map-more')
    await ui.unmount()
  })
}

test('cap: the milestones count as stations too — 6 tasks and 4 ahead give 8 and «ещё 2»', async ($, on) => {
  world(on)
  const tasks = Array.from({ length: 6 }, (_, i) => st(i + 1))
  const ahead = Array.from({ length: 4 }, (_, i) => ({ id: `M-${i + 3}`, title: `M-${i + 3} Веха`, why: 'потому что' }))
  const ui = await mount($, DATA(MAP({ tasks, ahead })))
  expect(await labels(ui)).toContain('ещё 2')
  expect(await labels(ui)).toContain('M-3 Веха — впереди')
  expect(await labels(ui)).not.toContain('M-6 Веха — впереди')
  await ui.unmount()
})

test('done row: 9 finished → the row «готово: 9»; opened it shows 8 stations and «ещё 1»', async ($, on) => {
  world(on)
  const last = Array.from({ length: 8 }, (_, i) => done(9 - i))
  const ui = await mount($, DATA(MAP({ done: { n: 9, last }, tasks: [st(20)] })))
  expect(await labels(ui)).toEqual(['готово: 9', 'Задача 20 — код 3/7'])
  await ui.press({ key: 'map-done' })
  const t = await labels(ui)
  expect(t.filter((x) => x.endsWith('— готово'))).toHaveLength(8)
  expect(await words(ui)).toContain('ещё 1')
  await ui.press({ key: 'map-done' })
  expect(await labels(ui)).toEqual(['готово: 9', 'Задача 20 — код 3/7'])
  await ui.unmount()
  // the «ещё N» of the finished stands under them, before the started tasks (verify 2026-12-15)
  const lot = await mount($, DATA(MAP({ done: { n: 31, last }, tasks: Array.from({ length: 10 }, (_, i) => st(20 + i)) })), 'desktop', ['map-done'])
  const order = ((await lot.findAll({})) as any[]).map((x) => x.props?.label ?? (x.type === 'Text' ? x.text : null)).filter((x: any) => typeof x === 'string' && (x.startsWith('ещё') || x.startsWith('Задача')))
  expect(order.indexOf('ещё 23')).toBeGreaterThan(order.indexOf('Задача 2 — готово'))
  expect(order.indexOf('ещё 23')).toBeLessThan(order.indexOf('Задача 20 — код 3/7'))
  await lot.unmount()
  // no finished task: no row
  const none = await mount($, DATA(MAP({ tasks: [st(1)] })))
  expect(await keys(none)).not.toContain('map-done')
  await none.unmount()
})

test('expand: the why, the stages, nothing for «впереди» and «неизвестно»; a task of level M has no intent stage', async ($, on) => {
  world(on)
  const doing = st(1, { why: 'чтобы видеть весь проект' })
  const unknown = st(2, { state: 'unknown', steps: undefined, why: undefined })
  const m = st(3, { steps: { ...TRAIL, intent: null }, why: 'без intent' })
  const ahead = { id: 'M-4', title: 'M-4 Веха', why: 'ещё не начата' }
  const ui = await mount($, DATA(MAP({ tasks: [doing, unknown, m], ahead: [ahead] })), 'terminal')
  expect(await words(ui)).not.toContain('  Зачем: чтобы видеть весь проект')
  await ui.press({ key: `m-${doing.name}` })
  let t = await words(ui)
  expect(t).toContain('  Зачем: чтобы видеть весь проект')
  expect(t).toContain('  ✓ intent → ✓ план → ● код 3/7 → ○ проверка')
  await ui.press({ key: `m-${unknown.name}` })
  await ui.press({ key: `m-${ahead.id}` })
  await ui.press({ key: `m-${m.name}` })
  t = await words(ui)
  expect(t).toContain('  Зачем: ещё не начата') // a milestone shows its why, no stages
  expect(t).toContain('  ✓ план → ● код 3/7 → ○ проверка') // M: no intent stage
  expect(t.filter((x) => x.includes('→')).length).toBe(2) // neither the unknown nor the milestone has stages
  expect(await labels(ui)).toContain('├─ ? Задача 2 — неизвестно')
  expect(await labels(ui)).toContain('╰─ ○ M-4 Веха — впереди')
  await ui.press({ key: `m-${doing.name}` })
  expect(await words(ui)).not.toContain('  Зачем: чтобы видеть весь проект')
  await ui.unmount()
})

{
  const a = st(1)
  const b = st(2)
  const row = (o: any) => ({ id: 'k', title: 'Kid', state: 'working', ready: false, trail: TRAIL, task: a.name, code: null, arg: '', next: null, wait: false, ...o })
  const cases: [string, any[], string[]][] = [
    ['its next step', [row({ next: '/sattva:verify p' })], ['  Сейчас: /sattva:verify p']],
    ['no next step: the title of the session', [row({})], ['  Сейчас: Kid']],
    ['the session does not work', [row({ state: 'idle' })], []],
    ['it works on another task', [row({ task: b.name })], []],
    ['it has no task', [row({ task: null })], []],
    ['no session', [], []],
  ]
  for (const [name, rows, want] of cases) {
    test(`now: «Сейчас» only when a working session works on this task — ${name}`, async ($, on) => {
      world(on)
      const ui = await mount($, DATA(MAP({ tasks: [a, b] }), { rows }), 'terminal', [`m-${a.name}`])
      expect((await words(ui)).filter((x) => x.startsWith('  Сейчас:'))).toEqual(want)
      await ui.unmount()
    })
  }
}

test('kept: a click only writes what is open; it stays open after the panel is drawn again with new data', async ($, on) => {
  world(on)
  const tasks = Array.from({ length: 10 }, (_, i) => st(i + 1, { why: `зачем ${i + 1}` }))
  const data = DATA(MAP({ done: { n: 2, last: [done(30), done(29)] }, tasks }))
  const ui = await mount($, data)
  await ui.press({ key: 'map-done' })
  await ui.press({ key: 'map-more' })
  await ui.press({ key: `m-${tasks[9].name}` })
  expect(await words(ui)).toContain('  Зачем: зачем 10')
  expect((await keys(ui)).filter((k) => k.startsWith('m-'))).toHaveLength(12) // 2 done + 10 tasks, no «ещё»
  // new data (a refresh), then one more click: the earlier ones stay open, nothing was mounted again
  cur.data = { ...data, at: 5, mapAt: 5, map: { ...data.map, tasks: tasks.map((s) => ({ ...s, title: `${s.title}!` })) } }
  await ui.press({ key: `m-${tasks[0].name}` })
  const t = await words(ui)
  expect(t).toContain('  Зачем: зачем 10')
  expect(t).toContain('  Зачем: зачем 1')
  expect(await labels(ui)).toContain('Задача 10! — код 3/7')
  expect(await keys(ui)).not.toContain('map-more')
  // a click on an open one closes it, and only it
  await ui.press({ key: `m-${tasks[9].name}` })
  const after = await words(ui)
  expect(after).not.toContain('  Зачем: зачем 10')
  expect(after).toContain('  Зачем: зачем 1')
  await ui.unmount()
})

test('stale and partial: the time of the map itself, the line about a map still being read', async ($, on) => {
  world(on)
  const at = Date.parse('2026-12-14T12:00:00')
  const old = Date.parse('2026-12-14T10:05:00')
  let ui = await mount($, DATA(MAP({ tasks: [st(1)] }), { at, mapAt: at }))
  let t = await words(ui)
  expect(t.some((x) => x.startsWith('устарело'))).toBe(false)
  await ui.unmount()
  // the map is older than the data: its own mark, with its own time (not the time of the data)
  ui = await mount($, DATA(MAP({ tasks: [st(1)] }), { at, mapAt: old }))
  t = await words(ui)
  expect(t).toContain(ru.staleAt(clock(old)))
  expect(t.filter((x) => x.startsWith('устарело'))).toHaveLength(1)
  await ui.unmount()
  // the whole panel stale and the map as old as the data: one mark, from the bar
  ui = await mount($, DATA(MAP({ tasks: [st(1)] }), { at, mapAt: at, stale: true }))
  expect((await words(ui)).filter((x) => x.startsWith('устарело'))).toHaveLength(1)
  await ui.unmount()
  ui = await mount($, DATA(MAP({ tasks: [st(1)], partial: true }), { at, mapAt: at }))
  expect(await words(ui)).toContain('карта неполная, читаю дальше')
  await ui.unmount()
})

test('text: without a picture the station is a line of text — mark, title, word; the last one closes the line', async ($, on) => {
  world(on)
  const tasks = [st(1), st(2, { state: 'waits', steps: { ...TRAIL, status: 'draft' } }), st(3, { state: 'unknown', steps: undefined })]
  const ui = await mount($, DATA(MAP({ done: { n: 1, last: [done(9)] }, tasks, ahead: [{ id: 'M-5', title: 'M-5 Веха' }] })), 'terminal', ['map-done'])
  expect(await labels(ui)).toEqual([
    'готово: 1',
    '├─ ● Задача 9 — готово',
    '├─ ● Задача 1 — код 3/7',
    '├─ ● Задача 2 — план',
    '├─ ? Задача 3 — неизвестно',
    '╰─ ○ M-5 Веха — впереди',
  ])
  expect(((await ui.findAll({ type: 'Svg' })) as any[]).length).toBe(0)
  await ui.unmount()
  // the desktop: a picture for every station, the title and the word in the button
  const d = await mount($, DATA(MAP({ tasks })), 'desktop')
  expect(((await d.findAll({ type: 'Svg' })) as any[]).length).toBeGreaterThanOrEqual(3)
  expect(await labels(d)).toContain('Задача 3 — неизвестно')
  await d.unmount()
  // a lone station is the only one: no line above or below
  const one = await mount($, DATA(MAP({ tasks: [st(1)] })), 'terminal')
  expect(await labels(one)).toEqual(['╰─ ● Задача 1 — код 3/7'])
  await one.unmount()
})

// every surface without a picture draws the same lines of text (a test per surface: the state of a pane stays between mounts)
for (const surface of ['terminal', 'vscode', 'mobile'] as const) {
  test(`text (${surface}): the stations are lines with the tree marks and no picture`, async ($, on) => {
    world(on)
    const ui = await mount($, DATA(MAP({ tasks: [st(1), st(2, { state: 'waits', steps: { ...TRAIL, status: 'draft' } })], ahead: [{ id: 'M-5', title: 'M-5 Веха' }] })), surface)
    expect(await labels(ui)).toEqual(['├─ ● Задача 1 — код 3/7', '├─ ● Задача 2 — план', '╰─ ○ M-5 Веха — впереди'])
    expect(((await ui.findAll({ type: 'Svg' })) as any[]).length).toBe(0)
    await ui.unmount()
  })
}

// ---- what the refresh keeps, on the panel's own bench (hooks/panel-progress.test.ts)
const NAME = '2026-10-12-reminders'
const DIR = `docs/sattva/${NAME}`
const PLAN = files[`${DIR}/plan.md`]
const reset = () => { for (const f of Object.keys(files)) delete files[f]; files[`${DIR}/plan.md`] = PLAN }
const none = { list: 'No other sessions found.', rows: [] }

test('refresh: a fresh map is stamped with the time of the read; a failed read keeps the old map and the first time', async () => {
  reset()
  files['docs/roadmap.md'] = '# Roadmap'
  const map = MAP({ tasks: [st(1)] })
  const b = bench({}, { ...none, now: 100, out: { map } })
  await b.start()
  let p = b.state.panel as any
  expect([p.map, p.mapAt, p.at]).toEqual([map, 100, 100])
  // the script could not read the map: the rest is fresh, the map and its time are the old ones
  b.w.now = 200
  b.w.out = { mapFailed: true, total: null }
  await b.turn()
  p = b.state.panel as any
  expect([p.map, p.mapAt, p.at, p.stale]).toEqual([map, 100, 200, false])
  // two failures in a row: the first time stays
  b.w.now = 300
  await b.turn()
  p = b.state.panel as any
  expect([p.map, p.mapAt, p.at]).toEqual([map, 100, 300])
  // a good read again: fresh
  const next = MAP({ tasks: [st(2)] })
  b.w.now = 400
  b.w.out = { map: next }
  await b.turn()
  p = b.state.panel as any
  expect([p.map, p.mapAt]).toEqual([next, 400])
  // no station at all: the map is gone, with its time
  b.w.now = 500
  b.w.out = { map: null }
  await b.turn()
  p = b.state.panel as any
  expect([p.map, p.mapAt]).toEqual([null, null])
  // the first read failed: no map, no time
  const first = bench({}, { ...none, out: { mapFailed: true } })
  await first.start()
  p = first.state.panel as any
  expect([p.map, p.mapAt]).toEqual([null, null])
  reset()
})

test('the script is asked for the map when only a task folder exists; panel: false registers nothing', async () => {
  reset()
  const b = bench({}, { ...none, out: { map: MAP({ tasks: [st(1)] }) } })
  await b.start()
  expect([b.w.runs, ((b.state.panel as any).map?.tasks ?? []).length]).toEqual([1, 1])
  const off = bench({}, { ...none, options: { panel: false } })
  expect(off.hooks['ui.render']).toBeUndefined()
  reset()
})
