# Security Policy

## What Sattva runs on your machine

- **Hooks.** `hooks/hooks.json` registers two Node scripts. `hooks/gate.mjs` runs on `PreToolUse` (for
  `Edit|Write|MultiEdit|NotebookEdit|Bash|PowerShell`) and on `Stop`. It reads the hook JSON from stdin and the plan
  files under `docs/sattva/` (or the AI Factory `paths.specs` folder), and runs `git cat-file -e` to see whether a
  test file is committed. It writes only a JSON decision to stdout. `hooks/sessions-event.mjs` runs on
  `UserPromptSubmit`: it reads the hook JSON from stdin and, on a side-sessions event, runs
  `git rev-parse --git-common-dir` and reads `sattva-sessions.json` in the common git folder (to stay silent in an
  orchestrator that handed its role on), then prints at most a JSON context line. Neither makes network calls or writes files.
- **Permissions.** The hooks run with your user's permissions. `gate.mjs` can deny a tool call or remind at `Stop`; it
  cannot approve anything. `SATTVA_GATES=off` disables `gate.mjs`; `SATTVA_SESSIONS=off` disables
  `sessions-event.mjs` and the orchestrator handoff lines of the mod (the one environment variable the mod reads).
- **Skills and agents** are prompts. They use only the tools Claude Code already grants the session. The optional memlab
  integration calls an MCP server you configured yourself.

## Reporting a vulnerability

Please report privately through GitHub's
[private vulnerability reporting](https://github.com/sattva2020/sattva-plugin/security/advisories/new) for this repository.
Do not open a public issue for a security problem. Include the affected file, steps to reproduce and the impact. You
should get a first reply within a few days.

## Supported versions

Only the latest release receives fixes.
