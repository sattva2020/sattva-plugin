<!-- original Sattva file (MIT) -->
# Cross-read — three fresh readers of the intent draft

The interview, the draft and its review all live in one context: what the user meant and what the draft says look the
same there. Three readers who never saw the interview retell the draft and give their own examples; where they read it
differently, the draft allows two readings. Only those differences that change behaviour become questions.

## When

- After step 5 has saved the draft and before step 6 (the review step) of `/sattva:intent [idea]`.
- With `--rush` (and `--agent`, which runs its interview as `--rush` does) — earlier, on the pre-draft, by § Rush; the
  saved draft is not read again.
- Never on `/sattva:intent accept` and never on `/sattva:intent <intent path>` (back from verify).

## Launch

Three `Agent` calls in one message, all three alike:

- `subagent_type: "general-purpose"`, `model: "sonnet"`, `run_in_background: false`;
- the prompt: the block of § Prompt, with the full text of the draft in place of `<intent text>` — except the
  `## Acceptance examples` section, which is cut out (the readers give their own examples without seeing the author's);
- read-only is set by the prompt: at most three files the draft names by path, no commands.

Keep the `total_tokens` of each of the three results (`subagent_tokens` in the `<usage>` of a background run's
completion notice): § Ceiling sums them.

## Prompt

```text
You are one of three independent readers of a change request (intent.md). You did not see the interview that produced it.
Read the text below; you may open at most 3 files the text names by path, and run no commands.
Return exactly three blocks:
Retelling: 3–6 lines — what will be different, for whom, when this is done, in your own words.
Examples: 3–7 lines `<input or situation> → <expected result>` that decide whether it is done
(a bug: `now: … · needed: … · keep: …`).
Unclear: lines `"<quote, at most 15 words>" — reading A: … / reading B: …` where the text allows two readings
that change behaviour, or `Unclear: none`.
Nothing else.

<intent text>
```

## Compare

Done by the intent agent itself, in this context, on the three answers and the draft (with its `E-n`). A difference is:

1. an `Unclear:` line of any reader;
2. two different expected results for one situation — between two readers, or between a reader and the author's `E-n`;
3. a retelling that includes or excludes something the draft decides otherwise.

A difference becomes a question only when the answer changes behaviour — what the change does, for whom, when it is
done. The same behaviour in other words is no question. At most 5 questions, the ones that change the most behaviour
first; every further one goes to `## Open questions` as `- [ ] <question> — owner (cross-read)`.

Ask them by the `../../grill/SKILL.md` contract (AskUserQuestion, a recommended answer first). Each answer becomes a
`## Decisions log` line `- <YYYY-MM-DD> cross-read Q: <question> → A: <answer> (D<n>)` and the edit of the draft's `I-n`
or `E-n` lines it decides. All three readers agree with the draft → 0 questions.

The result is the header line `Cross-read:` of the intent (after `Goal check:` and the `Pace:` line, before `Why:`),
one of four kinds:

- `Cross-read: agree — no questions`
- `Cross-read: <k> questions (D<a>–D<b>)[, <m> to Open questions]`
- `Cross-read: skipped — <why>` (§ Failure)
- `Cross-read: over the ceiling — <sum> tokens > <N>` (§ Ceiling)

## Ceiling

Ceiling: 300000 total_tokens for the three readers

`N = ⌊$3 / the price of one Sonnet output token⌋` — the dearest kind of token, so `N` tokens never cost more than $3
($10 per million output tokens of Claude Sonnet 5.5 on 2026-12-18; measured in
`docs/sattva/2026-12-18-fewer-plan-returns/cost.md`).
The sum of the `total_tokens` of the three `Agent` results is compared with `N` once all three answers are in: the
ceiling detects a run dearer than $3, it does not stop the spending (the prompt limits that: three files, no commands).
Sum above `N` → the header line `Cross-read: over the ceiling — <sum> tokens > <N>`, no questions, and the intent goes
on to step 6 as before.

## Failure

Fewer than three usable answers (an `Agent` error, an empty answer, an answer with no `Retelling:`) → the header line
`Cross-read: skipped — <why>`, no questions, and the intent goes on to step 6 as before.

## Rush

With `--rush` the cross-read runs **before** the one interview batch, never as a round of its own:

1. Write a pre-draft from the idea and the facts you looked up: the step 5 template, `Status: draft`, open decisions as
   `## Open questions`, no acceptance examples yet.
2. Run § Launch on it, then § Ceiling or § Failure, then § Compare.
3. Its questions (at most 5) go in the same batch as the frontier, the edge-case pass and the final sweep of step 1.
4. After the answers rewrite the intent whole (examples included); there is no second cross-read.

The `Goal check` confirmation stays the only separate question before accept — with `Goal check: matches` and with
`narrowed` or `replaced` alike.
