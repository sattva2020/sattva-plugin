# Third-party notices

## AI Factory 2.19.0

Portions of Sattva are derived from **AI Factory** (https://github.com/lee-to/ai-factory), npm package
`ai-factory@2.19.0`, licensed under the MIT License as declared in its `package.json` (`"license": "MIT"`).
The upstream package and repository ship no LICENSE file and no copyright line (checked 2026-10-12); the
attribution below names the project and version. If upstream adds a copyright line, it is copied here verbatim.

Derived files (upstream path → Sattva path):

| Upstream (`skills/…` in ai-factory@2.19.0) | Sattva |
|---|---|
| `aif-plan/SKILL.md`, `aif-plan/references/TASK-FORMAT.md`, `aif-plan/references/ULTRA-FORMAT.md` (Required Detail Gate) | `skills/plan/SKILL.md`, `skills/plan/references/PLAN-FORMAT.md` |
| `aif-improve/SKILL.md`, `aif-improve/references/CHECK-MODE.md`, `aif-improve/references/VALIDATOR.md` | `skills/check/SKILL.md`, `skills/check/references/ANALYZE.md`, `skills/check/references/VALIDATOR.md`, `agents/analyzer.md`, `agents/validator.md` |
| `aif-implement/SKILL.md` (and its logging guide) | `skills/implement/SKILL.md`, `skills/implement/references/LOGGING.md` |
| `aif-fix/SKILL.md` | `skills/fix/SKILL.md` |
| `aif-verify/SKILL.md` | `skills/verify/SKILL.md`, `skills/verify/references/CHECKS.md`, `skills/verify/references/ACCEPT.md`, `skills/verify/references/AFTER-CHOICE.md`, `agents/verifier.md` |
| `aif/SKILL.md` (project setup, without skills.sh installs and config.yaml) | `skills/setup/` |
| `aif-security-checklist/` (SKILL.md, references, `scripts/audit.sh`) | `skills/security/` |
| `aif-architecture/` | `skills/architecture/` |
| `aif-docs/` | `skills/docs/` |
| `aif-review/` (SKILL.md, references/VALIDATOR.md, references/SEVERITY.md), `aif-improve/references/CHECK-MODE.md` | `skills/review/`, `agents/review-validator.md` |
| `aif-dockerize/` (SKILL.md, references, templates) | `skills/dockerize/` |
| `aif-ci/` (SKILL.md, references, templates) | `skills/ci/` |
| `aif-explore/SKILL.md` (research mode) | `skills/intent/SKILL.md` |
| `aif-qa/` (SKILL.md, references, templates) | `skills/qa/` |
| `aif-qa-check/` (SKILL.md, templates) | `skills/qa-check/` |
| `aif-roadmap/SKILL.md` | `skills/roadmap/` |
| `aif-reference/` (SKILL.md, references/EXAMPLES.md) | `skills/reference/` |
| `aif-distillation/` (SKILL.md, references, examples, `scripts/material-prep.py`) | `skills/distill/` |
| `aif-evolve/SKILL.md` (lessons → `.claude/rules/` instead of skill-context) | `skills/evolve/` |
| `aif-transfer/SKILL.md` | `skills/transfer/` |
| `aif-grounded/SKILL.md` | `skills/ask/` |

Each derived Markdown file and script carries the comment `<!-- derived from ai-factory@2.19.0 … (MIT); see THIRD_PARTY_NOTICES.md -->` (a `#` comment in scripts);
templates copied as-is are covered by the row of their skill.

From `ai-factory@2.20.0` (same license): the coverage-first finding stage with confidence markers
(`aif-review/SKILL.md`, `references/SEVERITY.md`, `references/VALIDATOR.md`, PR #142) and binding a PR review to its
head SHA (`aif-review/references/PR-SOURCE.md`, PR #185), reworked without its `pr-source.mjs`, in `skills/review/` and
`agents/review-validator.md`; those files say so in their `derived from` comment.

From `ai-factory@2.22.0`: only the idea of the opt-in `+coupling` lens (PR #211). Sattva's `--coupling` text in
`skills/review/references/COUPLING.md` and the flag paragraphs of `skills/review/SKILL.md`, `skills/plan/SKILL.md` and
`agents/review-validator.md` are its own; no file of that version was copied.

From `ai-factory@2.21` (same license): candidate validation (`aif-evolve/references/CANDIDATE-VALIDATION.md`, PR #194),
reworked as the case check of Mode skills in `skills/evolve/references/CASE-CHECK.md`; that file says so in its
`derived from` comment.

## kevinmedeiros/claude-mods

https://github.com/kevinmedeiros/claude-mods, MIT License. Copyright (c) 2026 Kevin Medeiros

`segSvg` (a bar of several parts) and `trailSvg` (the stages as circles on a line) in `hooks/progress.ts` follow
`segBarSvg` and `trailSvg` of its `plugins/roadmap/hooks/roadmap.ts`, simplified for the stages of a Sattva task. The MIT
License text below applies to them too.

## MIT License text

Applies to the derived portions:

> Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated
> documentation files (the "Software"), to deal in the Software without restriction, including without limitation the
> rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit
> persons to whom the Software is furnished to do so, subject to the following conditions:
>
> The above copyright notice and this permission notice shall be included in all copies or substantial portions of the
> Software.
>
> THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE
> WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR
> COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
> OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
