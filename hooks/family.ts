// The orchestrator line: one line in the context of every turn that tells a session who its orchestrator is, and that it
// is one. The data is the app's (get_session self, list_sessions) and, after a handoff of the orchestrator's role, the
// `heir:` records of sattva-sessions.json (hooks/heirs.ts); the mod writes nothing (no store, no state).
// The rules the line points at: skills/sessions/references/ORCHESTRATOR.md § 7.
import type { EngineInterface } from 'claude-code'
import type { Kin } from '../types'
import { childrenOf, kinAfter } from './heirs.ts'
import { ask } from './panel.tsx'

export const CHILD_PREFIX = 'Sattva: the orchestrator of this session is '
const WAIT_MS = 3000 // one shared wait for both app calls; later is the same as no answer

type Listed = { sessionId?: string; isArchived?: boolean; startedBy?: string; sideChat?: boolean }

// who this session is, as the app says; kept until /clear or a reload, a failed answer is never kept (asked again next turn)
let me: { id: string; parent: string | null; detached: boolean } | null = null

let gitDir: string | null = null // the common git folder of the session's repository, kept like `me`

export function familyReset() {
  me = null
  gitDir = null
}

// sattva-sessions.json of the common git folder; any failure → no records
async function heirs($: EngineInterface): Promise<unknown> {
  try {
    if (!gitDir) {
      const r = await $.process.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { timeoutMs: WAIT_MS })
      if (r.exitCode !== 0 || !r.stdout.trim()) return {}
      gitDir = r.stdout.trim()
    }
    const file = `${gitDir}/sattva-sessions.json`
    return (await $.fs.exists(file)) ? JSON.parse(await $.fs.read(file)) : {}
  } catch {
    return {}
  }
}

// the parent's part (CHILD or ARCHIVED, or nothing) and the orchestrator part (or nothing), one space between
export function familyLine(k: Kin, rules: string): string | null {
  const parts: string[] = []
  if (k.parent && !k.detached) {
    parts.push(
      k.parentArchived === true
        ? `Sattva: the orchestrator ${k.parent} of this session is archived — address the person as before and add one line to the answer: «оркестратор ${k.parent} в архиве».`
        : `${CHILD_PREFIX}${k.parent}. Address Next: to it — the step it will send; no "type …" for the person. An action only the owner may take: a line «владельцу: <command> — [this session](#${k.self})» above Next:. Questions: to it as text, one list, with a recommendation, then end the turn. When the person types in this chat, answer them here. Rules: ${rules} § 7.${k.passedFrom ? ` The role passed to it from ${k.passedFrom}, and the app still forwards your turn results there: send every result, question and end of work to ${k.parent} with send_message.` : ''}`,
    )
  }
  if (k.children && k.children >= 1) {
    parts.push(`Sattva: this session is an orchestrator — ${k.children} live child session(s); the full list: list_sessions {linked:true} or /sattva:sessions.`)
  }
  return parts.length ? parts.join(' ') : null
}

// Desktop only (the app's tools are there). Any failure or a silent app: null, and the next turn asks again.
export async function familyKin($: EngineInterface): Promise<Kin | null> {
  if (!(await $.session.surfaces()).includes('desktop')) return null
  let timer: { cancel: () => void } | undefined
  const late = new Promise<null>((resolve) => {
    try {
      timer = $.clock.after(WAIT_MS, () => resolve(null))
    } catch {
      // no timer: the calls go without a deadline
    }
  })
  try {
    const who = me
      ? Promise.resolve(me)
      : ask($, 'get_session', { session_id: 'self' }).then((text) => {
          const s = JSON.parse(text)
          if (typeof s.sessionId !== 'string' || !s.sessionId) throw new Error('get_session')
          return { id: s.sessionId, parent: typeof s.parentSessionId === 'string' && s.parentSessionId ? s.parentSessionId : null, detached: s.detached === true }
        }, () => null)
    const listed = ask($, 'list_sessions', { linked: true, include_archived: true, limit: 300 }).then(
      (text) => (text.startsWith('[') ? (JSON.parse(text) as Listed[]) : []), // no family: a sentence, not a list
      () => null,
    )
    const got = await Promise.race([Promise.all([who.catch(() => null), listed.catch(() => null), heirs($)]), late])
    if (!got || !got[0]) return null
    const [mine, list, store] = got
    me = mine
    const parent = list && mine.parent ? list.find((s) => s.sessionId === mine.parent) : undefined
    const kin: Kin = {
      self: mine.id,
      parent: mine.parent,
      detached: mine.detached,
      parentArchived: parent ? parent.isArchived === true : null,
      children: list ? childrenOf(list, store, mine.id) : null,
    }
    return kinAfter(kin, store)
  } finally {
    try {
      timer?.cancel()
    } catch {
      // a timer of an engine that is gone is gone with it
    }
  }
}
