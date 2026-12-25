// Side panel, decision of 2026-12-12: the scale counts tasks only; sessions without a task are one line, with how many
// of them are unread. The script's side: test/panel-tasks-only.test.mjs.
import { test, expect, mock } from 'claude-code/testing'
import { bench, KID } from '../test/panel-bench.ts'

const row = (o: any = {}) => ({ ...KID, lastActivityAt: 't1', ...o })
const WHOLE = { done: 3, doing: 1, waits: 2, rest: 0 }
const panel = (b: any) => b.state.panel as any

test('the chats line comes from the script; while it is unfinished the last whole line stays', async () => {
  const b = bench({}, { list: JSON.stringify([row()]), out: { total: WHOLE, chats: { n: 12, unknown: 2 }, pending: 0, whole: WHOLE, wholeChats: { n: 12, unknown: 2 } } })
  await b.start()
  expect(panel(b).chats).toEqual({ n: 12, unknown: 2 })
  b.w.out = { total: { done: 0, doing: 9, waits: 0, rest: 40 }, chats: { n: 50, unknown: 40 }, pending: 6, whole: WHOLE, wholeChats: { n: 12, unknown: 2 } }
  await b.turn()
  expect([panel(b).total, panel(b).chats, panel(b).counting]).toEqual([WHOLE, { n: 12, unknown: 2 }, 6])
  b.w.out = { total: null, chats: { n: 4, unknown: 0 }, pending: 0, whole: null, wholeChats: { n: 4, unknown: 0 } } // no task at all: no scale, the line stays
  await b.turn()
  expect([panel(b).total, panel(b).chats]).toEqual([null, { n: 4, unknown: 0 }])
  b.w.out = { total: WHOLE } // an older script: no chats
  await b.turn()
  expect(panel(b).chats).toBeNull()
})

const PANE = 'sattva-panel'
const OWN = { plan: null, trail: null, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }
let kept: Record<string, unknown> = {}
const world = (on: any) => { mock.clock(on); on('state.get', ($: any, e: any) => ({ value: { value: kept[e.key] } })) }
const draw = async ($: any, data: any) => {
  kept = { lang: 'ru', panel: data }
  const ui = await $.ui.mount({ plugin: 'sattva', surface: 'terminal', component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns: 37, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
  const t = ((await ui.findAll({ type: 'Text' })) as any[]).map((x) => x.text as string)
  await ui.unmount()
  return t
}

test('the line of chats says how many, and for how many the task is unknown — never "none" for those', async ($, on) => {
  world(on)
  const base = { rows: [], own: OWN, at: 0, stale: false, total: WHOLE, roadmap: null }
  expect(await draw($, { ...base, chats: { n: 12, unknown: 0 } })).toContain('ещё чатов без задачи: 12')
  expect(await draw($, { ...base, chats: { n: 12, unknown: 2 } })).toContain('ещё чатов без задачи: 12, задача неизвестна у 2')
  expect((await draw($, { ...base, chats: null })).some((x) => x.includes('чатов без задачи'))).toBe(false)
  expect((await draw($, { ...base, total: null, chats: { n: 3, unknown: 0 } }))).toContain('ещё чатов без задачи: 3') // no task: no bar, the line stays
})
