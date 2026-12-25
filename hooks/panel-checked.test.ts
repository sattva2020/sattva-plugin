// Side panel, defect 1 of live check R2: when the script did not read every live session, "Ждут вас" never says "никто
// не ждёт": it says how many were read ("проверено 4 из 13"). The script's own side: test/panel-budget.test.mjs.
import { test, expect, mock } from 'claude-code/testing'
import { bench, files, KID } from '../test/panel-bench.ts'
import { widgetLine } from './panel.tsx'
import { strings } from './i18n.ts'

// ---- what is kept
test('the answer of the script says how many sessions were read, and the mod keeps it', async () => {
  const b = bench({}, { list: JSON.stringify([{ ...KID, lastActivityAt: 't1' }]), out: { checked: { read: 4, of: 13 } } })
  await b.start()
  expect((b.state.panel as any).checked).toEqual({ read: 4, of: 13 })
  b.w.out = {} // an answer of an older script says nothing: nothing is claimed
  await b.turn()
  expect((b.state.panel as any).checked ?? null).toBe(null)
})

// ---- drawing
const PANE = 'sattva-panel'
const TRAIL = { intent: 'accepted', status: 'implementing', done: 3, total: 7, verdict: null, stale: false, release: 0, steps: 0 }
const WAITING = { id: 'kid', title: 'Kid', state: 'idle', ready: false, trail: TRAIL, code: 'approve', arg: '', next: '/sattva:plan p', wait: true }
const OWN = { plan: null, trail: null, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }
const DATA = { rows: [], own: OWN, at: 0, stale: false, total: { done: 0, doing: 0, waits: 0, rest: 13 }, roadmap: null }

let kept: Record<string, unknown> = {}
const world = (on: any) => { mock.clock(on); on('state.get', ($: any, e: any) => ({ value: { value: kept[e.key] } })) }
const draw = async ($: any, data: any) => {
  kept = { lang: 'ru', panel: data }
  const ui = await $.ui.mount({ plugin: 'sattva', surface: 'terminal', component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns: 37, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const t = ((await ui.findAll({ type: 'Text' })) as any[]).map((x) => x.text as string)
  await ui.unmount()
  return t
}
const after = (t: string[], title: string) => t.slice(t.indexOf(title) + 1)

test('nobody waits, but only 4 of 13 sessions were read: it says so, not "никто не ждёт"', async ($, on) => {
  world(on)
  const t = await draw($, { ...DATA, checked: { read: 4, of: 13 } })
  expect(after(t, 'Ждут вас')[0]).toBe('проверено 4 из 13')
  expect(t).not.toContain('никто не ждёт')
})

test('every session read, or nothing said by the script: "никто не ждёт" as before', async ($, on) => {
  world(on)
  for (const checked of [{ read: 13, of: 13 }, undefined, null]) expect(after(await draw($, { ...DATA, checked }), 'Ждут вас')[0]).toBe('никто не ждёт')
})

test('somebody waits and the count is short: the list, then the line that it may be longer', { timeoutMs: 60000 }, async ($, on) => {
  world(on)
  const t = await draw($, { ...DATA, rows: [WAITING], checked: { read: 4, of: 13 } })
  const wait = after(t, 'Ждут вас')
  expect(wait.slice(0, 4)).toEqual(['⏳ Kid', '  план ждёт Approve', '  /sattva:plan p', 'проверено 4 из 13'])
  expect(t).not.toContain('никто не ждёт')
  // complete: no such line
  expect(after(await draw($, { ...DATA, rows: [WAITING], checked: { read: 13, of: 13 } }), 'Ждут вас')[3]).not.toBe('проверено 13 из 13')
})

test('data kept by an earlier version of the plugin (no checked) is drawn as before', async ($, on) => {
  world(on)
  expect(files).toBeTruthy()
  expect(after(await draw($, { ...DATA }), 'Ждут вас')[0]).toBe('никто не ждёт')
})

test('the minimized line marks a count that may be longer', async () => {
  const ru = strings('ru')
  const line = (checked: any) => widgetLine({ ...DATA, checked } as any, ru)
  expect(line({ read: 4, of: 13 })).toBe('⏳ 0+ · 🔄 0 · ✅ 0/13')
  for (const checked of [{ read: 13, of: 13 }, undefined, null]) expect(line(checked)).toBe('⏳ 0 · 🔄 0 · ✅ 0/13')
})
