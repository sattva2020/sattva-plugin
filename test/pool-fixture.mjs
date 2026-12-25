// Functions for test/panel-budget.test.mjs, run in worker threads by skills/sessions/scripts/pool.mjs.
export function slow(ms, x) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); // a blocking call, as spawnSync is
  return x * 2;
}
export function boom(x) {
  throw new Error(`no ${x}`);
}
