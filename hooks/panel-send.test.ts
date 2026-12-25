// What a button of the side panel may send by itself: `check`, `verify`, `implement` of this session's own plan, nothing
// else. Two bans: a signature never leaves the prompt box on its own, and no step outside the list is sent at once.
import { test, expect, mock } from 'claude-code/testing'
import { press } from './next.tsx'

const DIR = 'docs/sattva/2026-10-12-reminders'
const PLAN = `${DIR}/plan.md`
const NAME = '2026-10-12-reminders'
const ACCEPT = `/sattva:verify accept ${PLAN}`
const SIGN = `/sattva:intent accept ${DIR}/intent.md`
const planText = (status = 'implementing', tasks = '- [x] 1. a\n- [x] 2. b', tail = '') =>
  `# Plan: reminders\n\nLevel: M · Mode: feature · Status: ${status}\n\n## Tasks\n${tasks}\n${tail}`
const OPEN_TASKS = '- [x] 1. a\n- [ ] 2. b'
const PANE = 'sattva-panel'
const START = { cwd: 'E:/proj', surface: 'desktop', isInteractive: true } as any
const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as any
const WORKER = { id: 'kid', title: 'Kid', state: 'working', ready: false, trail: null, code: null, arg: '', next: null, wait: false, list: 'work', since: null, parent: null, link: null, early: null, merge: null }

const rel = (p: string) => String(p).split('\\').join('/').replace(/^.*?(?=docs\/sattva)/, '')
// the engine and the app beneath the plugin; `w.out`: what panel.mjs answers on top of its empty rows
const world = (on: any) => {
  const w: any = { files: {} as Record<string, string>, runs: [] as any[], filled: [] as string[], sent: [] as string[], toasts: [] as string[], box: '', out: {} }
  const store: Record<string, unknown> = { 'bound:sess-1': [NAME] }
  w.clock = mock.clock(on)
  on('fs.exists', ($: any, e: any) => { const p = rel(e.path); return { value: p in w.files || Object.keys(w.files).some((f) => f.startsWith(`${p}/`)) } })
  on('fs.list', () => ({ value: [{ name: NAME, kind: 'dir', size: 0 }] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }))
  on('fs.read', ($: any, e: any) => ({ value: w.files[rel(e.path)] }))
  on('store.get', ($: any, e: any) => ({ value: store[e.key] }))
  on('store.set', ($: any, e: any) => { store[e.key] = e.value; return { value: undefined } })
  on('store.delete', ($: any, e: any) => { delete store[e.key]; return { value: undefined } })
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.start', ($: any, e: any) => e)
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows', state: { status: 'idle' } } }))
  on('command.register', () => ({ value: true }))
  on('command.run', ($: any, e: any) => { w.runs.push({ command: e.command, args: e.args }); return {} })
  on('ui.status', () => ({ value: true }))
  on('ui.toast', ($: any, e: any) => { w.toasts.push(String(e?.text ?? e)); return { value: true } })
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('prompt.read', () => ({ value: { text: w.box, cursor: w.box.length } }))
  on('prompt.fill', ($: any, e: any) => { w.filled.push(e.text); return { isFilled: true } })
  on('prompt.submit', ($: any, e: any) => { w.sent.push(e.text); return { drop: 'test' } })
  on('mcp.call', ($: any, e: any) => ({ value: { content: [{ type: 'text', text: e.tool === 'list_sessions' ? 'No other sessions found.' : JSON.stringify({ sessionId: 'me', originCwd: 'E:/proj' }) }], isError: false } }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: JSON.stringify({ rows: [], ...w.out }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('ui.render', ($: any, e: any) => h($.ui.resolve(e).Box, { key: 'engine' }))
  return w
}
const pane = ($: any) => $.ui.mount({ plugin: 'sattva', surface: 'desktop', component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns: 37, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
const band = ($: any) => $.ui.mount({ plugin: 'sattva', surface: 'desktop', component: 'AbovePrompt', props: { hasSurvey: false, isWorking: false, maxRows: 10, bodyColumns: 100 } } as any)
const family = { family: [WORKER], tasks: [] as any[], me: { state: 'idle', since: null, covered: [] }, human: [] }
const settled = async ($: any, w: any) => { await w.clock.settle(); await $.turn.complete(TURN); await w.clock.settle() }
// the orchestrator view keeps «this session» folded: its buttons are behind the fold
const openOwn = async (ui: any) => {
  for (const key of ['panel-next', 'panel-accept', 'panel-sign']) if (await ui.find({ key })) return
  if (await ui.find({ key: 'o-own-toggle' })) await ui.press({ key: 'o-own-toggle' })
}

test('a signature is never sent by itself: every button of an accept or a sign-off only fills the box', { timeoutMs: 60000 }, async ($, on) => {
  const w = world(on)
  const pressed: string[] = []
  // presses each of these buttons that stands there; every press leaves exactly the command in the box
  const pressAll = async (ui: any, keys: string[], cmd: string) => {
    for (const key of keys) {
      if (!(await ui.find({ key }))) continue
      w.filled.length = 0
      await ui.press({ key })
      await w.clock.settle()
      expect([key, w.filled]).toEqual([key, [cmd]])
      pressed.push(key)
    }
  }
  const SIDE = ['panel-next', 'panel-accept', 'panel-sign', 'o-wait-own', 'o-wait-own-sign', `o-wait-task:${NAME}-sign`]
  const both = async (cmd: string) => {
    for (const out of [{}, { ...family, tasks: w.tasks ?? [] }]) {
      w.out = out
      await settled($, w)
      const ui = await pane($)
      await openOwn(ui)
      await pressAll(ui, SIDE, cmd)
      await ui.unmount()
    }
  }
  w.files[PLAN] = planText()
  w.files[`${DIR}/verify.md`] = 'Date: x · Verdict: PASS-UNPROVEN\n'
  await $.session.start(START)
  await both(ACCEPT)
  await $.session.start(START) // a filled box takes the band's buttons away: published again
  await w.clock.settle()
  const ui = await band($)
  await pressAll(ui, ['next1'], ACCEPT)
  await ui.unmount()
  expect(pressed.sort()).toEqual(['next1', 'o-wait-own', 'o-wait-own-sign', 'panel-next', 'panel-next'])

  // the answer names no command: the sign button stands by the plan's own state
  pressed.length = 0
  w.box = ''
  await $.prompt.submit({ text: `/sattva:implement ${PLAN}` } as any)
  w.sent.length = 0
  await $.turn.complete({ ...TURN, answer: 'Next: nothing now — waiting for you' })
  await w.clock.settle()
  for (const out of [{}, family]) {
    w.out = out
    await $.session.start(START)
    await w.clock.settle()
    const side = await pane($)
    await openOwn(side)
    await pressAll(side, ['panel-accept', 'o-wait-own-sign'], ACCEPT)
    expect(await side.find({ key: 'panel-next' })).toBeFalsy()
    await side.unmount()
  }
  expect(pressed.sort()).toEqual(['o-wait-own-sign', 'panel-accept', 'panel-accept'])

  // an intent nobody signed, with no plan yet
  pressed.length = 0
  delete w.files[PLAN]
  delete w.files[`${DIR}/verify.md`]
  w.files[`${DIR}/intent.md`] = '# Intent: Reminders\n\nAuthor: a · Status: draft\n\n## Problem\nx\n'
  w.tasks = [{ task: NAME, code: 'sign', arg: '', next: SIGN, id: null }]
  await both(SIGN)
  expect(pressed.sort()).toEqual([`o-wait-task:${NAME}-sign`, 'panel-sign', 'panel-sign'])

  expect(w.runs).toEqual([])
  expect(w.sent).toEqual([])
})

test('a step outside the list is not sent at once; the own check, verify and implement go once', async ($, on) => {
  const w = world(on)
  w.files[PLAN] = planText('implementing', OPEN_TASKS)
  await $.session.start(START)
  await w.clock.settle()
  const gap = () => w.clock.advance(60000)

  // the panel button: two presses before the app took the command, and one right after, start one run
  let ui = await pane($)
  await ui.press({ key: 'panel-next' })
  await ui.press({ key: 'panel-next' })
  await w.clock.settle()
  await ui.press({ key: 'panel-next' })
  await w.clock.settle()
  expect([w.runs, w.filled]).toEqual([[{ command: 'sattva:implement', args: PLAN }], []])
  await gap()
  // the panel was drawn for an implementing plan; by the press it is verified, and implement means the release steps
  w.files[PLAN] = planText('verified', '- [x] 1. a', '\n## Release\n- [ ] R1. push\n')
  w.runs.length = 0
  await ui.press({ key: 'panel-next' })
  await w.clock.settle()
  expect([w.runs, w.filled]).toEqual([[], [`/sattva:implement ${PLAN}`]])
  await ui.unmount()

  // «this session» of the orchestrator view runs it too; the same command from the band only fills the box
  w.files[PLAN] = planText('implementing', OPEN_TASKS)
  w.out = { ...family, human: ['implement'] }
  await settled($, w)
  await gap()
  w.filled.length = 0
  w.runs.length = 0
  ui = await pane($)
  await ui.press({ key: 'o-wait-own' })
  await w.clock.settle()
  expect([w.runs, w.filled]).toEqual([[{ command: 'sattva:implement', args: PLAN }], []])
  await ui.unmount()
  await gap()
  await $.session.start(START)
  await w.clock.settle()
  w.filled.length = 0
  w.runs.length = 0
  const top = await band($)
  await top.press({ key: 'next1' })
  await w.clock.settle()
  expect([w.runs, w.filled]).toEqual([[], [`/sattva:implement ${PLAN}`]])
  await top.unmount()

  // the table of the design, straight through press: what is sent and what only fills the box
  const t: any = { status: 'implementing', info: { state: { status: 'idle' } } as any, now: 0, queue: [] as (() => unknown)[], runs: [] as string[], filled: [] as string[], toasts: [] as string[] }
  const $$: any = {
    state: { get: async (r: any) => ({ value: r.key === 'bound' ? [NAME] : r.key === 'lang' ? 'en' : undefined }), set: async () => undefined },
    fs: { exists: async () => true, list: async () => [{ name: NAME, kind: 'dir' }], stat: async () => ({ mtimeMs: 1 }), read: async () => planText(t.status, OPEN_TASKS, t.status === 'verified' ? '\n## Release\n- [ ] R1. push\n' : '') },
    session: { info: async () => t.info },
    clock: { now: async () => t.now, after: (_: number, fn: () => unknown) => { t.queue.push(fn) } },
    command: { run: async (c: any) => { t.runs.push(`/${c.command} ${c.args}`) } },
    prompt: { read: async () => ({ text: '' }), fill: async (x: any) => { t.filled.push(x.text); return { isFilled: true } } },
    ui: { toast: (s: string) => { t.toasts.push(s) } },
  }
  const go = async (cmd: string, status = 'implementing') => {
    Object.assign(t, { status, now: t.now + 60000, runs: [], filled: [], toasts: [] })
    await press($$, cmd)
    for (const fn of t.queue.splice(0)) await fn()
    return [cmd, t.runs.length, t.filled.length]
  }
  for (const [cmd, status] of [
    [`/sattva:check ${DIR}/intent.md ${PLAN}`, 'draft'], [`/sattva:verify ${PLAN}`, 'verified'], [`/sattva:verify ${DIR}`, 'implementing'],
    [`/sattva:implement ${DIR}/`.replace(/\/$/, ''), 'approved'], [`/sattva:implement ${PLAN}`, 'implementing'],
  ] as const) expect(await go(cmd, status)).toEqual([cmd, 1, 0])
  for (const [cmd, status] of [
    [`/sattva:implement ${PLAN}`, 'verified'], [`/sattva:implement ${PLAN}`, 'draft'],
    [ACCEPT, 'implementing'], [SIGN, 'implementing'], [`/sattva:verify  accept ${PLAN}`, 'implementing'], [`/sattva:verify ${PLAN} accept`, 'implementing'], [`/sattva:verify accept D1 ${PLAN}`, 'implementing'],
    ['/sattva:verify', 'implementing'], ['/sattva:implement', 'implementing'], [`/sattva:implement --rush ${PLAN}`, 'implementing'], [`/sattva:verify D1 ${PLAN}`, 'implementing'],
    ['/sattva:verify docs/sattva/2026-10-01-other/plan.md', 'implementing'], [`/sattva:verify ${PLAN} docs/sattva/2026-10-01-other/plan.md`, 'implementing'], [`/sattva:verify ${DIR}/verify.md`, 'implementing'],
    [`/sattva:fix ${PLAN}`, 'implementing'], [`/sattva:plan ${PLAN}`, 'implementing'], ['/sattva:review', 'implementing'], [`/code-review ${PLAN}`, 'implementing'], ['/clear', 'implementing'],
  ] as const) expect(await go(cmd, status)).toEqual([cmd, 0, 1])
  // a busy session, an open question, a state the app does not say: nothing starts, nothing is queued
  for (const info of [{ state: { status: 'busy' } }, { state: { status: 'waiting' } }, {}]) {
    t.info = info
    expect(await go(`/sattva:verify ${PLAN}`)).toEqual([`/sattva:verify ${PLAN}`, 0, 1])
    expect(t.toasts).toEqual(['Not sent, press Enter'])
    expect(t.queue.length).toBe(0)
  }
})
