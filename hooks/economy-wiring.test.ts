import { test, expect, mock } from 'claude-code/testing'

// Economy mode, the wiring (verify 2026-12-12): /clear, a subagent's own Read, start → plan, a menu pick, the picker
// pin, the option off, child sessions and subagent spawns. Each test drives the engine events.

const ON = { options: { economy: true } } as any
const OFF = { options: { economy: false } } as any

// the session world: its id and its model can change during a test
function world(on: any, o: { state?: boolean; commands?: string[]; store?: Record<string, unknown> } = {}) {
  const w = { id: 's1', model: 'claude-sonnet-5-5' }
  mock.store(on, o.store ?? {})
  on('session.id', () => ({ value: w.id }))
  on('session.model', () => ({ value: w.model }))
  if (o.state !== false) on('state.set', () => ({ value: true }))
  on('prompt.submit', () => ({ drop: 'test' }))
  // what sattva.ts itself needs beneath it to start a session and end a turn
  on('session.start', ($: any, e: any) => e)
  on('command.register', ($: any, e: any) => { o.commands?.push(e.name); return { value: true } })
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('ui.status', () => ({ value: true }))
  on('turn.start', ($: any, e: any) => e)
  on('turn.complete', () => ({ text: '' }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('agent.list', () => ({ value: [] }))
  on('classic.SessionStart', () => ({}))
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  return w
}
const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as any

// beneath the mod: what the engine's own step would run on
function steps(on: any) {
  const seen: (string | undefined)[] = []
  on('turn.step', async function* ($: any, e: any, next: any) {
    seen.push(e.model)
    return yield* next(e)
  })
  return seen
}

async function step($: any, agentId?: string) {
  try {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: 'claude-sonnet-5-5', messageCount: 1, ...(agentId ? { agentId } : {}) } as any)) void _
  } catch {
    // nothing beneath answers the request; the spy has seen the model
  }
}

// a stage start the way a menu pick or a skill call makes it (the Read path shares this code after stageOfRead, which
// test/economy.test.mjs checks for `start/../plan/SKILL.md`; `$.plugin.root` is the mod's, not the test's)
const read = ($: any, skill: string, agentId?: string) =>
  $.tool.call({ tool: 'Skill', skill: `sattva:${skill}`, args: '', ...(agentId ? { agentId } : {}) } as any)

test('/clear: a new session id starts from its own state, so implement after plan runs on sonnet', ON, async ($, on) => {
  const w = world(on)
  const seen = steps(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($)
  expect(seen.at(-1)).toBe('opus')
  w.id = 's2' // /clear: a new id, no session.start
  await $.prompt.submit({ text: '/sattva:implement x' } as any)
  await step($)
  expect(seen.at(-1)).toBe('sonnet')
})

test('/clear wipes $.state: the band line is written again, though the model did not change', ON, async ($, on) => {
  const w = world(on, { state: false })
  const state = new Map<string, unknown>()
  on('state.set', ($: any, e: any) => { state.set(e.key, e.value); return { value: { isSet: true, version: 1 } } })
  steps(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($)
  expect(state.get('economyModel')).toBe('opus')
  w.id = 's2' // /clear: a new id, an empty $.state, no session.start
  state.clear()
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($)
  expect(state.get('economyModel')).toBe('opus')
})

test('a subagent\'s own Read of a SKILL.md does not change the main session', ON, async ($, on) => {
  world(on)
  const seen = steps(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: '/sattva:implement x' } as any)
  await $.turn.complete(TURN)
  await read($, 'plan', 'a1')
  await step($)
  expect(seen.at(-1)).toBe('sonnet')
  await $.prompt.submit({ text: 'what is 2+2' } as any)
  await read($, 'plan', 'a2')
  await step($)
  expect(seen.at(-1)).toBe('sonnet')
})

test('start → plan raises to opus', ON, async ($, on) => {
  world(on)
  const seen = steps(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: '/sattva:implement a' } as any)
  await $.turn.complete(TURN)
  await $.prompt.submit({ text: '/sattva:start new task' } as any)
  await read($, 'plan')
  await step($)
  expect(seen.at(-1)).toBe('opus')
})

test('a menu pick after implement raises to opus; verify → menu → fix stays sonnet; a menu pick of implement after opus goes back to sonnet, a nested one does not', ON, async ($, on) => {
  const w = world(on)
  const seen = steps(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: '/sattva:verify p' } as any)
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  await read($, 'fix')
  await step($)
  expect(seen.at(-1)).toBe('sonnet') // fix from verify's menu is fix-verify
  w.id = 's2'
  await $.prompt.submit({ text: '/sattva:implement p' } as any)
  await $.tool.call({ tool: 'Skill', skill: 'sattva:security', args: '' } as any) // nested: no raise
  await step($)
  expect(seen.at(-1)).toBe('sonnet')
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  await read($, 'plan')
  await step($)
  expect(seen.at(-1)).toBe('opus')
  await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  await read($, 'implement')
  await step($)
  expect(seen.at(-1)).toBe('sonnet') // a menu pick of implement after opus: the human's choice, back to sonnet (F3)
  w.id = 's3'
  await $.prompt.submit({ text: '/sattva:plan p' } as any)
  await read($, 'implement') // no question in between: a nested start, the level stays
  await step($)
  expect(seen.at(-1)).toBe('opus')
})

test('picker: a skill command does not pin (session.model stays the pick); a picker change pins', ON, async ($, on) => {
  const w = world(on)
  const seen = steps(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: 'hello' } as any)
  await step($)
  await $.prompt.submit({ text: '/aif-plan x' } as any)
  await step($)
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($)
  expect(seen.at(-1)).toBe('opus') // not pinned
  await $.turn.complete(TURN)
  w.model = 'claude-haiku-5-5' // the person moved the picker
  await $.prompt.submit({ text: 'go on' } as any)
  await step($)
  expect(seen.at(-1)).toBe('claude-sonnet-5-5') // the step's own model: not substituted
})

test('option off: no command, no substitution, no store, no spawn change until a rush stage starts (I-12)', OFF, async ($, on) => {
  const store: Record<string, unknown> = {}
  const commands: string[] = []
  world(on, { commands, store })
  const seen = steps(on)
  const models: (string | undefined)[] = []
  on('agent.spawn', ($: any, e: any) => {
    models.push(e.model)
    return { deny: 'test' }
  })
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($)
  expect(seen.at(-1)).toBe('claude-sonnet-5-5')
  expect(commands).not.toContain('sattva-economy')
  expect(JSON.stringify(store)).not.toContain('economy:')
  await $.agent.spawn({ description: 'd', subagentType: 'general-purpose', prompt: 'Sattva rush stage: implement · p', model: 'opus' } as any).catch(() => undefined)
  expect(models).toEqual(['sonnet'])
  await step($)
  expect(seen.at(-1)).toBe('sonnet') // the main session is a chain driver from here on (defect 21.12)
})

test('child sessions: implement and fix-verify children get sonnet; others and forks are untouched', ON, async ($, on) => {
  world(on)
  const calls: any[] = []
  on('tool.call', ($: any, e: any) => {
    calls.push(e)
    return { deny: 'test' }
  })
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: 'run the plans' } as any)
  const tool = 'mcp__ccd_session__start_session'
  await $.tool.call({ tool, initiation: 'user_asked', title: 'a', prompt: '/sattva:implement p' } as any)
  await $.tool.call({ tool, initiation: 'user_asked', title: 'b', prompt: '/sattva:fix verify p' } as any)
  await $.tool.call({ tool, initiation: 'user_asked', title: 'c', prompt: '/sattva:plan p' } as any)
  await $.tool.call({ tool, initiation: 'user_asked', title: 'd', prompt: '/sattva:implement p', context: 'fork' } as any)
  await $.tool.call({ tool, initiation: 'user_asked', title: 'e', prompt: 'tidy the docs' } as any)
  expect(calls.map((c) => c.model)).toEqual(['sonnet', 'sonnet', undefined, undefined, undefined])
})

test('agent spawns: only in a Sattva session; a named model stays; a rush stage takes the table', ON, async ($, on) => {
  world(on)
  const models: (string | undefined)[] = []
  on('agent.spawn', ($: any, e: any) => {
    models.push(e.model)
    return { deny: 'test' }
  })
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  await $.prompt.submit({ text: 'look around' } as any)
  const spawn = (x: any) => $.agent.spawn({ description: 'd', ...x } as any).catch(() => undefined)
  await spawn({ subagentType: 'Explore', prompt: 'find x' }) // a plain chat: untouched
  await $.prompt.submit({ text: '/sattva:implement p' } as any)
  await spawn({ subagentType: 'Explore', prompt: 'find x' })
  await spawn({ subagentType: 'Explore', prompt: 'find x', model: 'sonnet' })
  await spawn({ subagentType: 'sattva:verifier', prompt: 'judge' })
  await spawn({ subagentType: 'general-purpose', prompt: 'Sattva rush stage: fix · p', model: 'opus' })
  expect(models).toEqual([undefined, 'haiku', 'sonnet', 'opus', 'sonnet'])
})
