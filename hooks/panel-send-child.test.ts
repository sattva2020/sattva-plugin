// A task this session is bound to but a child session leads is not its own (I-8, I-9). The rule: a button of the side panel
// sends a step at once only when the data about child sessions are fresh and complete and either there is no child session
// that is not archived, or every such child is known to lead another task (its plan or intent was read, and it is not this
// one). In every other case, whatever the child's state, the command only fills the box.
import { test, expect, mock } from 'claude-code/testing'

const NAME = '2026-12-01-a'
const OTHER = '2026-12-01-b'
const PLAN = `docs/sattva/${NAME}/plan.md`
const PLAN_TEXT = '# Plan: a\n\nLevel: M · Mode: feature · Status: approved\n\n## Tasks\n- [ ] 1. a\n'
const CMD = `/sattva:implement ${PLAN}`
const START = { cwd: 'E:/proj', surface: 'desktop', isInteractive: true } as any
const TURN = { answer: 'done', durationMs: 1, isAborted: false, turnId: 't', reason: 'answer' } as any
const child = (task: string | null, state = 'working') => ({ id: 'kid', title: 'Kid', state, ready: false, trail: null, task, code: null, arg: '', next: null, wait: false, list: state === 'idle' ? 'idle' : 'work', since: null, parent: null, link: null, early: null, merge: null })

const rel = (p: string) => String(p).split('\\').join('/').replace(/^.*?(?=docs\/sattva)/, '')

test('a step is sent only with no child session, or with every child known to lead another task; else it fills the box', { timeoutMs: 60000 }, async ($, on) => {
  const w: any = { runs: [] as string[], filled: [] as string[], out: {}, exitCode: 0, surface: 'desktop', sessions: 'No other sessions found.' }
  const store: Record<string, unknown> = { 'bound:sess-1': [NAME] }
  const clock = mock.clock(on)
  on('fs.exists', ($: any, e: any) => ({ value: rel(e.path) === PLAN || PLAN.startsWith(`${rel(e.path)}/`) }))
  on('fs.list', () => ({ value: [{ name: NAME, kind: 'dir', size: 0 }] }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }))
  on('fs.read', ($: any, e: any) => ({ value: rel(e.path) === PLAN ? PLAN_TEXT : undefined }))
  on('store.get', ($: any, e: any) => ({ value: store[e.key] }))
  on('store.set', ($: any, e: any) => { store[e.key] = e.value; return { value: undefined } })
  on('store.delete', ($: any, e: any) => { delete store[e.key]; return { value: undefined } })
  on('session.id', () => ({ value: 'sess-1' }))
  on('session.start', ($: any, e: any) => e)
  on('session.surfaces', () => ({ value: [w.surface] }))
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 1000000 }, rateLimits: [] } }))
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows', state: { status: 'idle' } } }))
  on('command.register', () => ({ value: true }))
  on('command.run', ($: any, e: any) => { w.runs.push(`/${e.command} ${e.args}`); return {} })
  on('ui.status', () => ({ value: true }))
  on('ui.toast', () => ({ value: true }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.suggest', () => ({ isShown: true }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', ($: any, e: any) => { w.filled.push(e.text); return { isFilled: true } })
  on('mcp.call', ($: any, e: any) => ({ value: { content: [{ type: 'text', text: e.tool === 'list_sessions' ? w.sessions : JSON.stringify({ sessionId: 'me', originCwd: 'E:/proj' }) }], isError: false } }))
  on('process.run', () => ({ value: { exitCode: w.exitCode, stdout: JSON.stringify({ rows: [], tasks: [], human: ['implement'], ...w.out }), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('ui.render', ($: any, e: any) => h($.ui.resolve(e).Box, { key: 'engine' }))

  // what the panel said of the live children (with their rows, so the orchestrator view draws), the button pressed, what
  // one press did; `surface`: where the press is made, `age`: how much older than a minute the answer is at the press
  type How = { surface?: string; age?: number; row?: unknown }
  const press = async (leads: unknown[] | undefined, key: string, { surface = 'desktop', age = 0, row = child(OTHER) }: How = {}) => {
    w.out = leads ? { leads, family: [row], me: { state: 'idle', since: null, covered: [] } } : {}
    w.surface = 'desktop'
    await $.session.start(START)
    await clock.settle()
    await $.turn.complete(TURN)
    await clock.settle()
    await clock.advance(60000 + age)
    const ui = await $.ui.mount({ plugin: 'sattva', surface: 'desktop', component: 'Pane', requestId: 'sattva-panel', props: { title: 'Sattva', isFocused: false, bodyColumns: 37, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
    if (!(await ui.find({ key }))) await ui.press({ key: 'o-own-toggle' })
    w.runs.length = 0
    w.filled.length = 0
    w.surface = surface
    await ui.press({ key })
    await clock.settle()
    await ui.unmount()
    return [...w.runs.map((c: string) => `sent ${c}`), ...w.filled.map((c: string) => `box ${c}`)].join()
  }
  const boxed = `box ${CMD}`
  const sent = `sent ${CMD}`
  const got: Record<string, string> = {}

  // one child that is not archived: the plans and intents read of it and the tasks of its commits (null: not read, cannot be told)
  const kid = (plans: string[] | null, committed: string[] | null = []) => ({ plans, committed })

  // no data about child sessions (the terminal has none to give: it has no child sessions)
  w.exitCode = 1
  got.noAnswer = await press(undefined, 'panel-next')
  got.noAnswerTerminal = await press(undefined, 'panel-next', { surface: 'terminal' })
  w.exitCode = 0
  // a child leads it, from either send button
  got.branch = await press([kid([NAME])], 'panel-next')
  got.branchWaitRow = await press([kid([NAME])], 'o-wait-own')
  // the child's branch holds both; its commits hold it beside the plan of another
  got.second = await press([kid([OTHER, NAME])], 'panel-next')
  got.committed = await press([kid([OTHER], [NAME])], 'panel-next')
  // its only task is this one: an owner record that names another session does not make it another task
  got.ownerElsewhere = await press([{ ...kid([NAME]), code: 'owner', task: NAME }], 'panel-next')
  // any one child of which it is not known: idle with no trace of a task (it may have just taken this one), commits and no
  // plan read, not read, commits that cannot be told
  got.idleNoTraces = await press([kid([])], 'panel-next', { row: child(null, 'idle') })
  got.commitsOnly = await press([kid([], [OTHER])], 'panel-next')
  got.notRead = await press([kid([OTHER]), kid(null)], 'panel-next')
  got.cannotTell = await press([kid([OTHER], null)], 'panel-next')
  // its plan was read and it is another task
  got.other = await press([kid([OTHER], [OTHER])], 'panel-next')
  got.old = await press([kid([OTHER])], 'panel-next', { age: 60000 })
  got.childless = await press(undefined, 'panel-next')
  // the app's list came back full: a child may be outside it
  w.sessions = JSON.stringify(Array.from({ length: 300 }, (_, i) => ({ sessionId: `s${i}`, title: 's' })))
  got.fullList = await press(undefined, 'panel-next')
  w.sessions = 'No other sessions found.'
  await press(undefined, 'panel-next') // a whole answer again, for the stale case
  // the next read fails: the last answer is kept, marked stale
  w.exitCode = 1
  got.stale = await press(undefined, 'panel-next')

  expect(got).toEqual({
    noAnswer: boxed, noAnswerTerminal: sent, branch: boxed, branchWaitRow: boxed, second: boxed, committed: boxed,
    ownerElsewhere: boxed, idleNoTraces: boxed, commitsOnly: boxed, notRead: boxed, cannotTell: boxed, other: sent, old: boxed,
    childless: sent, fullList: boxed, stale: boxed,
  })
})
