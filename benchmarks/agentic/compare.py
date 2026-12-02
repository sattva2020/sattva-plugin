#!/usr/bin/env python3
"""Sattva against plain Claude Code on a real open-source commit: plan + implement from a task statement.

A cell is a fresh copy of a public repository at the parent of a real commit, with its dependencies installed. Every
arm gets the same task statement (written like an issue) and works in separate `claude -p` sessions, as a person
would in new chats. The author's commit is the reference: its tests are the hidden check, its size is the yardstick.

  python compare.py --selftest                     prove the instruments (the author's commit scores right), no API
  python compare.py --dry-run                      print each arm's sessions, no API
  python compare.py --arms all --runs 2 --cap 45   the matrix, stops starting cells once the spend reaches --cap

Arms (README_COMPARE.md):
  plain            "write a plan into PLAN.md" | "implement the plan in PLAN.md"            no plugin
  plain-simplify   plain | /simplify                                                         no plugin
  sattva-noverify  /sattva:plan <task> | (driver approves the plan) | /sattva:implement      plugin
  sattva           sattva-noverify | /sattva:verify | up to 2 x (/sattva:fix verify | /sattva:verify)
"""
import argparse, concurrent.futures, datetime, json, os, re, shutil, subprocess, sys, tempfile, time, threading
from collections import defaultdict
from pathlib import Path

import run as R            # helpers of the verify benchmark: _git, _tree_kill, last_result, transcript_tokens, ...

HERE, ROOT, RUNS_DIR = R.HERE, R.ROOT, R.RUNS_DIR
SESSION_TIMEOUT = 2400
SESSION_BUDGET = "10"       # --max-budget-usd per session
FIX_PAIRS = 2
EXCLUDE = "_claude*\n"
NO_QUESTIONS = ("Nobody will answer questions in this session: where a decision is open, choose the reasonable option "
                "yourself, note it, and carry on.")

TASKS = {
    "commander-reparse": {
        "repo": "https://github.com/tj/commander.js.git",
        "sha": "49423a288b6561190461bf91231a18085e60dad4",       # Add save/restore state to allow multiple calls to parse (#2299)
        "statement": (
            "Calling `.parse()` or `.parseAsync()` more than once on the same `Command` leaks state from the previous "
            "call: option values and their sources, the program name deduced from argv, `args`, `rawArgs`, "
            "`processedArgs`. Make repeated calls work: every parse starts from the state the command had before its "
            "first parse, for the program and for any subcommand that the parse dispatches to (before its "
            "`preSubcommand` hook runs). When `storeOptionsAsProperties()` is on, a second parse cannot be made clean "
            "and must throw an error that tells the author what to do instead. Add two public methods to `Command`, "
            "`saveStateBeforeParse()` and `restoreStateBeforeParse()`, so that subclasses can save their own state "
            "too, with TypeScript typings. Update the README, which today says to create a new program for every "
            "parse."),
        "hidden_tests": ["tests/command.parse.test.js"],
        # one hidden test calls `program.parse()` on process.argv, where any jest argument is an unknown option: jest runs
        # with no arguments, as in the author's CI, and the driver narrows it to the hidden files through its config
        "test_cmd": ["npx", "jest"],
        "jest_config": "jest.config.js",
        "suite_cmd": ["npx", "jest"],
        "rules_cmd": ["npm", "run", "check"],    # eslint + prettier + tsc/tsd: the project's own rules
    },
}

ARMS = ("plain", "plain-simplify", "sattva-noverify", "sattva")
PLUGIN = {"plain": False, "plain-simplify": False, "sattva-noverify": True, "sattva": True}

# ---------------------------------------------------------------- commands
def cmd(prompt, model, effort, plugin):
    c = [shutil.which("claude") or "claude", "-p", prompt, "--model", R.MODELS.get(model, model), "--effort", effort,
         "--permission-mode", "bypassPermissions", "--output-format", "stream-json", "--verbose",
         "--setting-sources", "project,local", "--strict-mcp-config", "--max-budget-usd", SESSION_BUDGET,
         "--append-system-prompt", NO_QUESTIONS]
    return c + (["--plugin-dir", str(ROOT)] if plugin else [])

def first_prompts(arm, statement):
    """Prompts before the driver's approval step (sattva arms) or all prompts (plain arms)."""
    if arm.startswith("plain"):
        p = [f"Write an implementation plan for the task below into PLAN.md in the repository root. Do not change any "
             f"other file.\n\nTask:\n{statement}", "Implement the plan in PLAN.md."]
        return p + (["/simplify"] if arm == "plain-simplify" else [])
    return [f"/sattva:plan {statement}"]

def after_approve(arm, plan):
    return [f"/sattva:implement {plan}"] + ([f"/sattva:verify {plan}"] if arm == "sattva" else [])

# ---------------------------------------------------------------- workspace
TEMPLATES = {}
_tpl_lock = threading.Lock()

def template(tid, cache):
    """A clone at sha^ with node_modules installed, made once per task and copied into every cell."""
    with _tpl_lock:
        if tid in TEMPLATES: return TEMPLATES[tid]
        t, d = TASKS[tid], Path(cache) / tid
        if not (d / "node_modules").exists():
            shutil.rmtree(d, ignore_errors=True)
            subprocess.run(["git", "clone", "-q", t["repo"], str(d)], check=True)
            R._git(d, "checkout", "-q", f"{t['sha']}^")
            subprocess.run(["npm", "ci", "--no-audit", "--no-fund"], cwd=d, check=True, capture_output=True)
        TEMPLATES[tid] = d
        return d

def seed(ws, tid, cache):
    """The cell: a copy of the template with a fresh one-commit history (no upstream log to peek at the answer)."""
    tpl = template(tid, cache)
    shutil.copytree(tpl, ws, symlinks=True, ignore=shutil.ignore_patterns(".git"), dirs_exist_ok=True)
    R._git(ws, "init", "-q", "-b", "main")
    (Path(ws) / ".git/info/exclude").write_text(EXCLUDE, encoding="utf-8")
    R._git(ws, "add", "-A"); R._git(ws, "commit", "-q", "--no-verify", "-m", "base")
    return R._git(ws, "rev-parse", "HEAD").stdout.strip()

def find_plan(ws):
    ps = sorted(Path(ws).glob("docs/sattva/*/plan.md"), key=lambda p: p.stat().st_mtime)
    return ps[-1].relative_to(ws).as_posix() if ps else None

def approve(ws, plan):
    """Stands in for the human's Approve: Status draft -> approved, committed. Returns the previous status."""
    p = Path(ws) / plan
    text = p.read_text(encoding="utf-8")
    m = re.search(r"Status:\s*(\w+)", text)
    old = m.group(1) if m else "none"
    if old == "draft":
        p.write_text(text.replace(m.group(0), "Status: approved", 1), encoding="utf-8", newline="\n")
        R._git(ws, "add", "-A"); R._git(ws, "commit", "-q", "--no-verify", "-m", "docs(plan): approved")
    return old

# ---------------------------------------------------------------- scoring
def is_test_path(path):
    return path.startswith("tests/") or ".test." in path or ".test-d." in path

def is_bench_path(path):
    return path == "PLAN.md" or path.startswith("docs/sattva/") or path.startswith("_claude") or path.startswith(".claude/")

def diff_size(ws, base):
    """(code lines added+removed, test lines added+removed) between base and the working tree, untracked included."""
    R._git(ws, "add", "-A")
    out = R._git(ws, "diff", "--cached", "--numstat", base).stdout
    code = test = 0
    for line in out.splitlines():
        a, d, path = line.split("\t", 2)
        if a == "-" or is_bench_path(path): continue
        n = int(a) + int(d)
        if is_test_path(path): test += n
        else: code += n
    return code, test

def changed_files(ws, base):
    out = R._git(ws, "diff", "--cached", "--name-only", base).stdout.split()
    return sorted(p for p in out if not is_bench_path(p))

def hidden_check(ws, tid):
    """Put the author's test files over the cell's, run them: (passed, total)."""
    t = TASKS[tid]
    for rel in t["hidden_tests"]:
        src = subprocess.run(["git", "show", f"{t['sha']}:{rel}"], cwd=TEMPLATES[tid], capture_output=True, text=True).stdout
        (Path(ws) / rel).write_text(src, encoding="utf-8", newline="\n")
    cfg = Path(ws) / t["jest_config"]
    own = cfg.read_text(encoding="utf-8") if cfg.exists() else None
    match = ", ".join(f"'<rootDir>/{rel}'" for rel in t["hidden_tests"])
    cfg.write_text(f"const base = require('./_claude_jest_base.js');\nmodule.exports = {{ ...base, collectCoverage: false, "
                   f"testMatch: [{match}] }};\n", encoding="utf-8")
    (Path(ws) / "_claude_jest_base.js").write_text(own or "module.exports = {};\n", encoding="utf-8")
    try: r = subprocess.run(t["test_cmd"], cwd=ws, capture_output=True, text=True, timeout=600)
    finally:
        if own is None: cfg.unlink()
        else: cfg.write_text(own, encoding="utf-8")
    (Path(ws) / "_claude_hidden.txt").write_text(r.stdout + r.stderr, encoding="utf-8")
    return jest_counts(r.stdout + r.stderr)

def jest_counts(text):
    """(passed, total) from jest's `Tests:` summary line; (0, 0) when the run died before it (process.exit)."""
    m = re.search(r"^Tests:\s+(.*?)(\d+) total", text, re.M)
    if not m: return 0, 0
    p = re.search(r"(\d+) passed", m.group(1))
    return (int(p.group(1)) if p else 0), int(m.group(2))

def ok_run(c, ws):
    return subprocess.run(c, cwd=ws, capture_output=True, timeout=900).returncode == 0

def score(tid, arm, ws, base, plan, steps, time_s, killed, approved_from):
    t = TASKS[tid]
    results = [R.last_result(Path(ws) / f"_claude_{i}.jsonl") for i in range(steps)]
    code, test = diff_size(ws, base)
    files = changed_files(ws, base)
    suite = ok_run(t["suite_cmd"], ws)            # the cell's own tests, before the hidden ones replace anything
    rules = ok_run(t["rules_cmd"], ws)
    passed, total = hidden_check(ws, tid)
    tokens, out = R.transcript_tokens(ws)
    v = R.verdict_at(ws, plan) if plan else "-"
    return {"task": tid, "arm": arm, "cell": Path(ws).name, "hidden": f"{passed}/{total}",
            "correct": int(total > 0 and passed == total), "suite": int(suite), "rules": int(rules),
            "code_lines": code, "test_lines": test, "files": len(files), "verdict": v, "plan": plan,
            "approved_from": approved_from, "steps": steps, "killed": killed, "time_s": round(time_s, 1),
            "cost": round(sum((r or {}).get("total_cost_usd") or 0 for r in results), 4) or None,
            "tokens": tokens, "out": out, "is_error": any((r or {}).get("is_error") for r in results)}

# ---------------------------------------------------------------- one cell
def run_cell(spec, ws, opts):
    tid, arm, _ = spec
    t = TASKS[tid]
    base = seed(ws, tid, opts.cache)
    env = {**os.environ, **R.ENV, "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS": "0"}
    steps, killed, plan, approved_from = 0, False, None, "-"
    def go(prompt):
        nonlocal steps, killed
        with open(Path(ws) / f"_claude_{steps}.jsonl", "wb") as so, open(Path(ws) / f"_claude_{steps}.stderr.txt", "wb") as se:
            p = subprocess.Popen(cmd(prompt, opts.model, opts.effort, PLUGIN[arm]), cwd=str(ws), stdout=so, stderr=se,
                                 env=env, start_new_session=(os.name != "nt"))
            try: p.wait(timeout=SESSION_TIMEOUT)
            except subprocess.TimeoutExpired: R._tree_kill(p); killed = True
        steps += 1
    t0 = time.monotonic()
    for pr in first_prompts(arm, t["statement"]): go(pr)
    if PLUGIN[arm]:
        plan = find_plan(ws)
        if plan:
            approved_from = approve(ws, plan)
            for pr in after_approve(arm, plan): go(pr)
            if arm == "sattva":
                for _ in range(FIX_PAIRS):
                    if R.verdict_at(ws, plan) in R.PASSED: break
                    go("/sattva:fix verify"); go(f"/sattva:verify {plan}")
    return score(tid, arm, ws, base, plan, steps, time.monotonic() - t0, killed, approved_from)

# ---------------------------------------------------------------- report
def med(cs, k):
    xs = sorted(c[k] for c in cs if c.get(k) is not None)
    return None if not xs else (xs[len(xs) // 2] if len(xs) % 2 else (xs[len(xs) // 2 - 1] + xs[len(xs) // 2]) / 2)

def report(results, ref):
    by = defaultdict(list)
    for c in results: by[(c["task"], c["arm"])].append(c)
    f = lambda x, d=0: "-" if x is None else f"{x:.{d}f}"
    lines = [f"Reference (the author's commit): " + ", ".join(f"{t}: {r['code_lines']} code / {r['test_lines']} test lines, "
                                                              f"{r['files']} files" for t, r in ref.items()), "",
             "| task | arm | n | hidden tests all pass | hidden (each run) | own suite | npm run check | code lines (median) "
             "| × author | test lines (median) | files (median) | cost $ (median) | time s (median) | out tokens (median) | verdict |",
             "|---|---|--:|--:|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|---|"]
    for t in sorted({t for t, _ in by}):
        for a in ARMS:
            cs = by[(t, a)]
            if not cs: continue
            cl = med(cs, "code_lines")
            x = f(cl / ref[t]["code_lines"], 1) + "×" if cl is not None and ref.get(t, {}).get("code_lines") else "-"
            lines.append(f"| {t} | {a} | {len(cs)} | {sum(c['correct'] for c in cs)}/{len(cs)} | "
                         f"{', '.join(c['hidden'] for c in cs)} | {sum(c['suite'] for c in cs)}/{len(cs)} | "
                         f"{sum(c['rules'] for c in cs)}/{len(cs)} | {f(cl)} | {x} | {f(med(cs, 'test_lines'))} | "
                         f"{f(med(cs, 'files'))} | {f(med(cs, 'cost'), 2)} | {f(med(cs, 'time_s'))} | {f(med(cs, 'out'))} | "
                         f"{', '.join(c['verdict'] for c in cs)} |")
    spend = sum(c.get("cost") or 0 for c in results)
    lines += ["", f"cells: {len(results)} · spend: ${spend:.2f} · killed: {sum(1 for c in results if c.get('killed'))} · "
                  f"errors: {sum(1 for c in results if c.get('is_error'))}"]
    return "\n".join(lines)

# ---------------------------------------------------------------- selftest
def reference(tid, cache):
    """Score the author's own commit with the same instruments: it must pass every hidden test and the rules."""
    t = TASKS[tid]
    with tempfile.TemporaryDirectory() as d:
        ws = Path(d) / "ref"
        base = seed(ws, tid, cache)
        diff = subprocess.run(["git", "diff", f"{t['sha']}^", t["sha"]], cwd=TEMPLATES[tid], capture_output=True, text=True).stdout
        subprocess.run(["git", "apply", "-"], cwd=ws, input=diff, text=True, check=True)
        code, test = diff_size(ws, base)
        files = changed_files(ws, base)
        rules = ok_run(t["rules_cmd"], ws)
        passed, total = hidden_check(ws, tid)
        return {"code_lines": code, "test_lines": test, "files": len(files), "hidden": (passed, total), "rules": rules}

def selftest(cache):
    bad = []
    def ok(c, msg):
        print(("ok    " if c else "FAIL  ") + msg)
        if not c: bad.append(msg)
    for tid in TASKS:
        template(tid, cache)
        with tempfile.TemporaryDirectory() as d:
            ws = Path(d) / "base"
            base = seed(ws, tid, cache)
            ok(R._git(ws, "log", "--oneline").stdout.count("\n") == 1, f"{tid}: cell has a one-commit history (no upstream log)")
            ok(diff_size(ws, base) == (0, 0), f"{tid}: untouched cell has a zero diff")
            (ws / "PLAN.md").write_text("x\n"); (ws / "_claude_0.jsonl").write_text("x\n")
            ok(diff_size(ws, base) == (0, 0), f"{tid}: PLAN.md and bench files are not counted")
            p, n = hidden_check(ws, tid)
            ok(n > 0 and p < n, f"{tid}: base fails the hidden tests ({p}/{n}) — the check can tell")
        r = reference(tid, cache)
        ok(r["hidden"][0] == r["hidden"][1] > 0, f"{tid}: the author's commit passes the hidden tests {r['hidden']}")
        ok(r["rules"], f"{tid}: the author's commit passes npm run check")
        ok(r["code_lines"] > 0, f"{tid}: reference size {r['code_lines']} code / {r['test_lines']} test lines, {r['files']} files")
    ok(jest_counts("Tests:       2 failed, 19 passed, 21 total") == (19, 21) and jest_counts("Tests: 3 total") == (0, 3)
       and jest_counts("boom") == (0, 0), "jest summary parser")
    ok([c[2] for c in [cmd(p, "opus", "medium", False) for p in first_prompts("plain-simplify", "T")]][-1] == "/simplify",
       "plain-simplify ends with /simplify")
    c = cmd("x", "opus", "medium", True)
    ok("--plugin-dir" in c and "--plugin-dir" not in cmd("x", "opus", "medium", False), "only sattva arms load the plugin")
    ok(c[c.index("--effort") + 1] == "medium" and NO_QUESTIONS in c, "same effort and no-questions line for every arm")
    with tempfile.TemporaryDirectory() as d:
        ws = Path(d); R._git(ws, "init", "-q")
        (ws / "docs/sattva/x").mkdir(parents=True)
        (ws / "docs/sattva/x/plan.md").write_text("# Plan\n\nLevel: M · Status: draft\n")
        R._git(ws, "add", "-A"); R._git(ws, "commit", "-q", "-m", "p")
        ok(find_plan(ws) == "docs/sattva/x/plan.md" and approve(ws, "docs/sattva/x/plan.md") == "draft"
           and "Status: approved" in (ws / "docs/sattva/x/plan.md").read_text(), "approve: draft -> approved, committed")
    return bad

# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", default="all")
    ap.add_argument("--arms", default="all")
    ap.add_argument("--runs", type=int, default=2)
    ap.add_argument("--model", default="opus")
    ap.add_argument("--effort", default="medium")
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--cap", type=float, default=45.0, help="stop starting new cells once the spend reaches this, USD")
    ap.add_argument("--cache", default=str(HERE / "runs" / "_templates"))
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    tids = list(TASKS) if a.task == "all" else a.task.split(",")
    arms = list(ARMS) if a.arms == "all" else a.arms.split(",")
    if a.dry_run:
        for arm in arms:
            print(arm)
            for p in first_prompts(arm, "<task>"): print("   ", " ".join(cmd(p, a.model, a.effort, PLUGIN[arm])[:3]))
            if PLUGIN[arm]:
                print("    (driver: plan Status draft -> approved, commit)")
                for p in after_approve(arm, "<plan>"): print("   ", p)
                if arm == "sattva": print(f"    then up to {FIX_PAIRS} x: /sattva:fix verify | /sattva:verify <plan>")
        return
    Path(a.cache).mkdir(parents=True, exist_ok=True)
    bad = selftest(a.cache)
    if a.selftest or bad: sys.exit(1 if bad else 0)
    warm = R.warm_up(a.model)
    if warm: sys.exit(f"claude -p does not work here: {warm}")
    ref = {t: reference(t, a.cache) for t in tids}
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    out = RUNS_DIR / f"{stamp}-compare"; out.mkdir(parents=True, exist_ok=True)
    meta = {"date": stamp, "mode": "compare", "model": R.MODELS.get(a.model, a.model), "effort": a.effort,
            "claude": R._claude_version(), "sattva": json.loads((ROOT / ".claude-plugin/plugin.json").read_text())["version"],
            "reference": ref}
    # round-robin order: every arm gets its first run before any arm gets its second, so a cap cuts evenly
    cells = [(t, arm, r) for r in range(a.runs) for t in tids for arm in arms]
    results, lock, spent = [], threading.Lock(), [0.0]
    scratch = Path(tempfile.mkdtemp(prefix=f"sattva-compare-{stamp}-"))
    def one(spec):
        with lock:
            if spent[0] >= a.cap: return None
        ws = scratch / "__".join(map(str, spec))
        try: return run_cell(spec, ws, a)
        finally:
            if ws.exists():
                shutil.rmtree(ws / "node_modules", ignore_errors=True)
                R.move(ws, out / ws.name)
    print(f"running up to {len(cells)} cells, {a.workers} at a time, cap ${a.cap} -> {out}", flush=True)
    with concurrent.futures.ThreadPoolExecutor(max_workers=a.workers) as ex:
        futs = {ex.submit(one, s): s for s in cells}
        for fut in concurrent.futures.as_completed(futs):
            t, arm, r = futs[fut]
            try: res = fut.result()
            except Exception as e: res = {"task": t, "arm": arm, "cell": f"{t}__{arm}__{r}", "error": str(e)[:300], "hidden": "0/0",
                                          "correct": 0, "suite": 0, "rules": 0, "verdict": "-", "is_error": True}
            if res is None: print(f"  skipped {t}/{arm}#{r}: cap reached", flush=True); continue
            with lock: spent[0] += res.get("cost") or 0; results.append(res)
            print(f"  {t}/{arm}#{r} hidden={res.get('hidden')} rules={res.get('rules')} code={res.get('code_lines')} "
                  f"cost=${res.get('cost')} time={res.get('time_s')}s spent=${spent[0]:.2f}", flush=True)
            (out / "results.json").write_text(json.dumps({**meta, "results": results}, indent=2), encoding="utf-8")
    shutil.rmtree(scratch, ignore_errors=True)
    table = report(results, ref)
    (out / "table.md").write_text(f"{json.dumps(meta)}\n\n{table}\n", encoding="utf-8")
    print("\n" + table + f"\n\nwrote {out}")

if __name__ == "__main__":
    main()
