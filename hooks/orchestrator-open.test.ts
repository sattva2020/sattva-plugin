// A press on a row of the orchestrator view: the command is copied, the session is opened by its link without a shell,
// and what did not work is said under the row.
import { test, expect } from 'claude-code/testing'
import { noteLines, openRow } from './orchestrator.tsx'
import { strings } from './i18n.ts'

const ID = 'local_0a1b-2c'
const LINK = `claude://claude.ai/epitaxy/${ID}`
const ROW = { id: ID, list: 'wait', next: '/sattva:implement docs/sattva/x/plan.md', link: LINK }
const t = strings('en')

// the few calls a press makes, and what they were given
const engine = (o: any = {}) => {
  const w: any = { now: 1000, platform: 'windows', panes: [ID], popouts: [], exit: 0, copy: true, calls: [] as string[], runs: [] as string[][], copied: [] as any[], note: null, ...o }
  let later: (() => void)[] = []
  const $: any = {
    clock: { now: async () => w.now, after: (ms: number, fn: () => void) => { w.wait = ms; later.push(fn); return { cancel: () => {} } } },
    ui: { copy: async (a: any) => { w.calls.push('copy'); w.copied.push(a); if (w.copy === 'throw') throw new Error('no clipboard'); return { isCopied: w.copy } } },
    state: { get: async () => ({ value: w.note }), set: async (_: unknown, v: unknown) => { w.calls.push('note'); w.note = v } },
    session: { info: async () => ({ platform: w.platform }) },
    process: { run: async (argv: string[]) => { w.calls.push('run'); w.runs.push(argv); if (w.runFails) throw new Error('denied'); return { exitCode: w.exit } } },
    mcp: { call: async (server: string, tool: string) => {
      w.calls.push(`${server}.${tool}`)
      if (w.layout === 'error') return { isError: true, content: [] }
      return { isError: false, content: [{ type: 'text', text: w.layout ?? JSON.stringify({ main_window: { panes: w.panes.map((id: string) => ({ session_id: id })) }, popout_windows: { sessions: w.popouts } }) }] }
    } },
  }
  const settle = async () => { const q = later; later = []; q.forEach((fn) => fn()); for (let i = 0; i < 30; i++) await Promise.resolve() }
  const press = async (row: any = ROW) => { await openRow($, row, 'desktop'); await settle() }
  const lines = (row: any = ROW, at = w.now + 2000) => noteLines(w.note, row, at, t).map((x) => x.text)
  return { w, $, settle, press, lines }
}

test('copy and open: copy, note, launch without a shell, then the app is asked', async () => {
  const e = engine()
  await e.press()
  expect(e.w.calls).toEqual(['copy', 'note', 'run', 'ccd_window.get_window_layout', 'note'])
  expect(e.w.runs).toEqual([['rundll32', 'url.dll,FileProtocolHandler', LINK]])
  expect(e.w.copied).toEqual([{ text: ROW.next, surface: 'desktop' }])
  expect(e.w.wait).toBe(1500)
  expect(e.w.note).toEqual({ id: ID, copied: true, opened: true, cmd: ROW.next, at: 1000 })
  expect(e.lines()).toEqual([t.copied])
  const mac = engine({ platform: 'macos' })
  await mac.press()
  expect(mac.w.runs).toEqual([['open', LINK]])
})

test('open fails: not on screen, another platform, a program that fails; a pop-out window counts as open', async () => {
  for (const o of [{ panes: [] }, { platform: 'linux' }, { exit: 1 }, { runFails: true }]) {
    const e = engine(o)
    await e.press()
    expect(e.w.note.opened).toBe(false)
    expect(e.lines()).toEqual([t.copied, t.notOpened, ROW.next])
  }
  const pop = engine({ panes: [], popouts: [ID] })
  await pop.press()
  expect(pop.w.note.opened).toBe(true)
})

test('copy fails and cannot tell: said under the row, with the command in full', async () => {
  for (const copy of [false, 'throw']) {
    const e = engine({ copy })
    await e.press()
    expect(e.w.note.copied).toBe(false)
    expect(e.lines()).toEqual([t.notCopied, ROW.next])
  }
  for (const layout of ['error', 'not json']) {
    const e = engine({ layout })
    await e.press()
    expect(e.w.note.opened).toBe(null)
    expect(e.lines()).toEqual([t.copied, t.openUnknown, ROW.next])
  }
  // while the app is still being asked nothing is claimed
  const e = engine()
  await openRow(e.$, ROW, 'desktop')
  expect(e.lines(ROW, e.w.now)).toEqual([t.copied])
})

test('a bad link is never run', async () => {
  for (const link of ['claude://evil', `https://claude.ai/epitaxy/${ID}`, `${LINK} x`, `${LINK}&calc`, `${LINK}/x`, null]) {
    const e = engine()
    await e.press({ ...ROW, link })
    expect(e.w.runs).toEqual([])
    expect(e.w.note.opened).toBe(false)
  }
})

test('control characters leave the command; two presses keep the later note', async () => {
  const e = engine()
  await e.press({ ...ROW, next: 'a\n\u0007b' })
  expect(e.w.copied[0].text).toBe('a b')
  const two = engine()
  await openRow(two.$, ROW, 'desktop')
  two.w.now = 2000
  await openRow(two.$, { ...ROW, id: 'local_other', link: null }, 'desktop')
  await two.settle()
  expect(two.w.note).toEqual({ id: 'local_other', copied: true, opened: false, cmd: ROW.next, at: 2000 })
})

test('no command and rows that do not wait: opened, nothing copied', async () => {
  for (const row of [{ ...ROW, next: null }, ...['work', 'merge', 'early', 'idle'].map((list) => ({ ...ROW, list }))]) {
    const e = engine()
    await e.press(row)
    expect(e.w.copied).toEqual([])
    expect(e.w.runs.length).toBe(1)
    expect(e.w.note).toEqual({ id: ID, copied: null, opened: true, cmd: null, at: 1000 })
    expect(e.lines(row)).toEqual([])
  }
})

test('the note is of one row and lasts five minutes', async () => {
  const e = engine({ panes: [] })
  await e.press()
  expect(e.lines({ id: 'task:x' } as any)).toEqual([])
  expect(e.lines(ROW, e.w.now + 300001)).toEqual([])
  expect(e.lines(ROW, e.w.now + 300000).length).toBe(3)
})
