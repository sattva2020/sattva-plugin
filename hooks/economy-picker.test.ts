import { test, expect, mock } from 'claude-code/testing'

// Economy mode, the picker (I-8; plan Task 7, engine measurement 2026-12-13): one table over every input × picker × state.
// The measured world (Claude Code 2.1.345): `$.session.model()` is always the person's pick, on every turn, a typed skill's
// turn included; a skill's own `model:` reaches a step only as `e.model`. Input: a plain prompt; /sattva:start and
// /sattva:implement (no model of their own); /sattva:plan and another plugin's /aif-plan (own model: opus). Picker: not
// touched; moved to Opus before the turn; moved to Haiku after it. State: the first turn of a session; a session with turns
// before it; after /clear (the old id was pinned); after a menu (AskUserQuestion); the option off for the session.
// The rule under test: the first step sets `seen`; any later change of session.model is a pick and pins; a step is
// substituted with the session's `level` only while not pinned and not off, else it runs on its own `e.model`.

const ON = { options: { economy: true } } as any
const SON = 'claude-sonnet-5-5'
const OPU = 'claude-opus-5-5'
const HAI = 'claude-haiku-5-5'

const INPUTS = {
  plain: { text: 'go on', own: undefined, level: undefined },
  start: { text: '/sattva:start x', own: undefined, level: undefined },
  plan: { text: '/sattva:plan x', own: OPU, level: 'opus' },
  implement: { text: '/sattva:implement q', own: undefined, level: 'sonnet' },
  foreign: { text: '/aif-plan x', own: OPU, level: undefined },
} as const
type Input = keyof typeof INPUTS
type Picker = 'untouched' | 'before' | 'between'
type State = 'first' | 'fresh' | 'clear' | 'menu' | 'off'

// the reference of the rule above, per cell: the model of the input's step, of the next plain step, and the pin
function expected(state: State, input: Input, picker: Picker) {
  const pickTurn = picker === 'before' ? OPU : SON
  const pickNext = picker === 'before' ? OPU : picker === 'between' ? HAI : SON
  const eTurn = INPUTS[input].own ?? pickTurn
  const base = state === 'first' ? undefined : 'sonnet' // the level a session with turns has
  const level = INPUTS[input].level ?? base // a stage sets or raises the level, a plain prompt keeps it
  const seen0 = state === 'first' ? undefined : SON
  const pin1 = seen0 !== undefined && pickTurn !== seen0
  const pin2 = pin1 || pickNext !== pickTurn
  const sub = (lv: string | undefined, pinned: boolean) => (state === 'off' || pinned || !lv ? undefined : lv)
  return { step: sub(level, pin1) ?? eTurn, next: sub(level, pin2) ?? pickNext, pinned: pin2 }
}

const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as any

function world(on: any) {
  const w = { id: 's0', model: SON, seen: [] as (string | undefined)[] }
  mock.store(on, {})
  on('session.id', () => ({ value: w.id }))
  on('session.model', () => ({ value: w.model }))
  on('state.set', () => ({ value: true }))
  on('prompt.submit', () => ({ drop: 'test' }))
  on('session.start', ($: any, e: any) => e)
  on('command.register', () => ({ value: true }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('ui.status', () => ({ value: true }))
  on('turn.start', ($: any, e: any) => e)
  on('turn.complete', () => ({ text: '' }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('agent.list', () => ({ value: [] }))
  on('classic.SessionStart', () => ({}))
  on('fs.exists', () => ({ value: false }))
  on('fs.list', () => ({ value: [] }))
  on('tool.call', () => ({ deny: 'test' }))
  on('turn.step', async function* ($: any, e: any, next: any) {
    w.seen.push(e.model)
    return yield* next(e)
  })
  return w
}

// one turn: the prompt, one step, a menu question when asked, the end of the turn; returns the step's model
async function turn($: any, w: ReturnType<typeof world>, text: string, ask = false, own?: string) {
  await $.prompt.submit({ text } as any)
  try {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: own ?? w.model, messageCount: 1 } as any)) void _
  } catch {
    // nothing beneath answers the request; the spy has seen the model
  }
  if (ask) await $.tool.call({ tool: 'AskUserQuestion', questions: [] } as any)
  await $.turn.complete(TURN)
  return w.seen.at(-1)
}

const status = async ($: any) => JSON.stringify(await $.command.run({ command: 'sattva-economy', args: 'status' }))

test('picker table: input × picker × state gives the step model and the pin', { ...ON, timeoutMs: 120000 }, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: 'E:/proj' } as any)
  const wrong: string[] = []
  for (const state of ['first', 'fresh', 'clear', 'menu', 'off'] as State[]) {
    for (const input of Object.keys(INPUTS) as Input[]) {
      for (const picker of ['untouched', 'before', 'between'] as Picker[]) {
        const cell = `${state}/${input}/${picker}`
        w.id = cell
        w.model = SON
        if (state === 'clear') {
          await turn($, w, 'hello')
          await turn($, w, '/sattva:implement p')
          w.model = HAI
          await turn($, w, 'hello') // the old session is pinned
          w.id = `${cell}/after-clear`
          w.model = SON
        }
        if (state !== 'first') {
          await turn($, w, 'hello') // seen = the session's model
          await turn($, w, '/sattva:implement p') // level sonnet
        }
        if (state === 'menu') await turn($, w, '/sattva:verify p', true)
        if (state === 'off') await $.command.run({ command: 'sattva-economy', args: 'off' })
        w.model = picker === 'before' ? OPU : SON
        const got = await turn($, w, INPUTS[input].text, false, INPUTS[input].own)
        w.model = picker === 'before' ? OPU : picker === 'between' ? HAI : SON
        const next = await turn($, w, 'and now')
        const pinned = (await status($)).includes('chosen by hand')
        const want = expected(state, input, picker)
        if (got !== want.step || next !== want.next) wrong.push(`${cell}: step ${got}, next ${next}; want ${want.step}, ${want.next}`)
        if (state !== 'off' && pinned !== want.pinned) wrong.push(`${cell}: pinned ${pinned}; want ${want.pinned}`)
      }
    }
  }
  expect(wrong).toEqual([])
})

// the cells that carry the verdicts of 2026-12-13, spelled out so the reference above cannot hide them
test('picker table: the pinned cells that matter', ON, async () => {
  // a pick after a first turn that is a typed command pins, and the next step runs on the pick (verify 2026-12-13, Row 8)
  expect(expected('first', 'implement', 'between')).toEqual({ step: 'sonnet', next: HAI, pinned: true })
  // a skill with its own model and no pick: no pin, the stage model
  expect(expected('fresh', 'plan', 'untouched')).toEqual({ step: 'opus', next: 'opus', pinned: false })
  expect(expected('fresh', 'foreign', 'untouched')).toEqual({ step: 'sonnet', next: 'sonnet', pinned: false })
})
