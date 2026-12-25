import { test, expect, mock } from 'claude-code/testing'

const ON = { options: { economy: true } } as any
const OFF = { options: { economy: false } } as any

// drive one step to its end (a stream; the test's own spy answers beneath the mod)
async function step($: any, input: any) {
  try {
    for await (const _ of $.turn.step(input)) void _
  } catch {
    // nothing beneath the spy answers the request; the spy has already seen the model
  }
}

// what the engine's own step would run on: the last model the rest of the chain saw
function spy(on: any, seen: string[]) {
  on('turn.step', async function* ($: any, e: any, next: any) {
    seen.push(e.model)
    return yield* next(e)
  })
}

test('a typed /sattva:plan makes the next step run on opus; a typed implement after it runs on sonnet', ON, async ($, on) => {
  mock.store(on, {})
  on('session.model', () => ({ value: 'sonnet' }))
  on('session.id', () => ({ value: 'test-session' }))
  on('state.set', () => ({ value: true }))
  const seen: string[] = []
  spy(on, seen)
  on('prompt.submit', () => ({ drop: 'test' }))
  await $.prompt.submit({ text: '/sattva:plan docs/sattva/x/plan.md' } as any)
  await step($, { turnId: 't', index: 0, model: 'sonnet', messageCount: 1 } as any)
  expect(seen.at(-1)).toBe('opus')
  await $.prompt.submit({ text: '/sattva:implement docs/sattva/x/plan.md' } as any)
  await step($, { turnId: 't2', index: 0, model: 'sonnet', messageCount: 1 } as any)
  expect(seen.at(-1)).toBe('sonnet') // defect 21.12: implement at the top level goes back to sonnet
})

test('option off: no substitution', OFF, async ($, on) => {
  mock.store(on, {})
  on('session.model', () => ({ value: 'sonnet' }))
  on('session.id', () => ({ value: 'test-session' }))
  on('state.set', () => ({ value: true }))
  const seen: string[] = []
  spy(on, seen)
  on('prompt.submit', () => ({ drop: 'test' }))
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($, { turnId: 't', index: 0, model: 'sonnet', messageCount: 1 } as any)
  expect(seen.at(-1)).toBe('sonnet')
})

test('a subagent step is never rewritten', ON, async ($, on) => {
  mock.store(on, {})
  on('session.model', () => ({ value: 'sonnet' }))
  on('session.id', () => ({ value: 'test-session' }))
  on('state.set', () => ({ value: true }))
  const seen: string[] = []
  spy(on, seen)
  on('prompt.submit', () => ({ drop: 'test' }))
  await $.prompt.submit({ text: '/sattva:plan x' } as any)
  await step($, { turnId: 't', index: 0, model: 'haiku', messageCount: 1, agentId: 'a1' } as any)
  expect(seen.at(-1)).toBe('haiku')
})
