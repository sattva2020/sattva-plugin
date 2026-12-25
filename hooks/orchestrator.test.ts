// The orchestrator view of the side panel: which view is drawn, what stands in each list and in what order, what a press
// does. The lists themselves (which session goes where): test/panel-family.test.mjs.
import { test, expect, mock } from 'claude-code/testing'
import { bench, KID } from '../test/panel-bench.ts'
import { widgetLine } from './panel.tsx'
import { strings } from './i18n.ts'

const PANE = 'sattva-panel'
const ru = strings('ru')
const HOUR = 3600000
const NOW = 100 * HOUR
const PLAN = 'docs/sattva/2026-12-01-own/plan.md'
const TRAIL = (o: any = {}) => ({ intent: null, status: 'implementing', done: 3, total: 7, verdict: null, stale: false, release: 0, steps: 0, ...o })
const OWN = { plan: null, trail: null, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }
const OWN_PLAN = { ...OWN, plan: { file: PLAN, level: 'L', status: 'approved', done: 0, total: 3, blocked: 0, release: 0 }, next: `/sattva:implement ${PLAN}` }
const link = (id: string) => `claude://claude.ai/epitaxy/${id}`
const ROW = (id: string, list: string, o: any = {}) => ({
  id, title: `T-${id}`, state: list === 'work' ? 'working' : 'idle', ready: false, trail: TRAIL(), code: null, arg: '', next: null,
  wait: list === 'wait', list, since: NOW - HOUR, parent: null, link: link(id), early: null, merge: null, ...o,
})
const FAMILY = [
  ROW('local_w', 'wait', { code: 'human', arg: '/sattva:implement p', next: '/sattva:implement p', since: NOW - 3 * HOUR }),
  ROW('local_g', 'wait', { code: 'answer', parent: 'T-local_k', since: NOW - 60000 }),
  ROW('local_k', 'work', { since: NOW - 2 * HOUR }),
  ROW('local_m', 'merge', { code: 'release', merge: { branch: 'claude/m', base: 'main' } }),
  ROW('local_e', 'early', { code: 'approve', early: 'ждёт вливания' }),
  ROW('local_i', 'idle', { since: NOW - 50 * HOUR }),
  ROW('local_j', 'idle', { ready: true, since: NOW - 5 * HOUR }),
]
const DATA = (o: any = {}) => ({
  rows: [], own: OWN, at: NOW, stale: false, total: { done: 3, doing: 1, waits: 2, rest: 1 }, roadmap: null,
  family: FAMILY, tasks: [], tests: null, human: ['implement', 'fix', 'plan', 'review'], me: { state: 'idle', since: null, covered: [] as string[] }, familyCost: null, ...o,
})

// the panel data come from an event answer; what a press writes goes to the engine's own state
const cur: { data: any } = { data: null }
const world = (on: any) => {
  const w: any = { runs: [] as string[][], copied: [] as any[], filled: [] as string[], sent: [] as string[], panes: [] as string[] }
  mock.clock(on)
  on('state.get', ($: any, e: any, next: any) => (e.plugin === 'sattva' && e.key === 'panel' ? { value: { value: cur.data, version: 1 } } : e.plugin === 'sattva' && e.key === 'lang' ? { value: { value: 'ru', version: 1 } } : next(e)))
  on('ui.copy', ($: any, e: any) => { w.copied.push({ text: e.text, surface: e.surface }); return { value: { isCopied: true } } })
  on('session.info', () => ({ value: { transcriptPath: '', platform: 'windows' } }))
  on('process.run', ($: any, e: any) => { w.runs.push(e.argv ?? e.command); return { value: { exitCode: 0, stdout: '', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } } })
  on('mcp.call', () => ({ value: { content: [{ type: 'text', text: JSON.stringify({ main_window: { panes: [] }, popout_windows: { sessions: [] } }) }], isError: false } }))
  on('prompt.read', () => ({ value: { text: '', cursor: 0 } }))
  on('prompt.fill', ($: any, e: any) => { w.filled.push(e.text); return { isFilled: true } })
  on('prompt.submit', ($: any, e: any) => { w.sent.push(e.text); return { drop: 'test' } })
  return w
}
const mount = async ($: any, data: any, columns = 37, surface: any = 'desktop') => {
  cur.data = data
  return $.ui.mount({ plugin: 'sattva', surface, component: 'Pane', requestId: PANE, props: { title: 'Sattva', isFocused: false, bodyColumns: columns, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } } as any)
}
const words = async (ui: any) => ((await ui.findAll({ type: 'Text' })) as any[]).map((x) => x.text as string)
const keys = async (ui: any) => ((await ui.findAll({ type: 'Button' })) as any[]).map((x) => x.key as string)
const TITLES = [ru.waitYou, ru.working, ru.tests, ru.mergeReady, ru.queue, ru.early, ru.ownTitle, ru.spend, ru.mapTitle, ru.sessions, ru.plan]
// block titles and the lines the folded blocks stand behind, in the order they are drawn
// «Waiting for you» carries the count (owner-only-waits I-11): the title is the word and « · N»
const order = async (ui: any) => ((await ui.findAll({})) as any[])
  .map((x) => (x.type === 'Text' && x.text?.startsWith(ru.waitYou) ? ru.waitYou : x.type === 'Text' && TITLES.includes(x.text) ? x.text : x.type === 'Button' && /^o-(map|[a-z]+-toggle)$/.test(x.key) ? x.key : null)).filter(Boolean)
// opens the folded blocks
const unfold = async (ui: any, ...blocks: string[]) => { for (const b of blocks) await ui.press({ key: `o-${b}-toggle` }) }

test('which view: with a family the lists, without one (also data of an earlier version) the usual panel', async ($, on) => {
  world(on)
  const ui = await mount($, DATA())
  expect(await order(ui)).toEqual([ru.waitYou, ru.working, 'o-merge-toggle', 'o-early-toggle', 'o-idle-toggle'])
  await ui.unmount()
  const old = await mount($, { rows: [], own: OWN, at: 0, stale: false, total: null, roadmap: null })
  expect(await order(old)).toEqual([ru.waitYou, ru.sessions, ru.plan, ru.spend])
  expect((await keys(old)).length).toBe(0)
})

test('wait rows: all of them, the longest first, with why and how long; a grandchild says who started it', async ($, on) => {
  world(on)
  const many = Array.from({ length: 12 }, (_, i) => ROW(`local_${i}`, 'wait', { code: 'approve', since: NOW - (i + 1) * HOUR }))
  const ui = await mount($, DATA({ family: many }))
  expect((await keys(ui)).filter((k) => k.startsWith('o-wait-'))).toEqual(Array.from({ length: 12 }, (_, i) => `o-wait-local_${11 - i}`))
  const w = await words(ui)
  expect(w).toContain(`  ${ru.r_approve} · 12 ч`)
  expect(w.some((x) => x.startsWith('ещё'))).toBe(false)
  await ui.unmount()
  const two = await mount($, DATA())
  const t = await words(two)
  expect(t).toContain(`  ${ru.startedBy('T-local_k')}`)
  expect(t).toContain('  эту команду запускаете вы: Выполнить план · 3 ч')
})

test('rows of the other lists: stage and time, branch, the reason of the mark; idle opens newest first', async ($, on) => {
  world(on)
  const ui = await mount($, DATA())
  await unfold(ui, 'merge', 'early')
  let t = await words(ui)
  expect(t).toContain(`  ${ru.sCode} 3/7 · 2 ч`)
  expect(t).toContain('  claude/m · 1 ч')
  expect(t).toContain('  ждёт вливания')
  expect(t).not.toContain('⏸ T-local_i')
  await ui.press({ key: 'o-idle-toggle' })
  t = await words(ui)
  expect(t.filter((x) => x.includes('T-local_i') || x.includes('T-local_j'))).toEqual([`✅ ${ru.stReady} · T-local_j`, `⏸ ${ru.stIdle} · T-local_i`])
  expect(t).toContain('  2 дн')
})

test('press: a row of any list and a name among the tests opens exactly that session; only a waiting row copies', { timeoutMs: 60000 }, async ($, on) => {
  const w = world(on)
  const tests = { run: { who: 'local_k', since: NOW - 60000 }, queue: [{ who: null, since: NOW }, { who: 'self', since: NOW }] }
  const ui = await mount($, DATA({ tests }), 37, 'desktop')
  await unfold(ui, 'tests', 'merge', 'early')
  const t = await words(ui)
  expect(t).toContain(ru.testRun('T-local_k', '1 мин'))
  expect(t).toContain(ru.testWaits(ru.otherSession, '0 мин'))
  expect(t).toContain(ru.testWaits(ru.thisSession, '0 мин'))
  await ui.press({ key: 'o-idle-toggle' })
  for (const k of ['o-wait-local_w', 'o-work-local_k', 'o-merge-local_m', 'o-early-local_e', 'o-idle-local_i', 'o-tests-local_k']) await ui.press({ key: k })
  expect(w.runs.map((a: string[]) => a[2])).toEqual(['local_w', 'local_k', 'local_m', 'local_e', 'local_i', 'local_k'].map(link))
  expect(w.copied).toEqual([{ text: '/sattva:implement p', surface: 'desktop' }])
})

test('the note stands under the pressed row and only there', async ($, on) => {
  const w = world(on)
  const ui = await mount($, DATA())
  await ui.press({ key: 'o-wait-local_w' })
  const t = await words(ui)
  expect(t.filter((x) => x === `  ${ru.copied}`).length).toBe(1)
  expect(t.indexOf(`  ${ru.copied}`)).toBe(t.indexOf('  /sattva:implement p') + 1)
  expect(w.runs.length).toBe(1)
})

test('task rows: after the timed rows and counted; the session that can do it is opened, else the command goes in the box', async ($, on) => {
  const w = world(on)
  const tasks = [{ task: 'a', code: 'release', arg: 'R2', next: '/sattva:implement a', id: 'local_k' }, { task: 'b', code: 'approve', arg: '', next: '/sattva:plan b', id: null }]
  const data = DATA({ tasks })
  const ui = await mount($, data)
  expect((await keys(ui)).filter((k) => k.startsWith('o-wait-'))).toEqual(['o-wait-local_w', 'o-wait-task:a', 'o-wait-local_g', 'o-wait-task:b']) // one order by time: a task has the time of the session that can do it, none → last (owner-only-waits I-11)
  expect(await words(ui)).toContain(`  ${ru.r_release('R2')}`)
  expect(widgetLine(data as any, ru)).toContain('⏳ 4 · 🔄 1')
  await ui.press({ key: 'o-wait-task:a' })
  expect(w.copied.map((c: any) => c.text)).toEqual(['/sattva:implement a'])
  expect(w.runs.map((a: string[]) => a[2])).toEqual([link('local_k')])
  expect((await words(ui)).filter((x) => x === `  ${ru.copied}`).length).toBe(1)
  await ui.press({ key: 'o-wait-task:b' })
  expect(w.filled).toEqual(['/sattva:plan b'])
  expect(w.sent).toEqual([])
})

test('own wait: a step only the person can start, while this session does not work; said once', async ($, on) => {
  const w = world(on)
  const tasks = [{ task: '2026-12-01-own', code: 'human', arg: `/sattva:implement ${PLAN}`, next: `/sattva:implement ${PLAN}`, id: null }]
  const family = [ROW('local_k', 'work')]
  const data = DATA({ family, own: OWN_PLAN, tasks })
  let ui = await mount($, data)
  expect((await keys(ui)).filter((k) => k.startsWith('o-wait-'))).toEqual(['o-wait-own'])
  expect(widgetLine(data as any, ru)).toContain('⏳ 1 ·')
  await ui.press({ key: 'o-wait-own' })
  expect(w.filled).toEqual([`/sattva:implement ${PLAN}`])
  await ui.unmount()
  // working: not the person's turn, the task keeps its own entry
  ui = await mount($, DATA({ family, own: OWN_PLAN, tasks, me: { state: 'working', since: null, covered: [] } }))
  expect((await keys(ui)).filter((k) => k.startsWith('o-wait-'))).toEqual(['o-wait-task:2026-12-01-own'])
  await ui.unmount()
  // a child session leads this task: no row of this session
  ui = await mount($, DATA({ family, own: OWN_PLAN, me: { state: 'idle', since: null, covered: ['2026-12-01-own'] } }))
  expect((await keys(ui)).filter((k) => k.startsWith('o-wait-'))).toEqual([])
  expect(await order(ui)).not.toContain(ru.waitYou) // nobody waits: no block
})

// Defect (verify of the panel, 2026-12-17, Row 7): a grandchild said who started it only in «Waiting for you».
test('grandchild in every list: each of the five lists says who started it', async ($, on) => {
  world(on)
  const family = FAMILY.map((r) => ({ ...r, parent: 'T-p' }))
  const ui = await mount($, DATA({ family }))
  await unfold(ui, 'idle', 'merge', 'early')
  const said = (await words(ui)).filter((x) => x === `  ${ru.startedBy('T-p')}`)
  expect(said.length).toBe(family.length)
})

test('merge button: the ready row and a waiting question fill the box, nothing is sent', async ($, on) => {
  const w = world(on)
  const family = [ROW('local_q', 'wait', { code: 'answer', merge: { branch: 'claude/q', base: 'main' }, title: 'a\nb' }), ROW('local_m', 'merge', { merge: { branch: 'claude/m', base: 'main' } })]
  const ui = await mount($, DATA({ family }))
  await ui.press({ key: 'o-wait-local_q-merge' })
  await unfold(ui, 'merge')
  await ui.press({ key: 'o-merge-local_m-merge' })
  expect(w.filled).toEqual([ru.mergeText('claude/q', 'main', 'a b'), ru.mergeText('claude/m', 'main', 'T-local_m')])
  expect(w.sent).toEqual([])
  expect(w.runs).toEqual([])
})

test('order: one column narrow, two wide; the map is a line until it is opened', async ($, on) => {
  const w = world(on)
  const tests = { run: { who: 'self', since: NOW }, queue: [] }
  const map = { done: { n: 2, last: [] }, tasks: [{ name: 't', date: '2026-12-01', title: 'Задача', state: 'doing', steps: TRAIL() }], ahead: [] }
  // the queue: ready and waiting tasks in its block after the merge list; one that did not start waits for you with its command
  const Q = (name: string, o: any = {}) => ({ name, why: '', file: null, attempts: 0, cmd: null, ...o })
  const queue = { ready: [Q('q-ready')], waiting: [Q('q-later', { why: 'не влита: x → main' })], held: [Q('q-held', { why: 'приложение отказало', cmd: '/sattva:plan docs/sattva/q/intent.md' })], stopped: [] }
  const data = DATA({ tests, map, mapAt: NOW, own: OWN_PLAN, familyCost: { usd: 12.5, unknown: 2, own: 0.5 }, queue })
  let ui = await mount($, data)
  const LINES = [ru.waitYou, ru.working, 'o-tests-toggle', 'o-merge-toggle', 'o-queue-toggle', 'o-map', 'o-early-toggle', 'o-idle-toggle', 'o-own-toggle', 'o-cost-toggle']
  expect(await order(ui)).toEqual(LINES)
  await unfold(ui, 'queue', 'cost')
  const q = await words(ui)
  for (const line of [`q-ready · ${ru.queueReady}`, 'q-later · не влита: x → main', `  ${ru.r_queue_held('приложение отказало')}`]) expect(q).toContain(line)
  await ui.press({ key: 'o-wait-queue:q-held' })
  expect(w.filled).toContain('/sattva:plan docs/sattva/q/intent.md')
  expect(await words(ui)).not.toContain(ru.mapTitle)
  await ui.press({ key: 'o-map' })
  expect(await words(ui)).toContain(ru.mapTitle)
  const t = await words(ui)
  for (const line of [ru.familyCost('12.50'), `${ru.thisSession} $0.50`, ru.costUnknown('2'), ru.apiPrices]) expect(t).toContain(line)
  await ui.unmount()
  ui = await mount($, data, 90)
  expect(await order(ui)).toEqual([...LINES.slice(0, 6), ru.mapTitle, ...LINES.slice(6)]) // the map was opened above
  expect(((await ui.find({ key: 'o-left' })) as any).props.width).toBe(44)
  expect(((await ui.find({ key: 'o-right' })) as any).props.width).toBe(44)
  await ui.unmount()
  expect((await (await mount($, data, 89)).find({ key: 'o-left' })) ?? null).toBe(null)
})

test('nothing waits, lists without rows are not drawn, unread sessions and old data are said', async ($, on) => {
  world(on)
  const ui = await mount($, DATA({ family: [ROW('local_k', 'work')], stale: true, checked: { read: 1, of: 3 } }))
  expect(await order(ui)).toEqual([ru.waitYou, ru.working])
  const t = await words(ui)
  expect(t).toContain(ru.checkedOf('1', '3'))
  expect(t).not.toContain(ru.nobody)
  expect(t.some((x) => x.startsWith(ru.staleAt('').trim().slice(0, 4)))).toBe(true)
})

test('family data: the app state goes to the script, the app link comes back on the row; the panel opens with a family only', async () => {
  const family = [ROW('kid', 'wait', { link: null }), ROW('bare', 'idle', { link: null })]
  const b = bench({}, {
    list: JSON.stringify([{ ...KID, state: 'needs_input', link: link('local_k') }, { ...KID, sessionId: 'bare' }]),
    rows: [], out: { family, tasks: [], tests: null, human: ['plan'], me: { state: 'idle', since: null, covered: [] } },
  })
  b.state.bound = []
  await b.start()
  expect(b.w.stdin[0].sessions.map((s: any) => s.appState)).toEqual(['needs_input', undefined])
  expect((b.state.panel as any).family.map((r: any) => r.link)).toEqual([link('local_k'), null])
  expect((b.state.panel as any).human).toEqual(['plan'])
  expect(b.w.opened).toBe(1)
  // no family: the keys of the view are not there
  b.w.out = {}
  await b.turn()
  expect(Object.keys(b.state.panel as any).filter((k) => ['family', 'tasks', 'tests', 'human', 'me'].includes(k))).toEqual([])
})

test('panel: false draws nothing', async () => {
  expect(bench({}, { options: { panel: false } }).hooks['ui.render']).toBeUndefined()
})

// Defects (owner-only-waits, 2026-12-21): the same accept stood twice (this session and the child); the order and the count of the
// lines did not agree; an accepted FAIL was shown in red; a command was cut at the edge of the panel.
test('one action of one task is one row, in one order, with the count', async ($, on) => {
  world(on)
  const OWN_VERIFIED = { ...OWN_PLAN, plan: { ...OWN_PLAN.plan, status: 'verified' }, wait: { code: 'accept', arg: '', next: `/sattva:verify accept ${PLAN}` }, verdict: 'FAIL', accepted: true }
  const family = [
    ROW('local_a', 'wait', { code: 'accept', task: '2026-12-01-own', since: NOW - 2 * HOUR }),
    ROW('local_b', 'wait', { code: 'approve', since: NOW - 3 * HOUR }),
    ROW('local_u', 'wait', { code: 'git', unsure: true, since: NOW - 9 * HOUR }),
  ]
  const tasks = [{ task: 't', code: 'approve', arg: '', next: '/sattva:plan t', id: null }]
  const data = DATA({ family, tasks, own: OWN_VERIFIED })
  let ui = await mount($, data)
  expect((await keys(ui)).filter((k) => k === 'o-wait-own')).toEqual([]) // the child says it
  await unfold(ui, 'own')
  const w = await words(ui)
  expect(w.filter((x) => x.startsWith('⏳'))).toEqual(['⏳ T-local_b', '⏳ T-local_a', '⏳ t', '⏳ T-local_u']) // the longest first, no time last, unknown at the bottom
  expect(w).toContain(ru.waitYouNK('3', '1'))
  expect(widgetLine(data as any, ru).startsWith('⏳ 3')).toBe(true)
  expect(w).toContain(`verify FAIL → ${ru.verifyAccepted}`)
  expect(w.some((x) => x.includes('🔴 FAIL'))).toBe(false)
  await ui.unmount()
  // the own task's open steps are all the orchestrator's: no row of this session
  const steps = { '2026-12-01-own': { who: 'orch', code: 'release', arg: 'R1', next: null } }
  ui = await mount($, DATA({ family: family.slice(1), tasks, own: OWN_VERIFIED, me: { state: 'idle', since: null, covered: [], steps } }))
  expect((await keys(ui)).filter((k) => k === 'o-wait-own')).toEqual([])
  await ui.unmount()
  // the plain view: the same action is one line, and the count of the minimized line agrees
  const plain = DATA({ family: undefined, tasks: undefined, rows: [ROW('local_a', 'wait', { code: 'accept', task: '2026-12-01-own', wait: true })], own: OWN_VERIFIED })
  ui = await mount($, plain)
  expect((await words(ui)).filter((x) => x.startsWith('⏳')).length).toBe(1)
  expect(widgetLine(plain as any, ru).startsWith('⏳ 1')).toBe(true)
})

test('the command of a waiting row is not cut', async ($, on) => {
  world(on)
  const cmd = '/sattva:implement docs/sattva/2026-12-01-a-very-long-task-name-for-a-narrow-panel/plan.md'
  const wrapOf = async (ui: any) => ((await ui.findAll({ type: 'Text' })) as any[]).find((x) => x.text?.includes('a-very-long-task-name'))?.props?.wrap
  let ui = await mount($, DATA({ family: [ROW('local_w', 'wait', { code: 'human', arg: cmd, next: cmd })] }), 37)
  expect(await wrapOf(ui)).toBe('wrap')
  await ui.unmount()
  ui = await mount($, DATA({ family: undefined, rows: [ROW('local_w', 'wait', { code: 'human', arg: cmd, next: cmd, wait: true })] }), 37)
  expect(await wrapOf(ui)).toBe('wrap')
})
