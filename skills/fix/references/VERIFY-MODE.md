# Verify findings mode — change of approach, rule tests, the reader

Read before the first edit of `/sattva:fix verify`. The numbered items are those of `SKILL.md`; this file adds to them and
replaces none. Before anything else note `HEAD` before the first edit of this pass: it is the reader's `base:`.

## A. The class came back — before the first edit

Only for findings of the code (`Cause: code` or no `Cause:`). A finding whose `Cause:` names the plan or the intent is never closed by
a new approach or a plan edit: **Cause first** of `SKILL.md`.

Find the last judged run as item 6 describes and compare its `Class:` lines with the list of item 1. A class of the
same nature in both → the last fix did not work. Do not patch it again:

1. Write down every kind of input and every place of the class — in the plan's `## Implementation notes`, one line.
2. Change the solution itself: one shared point for all places, another representation of the data, or the risky path
   removed. One more condition at the same place is not a change of approach.
3. One line in the report and in the notes: `approach changed — Class: <name> — was: <old> → now: <new>`.

Do not ask the user about the change itself; the question of item 6 about a project rule stays.
The question of item 2 about the behaviour for a `silent` finding stays too, and for a `wrong` line that item 2 names. A new approach that
needs work no task asks for → item 2 (`not fixed — new work`). Committed tests stay green: look for an approach that keeps
them; there is none → stop and ask by **Test files are never edited**.

## B. Rule tests — after item 7

Run the project's quick tests that guard its rules and touch the changed files: the command the project rules name;
none named → the guard tests found by name (`guard`, `rules`, `lint`) or by a mention of a changed file. Red → fix it in this pass.
Nothing to run → `rule tests: none found` in the report. Never the full suite here.

## C. The reader — after B, before item 8

**When.** The fix changed code. It changed only `docs/`, the task folder or recorded evidence → no reader, the report
says `fix reader: not needed — no code changed`. Markdown that is the product itself (skills, agents, prompts) is code.

**Launch.** `Agent` with `subagent_type: "sattva:fix-reader"`, `run_in_background: false`. The prompt holds only these lines, nothing
of your own reasoning and no claim that something is closed:

- `base:` — the noted commit, even when part of the fix is already committed;
- `files:` — the code files this fix changed, and the untracked files this fix created;
- `findings:` — the findings of item 1 that you fixed by changing code, word for word from `verify.md`: id, `Class:`, `Repro:`, places;
- `left on purpose:` — ids and places of `left open` of `verify critical`, `not fixed — new work`,
  `not fixed — the decision stands` and `not fixed — cause: …`, and the ids closed only by a document, a plan record or evidence, or `none`;
- `rules:` — paths of the project rule files;
- `pass: 1`.

**The answer.** `not closed` and `defect` → fix now by items 2, 3, 4 and 7 (new work is not fixed here; the whole class, the class
test as item 4 says), then B again. A line about a file no task touches and this fix did not affect → the report only:
fixing it would be unrequested work. A `not closed` that rests only on a document or a plan record → ignore it. `unconfirmed` → look at the place; fix only what you reproduce. `outside` → the report only. A line about
something left on purpose → ignore it.

**The second launch** — only after such a fix: the same lines with `files:` built anew (the repairs
and their new test files included), `pass: 2` and `first pass:` (its confirmed lines).
At most two launches per pass. What pass 2 still finds is `left for verify`.

**Failure.** The `Agent` tool is unavailable, an error, an empty answer or no `Reader:` line → `fix reader: failed — <why>; verify goes on as usual`
in the report. Finish the fix; never launch it again after a failure.

**Records.** In the notes of item 8, one line per confirmed line of the reader:
`- <YYYY-MM-DD> fix reader — <file:line> — Class: <name> — fixed at <file:line> | left for verify`. In the report, one line:
`Fix reader: <c> closed, <n> not closed, <d> defects → fixed <k>, left for verify <m>`, in the user's language. A clean result is
one line in the report and no line in the plan. The reader's answer never goes to the verifier: not in a prompt, not in
a file.
