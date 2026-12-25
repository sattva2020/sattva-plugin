// One thread of pool.mjs: takes the next free job, runs it, sends the answer, wakes the caller.
import { workerData } from 'node:worker_threads';

const { jobs, shared, port } = workerData;
const loaded = new Map();
const load = (mod) => {
  if (!loaded.has(mod)) loaded.set(mod, import(mod));
  return loaded.get(mod);
};

for (;;) {
  const i = Atomics.add(shared, 1, 1);
  if (i >= jobs.length) break;
  let msg;
  try {
    const { mod, fn, args } = jobs[i];
    const f = (await load(mod))[fn];
    if (typeof f !== 'function') throw new Error(`${fn} is not a function`);
    msg = { i, value: f(...args) };
    port.postMessage(msg);
  } catch (e) {
    port.postMessage({ i, error: String(e?.message ?? e).split('\n')[0] });
  }
  Atomics.add(shared, 0, 1);
  Atomics.notify(shared, 0);
}
