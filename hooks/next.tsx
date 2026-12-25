// Sattva band above the prompt: the plan's next commands as buttons, and the offer to move the task to a clean
// session when the context has grown. A button of the band only fills the box; you send it. The side panel's buttons for
// this session's own check, verify and implement send at once (press, runsNow) while the panel knows that there is no child
// session, or that each one leads another task; everything else there fills the box too.
// sattva.ts publishes the buttons and the active plan into $.state and checks the agent's handoff answer; this file draws
// and starts things.
import type { EngineInterface, Register } from 'claude-code'
import type { Lead } from '../types'
import { coldText, handoffPrompt, kTokens, levelFor, thresholdsFor } from './handoff.ts'
import { actionName, statusName, strings, type Lang, type Strings } from './i18n.ts'
import { openPane, TICK_MS } from './panel.tsx' // a cycle (panel.tsx imports chip, langOf, pick): both sides use it only at run time
import { folder, parsePlan, sessionPlan, slash, type Plan } from './plan.ts'
import { afterClear } from './sattva.ts' // a cycle too

const IDLE = { level: 0, tokens: 0, window: 0, shown: 0, pending: null, cold: null }
const BUSY = new Set(['pending', 'running', 'waiting'])

// The band's look, pure: a chip names what the command will do (the full command with its plan path goes into the box), bars fill
// by fraction — Svg on the desktop, block glyphs in the terminal — and the context bar warms up with the handoff level.
type Tone = 'success' | 'suggestion' | 'warning' | 'error'
export const chip = (cmd: string, t: Strings, planStatus?: string | null) => actionName(t, cmd, planStatus)
export const pct = (f: number) => `${Math.round(Math.max(0, Math.min(1, f)) * 100)}%`
export const toneFor = (level: number): Tone => (level >= 2 ? 'error' : level === 1 ? 'warning' : 'suggestion')
export const barText = (f: number, cells: number) => {
  const n = Math.round(Math.max(0, Math.min(1, f)) * cells)
  return '█'.repeat(n) + '░'.repeat(cells - n)
}
export const HEX: Record<Tone, string> = { success: '#2da44e', suggestion: '#3b82f6', warning: '#d97706', error: '#dc2626' }
export const barSvg = (f: number, tone: Tone, w: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="8" viewBox="0 0 ${w} 8">` +
  `<rect width="${w}" height="8" rx="4" fill="#8888884d"/>` +
  `<rect width="${Math.round(Math.max(0, Math.min(1, f)) * w)}" height="8" rx="4" fill="${HEX[tone]}"/></svg>`

// the language sattva.ts settled on at session.start, and again after /clear; English until then
export async function langOf($: EngineInterface): Promise<Lang> {
  return (await $.state.get({ plugin: 'sattva', key: 'lang' }).catch(() => ({ value: undefined }))).value ?? 'en'
}

// Do the band's title and bars show now? economy-band.tsx asks too: then its label stands under our title, not in a row of its own.
export async function bandShown($: EngineInterface, props: { isWorking?: boolean; hasSurvey?: boolean }): Promise<boolean> {
  if (props.isWorking || props.hasSurvey) return false
  const { value: buttons = [] } = await $.state.get({ plugin: 'sattva', key: 'buttons' })
  if (buttons.length > 0) return true
  const { value: plan = '' } = await $.state.get({ plugin: 'sattva', key: 'plan' })
  const { value: ho = IDLE } = await $.state.get({ plugin: 'sattva', key: 'handoff' })
  const { value: pr = null } = await $.state.get({ plugin: 'sattva', key: 'progress' })
  return plan !== '' && ho.pending === null && ((ho.cold !== null && !!pr?.next) || ho.level > ho.shown)
}

// `implement` means two things: of a verified plan it is the release steps. The plan is the one the command names, else
// this session's own; for any other command nothing is read.
export async function planStatus($: EngineInterface, cmd: string): Promise<string | undefined> {
  if (!/^\/sattva:implement\b/.test(cmd)) return undefined
  try {
    const dir = slash(cmd).match(/docs\/sattva\/([^/\s]+)\//)?.[1]
    if (!dir) return (await sessionPlan($))?.status
    const file = `docs/sattva/${dir}/plan.md`
    return parsePlan(file, await $.fs.read(file))?.status
  } catch {
    return undefined
  }
}

const clear = ($: EngineInterface) => $.state.set({ plugin: 'sattva', key: 'buttons' }, [])

// true: the command is in the box, behind what was typed there
export async function pick($: EngineInterface, cmd: string): Promise<boolean> {
  const box = await $.prompt.read()
  const filled = await $.prompt.fill({ text: box.text === '' ? cmd : ` ${cmd}`, mode: 'append' })
  if (filled.isFilled) await clear($)
  else $.ui.toast(`Sattva: ${cmd}`) // no box or a dialog holds it: show the command instead of running a model turn
  return filled.isFilled
}

// ---- a press of the side panel that sends: the closed list (I-8), everything else only fills the box (I-9)
const DIRECT = new Set(['check', 'verify', 'implement'])

// Whether this command goes out by itself: a step of the list, over this session's own plan and nothing else. A command
// with no path would take the repo's newest plan, which may be another's; implement of a verified plan releases.
export function runsNow(cmd: string, plan: Plan | null): boolean {
  if (!plan) return false
  const [name = '', ...args] = cmd.trim().split(/\s+/)
  const skill = name.match(/^\/sattva:([a-z]+)$/)?.[1]
  if (!skill || !DIRECT.has(skill) || !args.length) return false
  if (skill === 'implement' && plan.status !== 'approved' && plan.status !== 'implementing') return false
  const dir = `docs/sattva/${folder(plan.file)}`
  const own = [dir, `${dir}/plan.md`, `${dir}/intent.md`]
  return args.every((a) => own.includes(slash(a)))
}

// after the app took a command the session may still say `idle` until its turn starts: a press in that gap starts no
// second run
const GAP_MS = 10000
let sending = false // from a press until the app has answered: a second press does nothing
let takenAt = -Infinity

// idle as the app says it now; a state it does not say is not idle
async function isIdle($: EngineInterface): Promise<boolean> {
  try {
    return ((await $.session.info()) as { state?: { status?: string } }).state?.status === 'idle'
  } catch {
    return false
  }
}
async function notSent($: EngineInterface, cmd: string) {
  const t = strings(await langOf($))
  if (await pick($, cmd)) $.ui.toast(t.notSent)
}
async function send($: EngineInterface, cmd: string) {
  const [name = '', ...args] = cmd.trim().split(/\s+/)
  try {
    await $.command.run({ command: name.slice(1), args: args.join(' ') })
    takenAt = await $.clock.now()
  } catch {
    await notSent($, cmd).catch(() => undefined)
  } finally {
    sending = false
  }
}

// Known to lead another task than this one: a plan or an intent of the child was read, and neither those nor its commits
// hold this one. Its state is not asked: a session the app calls idle may still run its stage in the background, or may have
// taken a task and written nothing yet.
function leadsAnother({ plans, committed }: Lead, task: string): boolean {
  return !!plans?.length && !!committed && !plans.includes(task) && !committed.includes(task)
}

// A task a child session leads is not this session's own (I-8), though the session is bound to it. So a step is sent at once
// only on fresh and complete data about child sessions that say there is none, or that each one leads another task; anything
// else puts the command in the box. Fresh: the last read came, at most three ticks ago. No `leads` in it: no child session
// that is not archived. rows null: nothing was read — the terminal has no child sessions, on the desktop it cannot be told.
// Without any panel data the pane draws no button, so no press of it comes that way.
async function noChildLeads($: EngineInterface, task: string): Promise<boolean> {
  const { value: d = null } = await $.state.get({ plugin: 'sattva', key: 'panel' })
  if (!d) return true
  if (d.rows === null) return !(await $.session.surfaces()).includes('desktop')
  if (d.stale || (await $.clock.now()) - d.at > 3 * TICK_MS) return false
  return (d.leads ?? []).every((k) => leadsAnother(k, task))
}

export async function press($: EngineInterface, cmd: string) {
  if (sending) return
  sending = true
  let handed = false // the run is scheduled: send lets go itself
  try {
    const plan = await sessionPlan($).catch(() => null) // read now: the panel's data are older
    // a child leads it, or it is not known that each one leads another task: the box
    const own = plan && (await noChildLeads($, folder(plan.file)).catch(() => false)) ? plan : null
    if (!runsNow(cmd, own)) return void (await pick($, cmd))
    if (!(await isIdle($))) return await notSent($, cmd)
    if ((await $.clock.now()) - takenAt < GAP_MS) return
    $.clock.after(0, () => void send($, cmd))
    handed = true
  } finally {
    if (!handed) sending = false
  }
}

// Asks the agent to bring plan.md up to date; sattva.ts's turn.complete runs /clear once it answers the marker.
async function startHandoff($: EngineInterface): Promise<string> {
  const t = strings(await langOf($))
  const { value: file = '' } = await $.state.get({ plugin: 'sattva', key: 'plan' })
  if (!file) return t.noPlan
  if ((await $.agent.list()).some((a) => BUSY.has(a.status))) return t.waitAgents
  const mtime = (await $.fs.stat(file)).mtimeMs
  const { value: ho = IDLE } = await $.state.get({ plugin: 'sattva', key: 'handoff' })
  await $.state.set({ plugin: 'sattva', key: 'handoff' }, { ...ho, shown: ho.level, pending: { file, mtime } })
  // a prompt cannot be sent while a command's own dispatch runs: send it once that has finished
  $.clock.after(0, () => void $.prompt.submit({ text: handoffPrompt(file) }).catch(() => undefined))
  return t.handoffStarted
}

// Cold cache: /clear with no model turn — the history is not re-read; what the plan lacks is lost. The classic
// SessionStart hook below puts the plan's next command into the box, as after a handoff.
async function startClean($: EngineInterface) {
  const t = strings(await langOf($))
  const { value: pr = null } = await $.state.get({ plugin: 'sattva', key: 'progress' })
  if (!pr?.next) return $.ui.toast(t.noNext)
  await $.store.set('handoff:next', pr.next)
  $.clock.after(0, () =>
    void $.command.run({ command: 'clear' }).catch(() => $.ui.toast(t.clearFailed(pr.next))),
  )
}

// The band's panel button: what /sattva-panel does, no model turn; its answer only when it is news.
async function openPanel($: EngineInterface) {
  const t = strings(await langOf($))
  const text = await openPane($)
  if (text !== t.panelOpened) $.ui.toast(text)
}

export const register: Register = (on, options) => {
  // a reload or another test starts over
  sending = false
  takenAt = -Infinity
  on('session.measure', async ($, e, next) => {
    try {
      const { tokens, window } = e.context
      const level = levelFor(tokens, thresholdsFor(window))
      const { value: ho = IDLE } = await $.state.get({ plugin: 'sattva', key: 'handoff' })
      if (ho.level !== level || ho.tokens !== (tokens ?? 0) || ho.window !== window)
        await $.state.set({ plugin: 'sattva', key: 'handoff' }, { ...ho, level, tokens: tokens ?? 0, window, shown: Math.min(ho.shown, level) })
    } catch {
      // the offer is optional
    }
    return next(e)
  })

  on('command.run', { command: 'sattva-handoff' }, async ($) => ({ text: await startHandoff($) }))

  // after any /clear: what it wiped for good is back; after the handoff's: the plan's next command waits in the box, the buttons are back
  on('classic.SessionStart', async ($, e, next) => {
    if (e.source === 'clear') {
      await afterClear($)
      const cmd = (await $.store.get('handoff:next').catch(() => undefined)) as string | undefined
      if (cmd) {
        await $.store.delete('handoff:next').catch(() => undefined)
        await $.state.set({ plugin: 'sattva', key: 'handoff' }, IDLE).catch(() => undefined)
        await $.state.set({ plugin: 'sattva', key: 'buttons' }, [cmd, '/sattva-status']).catch(() => undefined)
        await $.state.set({ plugin: 'sattva', key: 'unbound' }, '').catch(() => undefined) // one offer at a time
        $.clock.after(0, async () => {
          const filled = await $.prompt.fill({ text: cmd, mode: 'append' }).catch(() => ({ isFilled: false }))
          if (!filled.isFilled) $.ui.toast(`Sattva: ${cmd}`)
        })
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.isWorking || e.props.hasSurvey) return next(e)
    const { value: buttons = [] } = await $.state.get({ plugin: 'sattva', key: 'buttons' })
    const { value: ho = IDLE } = await $.state.get({ plugin: 'sattva', key: 'handoff' })
    const { value: plan = '' } = await $.state.get({ plugin: 'sattva', key: 'plan' })
    const { value: pr = null } = await $.state.get({ plugin: 'sattva', key: 'progress' })
    const { value: paneUp = false } = await $.state.get({ plugin: 'sattva', key: 'panelOpen' })
    const cold = plan !== '' && ho.pending === null && ho.cold !== null && !!pr?.next
    // «Записать и начать» is the same handoff: one offer at a time
    const offer = plan !== '' && ho.pending === null && ho.level > ho.shown && !cold
    const { Box, Button, Text, Svg } = $.ui.resolve(e)
    const lang = await langOf($)
    const t = strings(lang)
    if (!(await bandShown($, e.props))) {
      // a fresh session in a repo with a plan it has not worked with: one dim row, gone with the first prompt
      const { value: unbound = '' } = await $.state.get({ plugin: 'sattva', key: 'unbound' })
      if (!unbound) return next(e)
      const drop = () => $.state.set({ plugin: 'sattva', key: 'unbound' }, '')
      const name = unbound.match(/([^/\s]+)\/plan\.md$/)?.[1] ?? unbound
      const go = chip(unbound, t, await planStatus($, unbound))
      const rest = await next(e)
      return (
        <Box flexDirection="column">
          <Box key="unbound" flexDirection="row" alignItems="center" columnGap={1}>
            <Text dimColor wrap="truncate-end">{t.unbound(name)}</Text>
            <Button key="unbound-go" label={go} variant="secondary" onPress={async () => { await pick($, unbound); await drop() }} />
            <Box flexGrow={1} />
            <Button key="unbound-dismiss" label="×" role="dismiss" dimColor onPress={drop} />
          </Box>
          {rest ?? null}
        </Box>
      )
    }
    const w = Math.max(t.plan.length, t.context.length)
    const desktop = e.surface === 'desktop'
    const cols = e.props.bodyColumns
    const wide = cols >= 80
    const cells = Math.max(6, Math.min(24, cols - (wide ? 40 : 0) - 34))
    const bar = (key: string, label: string, frac: number, tone: Tone, tail: string, extra?: unknown) => (
      <Box key={key} flexDirection="row" alignItems="center" columnGap={1}>
        <Text dimColor>{label}</Text>
        {desktop ? (
          <Svg source={barSvg(frac, tone, cells * 8)} alt={`${label} ${pct(frac)}`} width={cells * 8} height={8} />
        ) : (
          <Text color={tone}>{barText(frac, cells)}</Text>
        )}
        <Text wrap="truncate-end">{tail}</Text>
        {extra ?? null}
      </Box>
    )
    const bars = []
    if (pr && pr.total > 0)
      bars.push(bar('plan-bar', t.plan.padEnd(w), pr.done / pr.total, 'success', `${pr.done}/${pr.total}${pr.blocked ? ` · ${pr.blocked} blocked` : ''}`))
    if (ho.window > 0)
      bars.push(
        bar('ctx-bar', t.context.padEnd(w), ho.tokens / ho.window, toneFor(ho.level), wide ? `${pct(ho.tokens / ho.window)} · ${kTokens(ho.tokens)}/${kTokens(ho.window)}` : pct(ho.tokens / ho.window),
          offer ? [
            <Button key="handoff-go" label={t.handoff} variant="primary" onPress={async () => $.ui.toast(await startHandoff($))} />,
            <Button key="handoff-later" label={t.later} dimColor onPress={() => $.state.set({ plugin: 'sattva', key: 'handoff' }, { ...ho, shown: ho.level })} />,
          ] : undefined),
      )
    const title = pr ? `Sattva · ${pr.level} · ${statusName(t, pr.status)}${(pr.cost ?? 0) > 0.005 ? ` · $${pr.cost.toFixed(2)}` : ''}` : 'Sattva'
    // the economy label stands under the title, beside the context bar; a failed switch keeps its own row (economy-band.tsx)
    const { value: model = '' } = await $.state.get({ plugin: 'sattva', key: 'economyModel' })
    const { value: note = '' } = await $.state.get({ plugin: 'sattva', key: 'economyNote' })
    const { value: picker = '' } = await $.state.get({ plugin: 'sattva', key: 'economyPicker' })
    const economy = model && !note ? <Text key="economy" dimColor wrap="truncate-end">{t.economyNow(model, picker)}</Text> : null
    const rows = []
    rows.push(
      wide ? (
        <Box key="bars" flexDirection="row" columnGap={2}>
          <Box width={38} flexDirection="column">
            <Text dimColor wrap="truncate-end">{title}</Text>
            {economy}
          </Box>
          <Box flexDirection="column">{bars}</Box>
        </Box>
      ) : (
        <Box key="bars" flexDirection="column">
          <Text dimColor wrap="truncate-end">{title}</Text>
          {economy}
          {bars}
        </Box>
      ),
    )
    if (cold) {
      const dropCold = () => $.state.set({ plugin: 'sattva', key: 'handoff' }, { ...ho, cold: null })
      rows.push(
        // text on its own line, buttons on the next: in one wrapping row they pushed × onto a line of its own
        <Box key="cold" flexDirection="column">
          <Text color="warning" wrap="truncate-end">{coldText((await $.clock.now()) - (ho.cold ?? 0), ho.tokens, lang)}</Text>
          <Box flexDirection="row" alignItems="center" columnGap={1}>
            <Button key="cold-clean" label={t.clean} variant="primary" onPress={() => startClean($)} />
            <Button key="cold-save" label={t.save} onPress={async () => { await dropCold(); $.ui.toast(await startHandoff($)) }} />
            <Box flexGrow={1} />
            <Button key="cold-dismiss" label="×" role="dismiss" dimColor onPress={dropCold} />
          </Box>
        </Box>,
        <Text key="cold-note" dimColor wrap="truncate-end">{t.cleanNote}</Text>,
      )
    }
    // named before the tree is built: the name of `implement` needs its plan's status
    const labels = await Promise.all(buttons.map(async (cmd) => chip(cmd, t, await planStatus($, cmd))))
    if (buttons.length > 0)
      rows.push(
        <Box key="next" flexDirection="row" flexWrap="wrap" alignItems="center" columnGap={1}>
          {buttons.map((cmd, i) => (
            <Button key={`next${i + 1}`} label={labels[i]!} variant={i === 0 ? 'primary' : 'secondary'} onPress={() => pick($, cmd)} />
          ))}
          {options?.panel !== false && paneUp !== true ? (
            <Button key="panel-open" label={t.panelChip} variant="secondary" onPress={() => openPanel($)} />
          ) : null}
          <Box flexGrow={1} />
          <Button key="dismiss" label="×" role="dismiss" dimColor onPress={() => clear($)} />
        </Box>,
      )
    // the band is shared: keep what other mods draw below ours
    const rest = await next(e)
    return <Box flexDirection="column">{rows}{rest ?? null}</Box>
  })
}
