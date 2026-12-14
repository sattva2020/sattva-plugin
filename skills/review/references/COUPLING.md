<!-- original Sattva file (MIT) -->
# Coupling lens (opt-in: `--coupling`)

Read this file only when the argument carries the standalone token `--coupling`. Without it nothing here applies: the
review and the plan run exactly as their SKILL.md says. The lens is never turned on automatically — not on L, not by a
setting. It changes no mode, no severity rule, no gate and no permission; it adds one question to the work: **which
module boundaries does this change cross, and in which direction does knowledge flow across them?**

## Scope

- Only the boundaries the change touches: in a review, the boundaries the diff touches; in a plan, the boundaries its
  tasks touch. A boundary = one module (file, package, directory with its own role) using what another one owns — an
  import, a call, a shared type, a shared data layout, a config key, a file format.
- No project-wide map, no dependency graph of the whole repository, no refactor. The lens reports; it never rewrites.
- Keep the dependency is a valid outcome. A dependency on a stable public contract (a documented function, an exported
  type meant for consumers, a versioned API) is not a finding — it is how modules are supposed to talk.

## Finding shape

Each coupling claim names three things, each with a real `file:line`:

1. **Producer** — the module that owns the knowledge (`path:line` where it is defined).
2. **Shared knowledge / contract** — what crosses the boundary: an internal field layout, a private helper, a magic
   string both sides must agree on, a file format parsed in two places, an ordering assumption.
3. **Consumer** — the module that depends on it (`path:line` of the import, call or read).

Then:

- **Observation / Inference / Unknown** — kept apart. Observation: what the code you read shows. Inference: what you
  conclude from it. Unknown: consumers or owners you could not read — say so, never guess.
- **Propagation** — one concrete change to the producer that would force a change in an unrelated consumer ("rename the
  field `x` at `a.mjs:12` → `b.mjs:40` breaks, though `b` only needs the total"). A propagation the code does not
  demonstrate yet is a risk, and is worded as one.
- **Assessment** — in words, no numeric score: **strength** (how much private knowledge is shared), **distance** (how
  far apart the two sides are — same file, same module, different skills, different repositories), **volatility** (what
  the code or history shows about how often that knowledge changes). Do not count commits to prove volatility;
  separate directories or repositories do not prove separate owners.
- **Alternative + cost** — only when useful: a stable public operation on the producer, an adapter, a shared contract
  file, or a local representation in the consumer — always with its cost (migration, duplication, indirection, one more
  thing to keep in sync).

**Mapping onto the review finding block.** A coupling finding is an ordinary Step 3 block of `/sattva:review`, with
the prefix `[coupling]`:

- behavioural impact = the propagation (what breaks downstream when the producer changes);
- `file:line` = the producer and consumer anchors;
- Repro = the concrete producer change that forces the consumer edit, and where the break shows;
- fix = the alternative and its cost.

A keep-the-dependency conclusion with no actionable fix is not reported as a finding: it may go to Positive notes in one
line, or nowhere.

Synthetic example (not about any real project): `report/render.mjs:30` reads `order.items[i].p` — a private
abbreviation of `orders/model.mjs:8`, whose public `totalOf(order)` already returns what the report needs. Renaming `p`
to `price` in the model breaks the report. Depending on `totalOf()` isolates the report, at the cost of keeping that
function stable.

## Severity

- Architectural preference — "this would be cleaner behind an adapter" — is a **suggestion**.
- **critical** only for a demonstrated correctness break (the propagation already fails on a path real users hit) or an
  explicit violation of another written rule (`.claude/rules`, `CLAUDE.md`, `AGENTS.md`).
- No new gate. The Gate of the report is computed exactly as without the lens.
- A violation of `docs/architecture.md` (allowed dependency directions) is reported only through Context gates, as
  without the lens — never also as a `[coupling]` item.

## Evidence

- Only code you read. Every producer and consumer anchor is a `file:line` you opened; a quote matches the source.
- Observation, Inference and Unknown stay separate in the text. A consumer you could not read is an `unknown consumer`,
  never a finding: in PR mode name it on the `Sources:` line (`unavailable:`); in every other review mode under Open
  questions as `unknown consumer: <name> — <why it could not be read>`; in a plan in `## Risks`.
- In PR mode the evidence comes only from the pinned `headRefOid` (PR source, step 2 of the review). A local copy that
  differs is another version and never evidence.
- Without `docs/architecture.md` the lens still works from the code alone: imports, calls, shared types, shared
  layouts.

## In a plan

With `/sattva:plan … --coupling`, apply the same lens to the boundaries the plan's tasks touch. The conclusions go
into the plan's existing places — no new section, no Settings key:

- `## Risks` — `Could break:` names the producer and consumer `file:line` of each real propagation risk;
- the task text — the producer/consumer files the task must touch or leave alone, and a test that would catch the
  propagation (or that keeps the supported boundary in place, when Settings allow tests);
- a justified dependency stays as it is: say so in Risks in one line instead of adding a task.

Unknown consumers stay explicit in Risks. Read the code before asking the user for a fact.

## For the validator

`sattva:review-validator` gets this file's path together with the coupling items. For every `[coupling]` item:

- the validation questions of the instructions file apply unchanged (named here by topic, not number): the existence
  question checks that both anchors exist and quotes match; the follows-from-the-code question — the claim comes from
  this code, not from a general preference; the Repro question walks the propagation step by step; the fix question
  judges whether the alternative addresses that propagation and names its cost;
- a propagation that cannot be walked through the code → `drop`, or `Severity: unconfirmed` when the concern looks real
  but the trigger cannot be shown;
- a stable public contract presented as a problem → `drop`;
- Modified-text keeps the `[coupling]` prefix and the producer/consumer anchors.
