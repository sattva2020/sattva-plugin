// Sattva side panel: the overall progress (finished tasks of the whole family, the roadmap), who waits for you, child
// sessions and this session's plan with their stage trails, checks and cost. It reads the app's list of child sessions,
// archived ones too (300 at most), and skills/sessions/scripts/panel.mjs (the engine's registry, git with its reflog of
// 90 days, task files, docs/roadmap.md); it sends nothing, calls no model, and its one button only fills the prompt box.
// Every failure stays inside the panel.
import type { EngineInterface, Register } from 'claude-code'
import type { PanelData, PanelOwn, PanelRow, Step } from '../types'
import { strings, type Strings } from './i18n.ts'
import { chip, HEX, langOf, pick } from './next.tsx'
import { nextOf, sessionPlan, verdictOf, type Ledger, type Plan } from './plan.ts'
import { currentStep, segSvg, segText, stepName, TRAIL_HEIGHT, trailOf, trailSvg, trailText } from './progress.ts'

const PANE = 'sattva-panel'
const PANEL = { plugin: 'sattva', key: 'panel' } as const
const BOUND = { plugin: 'sattva', key: 'bound' } as const // the folders of this session's tasks (plan.ts)
const CLOSED = { plugin: 'sattva', key: 'panelClosed' } as const
const OPEN = { plugin: 'sattva', key: 'panelOpen' } as const // next.tsx hides its panel button while the pane is up
const SHOWN = 8
const TICK_MS = 30000
const EMPTY: PanelOwn = { plan: null, trail: null, next: null, wait: null, verdict: null, coverage: null, security: null, cost: '', sessionUsd: null }

// sattva.ts hands these over (no circular import); a function that takes $ cannot be handed over, so sessionPlan is imported
type Deps = { nextButtons: (p: Plan | null, hasIntent: boolean, main?: string | null) => string[]; costLine: (l: Ledger) => string; ledgerKey: (p: Plan) => string }
type Listed = {
  sessionId: string; title?: string; branch?: string; cwd?: string; isArchived?: boolean; isRunning?: boolean; starting?: boolean
  startedBy?: string; sideChat?: boolean; lastActivityAt?: string
}
// What stays known about a session between refreshes. tasks: the final answer about an archived one ('unknown': it cannot
// be told, false: another repository); last: the latest answer while it was live, and its lastActivityAt then.
type Detail = {
  worktreePath?: string; originCwd?: string; sourceBranch?: string; createdAt?: string
  tasks?: string[] | 'unknown' | false; last?: { tasks: string[]; at?: string }
}
type Children = Required<Pick<PanelData, 'total' | 'roadmap'>> & { rows: PanelRow[] }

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
  const waits = rows.filter((r) => r.wait).length + (d.own.wait ? 1 : 0)
  const total = d.total ?? null
  const step = currentStep(stepsOf(d.own))
  const tail = total ? ` · ✅ ${total.done}/${sumOf(total)}` : step ? ` · ${stepName(step, t)}` : ''
  return `${d.stale ? '⚠ ' : ''}⏳ ${waits} · 🔄 ${rows.filter((r) => r.state === 'working').length}${tail}`
}
const sumOf = (x: NonNullable<PanelData['total']>) => x.done + x.doing + x.waits + x.rest
// data kept by an earlier version of the plugin has no trail
const stepsOf = (x: { trail?: PanelRow['trail'] }): Step[] => (x.trail ? trailOf(x.trail) : [])

const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ')
const reason = (t: Strings, code: string, arg: string): string => {
  const row = (t as unknown as Record<string, string | ((a: string) => string) | undefined>)[`r_${code}`]
  return clean(typeof row === 'function' ? row(arg) : row ?? code)
}

let self: { id: string; originCwd?: string } | null = null
const details = new Map<string, Detail>()
let busy = false
let timer: { cancel: () => void } | undefined
let placement = ''
let last: PanelData | null = null // what $.state holds under PANEL and CLOSED, for onClear: /clear wipes the state, not the module
let acted: { closed: boolean; names: string[] } | null = null
let enabled = true
let deps: Deps

async function ask($: EngineInterface, tool: string, args: Record<string, unknown>): Promise<string> {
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

// The child sessions, the tasks of the whole family and the roadmap, from one run of panel.mjs.
async function children($: EngineInterface): Promise<Children> {
  const me = await appSelf($)
  const text = await ask($, 'list_sessions', { linked: true, include_archived: true, limit: 300 })
  const list: Listed[] = text.startsWith('[') ? JSON.parse(text) : [] // no family: a sentence, not a list
  const line = new Set([me.id]) // everyone below this session, also through archived ones
  for (let grew = true; grew; ) {
    grew = false
    for (const s of list) if (!line.has(s.sessionId) && s.startedBy && line.has(s.startedBy)) { line.add(s.sessionId); grew = true }
  }
  if (line.size === 1 && !(await $.fs.exists('docs/roadmap.md'))) return { rows: [], total: null, roadmap: null }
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
      isRunning: s.starting ? true : s.isRunning, sideChat: s.sideChat, lastActivityAt: s.lastActivityAt, ...details.get(s.sessionId),
    })
  }
  const { value: own = [] } = await $.state.get(BOUND)
  const r = await $.process.run(['node', `${$.plugin.root}/skills/sessions/scripts/panel.mjs`], {
    stdin: JSON.stringify({ self: me.id, originCwd: me.originCwd, own, sessions }),
    timeoutMs: 25000,
  })
  if (r.exitCode !== 0) throw new Error('panel.mjs')
  const { rows, total = null, roadmap = null, looked = {} } = JSON.parse(r.stdout)
  if (!Array.isArray(rows)) throw new Error('panel.mjs')
  for (const s of list) {
    const d = details.get(s.sessionId)
    if (!d || !(s.sessionId in looked)) continue
    const found = looked[s.sessionId]
    if (s.isArchived) d.tasks = found
    else if (found) d.last = { tasks: found, at: s.lastActivityAt }
    else delete d.last
  }
  return { rows, total, roadmap }
}

async function ownBlock($: EngineInterface): Promise<PanelOwn> {
  const p = await sessionPlan($)
  const sessionUsd = (await $.session.usage()).cost?.usd ?? null
  if (!p) return { ...EMPTY, cost: deps.costLine({}), sessionUsd }
  const read = async (f: string) => ((await $.fs.exists(f)) ? $.fs.read(f) : '')
  const verify = await read(p.file.replace(/[^/]*$/, 'verify.md'))
  const v = await verdictOf($, p)
  const verdict = v?.verdict ?? null
  const wait = ownWait(p, verdict, v?.stale)
  const m = await nextOf($, p)
  const { file, level, status, done, total, blocked, release, steps } = p
  const intent = await read(file.replace(/[^/]*$/, 'intent.md'))
  return {
    plan: { file, level, status, done, total, blocked, release },
    trail: {
      intent: !intent ? null : /\bStatus:\s*accepted\b/i.test(intent.split(/^## /m)[0]) ? 'accepted' : 'draft',
      status, done, total, verdict, stale: !!v?.stale, release, steps,
    },
    next: m && (deps.nextButtons(p, false, m)[0] ?? null),
    wait,
    verdict,
    coverage: (await read(file)).match(/^Coverage:\s*([^%\n]*%)/m)?.[1] ?? null,
    security: [...verify.matchAll(/Security gate:\s*(pass|warn|fail|n\/a)/g)].at(-1)?.[1] ?? null,
    cost: deps.costLine(((await $.store.get(deps.ledgerKey(p))) ?? {}) as Ledger),
    sessionUsd,
  }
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
    const d: PanelData | null = own && (kids || !prev?.rows) ? { rows: null, total: null, roadmap: null, ...kids, own, at: await $.clock.now(), stale: false } : prev && { ...prev, stale: true }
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

// opens by itself with a plan or child sessions, on the desktop, unless the person closed it in this session
async function maybeOpen($: EngineInterface) {
  if ((await closed($)) || (await isOpen($)) || !(await onDesktop($))) return
  const { value: d = null } = await $.state.get(PANEL)
  if (!d?.own.plan && !d?.rows?.length) return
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
  $.clock.after(0, () => void onStart($))
}
export async function onTurn($: EngineInterface) {
  if (enabled) await auto($)
}

export function register(on: Parameters<Register>[0], options: Parameters<Register>[1], given: Deps) {
  deps = given
  // a reload or another test starts over
  self = null
  details.clear()
  busy = false
  stopTimer()
  placement = ''
  last = null
  acted = null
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
    const width = Math.max(220, Math.min(420, (e.props.bodyColumns ?? 40) * 7))
    // a bar of several parts: a picture on the desktop, glyphs elsewhere, and the same numbers in words
    const bar = (key: string, title: string, parts: { n: number; color: string }[], sum: number, text: string) => block(key, title, [
      desktop
        ? <Svg key={`${key}-bar`} source={segSvg(parts, sum, width)} alt={text} width={width} height={8} />
        : <Text wrap="truncate-end">{segText(parts.map((p) => p.n), sum)}</Text>,
      full(text),
    ])
    const cut = <T,>(list: T[], draw: (x: T) => any[]) => [
      ...list.slice(0, SHOWN).flatMap(draw),
      ...(list.length > SHOWN ? [line(t.more(String(list.length - SHOWN)), true)] : []),
    ]
    const { own } = d
    const rows = d.rows ?? []
    const waits = [
      ...(own.wait ? [{ title: t.thisSession, code: own.wait.code, arg: own.wait.arg, next: own.next }] : []),
      ...rows.filter((r) => r.wait).map((r) => ({ title: r.title, code: r.code ?? '', arg: r.arg, next: r.next })),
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
    return (
      <Box flexDirection="column">
        {total ? bar('p-total', t.total(String(total.done), String(sumOf(total))),
          [{ n: total.done, color: HEX.success }, { n: total.doing, color: HEX.suggestion }, { n: total.waits, color: HEX.warning }], sumOf(total),
          [t.nDone(String(total.done)), t.nDoing(String(total.doing)), t.nWaits(String(total.waits)), t.nRest(String(total.rest))].join(' · ')) : null}
        {roadmap ? bar('p-roadmap', t.roadmapBar(String(roadmap.done), String(roadmap.total)),
          [{ n: roadmap.done, color: HEX.success }, { n: roadmap.doing, color: HEX.suggestion }], roadmap.total, t.nDoing(String(roadmap.doing))) : null}
        {d.stale ? <Text color="warning" wrap="truncate-end">{t.staleAt(new Date(d.at).toTimeString().slice(0, 5))}</Text> : null}
        {block('p-wait', t.waitYou, waits.length === 0 ? [line(t.nobody, true)] : cut(waits, (w) => [
          line(`⏳ ${w.title}`),
          line(`  ${reason(t, w.code, w.arg)}`, true),
          ...(w.next ? [line(`  ${w.next}`, true)] : []),
        ]))}
        {block('p-sessions', t.sessions, d.rows === null ? [line(t.noData, true)] : rows.length === 0 ? [line(t.noSessions, true)] : cut(rows, rowLines))}
        {block('p-plan', t.plan, own.plan ? [
          line([own.plan.level, own.plan.status, ...(own.plan.blocked ? [`BLOCKED ${own.plan.blocked}`] : [])].join(' · ')),
          ...(steps.length === 0 ? [] : [desktop ? <Svg key="p-trail" source={trailSvg(steps, t, width)} alt={trail} width={width} height={TRAIL_HEIGHT} /> : full(trail)]),
          ...(failed(steps) ? [<Text color="error">{t.checkFailed}</Text>] : []),
          ...(next ? [<Button key="panel-next" label={chip(next, t.status)} variant="primary" onPress={() => pick($, next)} />] : []),
        ] : [line(t.noOwnPlan, true)])}
        {block('p-checks', t.checks, [
          line(`verify ${own.verdict ? `${light[own.verdict] ?? ''} ${own.verdict}` : t.notRun}`),
          line(`check ${own.coverage ?? '—'}`),
          line(`security ${own.security ?? '—'}`),
        ])}
        {block('p-cost', t.spend, [
          line(own.cost || '—'),
          ...(own.sessionUsd === null ? [] : [line(`${t.thisSession} $${own.sessionUsd.toFixed(2)}`, true)]),
        ])}
      </Box>
    )
  }).catch(($, e, next) => next(e))
}
