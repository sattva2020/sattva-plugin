// Calls that block (git runs through spawnSync), run side by side in worker threads while the caller, which is itself
// synchronous, waits for them. One git start costs a second on a busy machine: a family of 13 sessions read one after
// another takes a minute, read together it takes the time of the slowest.
import { Worker, MessageChannel, receiveMessageOnPort } from 'node:worker_threads';

const WORKER = new URL('./pool-worker.mjs', import.meta.url);

// jobs: [{ mod: file URL, fn: name of an export, args }] → one answer per job, in order: { ok: true, value } |
// { ok: false, error } | null (not finished when timeoutMs ran out). Free jobs are taken in order by `size` threads.
// ponytail: a thread inside a git call cannot be stopped; at the deadline it is left to finish that one call
export function mapSync(jobs, { size = 8, timeoutMs }) {
  const out = new Array(jobs.length).fill(null);
  if (!jobs.length || !(timeoutMs > 0)) return out;
  const shared = new Int32Array(new SharedArrayBuffer(8)); // [0] answers sent, [1] next job to take
  const ports = [];
  const workers = [];
  let got = 0;
  const drain = () => {
    for (const p of ports) for (let m = receiveMessageOnPort(p); m; m = receiveMessageOnPort(p)) {
      const { i, value, error } = m.message;
      out[i] = error === undefined ? { ok: true, value } : { ok: false, error };
      got += 1;
    }
  };
  try {
    for (let i = 0; i < Math.min(size, jobs.length); i++) {
      const { port1, port2 } = new MessageChannel();
      const w = new Worker(WORKER, { workerData: { jobs, shared, port: port2 }, transferList: [port2], argv: [] });
      w.on('error', () => {}); // the jobs it did not answer stay null
      w.unref();
      workers.push(w);
      ports.push(port1);
    }
    const end = Date.now() + timeoutMs;
    for (;;) {
      const seen = Atomics.load(shared, 0);
      drain();
      const left = end - Date.now();
      if (got >= jobs.length || left <= 0) break;
      Atomics.wait(shared, 0, seen, left);
    }
  } finally {
    for (const w of workers) w.terminate().catch(() => {});
    for (const p of ports) p.close();
  }
  return out;
}
