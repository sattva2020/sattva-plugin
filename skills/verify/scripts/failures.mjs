// original Sattva file (MIT)
// Sattva · failures — which tests are red in the output of a test run, and with what error: vitest, jest, node --test (spec
// and TAP), pytest, go test. Used to compare a full run with the same tests on the code before the task (red-in-base.mjs).
// An output of another shape gives an empty list, and then nothing is proven.
// `more` says when a run is red for something that is not in the list: then the list proves nothing.
import { stripVTControlCharacters } from 'node:util';

// the same text whatever folder it ran in: the root of the run is cut out of every path
export const plain = (text, root) => [root, root.replace(/\\/g, '/'), root.replace(/\\/g, '\\\\')]
  .reduce((t, r) => t.split(`file:///${r}/`).join('').split(`${r}\\\\`).join('').split(`${r}\\`).join('').split(`${r}/`).join(''), text);

// what differs between two runs of the same code: times, ports and places in a file, addresses, dates. Any other number is the error.
const same = (s) => s.trim().replace(/\s+/g, ' ').replace(/\b\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, '#').replace(/0x[0-9a-f]+/gi, '#')
  .replace(/(\b(?:after|in|took)\s+|\()\d+(\.\d+)?\s?m?s\b/g, '$1#')
  .replace(/(localhost|\]|\.\d{1,3}|\.(?:[cm]?[jt]sx?|vue|svelte|py|go|rs|php|rb|java|kt|cs)):\d+(:\d+)?\b/g, '$1:#').slice(0, 2000);
const slash = (s) => s.trim().replace(/\\/g, '/');

// → [{ name, error }], one for every red test (two tests of one name are two): the file, and for node the place in it, is in the
// name when the runner prints it; error — the text of the error up to the stack, '' when it is not there whole
export function failures(text) {
  let ls = stripVTControlCharacters(text || '').replace(/\r/g, '').split('\n');
  // node --test prints every red test twice; only the second list has the files and the errors
  const list = ls.some((l) => /^✖ failing tests:/.test(l));
  // jest prints the red tests of a large run again
  const again = ls.findIndex((l) => /^Summary of all failing tests/.test(l));
  if (again >= 0) { const end = ls.findIndex((l, i) => i > again && /^Test Suites: /.test(l)); ls = [...ls.slice(0, again), ...(end < 0 ? [] : ls.slice(end))]; }
  const out = [];
  const add = (name, error) => {
    out.push({ name: slash(name), error: same(error || '') });
  };
  const next = (i) => { while (i < ls.length && !ls[i].trim()) i++; return i; };
  // The first line may say nothing (`Expected values to be strictly equal:`, jest's `expect(received).toBe(expected)`): the
  // lines after it, up to the stack, the code frame or the next test, belong to the error.
  const END = /^\s*(at |❯|✖|✔|ℹ|⎯|●|FAIL\b|ok\b|not ok\b|--- |=== |>?\s*\d+ \||test at |Tests?:? |Test (Files|Suites):? |npm )/;
  const errorAt = (i) => {
    const e = [ls[i] || ''];
    for (let j = next(i + 1); j < ls.length && e.length < 20 && !END.test(ls[j]); j = next(j + 1)) e.push(ls[j].trim());
    return e.join(' ');
  };
  let file = ''; // of the red tests that follow: jest's `FAIL <file>`, node's `test at <file>:<line>`
  let go = []; // red Go tests whose package line has not come yet
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    let m;
    if ((m = l.match(/^FAIL\t(\S+)/))) { go.forEach((f) => { f.name = `${m[1]} ${f.name}`; }); go = []; continue; } // go: the package of the tests above
    if (/^ok\s+\S+\t/.test(l)) { go = []; continue; }
    if ((m = l.match(/^\s*--- FAIL: (\S+) \(/))) { const f = { name: m[1], error: same(errorAt(next(i + 1))) }; out.push(f); go.push(f); continue; }
    if ((m = l.match(/^\s*FAIL\s+(\S.*)$/))) {
      const names = [m[1]];
      let j = next(i + 1);
      for (let n; j < ls.length && (n = ls[j].match(/^\s*FAIL\s+(\S.*)$/)); j = next(j + 1)) names.push(n[1]);
      if (/^\s*● /.test(ls[j] || '')) file = names.at(-1).replace(/ \([\d.]+ m?s\)$/, ''); // jest: the file, its tests follow
      else names.forEach((n) => add(n, errorAt(j)));
      i = j - 1;
      continue;
    }
    if ((m = l.match(/^\s*● (.+?)\s*$/)) && !/^Console$/.test(m[1])) { add(file ? `${file} › ${m[1]}` : m[1], errorAt(next(i + 1))); continue; }
    if ((m = l.match(/^test at (.+?:\d+:\d+)$/))) { file = m[1]; continue; }
    if (list && !file && /^\s*✖ /.test(l)) continue; // the first of the two
    if ((m = l.match(/^\s*✖ (.+?)(?: \([\d.]+m?s\))?\s*$/))) { add(file ? `${file} > ${m[1]}` : m[1], errorAt(next(i + 1))); file = ''; continue; }
    if ((m = l.match(/^(\s*)not ok \d+ - (.+?)\s*$/)) && !/ # (TODO|SKIP)\b/i.test(m[2])) {
      let error = '', at = '';
      for (let j = i + 1; j < ls.length && !/^\s*(\.\.\.|(not )?ok \d+ )/.test(ls[j]); j++) {
        const y = ls[j].match(/^\s+(error|location): (.*)$/);
        if (y?.[1] === 'location') at = y[2].replace(/^['"]|['"]$/g, '').replace(/\\\\/g, '\\');
        if (y?.[1] === 'error') {
          error = /^[|>]/.test(y[2]) ? '' : y[2].replace(/^['"]|['"]$/g, '');
          const indent = ls[j].search(/\S/);
          for (let k = j + 1; !error && k < ls.length && (!ls[k].trim() || ls[k].search(/\S/) > indent); k++) y.push(ls[k].trim());
          error ||= y.slice(3).join(' ');
        }
      }
      if (/^\d+ subtests? failed$/.test(error)) continue; // a suite: its red tests are in the list
      add(at ? `${at} > ${m[2]}` : m[2], error);
      continue;
    }
    if ((m = l.match(/^(?:FAILED|ERROR) (\S+(?:::.+?)?)(?: - (.*))?$/)) && /\.py\b/.test(m[1])) add(m[1], /\.\.\.$/.test(m[2] || '') ? '' : m[2]); // pytest cuts a long line
  }
  return out;
}

// The runner found nothing to run in the named files, whatever its exit code: neither green nor red.
export const ranNothing = (text) => /^\s*(Error: )?No tests? (files )?found\b|\bno tests ran\b|^[= ]*\d+ deselected\b/im.test(stripVTControlCharacters(text || ''));

// Why the run is red for more than the tests in `list`, or '': the runner counts more red tests than can be read, a runner
// this file does not know reports failures, or something that is not a test failed (types, coverage, an unhandled error).
export function more(text, list) {
  const ls = stripVTControlCharacters(text || '').replace(/\r/g, '').split('\n');
  let total = 0, ofNode = 0;
  const node = list.filter((t) => /:\d+:\d+ > /.test(t.name)).length;
  for (const l of ls) {
    const short = l.trim().slice(0, 160);
    if (/⎯\s*Unhandled (Errors?|Rejections?)\b|^\s*Vitest caught \d+ unhandled|^\s*Errors:?\s+\d+ errors?\s*$/.test(l)) return `an unhandled error (${short})`;
    if (/coverage\b.*\bthreshold|\bthreshold\b.*\bcoverage/i.test(l)) return `coverage (${short})`;
    if (/\berror TS\d+:/.test(l) || /^FAIL\t\S+ \[(build|setup) failed\]/.test(l)) return `the code does not compile (${short})`;
    let m;
    if ((m = l.match(/^(?:ℹ|#) fail (\d+)$/))) { ofNode += Number(m[1]); continue; }
    if (/^Tests: \d+, .*\b(Failures|Errors): [1-9]|^\d+ examples?, [1-9]\d* failures?|^test result: FAILED/.test(l)) return `a test runner whose output is not known here (${short})`;
    if ((m = l.match(/^\s*Tests:?\s+(?:.*?\s)?(\d+) failed\b/))) { total += Number(m[1]); continue; }
    if (/\bin [\d.]+s\b/.test(l) && /^=*\s*\d+ (failed|passed|error|skipped)/.test(l)) { // pytest
      for (const k of l.matchAll(/(\d+) (failed|errors?)\b/g)) total += Number(k[1]);
      continue;
    }
    if ((m = l.match(/^\s*(\d+) (?:tests? )?(?:failing|failed|failures?)\s*$/)) && Number(m[1])) return `a test runner whose output is not known here (${short})`;
  }
  // node counts the parents of a red subtest too, and its list has every red test that is not such a parent
  if (ofNode && !node) total += ofNode;
  const rest = list.length - node;
  return total > rest ? `${total} red tests by the count of the runner, ${rest} can be read` : '';
}
