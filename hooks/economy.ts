import type { EngineInterface, Register } from 'claude-code'

// Economy mode. The pure part first (which model a Sattva stage runs on; no engine and no Node, only `import type`, so
// `node --test` reads it as is), then the wiring to the engine: turn.step, agent.spawn, the command (register, Task 3).
// Erasable TypeScript only: `node --test` strips the types, so no enum and no parameter properties.

export type Model = 'opus' | 'sonnet' | 'haiku'
export type Level = 'sonnet' | 'opus'

// The one table (intent I-2, I-13). Keys are the skills' names; `fix-verify` is a `fix` that works from verify's remarks.
// `start` is not here: sizing a task runs on the session's own model. Source of truth: `model:` in skills/*/SKILL.md.
export const STAGE_MODEL: Readonly<Record<string, Level>> = {
  architecture: 'opus',
  ask: 'opus',
  check: 'opus',
  distill: 'opus',
  evolve: 'opus',
  fix: 'opus',
  grill: 'opus',
  intent: 'opus',
  optimize: 'opus',
  pentest: 'opus',
  plan: 'opus',
  qa: 'opus',
  review: 'opus',
  roadmap: 'opus',
  security: 'opus',
  setup: 'opus',
  transfer: 'opus',
  ci: 'sonnet',
  dockerize: 'sonnet',
  docs: 'sonnet',
  feedback: 'sonnet',
  implement: 'sonnet',
  'fix-verify': 'sonnet',
  'qa-check': 'sonnet',
  reference: 'sonnet',
  sessions: 'sonnet',
  verify: 'sonnet',
}

// Subagents the chain launches by name; `Explore` is the built-in search agent (reading, never judging).
export const AGENT_MODEL: Readonly<Record<string, Model>> = {
  'sattva:analyzer': 'opus',
  'sattva:validator': 'opus',
  'sattva:review-validator': 'opus',
  'sattva:verifier': 'opus',
  'sattva:feedback-judge': 'opus',
  Explore: 'haiku',
}

const RANK: Readonly<Record<Level, number>> = { sonnet: 1, opus: 2 }

// A `/sattva:<skill> <args>` prompt; `[a-z-]+` keeps `qa-check` whole.
const PROMPT = /^\s*\/sattva:([a-z-]+)(?:\s+([\s\S]*))?$/
const RUSH = /^\s*Sattva rush stage:\s*([a-z-]+)\b/

// `fix` works from verify's remarks when its argument starts with `verify`, or when verify itself was the active stage.
function refine(stage: string, args: string | undefined, active: string | undefined): string {
  if (stage !== 'fix') return stage
  if (/^\s*verify\b/.test(args ?? '') || active === 'verify') return 'fix-verify'
  return stage
}

export function stageOfPrompt(text: unknown): string | undefined {
  const m = typeof text === 'string' ? PROMPT.exec(text) : null
  if (!m || !(m[1]! in STAGE_MODEL) && m[1] !== 'start' && m[1] !== 'fix') return undefined
  return refine(m[1]!, m[2], undefined)
}

// The Skill tool's input: `skill: 'sattva:plan'`. Another plugin's skill, or none, is no stage.
export function stageOfSkill(skill: unknown, args: unknown, active?: string): string | undefined {
  const m = typeof skill === 'string' ? /^sattva:([a-z-]+)$/.exec(skill) : null
  if (!m || !(m[1]! in STAGE_MODEL) && m[1] !== 'start' && m[1] !== 'fix') return undefined
  return refine(m[1]!, typeof args === 'string' ? args : undefined, active)
}

// A Read of `<plugin root>/skills/<name>/SKILL.md` (a menu pick continues in the same session by reading the next skill).
// The path is normalised first: `\` becomes `/`, `a/b/../c` becomes `a/c`.
export function stageOfRead(path: unknown, root: unknown, active?: string): string | undefined {
  if (typeof path !== 'string' || typeof root !== 'string') return undefined
  const norm = (p: string) => {
    const out: string[] = []
    for (const part of p.replace(/\\/g, '/').split('/')) {
      if (part === '..') out.pop()
      else if (part !== '.' && part !== '') out.push(part)
    }
    return out.join('/').toLowerCase()
  }
  const p = norm(path)
  const r = norm(root)
  if (!r || !p.startsWith(r + '/')) return undefined
  const m = /\/skills\/([a-z-]+)\/skill\.md$/.exec(p)
  if (!m || !(m[1]! in STAGE_MODEL) && m[1] !== 'start' && m[1] !== 'fix') return undefined
  return refine(m[1]!, undefined, active)
}

// The level after a stage starts. `nested` = another stage is active (verify calling security): it never raises.
export function nextLevel(level: Level | undefined, stage: string | undefined, nested = false): Level | undefined {
  const want = stage ? STAGE_MODEL[stage] : undefined
  if (!want) return level
  if (!level) return want
  if (nested) return level
  return RANK[want] > RANK[level] ? want : level
}

export type Decision = {
  economy: boolean // the plugin option
  off?: boolean // /sattva-economy off for this session
  pinned?: boolean // the person chose a model in the picker
  level?: Level
  orchestrator?: boolean
}

// The model for the main session's next step, or undefined to leave it alone (I-9, I-10, I-8).
export function decideModel(d: Decision): Level | undefined {
  if (!d.economy || d.off || d.pinned) return undefined
  if (d.level) return d.level
  return d.orchestrator ? 'sonnet' : undefined
}

// The picker check of one main-loop step (I-8): `$.session.model()` is always the person's choice (engine 2.1.345, measured
// 2026-12-13), also on the turn of a skill command: that skill's model shows only in the step's `e.model`. The first step sets
// `seen`; any later change is a pick. Returns whether the person chose a model and the model to remember as seen.
// ponytail: a pick made before the first step of a session (or after /clear) looks like the session's starting model;
// seeding `seen` at session.start would catch it.
export function pickerCheck(seen: string | undefined, now: string): { pin: boolean; seen: string | undefined } {
  if (now === seen) return { pin: false, seen }
  return { pin: seen !== undefined, seen: now }
}

// The orchestrator is a session that started Sattva stages: it ran /sattva:sessions, or its start_session child begins with /sattva:.
export function isOrchestratorCall(tool: unknown, input: unknown): boolean {
  if (typeof tool !== 'string' || !/__start_session$/.test(tool)) return false
  const p = (input as { prompt?: unknown } | null | undefined)?.prompt
  return typeof p === 'string' && /^\s*\/sattva:/.test(p)
}

// The model for a subagent about to spawn, or undefined. Forks are skipped by the caller (2.1.345 has no resumed spawns).
export function agentModel(subagentType: unknown, prompt: unknown): Model | undefined {
  if (typeof subagentType !== 'string') return undefined
  const named = AGENT_MODEL[subagentType]
  if (named) return named
  if (subagentType !== 'general-purpose' || typeof prompt !== 'string') return undefined
  const m = RUSH.exec(prompt)
  if (!m) return undefined
  const stage = refine(m[1]!, m[1] === 'fix' ? 'verify' : undefined, undefined) // a rush `fix` always means verify
  return STAGE_MODEL[stage]
}


// The model a child session gets at launch (I-3, F10): the orchestrator's start_session for an implement or a
// fix-from-verify child runs on Sonnet; an Opus-stage child keeps the launcher's model and its own mod raises it.
// A fork inherits, and a model the caller set stays.
export function childModel(tool: unknown, input: unknown): Level | undefined {
  if (!isOrchestratorCall(tool, input)) return undefined
  const x = input as { prompt: string; model?: unknown; context?: unknown }
  if (x.model !== undefined || x.context === 'fork') return undefined
  return /^\s*\/sattva:(implement\b|fix\s+verify\b)/.test(x.prompt) ? 'sonnet' : undefined
}

// ---- the mod: wiring to the engine (the rules learned from the live probe: turn.step is a generator, and every
// function that takes `$` is declared here at the top level, not inside register) ----

type Saved = { level?: Level; seen?: string; pinned?: boolean; off?: boolean; orchestrator?: boolean }

// ponytail: one store key per session id, never pruned
async function load($: EngineInterface, id: string): Promise<Saved> {
  const kept = await $.store.get(`economy:${id}`).catch(() => undefined)
  return kept && typeof kept === 'object' ? { ...(kept as Saved) } : {}
}

async function save($: EngineInterface) {
  await $.store.set(`economy:${loadedFor}`, s).catch(() => undefined)
}

// what the band shows (I-7): the model in force, or a note when the mod failed
async function show($: EngineInterface, model: string, note: string) {
  if (shown && model === shown[0] && note === shown[1]) return
  shown = [model, note]
  await $.state.set({ plugin: 'sattva', key: 'economyModel' }, model).catch(() => undefined)
  await $.state.set({ plugin: 'sattva', key: 'economyNote' }, note).catch(() => undefined)
}

// The engine refuses two hooks of one event without a matcher in a plugin, so the four events sattva.ts already hooks
// (session.start, prompt.submit, tool.call, turn.complete) call the functions below; the rest are registered in register.
// The state is the module's own (one session per module); a hot reload starts it over and the next event loads it again.
let opts: Record<string, unknown> = {}
let s: Saved = {}
let loadedFor: string | undefined // the session id `s` belongs to: /clear gives a new id and no session.start
let active: string | undefined // the stage whose turn is running; a nested skill call does not change level
let after: string | undefined // the stage that asked the human (AskUserQuestion): the next stage start is the human's pick
let shown: [string, string] | undefined = ['', ''] // undefined: /clear wiped $.state, write the band line again
const enabled = () => opts.economy === true || opts.economy === 'true'

// one reset for the whole module: a new session id (a new session, or /clear) starts from that id's own state
async function sync($: EngineInterface) {
  const id = String(await $.session.id())
  if (id === loadedFor) return
  loadedFor = id
  s = await load($, id)
  active = undefined
  after = undefined
  shown = undefined
}

async function enter($: EngineInterface, stage: string | undefined) {
  if (!stage) return
  const picked = after !== undefined // the human chose this stage in a menu: it may raise once (I-4)
  const level = nextLevel(s.level, stage, !picked && active !== undefined && active !== stage)
  if (STAGE_MODEL[stage]) {
    if (picked || active === undefined) active = stage // `start` has no model: the stage it routes to is not nested
    after = undefined
  }
  if (level !== s.level) {
    s.level = level
    await save($)
  }
}

// each of these never throws: an observer must not block the prompt, the tool or the turn
export async function economyStart($: EngineInterface) {
  if (!enabled()) return // option off: no command, no state (I-9)
  try {
    loadedFor = undefined
    await sync($)
    await $.command.register({ name: 'sattva-economy', description: 'Sattva economy mode: off | on | status' })
  } catch {
    // no command this time
  }
}

export async function economyPrompt($: EngineInterface, text: string) {
  if (!enabled()) return
  try {
    await sync($)
    active = undefined
    after = undefined
    await enter($, stageOfPrompt(text))
  } catch {
    // the prompt goes on
  }
}

// An observer of the main loop's tool calls (a subagent's own Read or Skill is not this session's stage, F8). Returns
// the call to run: a start_session for an implement or fix-verify child gets `model: 'sonnet'` (I-3, F10).
export async function economyTool<E>($: EngineInterface, e: E): Promise<E> {
  try {
    const x = e as Record<string, unknown>
    if (!enabled() || x.agentId) return e
    await sync($)
    if (x.tool === 'AskUserQuestion') {
      after = active
      active = undefined
    } else if (x.tool === 'Skill') await enter($, stageOfSkill(x.skill, x.args, active ?? after))
    else if (x.tool === 'Read') await enter($, stageOfRead(x.file_path, $.plugin.root, active ?? after))
    else if (isOrchestratorCall(x.tool, x)) {
      if (!s.orchestrator) {
        s.orchestrator = true
        await save($)
      }
      const model = s.off || s.pinned ? undefined : childModel(x.tool, x)
      if (model) return { ...e, model }
    }
  } catch {
    // an observer
  }
  return e
}

export function economyDone(e: { agentId?: string }) {
  if (!e.agentId) {
    active = undefined
    after = undefined
  }
}

export const register: Register = (on, options) => {
  opts = options as Record<string, unknown>

  on('command.run', { command: 'sattva-economy' }, async ($, e) => {
    await sync($).catch(() => undefined)
    const a = String(e.args ?? '').trim().toLowerCase()
    if (a === 'off' || a === 'on') {
      s.off = a === 'off'
      await save($)
    }
    const state = !enabled() ? 'option economy is off (plugin settings)' : s.off ? 'off for this session' : 'on'
    return { text: `Sattva economy: ${state}. Level: ${s.level ?? 'none yet'}${s.pinned ? ' · model chosen by hand: not touched' : ''}.` }
  })

  on('turn.step', async function* ($, e, next) {
    if (e.agentId) return yield* next(e)
    if (!enabled()) {
      if (shown?.[0] || shown?.[1]) await show($, '', '') // the option went off: the band says nothing
      return yield* next(e)
    }
    let model: Level | undefined
    try {
      await sync($)
      const now = String(await $.session.model())
      const pick = pickerCheck(s.seen, now)
      if (pick.pin || pick.seen !== s.seen) {
        if (pick.pin) s.pinned = true // the person moved the picker
        s.seen = pick.seen
        await save($)
      }
      model = decideModel({ economy: true, off: s.off, pinned: s.pinned, level: s.level, orchestrator: s.orchestrator })
      await show($, model ?? (s.level || s.orchestrator ? now : ''), '') // the model in force; nothing in a plain chat
    } catch (x) {
      model = undefined // no substitution, and the band says so
      await show($, '', `economy: ${(x as Error)?.message ?? 'failed'}`).catch(() => undefined)
    }
    if (!model) return yield* next(e)
    // the engine may refuse the model (no access, an old version): before anything went out, run the step again
    // on the session's own model and say so in the band (I-11)
    const it = next({ ...e, model })[Symbol.asyncIterator]()
    let first: IteratorResult<unknown, unknown>
    try {
      first = await it.next()
    } catch (x) {
      // ponytail: a hook-chain error is the plumbing's, not a refused model; it goes on as before
      if ((x as Error)?.name === 'HooksError') throw x
      await show($, '', `economy: ${model} refused — ${(x as Error)?.message ?? 'failed'}`).catch(() => undefined)
      return yield* next(e)
    }
    if (first.done) return first.value as never
    yield first.value as never
    return (yield* { [Symbol.asyncIterator]: () => it } as never) as never
  })

  on('agent.spawn', async ($, e, next) => {
    let model: Model | undefined
    try {
      // only in a session that runs Sattva stages (I-10), never over the human's pin or off (I-8, I-6); a fork
      // inherits; a model the caller named stays, except a rush stage whose model the table sets (RUSH.md)
      if (enabled() && e.subagentType !== 'fork') {
        await sync($)
        const rush = e.subagentType === 'general-purpose'
        if ((s.level || s.orchestrator) && !s.off && !s.pinned && (rush || !e.model)) model = agentModel(e.subagentType, e.prompt)
      }
    } catch {
      model = undefined
    }
    return next(model ? { ...e, model } : e)
  })
}
