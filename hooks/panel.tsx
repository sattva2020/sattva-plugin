// Sattva side panel: the overall progress (finished tasks of the whole family, the roadmap), who waits for you, child
// sessions and this session's plan with their stage trails, checks and cost. A session with child sessions is drawn by
// hooks/orchestrator.tsx instead: the family by lists. It reads the app's list of child sessions, archived ones too
// (300 at most), and skills/sessions/scripts/panel.mjs (the engine's registry, git with its reflog of 90 days, task
// files, docs/roadmap.md); it calls no model. The button of the next step, and the line «this session» of the
// orchestrator view, send this session's own check, verify and implement at once (next.tsx press); «Sign» and every other
// command only go into the prompt box. In the orchestrator view a press on another session's row copies the command that
// waits and opens the session by its app link (and asks the app whether it opened). The mod keeps what each session cost,
// numbers only. Every failure stays inside.
import type { EngineInterface, Register } from 'claude-code'
import type { FamilyRow, PanelData, PanelOwn, PanelRow, Station, Step, TaskMap, Unproven } from '../types'
import { acceptLine, statusName, strings, verdictLine, type Strings } from './i18n.ts'
import { chip, HEX, langOf, pick, planStatus, press } from './next.tsx'
import { fallbackNext, folder, nextOf, sessionPlan, slash, verdictOf, waitNext, type AnswerNext, type Ledger, type Plan } from './plan.ts'
import { clean, familyCostOf, isShort, listsOf, openRow, orchestratorView, reason, recordCost, resetCost, stepsOf } from './orchestrator.tsx'
import { currentStep, segSvg, segText, stationSvg, stationText, stationWord, stepName, TRAIL_HEIGHT, trailOf, trailSvg, trailText, type StationPos, type StationState } from './progress.ts'

const PANE = 'sattva-panel'
const PANEL = { plugin: 'sattva', key: 'panel' } as const
const BOUND = { plugin: 'sattva', key: 'bound' } as const // the folders of this session's tasks (plan.ts)
const CLOSED = { plugin: 'sattva', key: 'panelClosed' } as const
const OPEN = { plugin: 'sattva', key: 'panelOpen' } as const // next.tsx hides its panel button while the pane is up
// what the person opened: station names, '#done', '#more', the folded blocks of the orchestrator view ('#tests', '#merge',
// '#queue', '#map', '#early', '#idle', '#own', '#cost', '#archive'), and what they closed: '#wait-off', '#work-off'
const MAP_OPEN = { plugin: 'sattva', key: 'mapOpen' } as const
const NOTE = { plugin: 'sattva', key: 'panelNote' } as const // what the last press on a row did (orchestrator.tsx)
const ANSWER = { plugin: 'sattva', key: 'answerNext' } as const // the last answer's Next: (sattva.ts)
const WIDE = 90 // columns of the pane from which the orchestrator view is drawn in two
const SHOWN = 8
export const TICK_MS = 30000
const EMPTY: PanelOwn = { plan: null, trail: null, next: null, nextStatus: null, sign: null, accept: null, wait: null, verdict: null, accepted: false, coverage: null, security: null, cost: '', sessionUsd: null }

// sattva.ts hands these over (no circular import); a function that takes $ cannot be handed over, so sessionPlan is imported
type Deps = { nextButtons: (p: Plan | null, hasIntent: boolean, main?: string | null) => string[]; costLine: (l: Ledger) => string; ledgerKey: (p: Plan) => string }
type Listed = {
  sessionId: string; title?: string; branch?: string; cwd?: string; isArchived?: boolean; isRunning?: boolean; starting?: boolean
  startedBy?: string; sideChat?: boolean; lastActivityAt?: string; state?: string; link?: string
}
// What stays known about a session between refreshes. tasks: the final answer about an archived one ('unknown': it cannot
// be told, false: another repository); last: the latest answer while it was live, and its lastActivityAt then.
type Detail = {
  worktreePath?: string; originCwd?: string; sourceBranch?: string; createdAt?: string
  tasks?: string[] | 'unknown' | false; last?: { tasks: string[]; at?: string }
}
type Children = Required<Pick<PanelData, 'total' | 'roadmap'>> & Pick<PanelData, 'family' | 'tasks' | 'tests' | 'queue' | 'human' | 'me' | 'familyCost'> & { rows: PanelRow[]; checked?: PanelData['checked']; chats?: PanelData['chats']; counting?: number | null; map?: TaskMap | null; mapFailed?: boolean; leads?: PanelData['leads']; unproven?: Record<string, Unproven> } // unproven: of this session's tasks; it goes into own.wait, not into PanelData

// What this session's plan waits for from the person; the first match wins. A fresh FAIL waits for the agent (fix verify).
export function ownWait(p: Plan | null, verdict: string | null, stale = false): { code: string; arg: string } | null {
  if (!p) return null
  if (p.status === 'draft') return { code: 'approve', arg: '' }
  if (p.status === 'verified' && p.release > 0) return { code: 'release', arg: String(p.release) }
  if (p.status !== 'implementing') return null
  if (verdict === 'FAIL' && !stale) return null
  if (verdict === 'PASS-UNPROVEN') return { code: 'accept', arg: '' }
  if (p.blocked > 0 && p.total - p.done - p.blocked === 0) return { code: 'blocked', arg: String(p.blocked) }
  return null
}

// The minimized panel: how many wait for you, how many work, the finished tasks; without child sessions, the plan's stage.
export function widgetLine(d: PanelData, t: Strings): string {
  const rows = d.rows ?? []
  const lists = d.family?.length ? listsOf(d) : null // the orchestrator view counts what it lists
  const waits = lists ? lists.waits : rows.filter((r) => r.wait).length + (d.own.wait && !ownSaid(d) ? 1 : 0)
  const working = lists ? lists.work.length : rows.filter((r) => r.state === 'working').length
  const total = d.total ?? null
  const step = currentStep(stepsOf(d.own))
  const tail = total ? ` · ✅ ${total.done}/${sumOf(total)}${d.counting ? '…' : ''}` : step ? ` · ${stepName(step, t)}` : ''
  return `${d.stale ? '⚠ ' : ''}⏳ ${waits}${isShort(d) ? '+' : ''} · 🔄 ${working}${tail}`
}
// I-9: this session's own wait is said once — a row of the list that waits for the same action of the same task says it already
const ownSaid = (d: PanelData) => !!d.own.wait && !!d.own.plan && (d.rows ?? []).some((r) => r.wait && r.task === folder(d.own.plan!.file) && r.code === d.own.wait!.code)
const sumOf = (x: NonNullable<PanelData['total']>) => x.done + x.doing + x.waits + x.rest

let self: { id: string; originCwd?: string } | null = null
const details = new Map<string, Detail>()
let busy = false
let timer: { cancel: () => void } | undefined
let placement = ''
let last: PanelData | null = null // what $.state holds under PANEL and CLOSED, for onClear: /clear wipes the state, not the module
let acted: { closed: boolean; names: string[] } | null = null
let enabled = true
let openedKept: string[] | null = null // MAP_OPEN as last seen, for onClear (I-14); an app restart starts over
let signKept: string[] = [] // task folders ownSign has found in this session: /clear empties $.state, not the module
let deps: Deps

export async function ask($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<string> {
  const r = await $.mcp.call('ccd_session_mgmt', tool, args)
  if (r.isError) throw new Error(tool)
  return r.content.map((c) => (c.type === 'text' ? String((c as { text?: unknown }).text ?? '') : '')).join('').trim()
}

// this session as the app knows it; it outlives /clear, unlike $.session.id()
async function appSelf($: EngineInterface): Promise<{ id: string; originCwd?: string }> {
  if (!self) {
    const me = JSON.parse(await ask($, 'get_session', { session_id: 'self' }))
    self = { id: String(me.sessionId), originCwd: me.originCwd }
  }
  return self
}

const LIST_MAX = 300 // sessions asked from the app; a list this long may have left a child out

// The child sessions, the tasks of the whole family and the roadmap, from one run of panel.mjs.
async function children($: EngineInterface): Promise<Children> {
  const me = await appSelf($)
  const text = await ask($, 'list_sessions', { linked: true, include_archived: true, limit: LIST_MAX })
  const list: Listed[] = text.startsWith('[') ? JSON.parse(text) : [] // no family: a sentence, not a list
  const line = new Set([me.id]) // everyone below this session, also through archived ones
  for (let grew = true; grew; ) {
    grew = false
    for (const s of list) if (!line.has(s.sessionId) && s.startedBy && line.has(s.startedBy)) { line.add(s.sessionId); grew = true }
  }
  // no children, no roadmap and no task folder: nothing to read (the map needs docs/sattva only)
  if (line.size === 1 && !(await $.fs.exists('docs/roadmap.md')) && !(await $.fs.exists('docs/sattva'))) return { rows: [], total: null, roadmap: null }
  const sessions = []
  for (const s of list) {
    // a starting session has no worktree yet: its folder would be cached wrong, its state is unknown
    if (line.has(s.sessionId) && s.sessionId !== me.id && !s.starting && !details.has(s.sessionId)) {
      try {
        const d = JSON.parse(await ask($, 'get_session', { session_id: s.sessionId }))
        details.set(s.sessionId, { worktreePath: d.worktreePath, originCwd: d.originCwd, sourceBranch: d.sourceBranch, createdAt: d.createdAt })
      } catch (err) {
        if (!s.isArchived) throw err // an archived one goes without its details and is asked about again next time
      }
    }
    if (!s.isArchived) delete details.get(s.sessionId)?.tasks // back from the archive: it may work on
    sessions.push({
      sessionId: s.sessionId, title: s.title, branch: s.branch, cwd: s.cwd, isArchived: !!s.isArchived, parentSessionId: s.startedBy,
      isRunning: s.starting ? true : s.isRunning, sideChat: s.sideChat, lastActivityAt: s.lastActivityAt, appState: s.state, ...details.get(s.sessionId),
    })
  }
  const { value: own = [] } = await $.state.get(BOUND)
  const r = await $.process.run(['node', `${$.plugin.root}/skills/sessions/scripts/panel.mjs`], {
    stdin: JSON.stringify({ self: me.id, originCwd: me.originCwd, own, sessions }),
    timeoutMs: 30000, // panel.mjs budget (20 s) and what its threads are still doing at the deadline
  })
  if (r.exitCode !== 0) throw new Error('panel.mjs')
  const { rows, total = null, roadmap = null, checked = null, pending = 0, whole = null, chats = null, wholeChats = null, looked = {}, map = null, mapFailed = false, family = null, tasks = [], archive = null, tests = null, human = [], me: self_ = null, queue, unproven, leads } = JSON.parse(r.stdout)
  if (!Array.isArray(rows)) throw new Error('panel.mjs')
  // a child outside a full list is one more that nobody read (next.tsx noChildLeads)
  const read: PanelData['leads'] = [...(leads ?? []), ...(list.length >= LIST_MAX ? [{ plans: null, committed: null }] : [])]
  for (const s of list) {
    const d = details.get(s.sessionId)
    if (!d || !(s.sessionId in looked)) continue
    const found = looked[s.sessionId]
    if (s.isArchived) d.tasks = found
    else if (found) d.last = { tasks: found, at: s.lastActivityAt }
    else delete d.last
  }
  const below = list.filter((s) => line.has(s.sessionId) && s.sessionId !== me.id)
  const familyCost = below.length ? await familyCostOf($, below.map((s) => s.sessionId), me.id, new Set(below.filter((s) => s.isArchived).map((s) => s.sessionId))) : null
  // a count made while part of the family was unread is another number every run: the last whole one is drawn instead
  // the map is read from files, not counted: it does not wait for `pending`
  return { rows, total: pending > 0 ? whole : total, chats: pending > 0 ? wholeChats : chats, roadmap, checked, counting: pending > 0 ? pending : null, map, mapFailed: !!mapFailed, familyCost, ...(unproven ? { unproven } : {}), ...(read.length ? { leads: read } : {}),
    // the script does not know the app's links; without a family the keys are not there and the usual view is drawn
    ...(family?.length ? { family: (family as FamilyRow[]).map((r) => ({ ...r, link: list.find((s) => s.sessionId === r.id)?.link ?? null })), tasks, archive, tests, human, me: self_, ...(queue !== undefined ? { queue } : {}) } : {}) }
}

async function ownBlock($: EngineInterface): Promise<PanelOwn> {
  const p = await sessionPlan($)
  const sessionUsd = (await $.session.usage()).cost?.usd ?? null
  if (!p) return { ...EMPTY, cost: deps.costLine({}), sessionUsd }
  const read = async (f: string) => ((await $.fs.exists(f)) ? $.fs.read(f) : '')
  const verify = await read(p.file.replace(/[^/]*$/, 'verify.md'))
  const v = await verdictOf($, p)
  const verdict = v?.verdict ?? null
  const w = ownWait(p, verdict, v?.stale)
  const m = await nextOf($, p)
  const next = m && (deps.nextButtons(p, false, m)[0] ?? null)
  const { file, level, status, done, total, blocked, release, steps } = p
  const intent = await read(file.replace(/[^/]*$/, 'intent.md'))
  return {
    plan: { file, level, status, done, total, blocked, release },
    trail: {
      intent: !intent ? null : /\bStatus:\s*accepted\b/i.test(intent.split(/^## /m)[0]) ? 'accepted' : 'draft',
      status, done, total, verdict, stale: !!v?.stale, release, steps,
    },
    next,
    nextStatus: (next && (await planStatus($, next))) || null,
    // I-7: the reason is from this plan, so the command of the row is too; the answer may name another task
    wait: w && { ...w, next: waitNext(file, next, fallbackNext(p, v)) },
    // from the plan, not the answer: `Next: nothing now` leaves next and wait.next empty
    accept: w?.code === 'accept' ? `/sattva:verify accept ${file}` : null,
    verdict,
    // I-10: a plan the owner verified with its findings accepted keeps the FAIL line, and is not a fail to fix
    accepted: p.status === 'verified' && verdict === 'FAIL' && /^Accepted (?:finding|violation) by /m.test(verify.replace(/\r/g, '')),
    coverage: (await read(file)).match(/^Coverage:\s*([^%\n]*%)/m)?.[1] ?? null,
    security: [...verify.matchAll(/Security gate:\s*(pass|warn|fail|n\/a)/g)].at(-1)?.[1] ?? null,
    cost: deps.costLine(((await $.store.get(deps.ledgerKey(p))) ?? {}) as Ledger),
    sessionUsd,
  }
}

// This session's own intent that nobody signed and that has no plan yet (I-3): the folders it is bound to, the newest
// first, those found before /clear, and the one the last answer asked to sign. `led`: tasks child sessions lead — their
// sign-off is given there (I-4). Only the files of this session's folder are read.
async function ownSign($: EngineInterface, led: Set<string>): Promise<PanelOwn['sign']> {
  const { value: bound = [] } = await $.state.get(BOUND)
  const answer: AnswerNext = (await $.state.get(ANSWER)).value ?? null
  const named = answer?.cmd ? slash(answer.cmd).trim().match(/^\/sattva:intent\s+accept\s+docs\/sattva\/([A-Za-z0-9][\w.-]*)(?:\/(?:intent\.md)?)?$/)?.[1] : undefined
  signKept = signKept.filter((n) => !led.has(n))
  for (const name of new Set([...[...bound].reverse(), ...signKept, ...(named ? [named] : [])])) {
    const dir = `docs/sattva/${name}`
    if (led.has(name) || !(await $.fs.exists(`${dir}/intent.md`)) || (await $.fs.exists(`${dir}/plan.md`))) continue
    const intent = await $.fs.read(`${dir}/intent.md`)
    const head = intent.replace(/\r/g, '').split(/^## /m)[0]!
    if (!/\bStatus:\s*draft\b/.test(head)) continue
    if (!signKept.includes(name)) signKept.push(name)
    return { task: name, title: head.match(/^# Intent:\s*(.+)$/m)?.[1]!.trim() ?? name, next: `/sattva:intent accept ${dir}/intent.md` }
  }
  return null
}

async function refreshPanel($: EngineInterface) {
  if (busy) return
  busy = true
  try {
    let kids: Children | null = null
    let own: PanelOwn | null = null
    try {
      own = await ownBlock($)
      kids = await children($)
    } catch {
      // own or kids null: the last answer stays, marked stale
    }
    const { value: prev = null } = await $.state.get(PANEL)
    const at = await $.clock.now()
    if (own) {
      // the family of the last answer when this one did not come
      const led = new Set((kids ? kids.family ?? [] : prev?.family ?? []).flatMap((r) => (r.task ? [r.task] : [])))
      own = { ...own, sign: await ownSign($, led).catch(() => null) }
    }
    // a map the script could not read stays as it was, with the time it was read; every fresh map is stamped with this run
    const { mapFailed = false, unproven, ...rest } = (kids ?? {}) as Partial<Children>
    // the line of an accept says what it closes: the script's answer about this session's own task
    const closes = own?.wait?.code === 'accept' && own.plan ? unproven?.[folder(own.plan.file)] : undefined
    if (closes) own = { ...own!, wait: { ...own!.wait!, unproven: closes } }
    const mapPart = !kids ? {} : mapFailed ? { map: prev?.map ?? null, mapAt: prev?.mapAt ?? null } : { map: rest.map ?? null, mapAt: rest.map ? at : null }
    const d: PanelData | null = own && (kids || !prev?.rows) ? { rows: null, total: null, roadmap: null, ...rest, ...mapPart, own, at, stale: false } : prev && { ...prev, stale: true }
    if (d) await $.state.set(PANEL, (last = d))
    // no own blocks and nothing earlier: claim nothing
  } catch {
    // the panel is optional
  } finally {
    busy = false
  }
}

async function isOpen($: EngineInterface) { return (await $.ui.panes()).some((p) => p.id === PANE) }

// What the person last did with the panel. $.state holds it whatever the ids are: it outlives a reload, and onClear puts it
// back after /clear, which wipes the state. The store keeps it over an app restart, under the app session's id and the
// engine session's: every name known at a look gets the mark or loses it, so a name learned later (the app answers,
// /clear) is brought in line on the next look.
async function keys($: EngineInterface) { return [...(self ? [`panel:closed:${self.id}`] : []), `panel:closed:${await $.session.id()}`] }
async function mark($: EngineInterface, act?: boolean): Promise<boolean> {
  const names = await keys($)
  const { value: kept } = await $.state.get(CLOSED)
  let isClosed = act ?? kept?.closed
  if (isClosed === undefined) {
    isClosed = false
    for (const k of names) if (await $.store.get(k)) isClosed = true
    if (!isClosed) return false // nobody acted yet, as far as the names known now tell: nothing to record
  }
  const all = [...new Set([...(kept?.names ?? []), ...names])]
  acted = { closed: isClosed, names: all }
  if (kept?.closed !== isClosed || kept.names.length !== all.length) await $.state.set(CLOSED, acted)
  for (const k of isClosed ? names : all) {
    const has = !!(await $.store.get(k))
    if (isClosed && !has) await $.store.set(k, true)
    if (!isClosed && has) await $.store.delete(k)
  }
  return isClosed
}
async function closed($: EngineInterface) {
  try {
    await appSelf($)
  } catch {
    // the app is silent: the names known so far
  }
  return mark($)
}
async function onDesktop($: EngineInterface) { return (await $.session.surfaces()).includes('desktop') }

function stopTimer() {
  try {
    timer?.cancel()
  } catch {
    // a timer of an engine that is gone is gone with it
  }
  timer = undefined
}
function startTimer($: EngineInterface) {
  stopTimer()
  timer = $.clock.every(TICK_MS, () => void tick($).catch(() => undefined))
}
async function tick($: EngineInterface) {
  const p = (await $.ui.panes()).find((x) => x.id === PANE)
  if (p?.isPlaced && (p.isShown || placement === 'widget')) await auto($)
}

// opens by itself with a plan, an intent to sign or child sessions, on the desktop, unless the person closed it in this session
async function maybeOpen($: EngineInterface) {
  if ((await closed($)) || (await isOpen($)) || !(await onDesktop($))) return
  const { value: d = null } = await $.state.get(PANEL)
  if (!d?.own.plan && !d?.own.sign && !d?.rows?.length && !d?.family?.length) return
  const r = await $.ui.open({ id: PANE, title: 'Sattva' })
  await $.state.set(OPEN, !!r?.isPlaced)
  startTimer($)
}

// the refresh nobody asked for: the desktop only, and not for a panel the person closed
async function auto($: EngineInterface) {
  try {
    if (!(await onDesktop($))) return
    if ((await closed($)) && !(await isOpen($))) return
    await refreshPanel($)
    await maybeOpen($)
  } catch {
    // the panel is optional
  }
}

// /sattva-panel and the band's «panel» button (next.tsx): a $.command.run from this plugin would not reach its own hook
export async function openPane($: EngineInterface): Promise<string> {
  const t = strings(await langOf($))
  let text: string = t.panelOpened
  try {
    await mark($, false)
    const r = await $.ui.open({ id: PANE, title: 'Sattva' })
    startTimer($)
    await $.state.set(OPEN, r.isPlaced)
    if (!r.isPlaced) text = t.panelWaits(r.reason)
    $.clock.after(0, () => void refreshPanel($))
  } catch (err) {
    text = t.panelWaits(clean(String((err as Error)?.message ?? err)))
  }
  return text
}

// sattva.ts calls these from its own session.start and turn.complete (one hook per event per plugin), off the hook
export async function onStart($: EngineInterface) {
  if (!enabled) {
    // panel: false — a pane left from before (the app keeps it over a reload) would stay an empty frame
    try {
      if (await isOpen($)) await $.ui.close({ id: PANE })
    } catch {
      // no panes here
    }
    return
  }
  await $.command.register({ name: 'sattva-panel', description: 'Sattva: open the side panel (no model call)' }).catch(() => undefined)
  try {
    const up = await isOpen($)
    await $.state.set(OPEN, up)
    if (up) startTimer($) // a reload drops the timer, the pane stays
  } catch {
    // no panes here
  }
  await auto($)
}
// after /clear (sattva.ts afterClear): the pane and the child sessions stay, this session's plan does not
export async function onClear($: EngineInterface) {
  if (!enabled) return
  if (acted) await $.state.set(CLOSED, acted)
  if (last) await $.state.set(PANEL, { ...last, own: { ...EMPTY, cost: deps.costLine({}) } })
  if (openedKept && last?.family?.length) await $.state.set(MAP_OPEN, openedKept) // the orchestrator view only (I-17)
  $.clock.after(0, () => void onStart($))
}
export async function onTurn($: EngineInterface) {
  if (!enabled) return
  try {
    // also with the panel closed: the parent session adds these numbers up
    if (await onDesktop($)) await recordCost($, (await appSelf($)).id)
  } catch {
    // the app or the store is silent: what this turn cost goes in with the next one
  }
  await auto($)
}

export function register(on: Parameters<Register>[0], options: Parameters<Register>[1], given: Deps) {
  deps = given
  // a reload or another test starts over
  self = null
  details.clear()
  resetCost()
  busy = false
  stopTimer()
  placement = ''
  last = null
  acted = null
  signKept = []
  openedKept = null
  enabled = options.panel !== false
  if (!enabled) return

  on('session.attach', async ($, e, next) => {
    const out = await next(e)
    if (e.surface === 'desktop') $.clock.after(0, () => void auto($))
    return out
  }).catch(($, e, next) => next(e))

  on('ui.close', { id: PANE }, async ($, e, next) => {
    stopTimer()
    await $.state.set(OPEN, false).catch(() => undefined)
    if (e.origin.kind === 'person') await mark($, true)
    return next(e)
  }).catch(($, e, next) => next(e))

  on('command.run', { command: 'sattva-panel' }, async ($) => ({ text: await openPane($) })).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    placement = e.props.placement
    const { Box, Button, Text, Svg } = $.ui.resolve(e)
    const t = strings(await langOf($))
    const { value: d = null } = await $.state.get(PANEL)
    if (!d)
      return (
        <Box flexDirection="column">
          <Text bold>Sattva</Text>
          <Text dimColor>{t.noData}</Text>
        </Box>
      )
    if (placement === 'widget') return <Box><Text wrap="truncate-end">{widgetLine(d, t)}</Text></Box>

    const line = (text: string, dim = false) => <Text dimColor={dim} wrap="truncate-end">{clean(text)}</Text>
    const block = (key: string, title: string, body: any[]) => (
      <Box key={key} flexDirection="column" marginBottom={1}>
        <Text bold>{title}</Text>
        {body}
      </Box>
    )
    const full = (text: string) => <Text wrap="wrap">{clean(text)}</Text> // what must stay readable in a narrow panel
    const desktop = e.surface === 'desktop'
    const drawn = (columns: number) => Math.max(220, Math.min(420, columns * 7))
    const columns = e.props.bodyColumns ?? 40
    const orchestrator = !!d.family?.length
    // two columns: what stands in them is drawn to the width of one, the header over both stays full width
    const column = orchestrator && columns >= WIDE ? Math.floor((columns - 2) / 2) : null
    const full_ = drawn(columns)
    const width = drawn(column ?? columns)
    // a bar of several parts: a picture on the desktop, glyphs elsewhere, and the same numbers in words
    const bar = (key: string, title: string, parts: { n: number; color: string }[], sum: number, text: string) => block(key, title, [
      desktop
        ? <Svg key={`${key}-bar`} source={segSvg(parts, sum, full_)} alt={text} width={full_} height={8} />
        : <Text wrap="truncate-end">{segText(parts.map((p) => p.n), sum)}</Text>,
      full(text),
    ])
    const cut = <T,>(list: T[], draw: (x: T) => any[]) => [
      ...list.slice(0, SHOWN).flatMap(draw),
      ...(list.length > SHOWN ? [line(t.more(String(list.length - SHOWN)), true)] : []),
    ]
    const { own } = d
    const rows = d.rows ?? []
    const { value: kept } = await $.state.get(MAP_OPEN)
    if (kept) openedKept = kept
    const opened = kept ?? []
    const toggle = (id: string) => async () => {
      const { value: cur = [] } = await $.state.get(MAP_OPEN)
      openedKept = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
      await $.state.set(MAP_OPEN, openedKept)
    }
    const waits = [
      ...(own.wait && !ownSaid(d) ? [{ title: t.thisSession, code: own.wait.code, arg: own.wait.arg, next: own.wait.next ?? null, unproven: own.wait.unproven }] : []),
      ...rows.filter((r) => r.wait).map((r) => ({ title: r.title, code: r.code ?? '', arg: r.arg, next: r.next, unproven: r.unproven })),
    ]
    const word = { working: ['🔄', t.stWorking], waiting: ['⏳', t.stWaiting], idle: ['⏸', t.stIdle], unknown: ['❔', t.stUnknown] } as const
    const failed = (steps: Step[]) => steps.some((s) => s.state === 'fail')
    const rowLines = (r: PanelRow) => {
      const [icon, name] = r.ready ? (['✅', t.stReady] as const) : word[r.state] ?? word.unknown
      const steps = stepsOf(r)
      return [
        line(`${icon} ${name} · ${r.title}`),
        ...(steps.length === 0 ? [] : failed(steps)
          ? [<Text color="error" wrap="wrap">{`  ${trailText(steps, t)}`}</Text>]
          : [<Text dimColor wrap="wrap">{`  ${trailText(steps, t)}`}</Text>]),
        ...(r.next ? [line(`  ${r.next}`, true)] : []),
      ]
    }
    const light: Record<string, string> = { PASS: '🟢', 'PASS-UNPROVEN': '🟡', FAIL: '🔴' }
    const next = own.next
    const total = d.total ?? null
    const roadmap = d.roadmap ?? null
    const steps = stepsOf(own)
    const trail = trailText(steps, t)
    // The task map: the finished ones behind one row, then the others and the milestones nobody started, one station each.
    // Nothing is drawn without a station (I-10); a click only writes what is open into $.state, which draws the panel again.
    type Dot = { key: string; state: StationState; title: string; word: string; why?: string; station?: Station }
    const mapBlock = () => {
      const m = d.map
      if (!m) return null
      const dot = (s: Station): Dot => ({ key: s.name, state: s.state, title: s.title, word: stationWord(s, t), why: s.why, station: s })
      const doneRow = m.done.n > 0
      const shownDone = doneRow && opened.includes('#done') ? m.done.last.map(dot) : []
      const rest: Dot[] = [...m.tasks.map(dot), ...m.ahead.map((a): Dot => ({ key: a.id, state: 'ahead', title: a.title, word: t.mapAhead, why: a.why }))]
      const all = opened.includes('#more')
      const shownRest = all ? rest : rest.slice(0, SHOWN)
      const seq = [...shownDone, ...shownRest]
      const posOf = (i: number): StationPos => (seq.length === 1 ? 'only' : i === 0 ? 'first' : i === seq.length - 1 ? 'last' : 'mid')
      const draw = (x: Dot, i: number) => {
        const pos = posOf(i)
        const label = clean(`${x.title} — ${x.word}`)
        const open = opened.includes(x.key)
        const now = x.station && rows.find((r) => r.state === 'working' && r.task === x.station!.name)
        const steps = x.station && (x.state === 'done' || x.state === 'doing' || x.state === 'waits') && x.station.steps ? trailOf(x.station.steps) : []
        return [
          desktop ? (
            <Box key={`m-${x.key}-row`} flexDirection="row">
              <Svg source={stationSvg(x.state, pos, 24)} alt="" width={16} height={24} />
              <Button key={`m-${x.key}`} label={label} variant="secondary" onPress={toggle(x.key)} />
            </Box>
          ) : <Button key={`m-${x.key}`} label={clean(stationText(x.state, x.word, x.title, pos))} variant="secondary" onPress={toggle(x.key)} />,
          ...(!open ? [] : [
            ...(x.why ? [<Text key={`m-${x.key}-why`} dimColor wrap="wrap">{clean(`  ${t.mapWhy}: ${x.why}`)}</Text>] : []),
            ...(steps.length === 0 ? [] : [desktop ? <Svg key={`m-${x.key}-trail`} source={trailSvg(steps, t, width)} alt={trailText(steps, t)} width={width} height={TRAIL_HEIGHT} /> : <Text key={`m-${x.key}-trail`} dimColor wrap="wrap">{clean(`  ${trailText(steps, t)}`)}</Text>]),
            ...(now ? [<Text key={`m-${x.key}-now`} wrap="wrap">{clean(`  ${t.mapNow}: ${now.next ?? now.title}`)}</Text>] : []),
          ]),
        ]
      }
      const body = [
        ...(m.partial ? [<Text key="m-partial" dimColor wrap="wrap">{t.mapPartial}</Text>] : []),
        ...(d.mapAt != null && d.mapAt !== d.at ? [<Text key="m-stale" color="warning" wrap="truncate-end">{t.staleAt(new Date(d.mapAt).toTimeString().slice(0, 5))}</Text>] : []),
        ...(doneRow ? [<Button key="map-done" label={t.mapDone(String(m.done.n))} variant="secondary" onPress={toggle('#done')} />] : []),
        // the finished, the count of the older finished under them, then the rest; positions run over the whole line
        ...shownDone.flatMap(draw),
        ...(shownDone.length > 0 && m.done.n > m.done.last.length ? [line(t.more(String(m.done.n - m.done.last.length)), true)] : []),
        ...shownRest.flatMap((x, i) => draw(x, shownDone.length + i)),
        ...(!all && rest.length > SHOWN ? [<Button key="map-more" label={t.more(String(rest.length - SHOWN))} variant="secondary" onPress={toggle('#more')} />] : []),
      ]
      return block('p-map', t.mapTitle, body)
    }
    const header = [
        total ? bar('p-total', `${t.total(String(total.done), String(sumOf(total)))} · ${t.scopeTasks}`,
          [{ n: total.done, color: HEX.success }, { n: total.doing, color: HEX.suggestion }, { n: total.waits, color: HEX.warning }], sumOf(total),
          [t.nDone(String(total.done)), t.nDoing(String(total.doing)), t.nWaits(String(total.waits)), t.nRest(String(total.rest))].join(' · ')) : null,
        roadmap ? bar('p-roadmap', t.roadmapBar(String(roadmap.done), String(roadmap.total)),
          [{ n: roadmap.done, color: HEX.success }, { n: roadmap.doing, color: HEX.suggestion }], roadmap.total, t.nDoing(String(roadmap.doing))) : null,
        d.chats ? <Text key="p-chats" dimColor wrap="wrap">{clean(t.chatsLine(String(d.chats.n), String(d.chats.unknown)))}</Text> : null,
        d.counting ? <Text key="p-counting" dimColor wrap="wrap">{clean(t.counting(String(d.counting)))}</Text> : null,
        d.stale ? <Text color="warning" wrap="truncate-end">{t.staleAt(new Date(d.at).toTimeString().slice(0, 5))}</Text> : null,
    ]
    const planBody = own.plan ? [
      line([own.plan.level, statusName(t, own.plan.status), ...(own.plan.blocked ? [`BLOCKED ${own.plan.blocked}`] : [])].join(' · ')),
      ...(steps.length === 0 ? [] : [desktop ? <Svg key="p-trail" source={trailSvg(steps, t, width)} alt={trail} width={width} height={TRAIL_HEIGHT} /> : full(trail)]),
      ...(failed(steps) ? [<Text color="error">{t.checkFailed}</Text>] : []),
      ...(next ? [<Button key="panel-next" label={chip(next, t, own.nextStatus)} variant="primary" onPress={() => press($, next)} />] : []),
      // the sign button, unless the next step's button already is it
      ...(own.accept && !(next?.startsWith('/sattva:verify accept') && next.includes(own.plan.file)) ? [<Button key="panel-accept" label={t.act_sign} variant="secondary" onPress={() => pick($, own.accept!)} />] : []),
    ] : null
    const sign = own.sign
    const signBody = sign ? [line(sign.title), line(t.r_sign, true), <Button key="panel-sign" label={t.act_sign} variant="primary" onPress={() => pick($, sign.next)} />] : []
    const checksBody = [
      line(own.accepted && own.verdict === 'FAIL' ? `verify FAIL → ${t.verifyAccepted}` : `verify ${own.verdict ? `${light[own.verdict] ?? ''} ${verdictLine(t, own.verdict)}` : t.notRun}`),
      line(`check ${own.coverage ?? '—'}`),
      line(`security ${own.security ?? '—'}`),
    ]
    if (orchestrator) {
      const { value: note = null } = await $.state.get(NOTE)
      const mine = planBody || sign ? [...(planBody ?? []), ...signBody, ...(planBody ? checksBody : [])] : null
      return orchestratorView({ open: (row, surface) => openRow($, row, surface), put: (cmd) => pick($, cmd), go: (cmd) => press($, cmd), ui: { Box, Text, Button }, t, d, now: await $.clock.now(), opened, note, toggle, column, header, map: mapBlock(), own: mine })
    }
    return (
      <Box flexDirection="column">
        {header}
        {block('p-wait', t.waitYou, [
          ...(waits.length === 0 && !isShort(d) ? [line(t.nobody, true)] : cut(waits, (w) => [
            line(`⏳ ${w.title}`),
            w.code === 'accept' && w.unproven ? <Text dimColor wrap="wrap">{clean(`  ${acceptLine(t, w.unproven)}`)}</Text> : line(`  ${reason(t, w.code, w.arg)}`, true),
            ...(w.next ? [<Text dimColor wrap="wrap">{clean(`  ${w.next}`)}</Text>] : []), // the command is read in full (I-8)
          ])),
          ...(isShort(d) ? [line(t.checkedOf(String(d.checked!.read), String(d.checked!.of)), true)] : []),
        ])}
        {mapBlock()}
        {block('p-sessions', t.sessions, d.rows === null ? [line(t.noData, true)] : rows.length === 0 ? [line(t.noSessions, true)] : cut(rows, rowLines))}
        {block('p-plan', t.plan, planBody ? [...planBody, ...signBody] : sign ? signBody : [line(t.noOwnPlan, true)])}
        {block('p-checks', t.checks, checksBody)}
        {block('p-cost', t.spend, [
          line(own.cost || '—'),
          ...(own.sessionUsd === null ? [] : [line(`${t.thisSession} $${own.sessionUsd.toFixed(2)}`, true)]),
        ])}
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
