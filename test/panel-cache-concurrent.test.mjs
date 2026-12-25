// Side panel, verify of 2026-12-12 (Check 1, not proven): two copies of the panel of one session write one cache file at the
// same time. Each has its own temp file; the last rename wins; a rename that loses leaves no temp file behind; the file
// always reads as a whole cache.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../skills/sessions/scripts/panel.mjs', import.meta.url));
const runOne = (cfg, input) => new Promise((done) => {
  const p = spawn(process.execPath, [SCRIPT], { cwd: cfg, env: { ...process.env, CLAUDE_CONFIG_DIR: cfg } });
  let out = '';
  p.stdout.on('data', (d) => { out += d; });
  p.on('close', (code) => done({ code, out }));
  p.stdin.end(JSON.stringify(input));
});

test('two copies of one panel write one cache file at the same time: whole file, no temp files left', async () => {
  const cfg = mkdtempSync(join(tmpdir(), 'ks-two-'));
  const input = { self: 'me', originCwd: cfg, sessions: [{ sessionId: 'x', title: 'x', parentSessionId: 'me', isRunning: false }] };
  const dir = join(cfg, 'sattva-panel');
  const file = join(dir, `${createHash('sha1').update('me').digest('hex').slice(0, 16)}.json`);
  for (let round = 0; round < 6; round++) {
    const all = await Promise.all([runOne(cfg, input), runOne(cfg, input), runOne(cfg, input)]);
    for (const r of all) {
      assert.equal(r.code, 0);
      assert.ok(JSON.parse(r.out).rows);
    }
    const c = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(c.v, 2);
    assert.ok(c.memos && typeof c.memos === 'object');
    assert.deepEqual(readdirSync(dir).filter((n) => n.endsWith('.tmp')), []);
  }
  rmSync(cfg, { recursive: true, force: true });
});
