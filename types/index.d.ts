export type Handoff = {
  level: number
  tokens: number
  window: number
  shown: number // the offer stays hidden while level <= shown (Позже, or already started)
  pending: { file: string; mtime: number } | null
  cold: number | null // the last main-loop turn's time once the prompt cache has gone cold, null otherwise
}

export type Progress = { level: string; status: string; done: number; total: number; blocked: number; next: string | null; cost: number }

// One task's way through the stages: what hooks/progress.ts draws. Filled by skills/sessions/scripts/panel.mjs for child
// sessions, by hooks/panel.tsx for this session's plan.
export type Trail = {
  intent: 'draft' | 'accepted' | null // null: no intent.md
  status: string | null // the plan's status; null: no plan yet
  done: number; total: number // the ## Tasks items
  verdict: string | null; stale: boolean // stale: changed since the FAIL
  release: number; steps: number // open and all ## Release steps
}
export type Step = { key: 'intent' | 'plan' | 'code' | 'check' | 'release'; state: 'done' | 'now' | 'fail' | 'todo'; count?: string }
export type Total = { done: number; doing: number; waits: number; rest: number } // tasks of the whole family of sessions
export type Roadmap = { done: number; doing: number; total: number } // milestones of docs/roadmap.md

// The side panel (hooks/panel.tsx): rows come from skills/sessions/scripts/panel.mjs.
export type PanelRow = {
  id: string; title: string
  state: 'working' | 'waiting' | 'idle' | 'unknown'
  ready: boolean // may be archived
  trail: Trail | null // null without a task
  code: string | null; arg: string // why it waits: r_<code> in hooks/i18n.ts
  next: string | null // that session's next command, text only
  wait: boolean // belongs in "Waiting for you"
}
export type PanelOwn = {
  plan: { file: string; level: string; status: string; done: number; total: number; blocked: number; release: number } | null
  trail: Trail | null
  next: string | null; wait: { code: string; arg: string } | null
  verdict: string | null; coverage: string | null; security: string | null
  cost: string; sessionUsd: number | null
}
// rows null: no answer yet; total and roadmap are missing in what an earlier version of the plugin kept
export type PanelData = { rows: PanelRow[] | null; own: PanelOwn; at: number; stale: boolean; total?: Total | null; roadmap?: Roadmap | null }

declare module 'claude-code' {
  interface PluginState {
    sattva: { economyModel: string; economyNote: string; buttons: string[]; base: string; plan: string; bound: string[]; unbound: string; progress: Progress | null; panel: PanelData | null; panelClosed: { closed: boolean; names: string[] }; handoff: Handoff; answerNext: { cmd: string | null } | null; panelOpen: boolean; lang: 'en' | 'ru' | 'de' | 'fr' | 'es' }
  }
}
