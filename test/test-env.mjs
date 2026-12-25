// Preloaded into every test file by test/run.mjs (`--import ./test/test-env.mjs`): the tests see an empty settings folder
// and a git config without background gc, so their time does not depend on the user's journals or on `git gc` runs.
import './feedback-off.mjs';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';

const fwd = (p) => p.replace(/\\/g, '/'); // a backslash in a git config value starts an escape sequence
const cfg = mkdtempSync(join(tmpdir(), 'sattva-cfg-'));
const gitcfg = join(cfg, 'gitconfig');
const home = fwd(homedir());
writeFileSync(gitcfg, `[include]\n\tpath = ${home}/.gitconfig\n[include]\n\tpath = ${home}/.config/git/config\n[gc]\n\tauto = 0\n[maintenance]\n\tauto = false\n`);
mkdirSync(join(cfg, 'claude'));
// node:test asks its children for colour when the runner writes to a terminal: the programs a test starts answer plain
delete process.env.FORCE_COLOR;
process.env.CLAUDE_CONFIG_DIR = join(cfg, 'claude');
process.env.GIT_CONFIG_GLOBAL = gitcfg;
process.on('exit', () => { try { rmSync(cfg, { recursive: true, force: true }); } catch { /* best effort */ } });
