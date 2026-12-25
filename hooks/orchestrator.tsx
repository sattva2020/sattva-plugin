// The orchestrator view of the side panel (a session with child sessions): the family by lists (who waits for you, who
// works, what is ready to merge, what must not be started yet, who is idle), the test runs, what the family costs, and
// what a press on a row does — copy the command that waits and open the session.
import type { EngineInterface, RenderSurface } from 'claude-code'
import type { FamilyCost, FamilyRow, PanelData, PanelNote, PanelRow, QueueItem, Step, TaskRow, Unproven } from '../types'
import { acceptLine, actionName, statusName, type Strings } from './i18n.ts'
import { folder } from './plan.ts'
import { currentStep, stepName, trailOf } from './progress.ts'

export const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ')
export const reason = (t: Strings, code: string, arg: string, planStatus?: string | null): string => {
  const row = (t as unknown as Record<string, string | ((a: string) => string) | undefined>)[`r_${code}`]
  // a command only the person starts is named as its button is
  const said = code === 'human' ? actionName(t, arg, planStatus) : arg
  return clean(typeof row === 'function' ? row(said) : row ?? code)
}
// data kept by an earlier version of the plugin has no trail
export const stepsOf = (x: { trail?: PanelRow['trail'] }): Step[] => (x.trail ? trailOf(x.trail) : [])
// not every live session was read: "nobody waits" is not known, and a count is at least what it says
export const isShort = (d: PanelData) => !!d.checked && d.checked.read < d.checked.of

// Only the mod of a session knows what that session cost: each one writes its own number after every turn, under
// cost:<app session id>, and the panel of the parent adds them up. Numbers only.
type Cost = { total: number; last: number; startedAt: number }
const costKey = (id: string) => `cost:${id}`
const kept = (v: unknown): Cost | null => {
  const c = v as Partial<Cost> | null
  return c && typeof c.total === 'number' && typeof c.last === 'number' && typeof c.startedAt === 'number' ? (c as Cost) : null
}

// The counter of the engine starts over after /clear (another startedAt) and may go down: what it says then is all new.
export function addCost(prev: unknown, now: number, startedAt: number): Cost {
  const p = kept(prev)
  const total = !p ? now : p.total + (p.startedAt === startedAt && now >= p.last ? now - p.last : now)
  return { total, last: now, startedAt }
}

export async function recordCost($: EngineInterface, id: string): Promise<void> {
  const u = await $.session.usage()
  const usd = u.cost?.usd
  if (typeof usd !== 'number') return
  await $.store.set(costKey(id), addCost(await $.store.get(costKey(id)), usd, u.startedAt))
}

// an archived session makes no more turns: its number (or that it has none) is read once
const archivedCost = new Map<string, number | null>()
export const resetCost = () => archivedCost.clear()

export async function familyCostOf($: EngineInterface, ids: string[], selfId: string, archived: Set<string> = new Set()): Promise<FamilyCost | null> {
  try {
    const own = kept(await $.store.get(costKey(selfId)))?.total ?? (await $.session.usage()).cost?.usd ?? null
    let usd = own ?? 0
    let unknown = 0
    for (const id of ids) {
      let n = archived.has(id) ? archivedCost.get(id) : undefined
      if (n === undefined) n = kept(await $.store.get(costKey(id)))?.total ?? null
      if (archived.has(id)) archivedCost.set(id, n)
      else archivedCost.delete(id)
      if (n === null) unknown += 1
      else usd += n
    }
    return { usd, unknown, own }
  } catch {
    return null
  }
}

// ---- a press on a row
const NOTE = { plugin: 'sattva', key: 'panelNote' } as const
const LINK = /^claude:\/\/claude\.ai\/epitaxy\/local_[\w-]+$/
const OPEN_CHECK_MS = 1500 // the app needs a moment to show what the link opened
const NOTE_MS = 300000

// the arguments go to the program as they are, with no shell; rundll32 answers 0 also when nothing opened
async function launch($: EngineInterface, link: string): Promise<boolean> {
  try {
    const { platform } = await $.session.info()
    const argv = platform === 'windows' ? ['rundll32', 'url.dll,FileProtocolHandler', link] : platform === 'macos' ? ['open', link] : null
    return !!argv && (await $.process.run(argv, { timeoutMs: 10000 })).exitCode === 0
  } catch {
    return false
  }
}

// whether the session is on screen now; null: the app did not say
async function onScreen($: EngineInterface, id: string): Promise<boolean | null> {
  try {
    const r = await $.mcp.call('ccd_window', 'get_window_layout', {})
    if (r.isError) return null
    const o = JSON.parse(r.content.map((c) => (c.type === 'text' ? String((c as { text?: unknown }).text ?? '') : '')).join(''))
    const shown = [...(o.main_window?.panes ?? []), ...(o.popout_windows?.sessions ?? [])]
    return shown.some((x) => (typeof x === 'string' ? x : x?.session_id) === id)
  } catch {
    return null
  }
}

// Only a row that waits for the person copies its command: a command that must not be started yet stays where it is, and
// what is on the clipboard stays too.
export async function openRow($: EngineInterface, row: { id: string; list: string; next: string | null; link: string | null }, surface: RenderSurface): Promise<void> {
  const at = await $.clock.now()
  const cmd = row.list === 'wait' && row.next ? clean(row.next) : null
  let copied: boolean | null = null
  if (cmd) {
    try {
      copied = (await $.ui.copy({ text: cmd, surface })).isCopied
    } catch {
      copied = false
    }
  }
  const link = row.link && LINK.test(row.link) ? row.link : null
  const note: PanelNote = { id: row.id, copied, opened: link ? null : false, cmd, at }
  await $.state.set(NOTE, note)
  if (!link) return
  // a later press has its own note: the answer to this one is dropped
  const settle = async (opened: boolean | null) => {
    const { value: now } = await $.state.get(NOTE)
    if (now?.id === note.id && now.at === note.at) await $.state.set(NOTE, { ...note, opened })
  }
  if (!(await launch($, link))) return settle(false)
  $.clock.after(OPEN_CHECK_MS, () => void onScreen($, link.slice(link.lastIndexOf('/') + 1)).then(settle).catch(() => undefined))
}

// The lines under the pressed row; full: the command itself, wrapped, when it has to be read off the panel.
export function noteLines(note: PanelNote | null | undefined, row: { id: string }, now: number, t: Strings): { text: string; full: boolean }[] {
  if (!note || note.id !== row.id || now - note.at > NOTE_MS) return []
  const said = [
    ...(note.copied ? [t.copied] : []),
    ...(note.opened === false ? [t.notOpened] : note.opened === null && now - note.at >= OPEN_CHECK_MS ? [t.openUnknown] : []),
    ...(note.copied === false ? [t.notCopied] : []),
  ]
  const failed = note.copied === false || said.includes(t.notOpened) || said.includes(t.openUnknown)
  return [...said.map((text) => ({ text, full: false })), ...(failed && note.cmd ? [{ text: note.cmd, full: true }] : [])]
}

// ---- the lists
// What this session itself waits for from the person: what its plan waits for, or a next step only a person can start
// while the session does not work. A task a child session leads or has finished is not said twice.
export function ownWaits(d: PanelData): { code: string; arg: string; next: string | null; unproven?: Unproven }[] {
  const plan = d.own.plan
  if (!plan || d.me?.covered.includes(folder(plan.file))) return []
  // I-1: the script says who does the open steps of the task; only the owner's action stands here (the command stays the plan's own)
  const step = d.me?.steps?.[folder(plan.file)]
  if (step && step.who !== 'owner') return []
  if (d.own.wait) return [{ code: d.own.wait.code, arg: d.own.wait.arg, next: d.own.wait.next ?? null, unproven: d.own.wait.unproven }]
  const next = d.own.next
  const skill = next?.match(/^\/sattva:([\w-]+)/)?.[1]
  return skill && d.human?.includes(skill) && d.me?.state !== 'working' ? [{ code: 'human', arg: next!, next }] : []
}

// who waits or works longer stands higher, an unknown time last
const longest = (a: FamilyRow, b: FamilyRow) => (a.since ?? Infinity) - (b.since ?? Infinity)
const latest = (a: FamilyRow, b: FamilyRow) => (b.since ?? -Infinity) - (a.since ?? -Infinity)

// One line of «Waiting for you»; `unsure`: nothing is known about what it waits for — it stands last, with no command, outside the count
export type WaitItem = { since: number | null; unsure: boolean } & (
  | { kind: 'own'; w: { code: string; arg: string; next: string | null; unproven?: Unproven } }
  | { kind: 'row'; r: FamilyRow }
  | { kind: 'task'; x: TaskRow }
  | { kind: 'queue'; x: { name: string; why: string; cmd: string | null; code: string } }
)

export function listsOf(d: PanelData) {
  const of = (list: FamilyRow['list'], order = longest) => (d.family ?? []).filter((r) => r.list === list).sort(order)
  const own0 = ownWaits(d)
  const said = own0.length ? folder(d.own.plan!.file) : null
  const tasks = (d.tasks ?? []).filter((x) => x.task !== said)
  const wait = of('wait')
  // I-9: the same action of the same task in the row of a child session is said once, by that row
  const own = own0.filter((w) => !wait.some((r) => r.task === said && r.code === w.code))
  // a queued task that did not start, or stopped after its attempts, waits for the person with its command
  const queue = [...(d.queue?.held ?? []).map((x) => ({ ...x, code: 'queue_held' })), ...(d.queue?.stopped ?? []).map((x) => ({ ...x, code: 'queue_stopped' }))]
  // I-11, I-12: one order for every line — the longest wait first, an unknown time after the known, what is not recognised last
  const items: WaitItem[] = [
    ...own.map((w): WaitItem => ({ kind: 'own', w, since: d.me?.since ?? null, unsure: false })),
    ...wait.map((r): WaitItem => ({ kind: 'row', r, since: r.since, unsure: !!r.unsure })),
    ...tasks.map((x): WaitItem => ({ kind: 'task', x, since: (d.family ?? []).find((r) => r.id === x.id)?.since ?? null, unsure: false })),
    ...queue.map((x): WaitItem => ({ kind: 'queue', x: { name: x.name, why: x.why, cmd: x.cmd, code: x.code }, since: null, unsure: false })),
  ]
  const at = (i: WaitItem) => i.since ?? Infinity
  items.sort((a, b) => Number(a.unsure) - Number(b.unsure) || (at(a) === at(b) ? 0 : at(a) < at(b) ? -1 : 1))
  const unsure = items.filter((i) => i.unsure).length
  return { wait, work: of('work'), merge: of('merge'), early: of('early'), idle: of('idle', latest), tasks, own, queue, items, waits: items.length - unsure, unsure }
}

export function ago(ms: number | null, t: Strings): string {
  if (ms === null) return ''
  const min = Math.max(0, Math.floor(ms / 60000))
  return min < 60 ? t.minutes(String(min)) : min < 1440 ? t.hours(String(Math.floor(min / 60))) : t.days(String(Math.floor(min / 1440)))
}

// ---- the view; the panel builds the blocks both views share and hands them over ready. The engine does not let `$` travel
// inside an object, so what a press does comes as functions
export type View = {
  open: (row: { id: string; list: string; next: string | null; link: string | null }, surface: RenderSurface) => Promise<unknown>
  put: (cmd: string) => Promise<unknown> // into the prompt box
  go: (cmd: string) => Promise<unknown> // this session's own step: sent at once when the list allows it, else into the box
  ui: { Box: any; Text: any; Button: any }
  t: Strings
  d: PanelData
  now: number
  opened: string[]
  note: PanelNote | null
  toggle: (id: string) => () => Promise<void>
  column: number | null // the width of one of two columns; null: one column
  header: any[]
  map: any
  own: any[] | null
}

// The title of a task as the map says it; a station that only repeats the folder's name says nothing more.
const titleOf = (d: PanelData, name: string): string => {
  const title = d.map?.tasks.find((s) => s.name === name)?.title
  return title && title !== name.replace(/^\d{4}-\d\d-\d\d-/, '') ? title : name
}

export function orchestratorView({ open, put, go, ui: { Box, Text, Button }, t, d, now, opened, note, toggle, column, header, map, own }: View) {
  const lists = listsOf(d)
  const family = d.family ?? []
  const since = (at: number | null) => (at === null ? '' : ago(d.at - at, t))
  const dot = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' · ')
  const text = (s: string, dim = false) => <Text dimColor={dim} wrap="truncate-end">{clean(s)}</Text>
  // a block stands behind one line with its name and a number; a press opens and closes it (I-12). Nothing in it → no line
  const fold = (key: string, press: string, id: string, label: string, body: any[]) => (body.length ? (
    <Box key={key} flexDirection="column" marginBottom={1}>
      <Button key={press} label={clean(label)} variant="secondary" onPress={toggle(id)} />
      {opened.includes(id) ? body : []}
    </Box>
  ) : null)
  // «Waiting for you» and «Working» are open until the person closes them: their title is the button
  const heading = (press: string, off: string, label: string) => (
    <Button key={press} plain onPress={toggle(off)}>
      <Text bold>{label}</Text>
    </Button>
  )
  const noted = (id: string) => noteLines(note, { id }, now, t).map((l) => <Text dimColor wrap={l.full ? 'wrap' : 'truncate-end'}>{`  ${clean(l.text)}`}</Text>)
  // a row is one button: its first line at full strength, what is known about it dim under it; `cmd`: the command that waits —
  // wrapped, never cut, so that it can be read off the panel in full (I-8)
  const button = (key: string, onPress: (surface: RenderSurface) => Promise<unknown>, [first, ...rest]: [string, ...(string | { full: string })[]], cmd?: string | null) => (
    <Button key={key} plain onPress={(e: { surface: RenderSurface }) => onPress(e.surface)}>
      <Box flexDirection="column">
        {text(first)}
        {rest.filter(Boolean).map((s) => (typeof s === 'string' ? text(`  ${s}`, true) : <Text dimColor wrap="wrap">{`  ${clean(s.full)}`}</Text>))}
        {cmd ? <Text dimColor wrap="wrap">{`  ${clean(cmd)}`}</Text> : null}
      </Box>
    </Button>
  )
  // a row that is not recognised has no command: the press only opens the session (I-8, I-12)
  const session = (list: string, r: FamilyRow, lines: [string, ...(string | { full: string })[]], cmd?: string | null) => [
    button(`o-${list}-${r.id}`, (surface) => open({ id: r.id, list: r.list, next: r.unsure ? null : r.next, link: r.link }, surface), lines, cmd),
    ...noted(r.id),
    ...(r.merge
      ? [<Button key={`o-${list}-${r.id}-merge`} label={t.mergeAsk} variant="secondary" onPress={() => put(t.mergeText(clean(r.merge!.branch), clean(r.merge!.base), clean(r.title)))} />]
      : []),
  ]
  // what an accept closes, in words and in full (I-1); without the report's rows the short reason
  const accepts = (code: string, u: Unproven | undefined) => (code === 'accept' && u ? { full: acceptLine(t, u) } : null)
  // a task that waits with no session row of its own: the session that can do it is opened, else the command goes in the box
  const task = (x: TaskRow) => {
    const id = `task:${x.task}`
    const link = family.find((r) => r.id === x.id)?.link ?? null
    const press = async (surface: RenderSurface) => {
      if (link) await open({ id, list: 'wait', next: x.next, link }, surface)
      else if (x.next) await put(x.next)
    }
    return [button(`o-wait-${id}`, press, [`⏳ ${titleOf(d, x.task)}`, accepts(x.code, x.unproven) ?? reason(t, x.code, x.arg)], x.next), ...noted(id)]
  }
  // an item of the worklist says what closes it and who does it; one written before the worklist has neither
  const crit = (x: QueueItem) => `${x.crit ?? t.queueNoCrit} · ${t.queueWho(x.who ?? '')}`
  // one order for all of them (listsOf)
  // a signature of this session stands under its line as a button of its own: it only fills the box (I-3)
  const signs = (key: string, cmd: string) => <Button key={key} label={t.act_sign} variant="secondary" onPress={() => put(cmd)} />
  const waiting = lists.items.flatMap((i) => {
    if (i.kind === 'own') return [
      button('o-wait-own', async () => { if (i.w.next) await go(i.w.next) }, [`⏳ ${t.thisSession}`, accepts(i.w.code, i.w.unproven) ?? reason(t, i.w.code, i.w.arg, d.own.nextStatus)], i.w.next),
      ...(i.w.code === 'accept' && d.own.accept ? [signs('o-wait-own-sign', d.own.accept)] : []),
    ]
    if (i.kind === 'row') {
      const r = i.r
      const why = r.unsure && !r.code ? t.r_unknown : reason(t, r.code ?? '', r.arg)
      const said = accepts(r.code ?? '', r.unproven) // the wrapped line stands alone, the time goes under it
      return session('wait', r, [`⏳ ${r.title}`, ...(said ? [said, since(r.since)] : [dot(why, since(r.since))]), r.parent ? t.startedBy(r.parent) : ''], r.unsure ? null : r.next)
    }
    if (i.kind === 'task') return [...task(i.x), ...(i.x.task === d.own.sign?.task ? [signs(`o-wait-task:${i.x.task}-sign`, d.own.sign.next)] : [])]
    const x = i.x
    return [button(`o-wait-queue:${x.name}`, async () => { if (x.cmd) await put(x.cmd) }, [`⏳ ${x.name}`, reason(t, x.code, x.why), crit(x)], x.cmd), ...noted(`queue:${x.name}`)]
  })
  const by = (r: FamilyRow) => (r.parent ? t.startedBy(r.parent) : '') // a grandchild says who started it, in every list
  const stage = (r: FamilyRow) => {
    const s = currentStep(stepsOf(r))
    return s ? `${stepName(s, t)}${s.count ? ` ${s.count}` : ''}` : ''
  }
  const runs = [...(d.tests?.run ? [{ ...d.tests.run, running: true }] : []), ...(d.tests?.queue ?? []).map((q) => ({ ...q, running: false }))]
  const tests = runs.map((x) => {
    const r = family.find((f) => f.id === x.who)
    const name = x.who === 'self' ? t.thisSession : r ? r.title : t.otherSession
    const line = (x.running ? t.testRun : t.testWaits)(clean(name), since(x.since))
    if (!r) return text(line)
    // opens only; its note has its own id, the same session may stand in another list
    return [button(`o-tests-${r.id}`, (surface) => open({ id: `test:${r.id}`, list: 'work', next: null, link: r.link }, surface), [line]), ...noted(`test:${r.id}`)]
  })
  const idleRow = (r: FamilyRow) => {
    const [icon, word] = r.ready ? ['✅', t.stReady] : r.state === 'idle' ? ['⏸', t.stIdle] : ['❔', t.stUnknown]
    const why = r.code && `r_${r.code}` in t ? reason(t, r.code, r.arg) : ''
    return session('idle', r, [`${icon} ${word} · ${r.title}`, dot(since(r.since), why), by(r)])
  }
  const cost = d.familyCost ?? null
  const mine = cost?.own ?? d.own.sessionUsd
  const spent = [
    ...(cost ? [text(t.familyCost(cost.usd.toFixed(2)))] : []),
    ...(mine === null ? [] : [text(`${t.thisSession} $${mine.toFixed(2)}`, true)]),
    ...(cost?.unknown ? [text(t.costUnknown(String(cost.unknown)), true)] : []),
    ...(cost ? [text(t.apiPrices, true)] : []),
    ...(d.own.plan && d.own.cost ? [text(d.own.cost, true)] : []),
  ]
  // nobody waits and all were read → no block; an unread part keeps it, folded too: «nobody» is not known then (I-13)
  const wait = waiting.length || isShort(d) ? (
    <Box key="o-wait" flexDirection="column" marginBottom={1}>
      {heading('o-title-wait', '#wait-off', lists.unsure ? t.waitYouNK(String(lists.waits), String(lists.unsure)) : t.waitYouN(String(lists.waits)))}
      {opened.includes('#wait-off') ? [] : waiting}
      {isShort(d) ? text(t.checkedOf(String(d.checked!.read), String(d.checked!.of)), true) : null}
    </Box>
  ) : null
  const workOff = opened.includes('#work-off')
  const work = lists.work.length ? (
    <Box key="o-work" flexDirection="column" marginBottom={1}>
      {heading('o-title-work', '#work-off', workOff ? t.foldLine(t.working, String(lists.work.length)) : t.working)}
      {workOff ? [] : lists.work.flatMap((r) => session('work', r, [`🔄 ${r.title}`, dot(stage(r), since(r.since)), by(r)]))}
    </Box>
  ) : null
  const count = (list: unknown[]) => String(list.length)
  const testing = fold('o-tests', 'o-tests-toggle', '#tests', t.foldLine(t.tests, count(runs)), tests)
  const merge = fold('o-merge', 'o-merge-toggle', '#merge', t.foldLine(t.mergeReady, count(lists.merge)), lists.merge.flatMap((r) => session('merge', r, [r.title, dot(r.merge?.branch, since(r.since)), by(r)])))
  // the orchestrator's queue: what is ready to start, what waits for what and what is open without a session (held and stopped
  // ones wait for you above), each with its criterion and executor; the items closed in the last 7 days, with proof, at the end
  const closed = d.queue?.done ?? []
  const pending = [...(d.queue?.waiting ?? []), ...(d.queue?.open ?? [])]
  // the closed ones are inside, not in the number
  const queue = fold('o-queue', 'o-queue-toggle', '#queue', t.foldLine(t.queue, String((d.queue?.ready.length ?? 0) + pending.length)), [
    ...(d.queue?.ready ?? []).flatMap((x) => [text(`${x.name} · ${t.queueReady}`), text(`  ${crit(x)}`, true)]),
    ...pending.flatMap((x) => [text(dot(x.name, x.why), true), text(`  ${crit(x)}`, true)]),
    ...(closed.length ? [text(t.queueDone(String(closed.length)), true), ...closed.map((x) => text(`✓ ${dot(x.name, x.proof)}`))] : []),
  ])
  const early = fold('o-early', 'o-early-toggle', '#early', t.foldLine(t.early, count(lists.early)), lists.early.flatMap((r) => session('early', r, [r.title, r.early ?? '', since(r.since), by(r)])))
  const idle = fold('o-idle', 'o-idle-toggle', '#idle', t.idleCount(count(lists.idle)), lists.idle.flatMap(idleRow))
  // without a plan the block holds the sign-off of an intent only
  const ownBlock = own ? fold('o-own', 'o-own-toggle', '#own', t.foldLine(t.ownTitle, d.own.plan ? statusName(t, d.own.plan.status) : t.r_sign), own) : null
  const sum = cost?.usd ?? mine
  const costBlock = fold('o-cost', 'o-cost-toggle', '#cost', sum === null ? t.spend : t.foldLine(t.spend, `$${sum.toFixed(2)}`), spent)
  // the archive, the last thing on the panel: tasks with release steps open whose sessions are all archived, and archived sessions
  // with no task; folded, a press only opens or closes it
  const arch = d.archive ?? null
  const archived = arch ? [...arch.tasks.map((x) => text(dot(x.task, reason(t, 'release', x.release.join(', '))))), ...arch.sessions.map((s) => text(dot(s.title, s.unknown ? t.archiveUnknown : t.archiveNoTask), true))] : []
  const archive = fold('o-archive', 'o-archive-toggle', '#archive', t.archiveCount(count(archived)), archived)
  const m = d.map
  // the map is a line with its counts in both widths
  const tasks = m && map ? (
    <Box key="o-map-fold" flexDirection="column" marginBottom={opened.includes('#map') ? 0 : 1}>
      <Button key="o-map" label={t.foldLine(t.mapShort, t.mapLine(String(m.done.n), String(m.tasks.length), String(m.ahead.length)))} variant="secondary" onPress={toggle('#map')} />
      {opened.includes('#map') ? map : null}
    </Box>
  ) : null
  if (column !== null)
    return (
      <Box flexDirection="column">
        {header}
        <Box flexDirection="row">
          <Box key="o-left" flexDirection="column" width={column} marginRight={2}>{wait}{work}{testing}{merge}{queue}</Box>
          <Box key="o-right" flexDirection="column" width={column}>{tasks}{early}{idle}{ownBlock}{costBlock}</Box>
        </Box>
        {archive}
      </Box>
    )
  return (
    <Box flexDirection="column">
      {header}
      {wait}
      {work}
      {testing}
      {merge}
      {queue}
      {tasks}
      {early}
      {idle}
      {ownBlock}
      {costBlock}
      {archive}
    </Box>
  )
}
