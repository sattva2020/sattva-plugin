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
export type Chats = { n: number; unknown: number } // sessions with no task folder: not in the scale; unknown = of them, those whose task cannot be told (unread ones keep pending)
export type Checked = { read: number; of: number } // live sessions whose git state was read, of all live ones; read < of: the rest is unknown

// The task map (skills/sessions/scripts/panel.mjs, hooks/panel.tsx): one station per task folder of the whole project.
// The word of a station is not here: hooks/progress.ts draws it from steps in the language of the user.
export type Station = { name: string; date: string; title: string; state: 'done' | 'doing' | 'waits' | 'unknown'; why?: string; steps?: Trail }
export type Ahead = { id: string; title: string; why?: string } // a milestone of docs/roadmap.md that has no task yet
export type TaskMap = { done: { n: number; last: Station[] }; tasks: Station[]; ahead: Ahead[]; partial?: boolean }

// What a verify accept would close: how many rows of the report are not proven or BLOCKED, and the first two in words.
export type Unproven = { n: number; items: string[] }

// The side panel (hooks/panel.tsx): rows come from skills/sessions/scripts/panel.mjs.
export type PanelRow = {
  id: string; title: string
  state: 'working' | 'waiting' | 'idle' | 'unknown'
  ready: boolean // may be archived
  trail: Trail | null // null without a task
  code: string | null; arg: string // why it waits: r_<code> in hooks/i18n.ts
  task: string | null // the name of the task folder this session works on: the map shows its «now»
  next: string | null // that session's next command, text only
  wait: boolean // belongs in "Waiting for you"
  unproven?: Unproven // with code accept only
}
// The orchestrator view (a session with child sessions): one row per descendant, in one of five lists.
export type FamilyList = 'work' | 'wait' | 'merge' | 'early' | 'idle'
export type FamilyRow = PanelRow & {
  list: FamilyList
  since: number | null // ms: in this state since; null: nobody knows
  parent: string | null // the title of the session that started a grandchild; null for a direct child
  link: string | null // claude:// link of the session, added by the mod
  early: string | null // why the orchestrator marked it «too early»
  merge: { branch: string; base: string } | null // checked and not merged: what to ask to merge
  unsure?: boolean // nothing is known about what it waits for (state, git): it stands last in «Waiting for you», with no command, outside the count
  after?: string | null // the event a step of its plan waits for (`R3: …`): the reason of the list «too early» when no mark says it
}
// who: 'self' (this session), a session id of the family, or null (another session: its id never reaches the panel)
export type TestQueue = { run: { who: string | null; since: number } | null; queue: { who: string | null; since: number }[] }
export type QueueItem = { name: string; why: string; file: string | null; attempts: number; cmd: string | null; crit: string | null; who: 'session' | 'orchestrator' | 'owner' | null; close: string | null; proof: string | null; source: string | null } // crit .. source: null in an item written before the worklist
export type QueueView = { ready: QueueItem[]; waiting: QueueItem[]; open: QueueItem[]; held: QueueItem[]; stopped: QueueItem[]; done: QueueItem[] } // the orchestrator queue (queue.mjs list), only when it is not empty; null when it could not be read
// a task that waits for the person and has no session row of its own to say it
export type TaskRow = { task: string; code: string; arg: string; next: string | null; id: string | null; unproven?: Unproven }
// the archive line of the orchestrator view: verified tasks with release steps open whose sessions are all archived, and archived
// sessions with no task; unknown: the task of the session could not be told (not «no task»)
export type ArchiveView = { tasks: { task: string; release: string[] }[]; sessions: { id: string; title: string; unknown: boolean }[] }
export type FamilyCost = { usd: number; unknown: number; own: number | null }
// what the last press on a row did; null: not tried (copied), or not known (opened)
export type PanelNote = { id: string; copied: boolean | null; opened: boolean | null; cmd: string | null; at: number }
export type PanelOwn = {
  plan: { file: string; level: string; status: string; done: number; total: number; blocked: number; release: number } | null
  trail: Trail | null
  next: string | null; nextStatus?: string | null
  // the sign-off of an intent with no plan yet, and the accept of this session's plan: their buttons only fill the box
  sign?: { task: string; title: string; next: string } | null; accept?: string | null
  wait: { code: string; arg: string; next: string | null; unproven?: Unproven } | null // wait.next: the command of the line «this session»
  verdict: string | null; accepted?: boolean // accepted: verified, FAIL with the findings accepted by the owner — not a red line
  coverage: string | null; security: string | null
  cost: string; sessionUsd: number | null
}
// rows null: no answer yet; total and roadmap are missing in what an earlier version of the plugin kept
// What was read of a child session that is not archived (next.tsx): the plans and intents of its branch and the tasks of its
// commits; null: not read, or cannot be told
export type Lead = { plans: string[] | null; committed: string[] | null }
export type PanelData = { rows: PanelRow[] | null; own: PanelOwn; at: number; stale: boolean; total?: Total | null; roadmap?: Roadmap | null; checked?: Checked | null; chats?: Chats | null; counting?: number | null; map?: TaskMap | null; mapAt?: number | null; family?: FamilyRow[]; tasks?: TaskRow[]; archive?: ArchiveView | null; tests?: TestQueue | null; queue?: QueueView | null; familyCost?: FamilyCost | null; leads?: Lead[]; human?: string[]; me?: { state: string; since: number | null; covered: string[]; steps?: Record<string, { who: string; code: string; arg: string; next: string | null } | null> } } // family: only with child sessions; leads: the child sessions that are not archived, only with them; counting: how much is still unread; total is then the last whole count; map: the task map, mapAt: when it was read

declare module 'claude-code' {
  interface PluginState {
    sattva: { economyModel: string; economyPicker: string; economyNote: string; buttons: string[]; base: string; plan: string; bound: string[]; unbound: string; progress: Progress | null; panel: PanelData | null; panelNote: PanelNote | null; mapOpen: string[]; panelClosed: { closed: boolean; names: string[] }; handoff: Handoff; answerNext: { cmd: string | null } | null; panelOpen: boolean; lang: 'en' | 'ru' | 'de' | 'fr' | 'es' }
  }
}

// What hooks/family.ts knows of this session's family from the app (get_session self, list_sessions); null: the app did not say.
export type Kin = { self: string; parent: string | null; detached: boolean; parentArchived: boolean | null; children: number | null; passedFrom?: string } // passedFrom: the app's parent, whose role `parent` took over
