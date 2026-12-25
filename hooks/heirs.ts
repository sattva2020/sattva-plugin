// Who took an orchestrator's role over: the `heir:<new id>` arrays of sattva-sessions.json (skills/sessions/scripts/
// triage.mjs, `adopt`). Pure: hooks/family.ts reads the file and hands its JSON here. Anything that is not the expected
// shape counts as no record.
import type { Kin } from '../types'

type Row = { sessionId?: string; isArchived?: boolean; startedBy?: string; sideChat?: boolean }

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
const records = (store: unknown): [string, string[]][] =>
  store && typeof store === 'object' && !Array.isArray(store)
    ? Object.entries(store).filter(([k]) => k.startsWith('heir:')).map(([k, v]) => [k.slice('heir:'.length), ids(v)])
    : []

// the last heir of `id`: of the sessions that took over from it, the one no other of them took over from
export function heirOf(store: unknown, id: string): string | null {
  const over = records(store).filter(([, from]) => from.includes(id))
  return over.find(([x]) => !over.some(([, from]) => from.includes(x)))?.[0] ?? null
}

export const rootsOf = (store: unknown, id: string): string[] => [id, ...(records(store).find(([x]) => x === id)?.[1] ?? [])]

// live children of `id` and of the orchestrators it took over from; those orchestrators and `id` itself are not children
export function childrenOf(list: Row[], store: unknown, id: string): number {
  const roots = rootsOf(store, id)
  return list.filter((s) => !!s.startedBy && roots.includes(s.startedBy) && !roots.includes(s.sessionId ?? '') && !s.isArchived && !s.sideChat).length
}

export function kinAfter(k: Kin, store: unknown): Kin {
  const own = heirOf(store, k.self) ? { ...k, children: null } : k // the role is handed over
  const parent = own.parent
  if (!parent) return own
  if (rootsOf(store, own.self).includes(parent) || heirOf(store, parent) === own.self) return { ...own, parent: null, parentArchived: null }
  const heir = heirOf(store, parent)
  return heir ? { ...own, parent: heir, parentArchived: false, passedFrom: parent } : own
}
