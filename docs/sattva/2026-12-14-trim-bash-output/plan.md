# Plan: PostToolUse trim of long Bash output

Level: M · Mode: feature · Status: approved
Settings: tests — yes (`npm test` → `node --test test/*.test.mjs`, hooks are tested through exported pure functions as in `test/gate.test.mjs`) · logging — minimal (hooks print nothing on success and exit 0 on any error, like `hooks/gate.mjs` and `hooks/sessions-event.mjs`) · docs — yes (`docs/gates.md`, `README.md`, `README.ru.md`, `CHANGELOG.md`) · commits — task (one commit per task)
Done means: `npm test` passes on Linux and Windows CI, including the new `test/trim.test.mjs`; `node -e "JSON.parse(require('fs').readFileSync('hooks/hooks.json'))"` and the same for `.claude-plugin/plugin.json` pass; with `SATTVA_TRIM=on` in a live session, `seq 1 20000` gives the model a head, a `[sattva trim: …]` marker with a file path and a tail, and that file holds all 20000 lines; with the option off (the default) the same command's output is unchanged.

## Original Request
PostToolUse-хук, который обрезает длинный вывод Bash/Read и экономит токены контекста

## Design
Decisions taken in this conversation (user picked the recommended options, 2026-12-14): Bash only (Read is not trimmed:
Edit needs the exact text the model has seen, and Read already caps at 2000 lines) · off by default, turned on by the
plugin option `trim` or `SATTVA_TRIM=on`, `SATTVA_TRIM=off` wins over the option · limit 8000 characters per stream.

Mechanism (Claude Code hooks docs, PostToolUse decision control): the hook returns
`{ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: <object> } }`. For built-in tools the object
must match the tool's output shape (Bash: `stdout`, `stderr`, `interrupted`, `isImage`, possibly more fields); a
mismatch is ignored by Claude Code and the original output is used. So the hook copies `tool_response` with a spread and
replaces only the string fields `stdout` / `stderr`. Built-in Bash already cuts at 30 000 characters into a file plus a
short preview; this hook works below that limit.

Flow of `hooks/trim.mjs` (new file):
1. Read stdin JSON. Not enabled → print nothing, exit 0.
2. `tool_name !== 'Bash'`, `tool_response` not an object, `tool_response.isImage === true`, or no string `stdout` → nothing.
3. Limit `L` = `SATTVA_TRIM_LIMIT` parsed as an integer, clamped to [2000, 100000]; unset or not a number → 8000.
4. A stream (`stdout`, `stderr`) is trimmed when its length > `L`. Neither stream over `L` → nothing.
5. Save the full output first: dir = `SATTVA_TRIM_DIR` || `<os.tmpdir()>/sattva-trim/<session_id sanitized to [\w.-], max 80 chars, else "-">`;
   file = `<tool_use_id sanitized the same way, else Date.now()>.txt`; content =
   `$ <tool_input.command>\n--- stdout ---\n<stdout>\n--- stderr ---\n<stderr>\n`. `mkdirSync(..., { recursive: true })`
   + `writeFileSync`. Write fails → print nothing (never drop text without a path to it).
6. Trim each stream over `L`: head = first `L/4` characters, moved back to the last `\n` inside it when one exists in its
   second half; tail = last `L/2` characters, moved forward past the first `\n` inside it when one exists in its first
   half; middle replaced by one line
   `… [sattva trim: <skipped chars> characters, <skipped lines> lines skipped — full output: <absolute path, forward slashes>] …`.
7. Print `{ hookSpecificOutput: { hookEventName: 'PostToolUse', updatedToolOutput: { ...tool_response, stdout, stderr } } }`.
8. Any exception → print nothing, exit 0.

Export `trim(input, env)` returning the hook output object or `null`, and run the stdin wrapper only when the file is
the entry point (`import.meta.url === pathToFileURL(process.argv[1]).href`, as `hooks/gate.mjs` does).

## Requirements Reconciliation
Authority: none declared (user decisions in this conversation + Claude Code hooks docs)

| Decision | Source | Verification evidence |
|---|---|---|
| Only Bash output is changed; Read and other tools pass untouched | user decision 2026-12-14 (Design) | `test/trim.test.mjs`: Read / Edit / mcp input → `null`; `hooks/hooks.json` matcher is `^Bash$` |
| Off by default; `trim` option or `SATTVA_TRIM=on` turns it on; `SATTVA_TRIM=off` beats the option | user decision 2026-12-14 | tests: no env → `null`; `CLAUDE_PLUGIN_OPTION_TRIM=true` → trimmed; `SATTVA_TRIM=off` + option true → `null`; `plugin.json` `trim.default === false` |
| Limit 8000 per stream, head L/4 + tail L/2, `SATTVA_TRIM_LIMIT` clamped to [2000, 100000] | user decision 2026-12-14 | tests: 8000 chars → `null`, 8001 → trimmed; `SATTVA_TRIM_LIMIT=500` behaves as 2000; `abc` → 8000 |
| Output object keeps every field of `tool_response`, only `stdout`/`stderr` change | Claude Code hooks docs — PostToolUse, `updatedToolOutput` shape rule | test: extra field `foo: 1` and `interrupted` survive; live check in Done means |
| Full text is always reachable: no trim without a written file | Design step 5 | test: `SATTVA_TRIM_DIR` pointing at a file (not a dir) → `null`; normal run → file content equals command + both streams |
| Hook never breaks a tool call | `hooks/gate.mjs` / `hooks/sessions-event.mjs` convention (exit 0 on error) | test: spawn `hooks/trim.mjs` with invalid JSON on stdin → exit code 0, empty stdout |

Project rules check: read CLAUDE.md (absent), docs/architecture.md (absent), .claude/rules (absent), AGENTS.md (absent) — MUST violations: none

## Risks
- Could break: the model's reading of command output — a failure line in the skipped middle (e.g. one failing test among thousands of passing lines) is hidden until the model opens the saved file; limited by keeping the tail twice as long as the head and by the marker naming the file. Existing hooks (`hooks/gate.mjs`, PreToolUse/Stop) are untouched.
- Riskiest step: Task 1 — the `updatedToolOutput` shape; a wrong shape is silently ignored, so the feature would look on but do nothing. Limited by spreading the original object and by the live check in Done means.
- Rejected alternatives: trimming Read (breaks Edit's exact match, Read is already capped) · on by default (changes what every user's model sees without consent) · `additionalContext` / `decision: block` (the original output still enters the context, nothing is saved) · cleaning old files in the hook (tmpdir is cleaned by the OS; deleting files the model may still read is worse).

## Tasks
- [ ] 1. Hook script `hooks/trim.mjs` with exported `trim(input, env)` and the stdin wrapper, exactly as Design steps 1-8; unit tests — files: hooks/trim.mjs (new), test/trim.test.mjs (new) — check: `npm test` passes and `test/trim.test.mjs` covers every row of the reconciliation table
  - Source: Design; Requirements Reconciliation rows 1-6
  - Combinations: enabled (option / env on) × disabled (default / env off over option); stream sizes: both ≤ L → `null`; stdout > L only; stderr > L only; both > L; `isImage: true` → `null`; tool_name ≠ Bash → `null`; save fails → `null`
  - Behaviour: tests set `SATTVA_TRIM_DIR` to a `mkdtempSync` folder; assert the marker regex `/\[sattva trim: \d+ characters, \d+ lines skipped — full output: .+\.txt\]/`, head starts with the first line of the input, tail ends with the last line, trimmed stream length < L, file content equals `$ <cmd>\n--- stdout ---\n…`; one spawn test runs the script with a valid payload (enabled via env) and with invalid JSON
  - Logging: none (minimal: the hook prints only its JSON answer; errors are swallowed with exit 0)
  - Depends on: none
- [ ] 2. Register the hook and the option — files: hooks/hooks.json, .claude-plugin/plugin.json — check: both files parse with `node -e "JSON.parse(require('fs').readFileSync('<file>','utf8'))"`; `npm test` passes; `claude plugin validate .` passes when the CLI is installed (CI `validate` job)
  - Behaviour: `hooks.json` gets `"PostToolUse": [{ "matcher": "^Bash$", "hooks": [{ "type": "command", "command": "node", "args": ["${CLAUDE_PLUGIN_ROOT}/hooks/trim.mjs"], "timeout": 5 }] }]` and its `description` gains one sentence: "Output trim (off by default, plugin option `trim`; `SATTVA_TRIM=on|off`, `SATTVA_TRIM_LIMIT`): PostToolUse cuts Bash stdout/stderr longer than 8000 characters to head + tail and saves the full text to a temp file named in the marker (not a gate)." `plugin.json` `userConfig` gets `"trim": { "type": "boolean", "title": "Trim long Bash output", "description": "Bash output over 8000 characters reaches the model as head + tail; the full text is saved to a temp file whose path is shown. Saves context tokens. SATTVA_TRIM_LIMIT changes the limit.", "default": false }`
  - Logging: none
  - Depends on: 1
- [ ] 3. Document the trim — files: docs/gates.md, README.md, README.ru.md, CHANGELOG.md — check: `grep -n "SATTVA_TRIM" docs/gates.md README.md README.ru.md CHANGELOG.md` finds each file
  - Behaviour: `docs/gates.md` — a section `## Output trim (not a gate)` after the gates table: what is cut (Bash only, per stream over the limit), head/tail sizes, where the full text goes, how to turn on/off and change the limit, why Read is not cut. `README.md` — one line in the Gates (hooks) section linking to that section; `README.ru.md` — the same in Russian next to the `SATTVA_GATES=off` paragraph. `CHANGELOG.md` — under `## [Unreleased]`, `### Added` with one bullet `**Output trim (off by default).** …`
  - Logging: none
  - Depends on: 2
