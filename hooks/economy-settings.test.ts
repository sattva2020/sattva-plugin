import { test, expect, mock } from 'claude-code/testing'

// Economy mode, the behaviour verify 2026-12-13 found untested (Settings: tests — yes): /sattva-economy off|on, the
// pin and off restored from the store when the same session starts again, a failing $.session.model, the band.

const ON = { options: { economy: true } } as any
const SON = 'claude-sonnet-5-5'
const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as any
const BAND = { plugin: 'sattva', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 100 } } as any

function world(on: any, o: { store?: Record<string, unknown>; model?: () => unknown; state?: boolean } = {}) {
  const w = { seen: [] as (string | undefined)[] }
  mock.store(on, o.store ?? {})
  on('session.id', () => ({ value: 's1' }))
  on('session.model', o.model ?? (() => ({ value: SON })))
  if (o.state !== false) on('state.set', () => ({ value: true }))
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
  on('turn.step', async function* ($: any, e: any, next: any) {
    w.seen.push(e.model)
    return yield* next(e)
  })
  return w
}

async function turn($: any, w: { seen: (string | undefined)[] }, text: string) {
  await $.prompt.submit({ text } as any)
  try {
    for await (const _ of $.turn.step({ turnId: 't', index: 0, model: SON, messageCount: 1 } as any)) void _
  } catch {
    // nothing beneath answers the request; the spy has seen the model
  }
  await $.turn.complete(TURN)
  return w.seen.at(-1)
}

const command = async ($: any, args: string) => JSON.stringify(await $.command.run({ command: 'sattva-economy', args }))

test('/sattva-economy off stops the substitution for the session, on brings it back, status says which', ON, async ($, on) => {
  const w = world(on)
  await $.session.start({ cwd: 'E:/proj' } as any)
  expect(await turn($, w, '/sattva:plan x')).toBe('opus')
  expect(await command($, 'off')).toContain('off for this session')
  expect(await turn($, w, 'go on')).toBe(SON)
  expect(await command($, 'on')).toContain('Level: opus')
  expect(await turn($, w, 'go on')).toBe('opus')
})

test('the same session starting again keeps its pin from the store', ON, async ($, on) => {
  const store: Record<string, unknown> = { 'economy:s1': { level: 'opus', seen: SON, pinned: true } }
  const w = world(on, { store })
  await $.session.start({ cwd: 'E:/proj' } as any)
  expect(await turn($, w, 'go on')).toBe(SON) // pinned: not substituted
  expect(await command($, 'status')).toContain('chosen by hand')
  expect(await command($, 'status')).not.toContain('picker') // pinned: the step is the picker's own model, no pair (F2)
})

test('the same session starting again keeps its off from the store', ON, async ($, on) => {
  const w = world(on, { store: { 'economy:s1': { level: 'opus', seen: SON, off: true } } })
  await $.session.start({ cwd: 'E:/proj' } as any)
  expect(await turn($, w, 'go on')).toBe(SON)
  expect(await command($, 'status')).toContain('off for this session')
})

test('$.session.model fails: no substitution, and the band note says why', ON, async ($, on) => {
  const notes: unknown[] = []
  const w = world(on, { model: () => { throw new Error('no model') }, state: false })
  on('state.set', ($: any, e: any) => { if (e.key === 'economyNote') notes.push(e.value); return { value: true } })
  await $.session.start({ cwd: 'E:/proj' } as any)
  expect(await turn($, w, '/sattva:plan x')).toBe(SON)
  expect(String(notes.at(-1))).toMatch(/^economy: /)
})

test('the orchestrator: after a start_session child with /sattva: the next step runs on sonnet; an Opus stage does not raise the orchestrator (I-3); a plain one changes nothing', ON, async ($, on) => {
  const w = world(on)
  on('tool.call', () => ({ deny: 'test' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  const child = (prompt: string) => $.tool.call({ tool: 'mcp__ccd_session__start_session', prompt } as any)
  await child('tidy the docs')
  expect(await turn($, w, 'go on')).toBe(SON) // a plain child: no orchestrator (I-10)
  await child('/sattva:implement p')
  expect(await turn($, w, 'go on')).toBe('sonnet') // the orchestrator (I-5)
  await turn($, w, '/sattva:plan x')
  await child('/sattva:implement q')
  expect(await turn($, w, 'go on')).toBe('sonnet') // an Opus stage does not raise the orchestrator (I-3)
})

test('the band:`economy · <model>` above the prompt, the note when it failed, nothing without either', ON, async ($, on) => {
  let fail = false
  const w = world(on, { state: false, model: () => { if (fail) throw new Error('no access'); return { value: SON } } })
  on('ui.render', ($: any, e: any) => h($.ui.resolve(e).Box, { key: 'engine' }))
  await $.session.start({ cwd: 'E:/proj' } as any)
  const band = async () => {
    const ui = await $.ui.mount({ surface: 'desktop', ...BAND })
    const text = ((await ui.find({ type: 'Text', text: /econom/ })) as any)?.text ?? null
    await ui.unmount()
    return text
  }
  expect(await band()).toBe(null) // a plain chat
  await turn($, w, '/sattva:plan x')
  expect(await band()).toBe('economy · opus — step; picker sonnet') // the step runs on opus, the picker says sonnet
  expect(await command($, 'status')).toContain('step: opus; picker: sonnet')
  await turn($, w, '/sattva:implement x')
  expect(await band()).toBe('economy · sonnet') // the same model: the text as before
  fail = true
  await turn($, w, 'go on')
  expect(await band()).toMatch(/^economy: no model switch \(/)
})
