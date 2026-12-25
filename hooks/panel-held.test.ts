// Side panel, second round of live check R2: while the script has not read the whole family, the panel draws the last whole
// count (script: `whole`) with the words how much is unread, never the count of a short run ("Готово 0 из 58").
// The script's side and its cache file: test/panel-converge.test.mjs.
import { test, expect, mock } from 'claude-code/testing'
import { bench, KID } from '../test/panel-bench.ts'
import { widgetLine } from './panel.tsx'
import { strings } from './i18n.ts'

const row = (o: any = {}) => ({ ...KID, lastActivityAt: 't1', ...o })
const WHOLE = { done: 28, doing: 4, waits: 24, rest: 9 }
const WRONG = { done: 0, doing: 11, waits: 0, rest: 47 }
const panel = (b: any) => b.state.panel as any

test('an unfinished count shows the last whole one, or none, and says how much is unread', async () => {
  const b = bench({}, { list: JSON.stringify([row()]), out: { total: WRONG, pending: 5, whole: null } })
  await b.start()
  expect([panel(b).total, panel(b).counting]).toEqual([null, 5]) // nothing whole yet: no bar
  b.w.out = { total: WRONG, pending: 3, whole: WHOLE }
  await b.turn()
  expect([panel(b).total, panel(b).counting]).toEqual([WHOLE, 3])
  b.w.out = { total: { ...WHOLE, done: 30 }, pending: 0, whole: { ...WHOLE, done: 30 } }
  await b.turn()
  expect([panel(b).total.done, panel(b).counting]).toEqual([30, null])
  b.w.out = { total: WHOLE } // a script that does not say what is unknown: the count is taken as whole
  await b.turn()
  expect([panel(b).total, panel(b).counting]).toEqual([WHOLE, null])
})

const PANE = 'sattva-panel'
const OWN = { plan: null, trail: null, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }
const DATA = { rows: [], own: OWN, at: 0, stale: false, total: WHOLE, roadmap: null, counting: 5 }
let kept: Record<string, unknown> = {}
const world = (on: any) => { mock.clock(on); on('state.get', ($: any, e: any) => ({ value: { value: kept[e.key] } })) }
const draw = async ($: any, data: any) => {
  kept = { lang: 'ru', panel: data }
  const ui = await $.ui.mount({ plugin: 'sattva', surface: 'terminal', component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns: 37, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const t = ((await ui.findAll({ type: 'Text' })) as any[]).map((x) => x.text as string)
  await ui.unmount()
  return t
}

test('the words follow the bars; the minimized line has the dots', async ($, on) => {
  world(on)
  const t = await draw($, DATA)
  expect(t[0]).toBe('Готово 28 из 65 · задачи этой сессии')
  expect(t).toContain('считаю, осталось прочитать 5')
  expect(await draw($, { ...DATA, counting: null })).not.toContain('считаю, осталось прочитать 5')
  expect(widgetLine(DATA as any, strings('ru'))).toBe('⏳ 0 · 🔄 0 · ✅ 28/65…')
  expect(widgetLine({ ...DATA, counting: null } as any, strings('ru'))).toBe('⏳ 0 · 🔄 0 · ✅ 28/65')
})
