// Class: what session.start puts into $.state. /clear wipes $.state and raises no session.start; the module's own memory
// stays, and what classic.SessionStart writes outlives the wipe (measured on the engine 2.1.345).
import { test, expect, mock } from 'claude-code/testing'
import { bench } from '../test/panel-bench.ts'

const PLAN = 'docs/sattva/2026-10-12-reminders/plan.md'
const TEXT = 'Level: L · Mode: feature · Status: implementing\n\n## Tasks\n- [x] 1. a\n- [ ] 2. b\n'
const rel = (p: string) => String(p).split('\\').join('/').replace(/^.*?(?=docs\/sattva)/, '')
const START = { cwd: 'E:/proj', surface: 'terminal', isInteractive: true } as any

const world = ($: any, on: any, store: Record<string, unknown> = {}) => {
  const state = new Map<string, unknown>() // the engine's $.state, so that a test can wipe it
  const w = { state, store, cwd: 'E:/proj', setting: 'russian', filled: [] as string[], sid: 1, usd: 0, clear: async () => {} }
  on('state.get', ($: any, e: any, next: any) => (e.plugin === 'sattva' ? { value: { value: state.get(e.key), version: 1 } } : next(e)))
  on('state.set', ($: any, e: any, next: any) => { if (e.plugin !== 'sattva') return next(e); state.set(e.key, e.value); return { value: { isSet: true, version: 1 } } })
  on('settings.read', () => ({ value: { language: w.setting } }))
  on('fs.exists', ($: any, e: any) => ({ value: PLAN.startsWith(rel(e.path)) }))
  on('fs.list', () => ({ value: [{ name: '2026-10-12-reminders', kind: 'dir', size: 0 }] }))
  on('fs.stat', ($: any, e: any) => (/verify\.md$|moved/.test(e.path) ? { deny: 'no such file' } : { value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }))
  on('fs.read', () => ({ value: TEXT }))
  on('session.start', ($: any, e: any) => e)
  on('classic.SessionStart', () => ({}))
  on('command.register', () => ({ value: true }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [], cost: { usd: w.usd } } }))
  on('session.surfaces', () => ({ value: ['terminal'] }))
  on('session.id', () => ({ value: `sess-${w.sid}` }))
  on('session.cwd', () => ({ value: w.cwd }))
  on('ui.status', () => ({ value: true }))
  on('ui.panes', () => ({ value: [] }))
  on('mcp.call', () => ({ deny: 'no server' }))
  on('prompt.fill', ($: any, e: any) => { w.filled.push(e.text); return { isFilled: true } })
  on('prompt.submit', () => ({ drop: 'test' }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('ui.render', ($: any, e: any) => h($.ui.resolve(e).Box, { key: 'engine' }, e.props.text ?? ''))
  on('store.get', ($: any, e: any) => ({ value: store[e.key] }))
  on('store.set', ($: any, e: any) => { store[e.key] = e.value; return { value: undefined } })
  const clock = mock.clock(on)
  w.clear = async () => { w.sid++; w.usd = 0; state.clear(); await $.classic.SessionStart({ source: 'clear' } as any); await clock.settle() }
  return { w, clock }
}
const BAND = { plugin: 'sattva', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 80 } } as any
const PANE = { plugin: 'sattva', surface: 'desktop', component: 'Pane', requestId: 'sattva-panel', props: { placement: 'side', bodyColumns: 60 } } as any
const drawn = async ($: any, what: any) => { const ui = await $.ui.mount(what); const s = JSON.stringify(await ui.find({ type: 'Box' })); await ui.unmount(); return s }

test('language: after /clear the panel and the band still speak Russian, also after a second one', async ($, on) => {
  const { w, clock } = world($, on)
  await $.session.start(START)
  await clock.settle()
  for (const n of [0, 1, 2]) {
    if (n) await w.clear()
    expect([n, w.state.get('lang')]).toEqual([n, 'ru'])
    expect([n, (await drawn($, BAND)).includes('ещё не привязан к этой сессии')]).toEqual([n, true])
    w.state.delete('panel')
    expect([n, (await drawn($, PANE)).includes('нет данных о субсессиях')]).toEqual([n, true])
  }
})

test('language: the plugin option still wins after /clear', { options: { language: 'de' } } as any, async ($, on) => {
  const { w } = world($, on)
  await $.session.start(START)
  await w.clear()
  expect(w.state.get('lang')).toBe('de')
})

test('links: after /clear a path still resolves from the folder the session started in', async ($, on) => {
  const { w } = world($, on)
  await $.session.start(START)
  w.cwd = 'E:/proj/moved' // the session has moved meanwhile
  const base = w.state.get('base')
  await w.clear()
  expect([base, w.state.get('base')]).toEqual(['E:/proj', 'E:/proj'])
})

test('the hint of a plan nobody works with here: back after /clear, as in any fresh session; no Next: buttons', async ($, on) => {
  const { w } = world($, on)
  await $.session.start(START)
  await $.prompt.submit({ text: 'hello' } as any)
  expect(w.state.get('unbound')).toBe('') // gone with the first prompt
  await w.clear()
  expect(w.state.get('unbound')).toBe(`/sattva:implement ${PLAN}`)
  expect(w.state.get('buttons') ?? []).toEqual([])
  expect(await drawn($, BAND)).toContain('unbound-go')
})

test('a handoff: its command is the one offer after /clear, not the hint', async ($, on) => {
  const { w } = world($, on, { 'handoff:next': `/sattva:verify ${PLAN}` })
  await $.session.start(START)
  await w.clear()
  expect(w.filled).toEqual([`/sattva:verify ${PLAN}`])
  expect([w.state.get('buttons'), w.state.get('unbound')]).toEqual([[`/sattva:verify ${PLAN}`, '/sattva-status'], ''])
  expect(w.state.get('lang')).toBe('ru')
})

test('a compaction keeps the state, so nothing is put back', async ($, on) => {
  const { w, clock } = world($, on)
  await $.session.start(START)
  await clock.settle()
  w.state.clear()
  await $.classic.SessionStart({ source: 'compact' } as any)
  await clock.settle()
  expect([...w.state.keys()]).toEqual([])
})

test('panel: the pane outlasts /clear — known as open, sessions stay drawn, the old plan is gone, then it reads afresh', async () => {
  const b = bench({})
  await b.start()
  expect((b.state.panel as any).own.plan.file).toBe(PLAN)
  const runs = b.w.runs
  b.w.fail = true // the app is silent: only what the module remembers is left
  await b.clear([])
  expect(b.state.panelOpen).toBe(true)
  const d = b.state.panel as any
  expect([d.rows.length, d.own.plan, d.stale]).toEqual([1, null, true])
  b.w.fail = false
  await b.clear([])
  expect([b.w.runs, (b.state.panel as any).stale, b.w.opened]).toEqual([runs + 1, false, 1])
})

test('panel: off stays off after /clear', async () => {
  const b = bench({}, { options: { panel: false } })
  await b.clear()
  expect([b.w.opened, b.state.panel, b.state.panelOpen]).toEqual([0, undefined, undefined])
})

// The engine's cost counter starts from zero at /clear (measured on 2.1.345): the meter starts again with it.
const spend = async ($: any, w: any, text: string, usd: number) => {
  await $.prompt.submit({ text } as any)
  w.usd += usd
  await $.turn.complete({ answer: 'ok', durationMs: 1, turns: 1 } as any)
}
const ledger = (w: any) => w.store[`cost:${PLAN}`]

test('cost: the first turn after /clear is counted, also a cheaper one than the session before it', async ($, on) => {
  const { w } = world($, on)
  await $.session.start(START)
  await spend($, w, `/sattva:implement ${PLAN}`, 2)
  expect(ledger(w)).toEqual({ implement: 2 })
  await w.clear()
  await spend($, w, `/sattva:verify ${PLAN}`, 0.5)
  await w.clear()
  await spend($, w, `/sattva:verify ${PLAN}`, 4)
  expect(ledger(w)).toEqual({ implement: 2, verify: 4.5 })
})

test('cost: what a new conversation spends on something else is not billed to the old plan', async ($, on) => {
  const { w } = world($, on)
  await $.session.start(START)
  await spend($, w, `/sattva:implement ${PLAN}`, 2)
  await w.clear()
  await spend($, w, 'hello', 3)
  await spend($, w, 'and this', 1)
  expect(ledger(w)).toEqual({ implement: 2 })
})

test('cost: a stage run before the plan existed still reaches the plan over /clear', async ($, on) => {
  const { w } = world($, on)
  await $.session.start(START)
  await spend($, w, '/sattva:intent reminders', 1)
  await w.clear()
  await spend($, w, `/sattva:implement ${PLAN}`, 0.5)
  expect(ledger(w)).toEqual({ intent: 1, implement: 0.5 })
})
