// fix verify (Task 4, Row 21, I-20; note 2026-12-10 «a killed process is not a timeout»): every way a check can end
// gives, through the real run() of collect.mjs, the same line as before the run limit went through run-tree.mjs — and no
// process of the check is alive when run() returns, that is when the test lock is released.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { alive } from './process-alive.mjs';

// Roomy: on a loaded machine a check must not hit the time limit before what its case is about.
process.env.SATTVA_CHECK_TIMEOUT_MS = '60000';
process.env.SATTVA_CHECK_MAX_OUTPUT_MB = '1';
const LOCK = join(mkdtempSync(join(tmpdir(), 'ks-outcome-lock-')), 'lock.json');
process.env.SATTVA_TEST_LOCK_FILE = LOCK;
delete process.env.SATTVA_TEST_LOCK_HELD;
delete process.env.NODE_TEST_CONTEXT; // run() takes the real machine lock (here: a file of this test), not the nested no-op
const { run } = await import('../skills/verify/scripts/collect.mjs');
// The limit is read at import: a second copy with a short one for the timeout case.
process.env.SATTVA_CHECK_TIMEOUT_MS = '10000';
const { run: runShort } = await import('../skills/verify/scripts/collect.mjs?short');

const posix = process.platform !== 'win32';
const dirs = [];
after(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }); } catch { /* Windows file locks */ } });
const gone = async (pid) => { for (let i = 0; i < 15 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100)); return !alive(pid); };

// a check script: `kid` starts a grandchild that writes its pid and hangs; the script writes its own pid too
const KID = "const cp = require('child_process'), fs = require('fs');\n"
  + "fs.writeFileSync('self.pid', String(process.pid));\n"
  + "cp.spawn(process.execPath, ['-e', \"require('fs').writeFileSync('kid.pid', String(process.pid)); setInterval(() => {}, 1000)\"], { stdio: 'inherit' });\n"
  + "const ready = (f) => { const t = setInterval(() => { if (fs.existsSync('kid.pid')) { clearInterval(t); f(); } }, 20); };\n";
const CASES = [
  { name: 'success', body: "console.log('ok');\n", line: (s) => `test: ${s} → pass\n    \`ok\`` },
  { name: 'non-zero exit', body: "console.error('broken'); process.exit(3);\n", line: (s) => `test: ${s} → fail\n    \`broken\`` },
  { name: 'timeout', kid: true, short: true, body: 'ready(() => setInterval(() => {}, 1000));\n',
    line: (s) => `test: ${s} → not run (timeout after 10 s — raise SATTVA_CHECK_TIMEOUT_MS)` },
  { name: 'killed by a signal', posix: true, kid: true, body: "ready(() => process.kill(process.pid, 'SIGKILL'));\n",
    line: (s) => `test: ${s} → not run (killed by SIGKILL)` },
  { name: 'could not start', posix: true, argv: ['./run.sh'], line: (s) => `test: ${s} → not run (could not start: EACCES)` },
  { name: 'output over the limit', kid: true, body: "ready(() => { process.stdout.write('x'.repeat(2 * 1024 * 1024)); setInterval(() => {}, 1000); });\n",
    line: (s) => `test: ${s} → not run (output over 1 MB)` },
];

for (const c of CASES) {
  test(`run(): ${c.name}`, { skip: c.posix && !posix && 'POSIX only: no signals and no exec permission on Windows' }, async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'ks-outcome-'));
    dirs.push(cwd);
    writeFileSync(join(cwd, 'check.js'), (c.kid ? KID : '') + (c.body || ''));
    writeFileSync(join(cwd, 'run.sh'), '#!/bin/sh\necho never\n', { mode: 0o644 }); // not executable
    const argv = c.argv || ['node', 'check.js'];
    const shown = c.argv ? argv[0] : 'node `check.js`';
    const pids = () => ['self.pid', 'kid.pid'].filter((f) => existsSync(join(cwd, f))).map((f) => Number(readFileSync(join(cwd, f), 'utf8')));
    let left = [];
    try {
      const out = (c.short ? runShort : run)(cwd, 'test', argv);
      left = pids();
      assert.equal(out, c.line(shown));
      if (c.kid) assert.equal(left.length, 2, 'the check and its grandchild both started');
      for (const pid of left) assert.ok(await gone(pid), `pid ${pid} of the check is alive after run() returned`);
      assert.equal(existsSync(LOCK), false, 'the test lock is released');
    } finally { for (const pid of left) if (alive(pid)) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
  });
}
