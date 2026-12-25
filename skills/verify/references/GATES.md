<!-- derived from ai-factory@2.19.0 skills/aif-verify/SKILL.md (MIT); see THIRD_PARTY_NOTICES.md -->

# Sattva verify — the Architecture gate and the Security gate

Read by `/sattva:verify` in Step 1 when `docs/architecture.md` exists (Architecture gate) or the plan or the diff is a security matter (Security gate).

## Architecture gate

**Architecture gate.** The script runs each `MUST NOT:` `check: <grep>` of `docs/architecture.md` on the changed
  files and prints `Architecture gate: pass | fail — <rule, file:line> | n/a`; `check: review` lines go to the verifier.

## Security gate

**Security gate.** Mandatory at any level when the plan has a `Threats:` block or a `/sattva:security` task, or the diff
  changes rights, roles, login, sessions or access checks (RLS policies, grants, auth or session code, permission
  checks). Take its `Security gate: pass | warn | fail` line from a `/sattva:security <plan path>` run in this session, or
  run it now with the Skill tool and read the line from its answer.

1. An audit is needed but none ran → `Security gate: not proven — <files>`, never `n/a`. Not a security change → `n/a`.
2. The `security:` line under the record-only marker (`previous <gate line> in verify <sha7>; changed since: none | <k> files:
   <list>`) says what an earlier audit covered (`/sattva:security` takes its base from `collect.mjs <plan path> --base`):
   - previous `pass` or `warn` and `changed since: none` → that line still stands, quote it;
   - previous `pass` or `warn` and changed files → `/sattva:security <plan path> sweep files: <changed>`;
   - previous `fail` and changed files → an audit of the whole diff of the task, not only the changed files: a `fail` in
     an unchanged file must not drop out of the gate;
   - previous `fail` and `changed since: none` → that line still stands (gate `fail`), unless `docs/sattva/security-ignores.md`
     now lists its findings;
   - no `security:` line → no earlier audit: an audit of the whole diff.
3. `fail` without a matching entry in `docs/sattva/security-ignores.md` → verdict FAIL.
4. The verifier gets the gate line, never the audit's findings, and is not asked to confirm its verdict; a vulnerability
   its report names still counts (JUDGE.md § Security gate and the verifier). A critical `silent` line with `Case: access` counts too; an `Advisory: silent` line does not (JUDGE.md, Plan silence).
