// Дефект: после /clear дочерняя сессия не знает родителя (intent docs/sattva/2026-12-21-child-knows-orchestrator, I-17).
// The app keeps the parent (get_session self); the mod puts one line about it into the context of every turn.
import { test, expect, mock } from 'claude-code/testing'

const P = 'local_11111111-1111-4111-8111-111111111111' // real ids are 42 characters long
const S = 'local_22222222-2222-4222-8222-222222222222'
const CHILD = `Sattva: the orchestrator of this session is ${P}.`
const json = (v: unknown) => ({ value: { content: [{ type: 'text', text: JSON.stringify(v) }], isError: false } })

const world = ($: any, on: any) => {
  const state = new Map<string, unknown>()
  const store: Record<string, unknown> = {}
  const w = {
    surfaces: ['desktop'] as string[], me: { sessionId: S, parentSessionId: P as string | undefined, detached: false } as any,
    list: [{ sessionId: P, isArchived: false }] as any[], fail: false, mcp: [] as string[], selfCalls: 0, sid: 1, seen: [] as any[],
  }
  on('state.get', ($: any, e: any, next: any) => (e.plugin === 'sattva' ? { value: { value: state.get(e.key), version: 1 } } : next(e)))
  on('state.set', ($: any, e: any, next: any) => { if (e.plugin !== 'sattva') return next(e); state.set(e.key, e.value); return { value: { isSet: true, version: 1 } } })
  on('settings.read', () => ({ value: { language: 'english' } }))
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  on('session.start', ($: any, e: any) => e)
  on('classic.SessionStart', () => ({}))
  on('command.register', () => ({ value: true }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [], cost: { usd: 0 } } }))
  on('session.surfaces', () => ({ value: w.surfaces }))
  on('session.id', () => ({ value: `sess-${w.sid}` }))
  on('session.cwd', () => ({ value: 'E:/proj' }))
  on('ui.status', () => ({ value: true }))
  on('ui.panes', () => ({ value: [] }))
  on('mcp.call', async ($: any, e: any) => {
    w.mcp.push(e.tool)
    if (w.fail) return { deny: 'no server' }
    if (e.tool === 'get_session' && e.args.session_id === 'self') { w.selfCalls++; return json(w.me) }
    if (e.tool === 'list_sessions') return json(w.list)
    return { deny: 'unexpected' }
  })
  on('prompt.submit', ($: any, e: any) => { w.seen.push(e); return { drop: 'test' } })
  on('turn.complete', () => ({ text: '' }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('store.get', ($: any, e: any) => ({ value: store[e.key] }))
  on('store.set', ($: any, e: any) => { store[e.key] = e.value; return { value: undefined } })
  const clock = mock.clock(on)
  // /clear: a new engine session id, an empty $.state, and classic.SessionStart with source clear (measured on 2.1.345)
  const clear = async () => { w.sid++; state.clear(); await $.classic.SessionStart({ source: 'clear' } as any); await clock.settle() }
  // one turn: what the mod hands on in `context`, and how many times the app was asked who this session is
  const turn = async (text = 'hello') => {
    const before = w.selfCalls
    await $.prompt.submit({ text } as any)
    const context: string[] = w.seen[w.seen.length - 1].context ?? []
    return { context, asked: w.selfCalls - before }
  }
  return { w, clear, turn, clock }
}

test('a child session knows its orchestrator on every turn, also after /clear; no answer, detached, archived, a chain', async ($, on) => {
  const { w, clear, turn } = world($, on)
  await $.session.start({ cwd: 'E:/proj', surface: 'desktop', isInteractive: true } as any)

  // the first turn and a plain second one: one new line; the app is asked who we are once
  let t = await turn()
  expect([t.context.length, t.context[0]?.startsWith(CHILD), t.asked]).toEqual([1, true, 1])
  t = await turn()
  expect([t.context.length, t.context[0]?.startsWith(CHILD), t.asked]).toEqual([1, true, 0])

  // the defect: /clear, and the line is back; the app is asked again
  await clear()
  t = await turn()
  expect([t.context.length, t.context[0]?.startsWith(CHILD), t.asked]).toEqual([1, true, 1])

  // F1: a turn started by a message of another session names the parent of the app, not the sender
  t = await turn('<cross-session-message from="local_other">go</cross-session-message>')
  expect([t.context.length, t.context[0]?.startsWith(CHILD), t.context[0]?.includes('local_other')]).toEqual([1, true, false])

  // F2 (dangerous: failure): the app is silent — the turn goes on without the line, the next turn asks again and gets it
  await clear()
  w.fail = true
  t = await turn()
  expect(t.context).toEqual([])
  w.fail = false
  t = await turn()
  expect([t.context.length, t.context[0]?.startsWith(CHILD), t.asked]).toEqual([1, true, 1])

  // detached: no orchestrator, as now
  await clear()
  w.me = { sessionId: S, parentSessionId: P, detached: true }
  expect((await turn()).context).toEqual([])

  // the parent is archived: as now, plus the one line the person sees
  await clear()
  w.me = { sessionId: S, parentSessionId: P, detached: false }
  w.list = [{ sessionId: P, isArchived: true }]
  t = await turn()
  expect(t.context.length).toBe(1)
  expect(t.context[0]).toContain(`the orchestrator ${P} of this session is archived`)
  expect(t.context[0]).toContain(`«оркестратор ${P} в архиве»`)

  // F3: the parent is not in the list (or the list did not come): still a child, never archived, never no line
  w.list = []
  await clear()
  t = await turn()
  expect([t.context.length, t.context[0]?.startsWith(CHILD)]).toEqual([1, true])

  // F4, F5: a session in the middle of a chain — parent and children; archived and side-chat children do not count; one line
  const kid = (id: string, o: any = {}) => ({ sessionId: id, isArchived: false, startedBy: S, ...o })
  w.list = [{ sessionId: P, isArchived: false }, kid('local_k1'), kid('local_k2'), kid('local_k3', { isArchived: true }), kid('local_k4', { sideChat: true }), { sessionId: 'local_z', startedBy: 'local_k1' }]
  await clear()
  t = await turn()
  expect(t.context.length).toBe(1)
  expect(t.context[0].startsWith(CHILD)).toBe(true)
  expect(t.context[0]).toContain('this session is an orchestrator — 2 live child session(s)')
  // I-14: the longest combination, with real ids; the plugin root of a real install is longer than here (>= 115 characters)
  const rules = t.context[0].match(/Rules: (\S+) § 7/)![1] // <plugin root>/skills/sessions/references/ORCHESTRATOR.md
  expect(t.context[0].length + Math.max(0, 115 + '/skills/sessions/references/ORCHESTRATOR.md'.length - rules.length)).toBeLessThanOrEqual(800)

  // only archived or side-chat children, no parent: no orchestrator part
  w.me = { sessionId: S, detached: false }
  w.list = [kid('local_k3', { isArchived: true }), kid('local_k4', { sideChat: true })]
  await clear()
  expect((await turn()).context).toEqual([])

  // I-12: the terminal and the cloud are not changed — no line and no call to the app
  w.surfaces = ['terminal']
  w.mcp.length = 0
  await clear()
  w.mcp.length = 0
  expect((await turn()).context).toEqual([])
  expect(w.mcp).toEqual([])
})
