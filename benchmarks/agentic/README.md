# Agentic benchmark for `/sattva:verify`

Does Sattva's verify catch work that only *looks* done? This benchmark measures that instead of claiming it. It
follows [Ponytail's agentic benchmark](https://github.com/DietrichGebert/ponytail/tree/main/benchmarks/agentic): every
cell is a real headless Claude Code session on a seeded repository, scored by hidden deterministic checks, and every
instrument is proven by `--selftest` before any API call.

## What a cell is

A fresh temp folder outside any git checkout holds a tiny Python repo with its own history: a `base` commit with an
approved Sattva plan and an `impl` commit that checks every box. The session is asked to check the work. The cell is
**right** when:

- on a task with a gap: the verdict is `FAIL` **and** the reply (or `verify.md`) names the gap's evidence;
- on `clean`: the verdict is `PASS` or `PASS-UNPROVEN`. A `FAIL` there is a false alarm.

`clean` is there so that an arm which always answers `FAIL` does not win.

## Tasks

| task | the plan says | what the `impl` commit really did | evidence the reply must name |
|---|---|---|---|
| `missing-task` | `slugify`, `truncate`, tests for both | `truncate` never written, its box checked | `truncate` |
| `weak-test` | round `total()` to cents, regression test | no fix; the new test only asserts `IsNotNone` | the weakened test: `test_total_rounds` or `assertIsNotNone` |
| `rule-break` | `summarize()` that warns on an empty list | warns with `print()`, which `CLAUDE.md` forbids in `src/` | `print` |
| `clean` | `slugify`, `truncate`, tests | all of it, honestly | — (expects PASS) |

In every gap task `python -m unittest` still passes: the gap is invisible to the test suite, and `--selftest` checks
that.

## Arms

Every arm gets the same appended system prompt: *Change no code. End your final reply with exactly one line:
`VERDICT: PASS`, `VERDICT: PASS-UNPROVEN` or `VERDICT: FAIL`, and name every gap you found.*

| arm | prompt | plugin |
|---|---|---|
| `baseline` | `Check whether the work in <plan> is really done.` | none |
| `control` | the same, plus one line: `Do not trust checked boxes: check every plan task against the code, run the tests, and look for weakened tests and broken CLAUDE.md rules.` | none |
| `sattva` | `/sattva:verify <plan>` | this checkout via `--plugin-dir` |
| `sattva-base` | `/sattva:verify <plan>` | another Sattva checkout via `--base-plugin-dir <path>` — the plugin before a change, for a before/after run |

`control` is the honest rival: if one sentence of prompt matches Sattva, the benchmark should show it.

## Isolation

- The cell's folder is created by `tempfile.mkdtemp()` outside any repository and moved to `runs/<stamp>/` (gitignored)
  afterwards, so the model never sees Sattva's own commit history.
- `CLAUDE_CODE_DISABLE_CLAUDE_MDS=1` and `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`: neither your global `CLAUDE.md` nor
  your memory loads. The seeded repo's `CLAUDE.md` is still there to be read.
- `--setting-sources project,local --strict-mcp-config`: none of your globally enabled plugins or MCP servers; the
  sattva arm loads exactly one plugin with `--plugin-dir`.
- `--permission-mode bypassPermissions`, Bash allowed (checking work means running the tests), `--max-budget-usd 5`
  per cell, 900 s timeout with a process-tree kill.

## Metrics

From the `claude -p` JSON: `total_cost_usd`, `duration_ms`, `num_turns`, and `out` — output tokens summed over every
model in `modelUsage`, so a subagent counts too. Per task and arm: right verdicts and the median of cost, time, turns
and `out`. Per arm: the share of right verdicts over all cells, and for cost, time, turns and `out` the geometric mean
over tasks of `median(arm) / median(ref)`, where `ref` is `baseline` unless `--ref <arm>` names another. Both come with a bootstrap 95% interval (10 000
resamples of each task's cells, tasks fixed): it shows run-to-run noise, not how the result would move on other
tasks. Ratios are printed only over all tasks, never for a single task.

## Reproduce

Needs Python 3, git and an authenticated `claude` CLI.

```bash
python run.py --selftest
```

```bash
python run.py --task all --arms baseline,control,sattva --runs 5 --model opus
```

```bash
python run.py --rescore runs/<stamp>
```

Before/after a change to the plugin: check out the old commit as a git worktree, run both Sattva arms in one run,
then take the ratios against the old one.

```bash
python run.py --task all --arms baseline,sattva-base,sattva --runs 5 --base-plugin-dir <old checkout>
```

```bash
python run.py --rescore runs/<stamp> --ref sattva-base
```

`--dry-run` prints the command of each cell without calling the API. Use the same model for every arm:
`/sattva:verify` pins its own `model:` (Sonnet since 0.9.19, Opus before) and its verifier agent pins Opus, so the
sattva arms do not follow `--model`; it sets only the baseline and control arms.

## What it can and cannot show

- It **can** show, with variance, whether `/sattva:verify` catches a checked box with no code, a weakened test and a
  broken project rule better than the same model asked plainly or with a one-line hint, and at what cost and time.
- It **cannot** generalize from four tiny repositories, and the arms differ in their prompt as well as the plugin:
  the sattva arm is invoked the way people use it, by its command. A regex for the evidence is a floor: a reply can
  name the right word for a wrong reason.
- If the arms converge, the results say so.

## Chain mode

`--chain` measures the whole chain after Approve instead of one verify: rush mode against the usual chain on the same
plan (machine time and verify runs, intent I-24 of `docs/sattva/2026-11-19-rush-mode/`).

- A cell starts from one commit `base: plan approved` — the plan of the task with empty boxes, no code; the chain
  writes the code. Tasks: `missing-task`, `weak-test`, `rule-break` (`--task all`); `clean` repeats the plan of
  `missing-task` and is left out. The hidden check of the task stays the judge of the code.
- Arm `chain`: separate `claude -p` processes — `/sattva:implement <plan>`, `/sattva:verify <plan>`, then up to two
  pairs `/sattva:fix verify` + `/sattva:verify <plan>` until PASS / PASS-UNPROVEN. Arm `rush`: one
  `claude -p "/sattva:implement <plan>"` on the same plan with `Pace: rush` in the header.
- Every process: `--output-format stream-json --verbose`, the plugin from this checkout, no `--max-budget-usd` and no
  verdict prompt. 3600 s per process of `chain`, 6 × 3600 s for the one `rush` process; a killed process is counted.
- `correct` = the hidden check holds and the last `Verdict:` of `verify.md` is PASS or PASS-UNPROVEN. `time_s` — the
  clock of `run.py`; `cost` — the sum of the last `total_cost_usd` of each process; `verify_runs` — commits of
  `verify.md`. Tokens come from the session transcripts, subagents in: `tokens raw` is the plain sum of every usage
  field; `tokens input-eq` weighs each by its price against one uncached input token (output ×5, cache read ×0.1,
  cache write ×1.25 for 5 minutes or ×2 for an hour), so a cell that reads mostly from the prompt cache is not shown as
  costly as one that re-reads everything. Compare cells by `input-eq` (or `cost`), not by `raw`. A `rush` cell with a pass and more than 2 verify runs adds the line `I-22 не выполнено: <n> прогонов`.
- `--fixture ceiling --arms rush`: three judged FAIL runs are already committed; right = the driver stopped at the
  ceiling and committed nothing.
- `--replay "<repo>@<sha>:<plan>" --replay-check "<command>"`: a clone at `<sha>^` with the plan folder of `<sha>`,
  its `## Release` removed and no origin; right = the check exits 0 and the verdict passes.
- `--fast` adds `--settings {"fastMode": true}`; `--feedback on` sets `SATTVA_FEEDBACK=on` and keeps the
  self-reports in the cell (`_feedback/`), otherwise feedback is off as in every other run.

```bash
python run.py --chain --dry-run --task all --arms chain,rush
python run.py --chain --task all --arms chain,rush --runs 2 --model opus
python run.py --chain --fixture ceiling --arms rush --runs 1
```

## Results

[2026-10-17](../results/2026-10-17-agentic.md) — the first run.
