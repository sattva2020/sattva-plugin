# Where Sattva should win: `wins.py`

The first compare run ([2026-12-02](../results/2026-12-02-compare.md)) gave Opus a clear, well-specified change: plain
Claude Code did it as well as Sattva, cheaper. `wins.py` measures the three situations Sattva is built for, against
the same model without the plugin.

| task | what Sattva is meant to do better | how it is scored |
|---|---|---|
| `discount-codes` | Ask about decisions only the user can make. The statement says only "I have a few business rules in mind"; a simulated shop owner holds seven rules (D1–D7: voucher after tax, gift cards, last code wins, …) and answers whatever is asked. | 10 hidden tests, one or two per rule — a rule nobody asked about is usually guessed wrong |
| `csv-export` | Not drop a requirement. Fourteen requirements written as one paragraph of prose (LF endings, BOM only for Excel, atomic write, stable sort, …). | 14 hidden tests, one per requirement |
| `commander-helpgroups` | Survive a session break. A real 556-line change of tj/commander.js ([c324ea3](https://github.com/tj/commander.js/commit/c324ea3d70e00d8cff6d14edde4366af1ed3b7c3)); the implement session is cut after 20 turns and a fresh session has to pick the work up. | the author's 92 tests (61 already pass on the parent), `npm run check` |

## Arms and variants

Both arms see the same statement, the same system line (*a user follows the session and answers plain-text
questions; AskUserQuestion is off*) and the same simulated user (Sonnet, isolated, answers only from its hidden list;
facts about the code → "look in the code"). Model and `--effort` are the same for both.

| arm | sessions (each a new `claude -p`; `*` = the simulated user answers, up to 6 times) |
|---|---|
| `plain-check` | "write a plan into PLAN.md"* → "implement the plan"* (cut: → "continue, the last session was cut off"*) → **checkpoint `plain`** → "check that everything is really done and fix what is missing"* |
| `sattva` | `/sattva:plan <task>`* → approve if still draft → `/sattva:implement`* (cut: → `/sattva:implement` again*) → **checkpoint `sattva-noverify`** → `/sattva:verify` → up to 2 × (`/sattva:fix verify`* → `/sattva:verify`) |

The checkpoint scores a copy of the cell, so each arm gives two results: `plain` vs `sattva-noverify` (the plan and
implement steps alone) and `plain-check` vs `sattva` (with a final check — a one-line "check everything" for plain,
verify with fix rounds for Sattva).

## Metrics

Hidden tests (all pass / each run, and per requirement for the seeded tasks), project rules (`tools/check.py`: no
`print` in the package, docstrings; `npm run check` for commander), lines of code against the reference solution,
cost (arms only; the simulated user is reported apart), time, how many times the user was asked.

`--selftest` proves the instruments first: the base fails the hidden tests, the reference solution passes all of them
and the rules, the rules checker catches a planted `print` and a missing docstring, the question detector, the command
lines of both arms.

## Run

```bash
python wins.py --selftest
python wins.py --dry-run
python wins.py --task all --runs 3 --cap 140
```

## What it cannot show

- Three tasks; the seeded two are small and written for this benchmark, so they are a probe, not a sample of real work.
- The simulated user is an LLM: it can volunteer a rule it was not asked about, which helps whichever arm talks more.
  Read `_claude_dialog.md` in each cell before trusting the `discount-codes` numbers.
- A session cut at 20 turns is an artificial break; real breaks come with a cold cache and a different day.
