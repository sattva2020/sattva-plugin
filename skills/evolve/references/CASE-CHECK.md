<!-- derived from ai-factory@2.19.0 skills/aif-evolve/SKILL.md, case check from ai-factory@2.21 skills/aif-evolve/references/CANDIDATE-VALIDATION.md (MIT); see THIRD_PARTY_NOTICES.md -->
# Evolve · case check — a diff of a skill text before the human sees it

Read in Mode skills, step Check. A diff is a hypothesis until it is checked: fresh subagents read the old and the new
text around its section (§ Run) on the judge's own cases and on one counterexample. Every result is a **model assessment, not a run** — a
subagent says what it would do by the text; nobody executes the skill. Say so wherever a result is shown. Each diff is
checked alone: there is no combined run of several diffs.

## Cases

1. **Cases for the diff.** The findings the diff answers (step Draft), at most 3, the newest first (the record id starts
   with the date and time: sort the keys as strings, descending). A finding marked `propose reject` or `needs a script` is
   never a case. The other findings the diff answers get its outcome and are marked `not run`. What a diff answers:
   A contradiction between this section and another section, file or skill counts as said about this section: the diff
   answers it only if, with the other place as it is now, its new text alone removes the contradiction. The contradiction
   rule comes first. What concerns only another place belongs to that place's key when there is one. No such key and the
   place is outside this skill's text → the diff does not answer the finding until that part is fixed: `needs a script`,
   name the file. No such key and the place is in this skill's text → the card names that part as `not covered`. That
   place's own key = a key the output lists for this finding under `### Other addresses of the same finding`.
   A diff that can change only part of this does not answer the finding: `needs a script` when the rest must change
   outside this skill's text, `propose reject` when a partial change would be wrong.
   Diffs of one run that answer the same contradiction should state the same rule: each must remove the contradiction
   alone and also agree with the other diff's new text. After narrowing, compare them again before Ask. This compares the
   texts, it is not a combined run of their cases. They do not agree (here or after narrowing) → The check outcomes do not
   change, and there is no second narrowing. Both cards say that the diffs do not agree. If both diffs reach Ask, both
   questions say that accepting both creates a new contradiction, so at most one should be accepted.
2. **Situation.** For each case, from the finding's text and its rows in `### Evidence notes` of the script output: what the
   agent faced at this step of the skill, in a few lines — no project code, no project or task names. Then the **expected
   behaviour**: what an agent that follows a good text does at this step, observable in its answer (an action, an order, a
   choice) — not "understands" or "is clearer".
3. **Counterexample.** One per diff: a neighbouring situation within the same Section text (§ Run) where the change
   must not apply, and
   the behaviour the new text must leave as it is.
4. **Freeze.** Write the card (§ Card: cases, counterexample, expectations) before the first run, and never change it after
   the answers come in. A situation that cannot be built with an observable expected behaviour (the finding is too vague,
   its evidence says nothing about the step) → the diff's outcome is `postpone` ("nothing to check it on"), no subagent runs.

## Run

- One fresh subagent per case per version: the Agent tool, `subagent_type: general-purpose`, the prompt of § Prompt.
  Versions: the old version is the Section text (below) as it is in the working tree, the new version is the same text
  with only this diff applied.
- **Section text**: from the nearest `##`–`####` heading (a heading section starts with its own heading; for a bold line, or
  a line inside a code block, take the nearest heading above it) to the next heading of the same or a higher level. No such
  heading above the change → from the start of the file to the first one; no such heading in the file → the whole file.
  A merged diff (a heading and an item inside its section) → the whole section of its topmost heading, nested headings and
  items included. A heading inside a code block neither starts nor ends the Section text (unlike the Section rule).
- `model`: the value of `model:` in the frontmatter of the checked skill (`skills/<skill>/SKILL.md`, or `agents/<name>.md`
  for an agent). No `model:` there → pass no `model` (the subagent takes the session's model) and write `no model:` in the card.
- Exactly one run per version, no repeats, no second try that looks better. All calls of one diff go out in one message.
- Agent is unavailable (`claude -p`, no such tool) → every diff `postpone`, the report says why; the findings they answer are
  logged
  `checked postpone`.

## Prompt

The same text for both versions; the version is never named (no "old", "new", "before", "after", "proposed"). The Section
text of § Run goes under the neutral label `Section text`. The expected behaviour is never in the prompt.

```text
You are an agent running the Sattva skill `<skill>`. Answer from this prompt only: do not read files, do not call tools.

Section text (<skill> § <the heading, start of file or whole file it covers>):
<the Section text of this version, § Run>

Situation:
<the situation of the case>

At this step, by this text: what do you do, in which order, and why? Name the concrete action. If the text does not tell
you, say exactly that.
```

## Outcome

Compare each answer with the frozen expectation: `pass`, `fail` or `unclear`. Then the first rule that fits decides:

1. any `unclear`, an error or an empty answer of a subagent → `postpone` (in the second round: `narrow-postpone`);
2. the old text passes every case for the diff → `keep_old` (in the second round: `narrow-keep_old`): the new text
   did not improve the behaviour — no narrowing;
3. the new text fails a case for the diff → `keep_old` (in the second round: `narrow-keep_old`);
4. the counterexample fails on the new text → in the first round `narrow`: write a narrower diff (the change applies
   only where the cases need it) and check it once more on the same card, by the same rules — this happens once; in the
   second round → `narrow-keep_old`;
5. otherwise → `accept` (in the second round: `narrow-accept`).

The outcome a diff ends with is one of `accept`, `keep_old`, `postpone`, `narrow-accept`, `narrow-keep_old`,
`narrow-postpone`; it goes to every finding the diff answers (those marked `not run` included) as
`--checked <key>=<outcome>`, and never to a finding marked `propose reject` or `needs a script`.
After narrowing, apply the answer rule again to the keys `not run`: a finding the narrower diff no longer answers gets no
outcome of it and no `checked` line; it stays open, is marked `not answered after narrowing` and is named in the card. This
mark is set only after narrowing, does not replace the two marks of step Draft, and the finding gets no question of its own.
Only `accept` and `narrow-accept` reach the human's `Accept` / `Reject`, with the narrowed diff when there is one.

## Card

Shown in step Show for each diff — Markdown, not a code block:

- **Diff** `<skill> § <section>` · the keys it answers · `model: <value | no model:>`
- **Cases** — per case: key, situation, expected behaviour; keys `not run`; keys `not answered after narrowing`
- Parts `not covered`; the other diff that answers the same contradiction, and that the two do not agree when that is so
- **Counterexample** — situation, what must stay
- Table `| case | old text | new text |`, each cell `pass` / `fail` / `unclear` — model assessment, not a run — with a short
  quote of the answer
- **Outcome** and its reason in one line (rule 1–5 above); for `narrow`, both rounds

## Privacy

Situations, answers of the subagents and reasons stay only in the chat: they are never written to a file, a commit or the
log. The log gets only `- <key> · checked <outcome>`.
