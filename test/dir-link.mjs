// A link to a folder for the tests (a junction on Windows, where a plain link needs a right).
// Windows refuses a junction in a folder made a moment ago with EBUSY while another program still looks into that folder:
// 1022 refusals on 3000 links in a tight loop, 2026-12-17, every link made by the fifth try. Only that error is tried again.
import { symlinkSync } from 'node:fs';

export function dirLink(target, path) {
  const WIN = process.platform === 'win32';
  for (let n = 1; ; n++) {
    try { return symlinkSync(target, path, WIN ? 'junction' : 'dir'); } catch (e) {
      if (!WIN || e.code !== 'EBUSY' || n === 10) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20 * n);
    }
  }
}
