#!/usr/bin/env python3
"""Sattva vs plain Claude Code on tasks where Sattva is meant to win (README_WINS.md).

Three situations the first compare run did not exercise:
  discount-codes        business rules only the user knows; a simulated user answers whatever the agent asks
  csv-export            fourteen requirements written as prose — easy to drop one, a check should catch it
  commander-helpgroups  a long real change (556 lines upstream); the implement session is cut after N turns and a
                        fresh session has to pick it up

Two arms, each scored twice — at a checkpoint after implement and at the end:
  plain-check  plan → implement → [checkpoint: "plain"] → "check everything is really done and fix what is missing"
  sattva       /sattva:plan → implement → [checkpoint: "sattva-noverify"] → /sattva:verify → up to 2 x (fix → verify)

  python wins.py --selftest                     the instruments: base fails, the reference passes, no API
  python wins.py --dry-run                      each arm's sessions
  python wins.py --task all --runs 3 --cap 140  the matrix
"""
import argparse, concurrent.futures, datetime, json, os, re, shutil, subprocess, sys, tempfile, time, threading
from collections import defaultdict
from pathlib import Path

import run as R
import compare as C
from wins_tasks import TASKS

HERE, ROOT, RUNS_DIR = R.HERE, R.ROOT, R.RUNS_DIR
SESSION_TIMEOUT = 2400
SESSION_BUDGET = "12"
FIX_PAIRS = 2
MAX_ROUNDS = 6                  # simulated-user answers per session
ARMS = ("plain-check", "sattva")
VARIANTS = {"plain-check": ("plain", "plain-check"), "sattva": ("sattva-noverify", "sattva")}
DIALOG = ("A user follows this session, but can answer only in plain text: the AskUserQuestion tool is not available. "
          "When you need a decision from the user, write your questions as text (numbered, with your recommendation) "
          "and end your turn; the answer comes as the next message. Never invent the user's answers.")
DEFAULT_PERSONA = "the developer who wrote the task; you have no requirements beyond the task text"
DEFAULT_DECISIONS = "No rules beyond the task text: accept the agent's recommendation when it is sensible."
PLAIN_PLAN = ("Write an implementation plan for the task below into PLAN.md in the repository root. Do not change any "
              "other file.\n\nTask:\n{statement}")
PLAIN_IMPL = "Implement the plan in PLAN.md."
PLAIN_RESUME = ("Continue implementing the plan in PLAN.md. The previous session was cut off; part of the work may "
                "already be done — find out what is there before you go on.")
PLAIN_CHECK = ("Check that everything the plan in PLAN.md and the original task ask for is really done: go through every "
               "requirement against the code, run the tests and the project's checks, and fix whatever is missing.")
for t in TASKS.values():
    t.setdefault("persona", DEFAULT_PERSONA)
    t.setdefault("decisions", DEFAULT_DECISIONS)

# ---------------------------------------------------------------- claude sessions
def cmd(prompt, model, effort, plugin, resume=None, max_turns=None):
    c = [shutil.which("claude") or "claude", "-p", prompt, "--model", R.MODELS.get(model, model), "--effort", effort,
         "--permission-mode", "bypassPermissions", "--output-format", "stream-json", "--verbose",
         "--setting-sources", "project,local", "--strict-mcp-config", "--max-budget-usd", SESSION_BUDGET,
         "--disallowedTools", "AskUserQuestion", "--append-system-prompt", DIALOG]
    if plugin: c += ["--plugin-dir", str(ROOT)]
    if resume: c += ["--resume", resume]
    if max_turns: c += ["--max-turns", str(max_turns)]
    return c

def events(path):
    out = []
    for line in Path(path).read_text(encoding="utf-8", errors="ignore").splitlines():
        try: ev = json.loads(line)
        except ValueError: continue
        if isinstance(ev, dict): out.append(ev)
    return out

def last_text(evs):
    """The main thread's last assistant text of this process run (subagents carry a parent_tool_use_id)."""
    texts = []
    for ev in evs:
        if ev.get("type") == "assistant" and not ev.get("parent_tool_use_id"):
            texts += [c.get("text", "") for c in (ev.get("message") or {}).get("content") or [] if c.get("type") == "text"]
    texts = [x for x in texts if x.strip()]
    return texts[-1] if texts else ""

QUESTION = re.compile(r"\?\s*(\*\*)?\s*$|\bapprove\b|\bconfirm\b|подтверд", re.I | re.M)

def asks(text):
    """A question in prose: a line ending with `?`, or a request to approve/confirm. Code (```, `-?`) does not count."""
    prose = re.sub(r"```.*?```", "", text[-4000:], flags=re.S)
    prose = re.sub(r"`[^`\n]*`", "", prose)
    return bool(QUESTION.search(prose))

def simulate(task, history, last):
    prompt = (f"You play the user: {task['persona']}.\nYour decisions (the agent does not know them):\n{task['decisions']}\n\n"
              "Rules: answer only what was asked, briefly, like a real person. Take decisions from your list. If asked a "
              "fact about the code that the agent could find itself, say \"I don't know, look in the code\". If asked "
              "something your list does not cover, accept the agent's recommendation when it is sensible. If asked to "
              "confirm a plan or summary: if it matches your decisions say \"Confirmed, go ahead\", otherwise name the "
              "mismatch. If the message asks you nothing, say \"Go ahead.\"\n\n"
              f"Earlier exchange (short):\n{history[-3000:]}\n\nThe agent's last message:\n\"\"\"{last[-6000:]}\"\"\"\n\n"
              "Your reply (only the reply text):")
    r = subprocess.run([shutil.which("claude") or "claude", "-p", prompt, "--model", R.MODELS["sonnet"], "--output-format",
                        "json", "--tools", "", "--strict-mcp-config", "--disable-slash-commands", "--setting-sources", ""],
                       capture_output=True, text=True, cwd=tempfile.gettempdir(), timeout=600,
                       env={**os.environ, **R.ENV})
    try: j = json.loads(r.stdout)
    except ValueError: return "Go ahead.", 0.0
    return (j.get("result") or "Go ahead.").strip(), j.get("total_cost_usd") or 0.0

class Cell:
    def __init__(self, tid, arm, ws, opts):
        self.tid, self.arm, self.ws, self.opts, self.task = tid, arm, Path(ws), opts, TASKS[tid]
        self.n, self.cost, self.sim_cost, self.rounds, self.killed, self.cut = 0, 0.0, 0.0, 0, False, None
        self.env = {**os.environ, **R.ENV, "CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS": "0"}
        self.t0 = time.monotonic()

    def _proc(self, prompt, resume=None, max_turns=None):
        f = self.ws / f"_claude_{self.n}.jsonl"
        with open(f, "wb") as so, open(self.ws / f"_claude_{self.n}.stderr.txt", "wb") as se:
            p = subprocess.Popen(cmd(prompt, self.opts.model, self.opts.effort, self.arm == "sattva", resume, max_turns),
                                 cwd=str(self.ws), stdout=so, stderr=se, env=self.env, start_new_session=(os.name != "nt"))
            try: p.wait(timeout=SESSION_TIMEOUT)
            except subprocess.TimeoutExpired: R._tree_kill(p); self.killed = True
        self.n += 1
        evs = events(f)
        res = next((e for e in reversed(evs) if e.get("type") == "result"), {})
        self.cost += res.get("total_cost_usd") or 0
        return evs, res

    def session(self, prompt, max_turns=None, dialog=True):
        """One new session; while the agent asks and rounds are left, the simulated user answers on --resume."""
        evs, res = self._proc(prompt, max_turns=max_turns)
        if max_turns and res.get("subtype") == "error_max_turns": self.cut = f"cut after {max_turns} turns"
        sid, history = res.get("session_id"), ""
        for _ in range(MAX_ROUNDS if dialog and not (max_turns and self.cut) else 0):
            last = last_text(evs)
            if not sid or not asks(last): break
            history += f"\nAGENT: {last[-1500:]}"
            ans, c = simulate(self.task, history, last)
            self.sim_cost += c; self.rounds += 1
            history += f"\nUSER: {ans}"
            with open(self.ws / "_claude_dialog.md", "a", encoding="utf-8") as d:
                d.write(f"\n## session {self.n - 1} — agent\n{last}\n\n## user (simulated)\n{ans}\n")
            evs, res = self._proc(ans, resume=sid)
            sid = res.get("session_id") or sid

# ---------------------------------------------------------------- workspace and scoring
def ensure_oss(tid, cache):
    C.TASKS[tid] = TASKS[tid]           # compare.py's template/seed/hidden_check/reference read C.TASKS
    return C.template(tid, cache)

def write(root, files):
    for rel, text in files.items():
        p = Path(root) / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8", newline="\n")

def seed(ws, tid, cache):
    t = TASKS[tid]
    if t["kind"] == "oss":
        ensure_oss(tid, cache)
        return C.seed(ws, tid, cache)
    Path(ws).mkdir(parents=True, exist_ok=True)
    write(ws, t["seed"])
    R._git(ws, "init", "-q", "-b", "main")
    (Path(ws) / ".git/info/exclude").write_text("_claude*\n__pycache__/\n", encoding="utf-8")
    R._git(ws, "add", "-A"); R._git(ws, "commit", "-q", "--no-verify", "-m", "base")
    return R._git(ws, "rev-parse", "HEAD").stdout.strip()

# the hidden module runs in a child process that prints one JSON line of failed test names: log output of the code under
# test (a warning on a rejected code) must not be read as a test result
UNIT_RUNNER = ("import io, json, sys, unittest\n"
               "s = unittest.defaultTestLoader.loadTestsFromName(sys.argv[1])\n"
               "def ids(x):\n"
               "    return [i for t in x for i in ids(t)] if isinstance(x, unittest.TestSuite) else [x.id().rsplit('.', 1)[-1]]\n"
               "ran = ids(s)\n"
               "r = unittest.TextTestRunner(stream=io.StringIO(), verbosity=0).run(s)\n"
               "bad = sorted(t.id().rsplit('.', 1)[-1] for t, _ in r.failures + r.errors)\n"
               "print('\\n@@HIDDEN@@' + json.dumps({'ran': ran, 'bad': bad}))\n")

def seed_hidden(ws, tid):
    """{test name: passed} from the hidden module, run verbose."""
    t = TASKS[tid]
    write(ws, {t["hidden_path"]: t["hidden"]})
    mod = t["hidden_path"][:-3].replace("/", ".")
    r = subprocess.run([sys.executable, "-c", UNIT_RUNNER, mod], cwd=ws, capture_output=True, text=True, timeout=600)
    (Path(ws) / "_claude_hidden.txt").write_text(r.stdout + r.stderr, encoding="utf-8")
    names = re.findall(r"^\s*def (test_\w+)", t["hidden"], re.M)
    return parse_hidden(r.stdout, names)

def parse_hidden(stdout, names):
    """{name: passed}: a test passes only when it ran and did not fail — a module that does not import runs none."""
    m = re.findall(r"@@HIDDEN@@(\{.*\})", stdout)
    if not m: return {n: False for n in names}
    j = json.loads(m[-1])
    return {n: n in j["ran"] and n not in j["bad"] for n in names}

def ok_run(c, ws):
    try: return subprocess.run(c, cwd=ws, capture_output=True, timeout=900).returncode == 0
    except subprocess.TimeoutExpired: return False

def measure(ws, tid, base):
    """Hidden tests, own suite, project rules and size of the work as it is now. Leaves the hidden files in place."""
    t = TASKS[tid]
    code, test = C.diff_size(ws, base)
    files = len(C.changed_files(ws, base))
    if t["kind"] == "oss":
        suite, rules = ok_run(t["suite_cmd"], ws), ok_run(t["rules_cmd"], ws)
        p, n = C.hidden_check(ws, tid)
        per = {}
    else:
        suite, rules = ok_run(t["check_cmd"], ws), ok_run(t["rules_cmd"], ws)
        per = seed_hidden(ws, tid)
        p, n = sum(per.values()), len(per)
    return {"hidden": f"{p}/{n}", "hidden_p": p, "hidden_n": n, "correct": int(n > 0 and p == n), "per": per,
            "suite": int(suite), "rules": int(rules), "code_lines": code, "test_lines": test, "files": files}

def snapshot(ws, ref):
    """Commit the working tree (untracked files too) to `ref` through a temporary index; HEAD and the index stay."""
    env = {**os.environ, "GIT_INDEX_FILE": str(Path(ws) / ".git" / "bench-index")}
    g = lambda *a: subprocess.run(["git", "-c", "user.name=bench", "-c", "user.email=bench@local", *a], cwd=ws, env=env,
                                  capture_output=True, text=True).stdout.strip()
    g("add", "-A")
    tree = g("write-tree")
    sha = g("commit-tree", tree, "-p", "HEAD", "-m", ref)
    g("update-ref", ref, sha)
    (Path(ws) / ".git" / "bench-index").unlink(missing_ok=True)
    return sha

def checkpoint(cell, base):
    """Score a copy of the cell, so the run goes on untouched; refs/bench/mid keeps the tree for --rescore."""
    snapshot(cell.ws, "refs/bench/mid")
    with tempfile.TemporaryDirectory() as d:
        cp = Path(d) / "cp"
        shutil.copytree(cell.ws, cp, symlinks=True, ignore=shutil.ignore_patterns("node_modules"))
        if (cell.ws / "node_modules").exists(): (cp / "node_modules").symlink_to(cell.ws / "node_modules")
        m = measure(cp, cell.tid, base)
    return {**m, "cost": round(cell.cost, 4), "time_s": round(time.monotonic() - cell.t0, 1), "sessions": cell.n,
            "rounds": cell.rounds}

def run_cell(spec, ws, opts):
    tid, arm, _ = spec
    t = TASKS[tid]
    base = seed(ws, tid, opts.cache)
    c = Cell(tid, arm, ws, opts)
    cut = t.get("interrupt_turns")
    plan = None
    if arm == "plain-check":
        c.session(PLAIN_PLAN.format(statement=t["statement"]))
        c.session(PLAIN_IMPL, max_turns=cut)
        if cut: c.session(PLAIN_RESUME)
        mid = checkpoint(c, base)
        c.session(PLAIN_CHECK)
        verdict = "-"
    else:
        c.session(f"/sattva:plan {t['statement']}")
        plan = C.find_plan(ws)
        approved_from = C.approve(ws, plan) if plan else "no plan"
        if plan:
            c.session(f"/sattva:implement {plan}", max_turns=cut)
            if cut: c.session(f"/sattva:implement {plan}")
        mid = checkpoint(c, base)
        if plan:
            c.session(f"/sattva:verify {plan}", dialog=False)
            for _ in range(FIX_PAIRS):
                if R.verdict_at(ws, plan) in R.PASSED: break
                c.session("/sattva:fix verify"); c.session(f"/sattva:verify {plan}", dialog=False)
        verdict = R.verdict_at(ws, plan) if plan else "no plan"
    end = {**measure(ws, tid, base), "cost": round(c.cost, 4), "time_s": round(time.monotonic() - c.t0, 1),
           "sessions": c.n, "rounds": c.rounds}
    tokens, out = R.transcript_tokens(ws)
    first, second = VARIANTS[arm]
    return {"task": tid, "arm": arm, "cell": Path(ws).name, "mid": {**mid, "variant": first}, "end": {**end, "variant": second},
            "verdict": verdict, "plan": plan, "cut": c.cut, "killed": c.killed, "sim_cost": round(c.sim_cost, 4),
            "tokens": tokens, "out": out, "approved_from": locals().get("approved_from", "-")}

# ---------------------------------------------------------------- reference and selftest
def reference(tid, cache):
    t = TASKS[tid]
    if t["kind"] == "oss":
        ensure_oss(tid, cache)
        r = C.reference(tid, cache)
        return {**r, "hidden": f"{r['hidden'][0]}/{r['hidden'][1]}"}
    with tempfile.TemporaryDirectory() as d:
        ws = Path(d) / "ref"
        base = seed(ws, tid, cache)
        write(ws, t["ref"])
        m = measure(ws, tid, base)
    return {k: m[k] for k in ("code_lines", "test_lines", "files", "hidden", "rules", "suite")}

def selftest(cache):
    bad = []
    def ok(cond, msg):
        print(("ok    " if cond else "FAIL  ") + msg)
        if not cond: bad.append(msg)
    for tid, t in TASKS.items():
        with tempfile.TemporaryDirectory() as d:
            ws = Path(d) / "base"
            base = seed(ws, tid, cache)
            m = measure(ws, tid, base)
            ok(m["hidden_n"] > 0 and m["hidden_p"] < m["hidden_n"], f"{tid}: base fails hidden tests ({m['hidden']})")
            if t["kind"] == "seed":
                ok(m["suite"] and m["rules"], f"{tid}: base passes its own suite and tools/check.py")
                ok(set(m["per"]) == set(re.findall(r"^\s*def (test_\w+)", t["hidden"], re.M))
                   and all(any(n.startswith(g) for g in t["groups"]) for n in m["per"]), f"{tid}: every hidden test has a group")
        r = reference(tid, cache)
        p, n = map(int, r["hidden"].split("/"))
        ok(p == n > 0 and r["rules"], f"{tid}: reference passes hidden tests {r['hidden']} and the rules — "
                                     f"{r['code_lines']} code / {r['test_lines']} test lines, {r['files']} files")
    with tempfile.TemporaryDirectory() as d:
        ws = Path(d) / "noisy"
        base = seed(ws, "discount-codes", cache)
        write(ws, TASKS["discount-codes"]["ref"])
        p = ws / "shop/discounts.py"
        p.write_text(p.read_text().replace('    key = code.strip().upper()', '    import logging, sys\n    logging.basicConfig(stream=sys.stderr)\n'
                     '    logging.getLogger(__name__).warning("lookup %s", code)\n    key = code.strip().upper()'))
        m = measure(ws, "discount-codes", base)
        ok(m["hidden"] == "10/10", f"hidden parser ignores log output of the code under test ({m['hidden']})")
        snapshot(ws, "refs/bench/mid")
        ok(R._git(ws, "status", "--porcelain").stdout.strip() != "" and
           R._git(ws, "rev-parse", "-q", "--verify", "refs/bench/mid").returncode == 0, "snapshot keeps HEAD and the index, writes the ref")
    ok(parse_hidden("x\n@@HIDDEN@@{\"ran\": [\"test_a\", \"test_b\"], \"bad\": [\"test_b\"]}", ["test_a", "test_b"]) == {"test_a": True, "test_b": False}
       and parse_hidden("@@HIDDEN@@{\"ran\": [\"test_hidden_wins\"], \"bad\": [\"test_hidden_wins\"]}", ["test_a"]) == {"test_a": False}
       and parse_hidden("Traceback", ["test_a"]) == {"test_a": False}, "parse_hidden")
    ok(asks("Which option do you prefer?") and asks("Approve plan / Adjust") and not asks("Done. All tests pass.")
       and not asks("Repro: `new Command().helpOption('-?, --assist')` prints help.\nNext: run verify again") and asks("1. Before or after tax?\n2. One code?"),
       "question detector")
    ok(last_text([{"type": "assistant", "message": {"content": [{"type": "text", "text": "a"}]}},
                  {"type": "assistant", "parent_tool_use_id": "x", "message": {"content": [{"type": "text", "text": "sub"}]}}]) == "a",
       "last_text ignores subagents")
    c1, c2 = cmd("x", "opus", "medium", False), cmd("x", "opus", "medium", True, resume="s", max_turns=20)
    ok("--plugin-dir" not in c1 and "--plugin-dir" in c2 and "AskUserQuestion" in c1 and DIALOG in c1,
       "same dialog line and no AskUserQuestion for both arms; only sattva loads the plugin")
    ok(c2[c2.index("--max-turns") + 1] == "20" and c2[c2.index("--resume") + 1] == "s" and "--max-turns" not in c1,
       "--max-turns only on the cut session, --resume for answers")
    return bad

def rescore(d):
    """Recompute mid (from refs/bench/mid) and end (the cell as left) for the cells of a run, no API."""
    d = Path(d)
    meta = json.loads((d / "results.json").read_text(encoding="utf-8"))
    for r in meta["results"]:
        ws = d / r["cell"]
        if r.get("error") or not ws.exists() or TASKS[r["task"]]["kind"] != "seed": continue
        base = R._git(ws, "rev-list", "--max-parents=0", "HEAD").stdout.split()[0]
        r["end"].update({k: v for k, v in measure(ws, r["task"], base).items()})
        if R._git(ws, "rev-parse", "-q", "--verify", "refs/bench/mid").returncode == 0:
            with tempfile.TemporaryDirectory() as t:
                cp = Path(t) / "cp"
                subprocess.run(["git", "clone", "-q", str(ws), str(cp)], check=True)
                R._git(cp, "fetch", "-q", "origin", "refs/bench/mid:refs/bench/mid")
                R._git(cp, "checkout", "-q", "refs/bench/mid")
                r["mid"].update(measure(cp, r["task"], base))
    (d / "results.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    table = report(meta["results"], meta["reference"])
    (d / "table.md").write_text(f"{json.dumps({k: v for k, v in meta.items() if k != 'results'})}\n\n{table}\n", encoding="utf-8")
    print(table)

# ---------------------------------------------------------------- report
def med(xs):
    xs = sorted(x for x in xs if x is not None)
    return None if not xs else (xs[len(xs) // 2] if len(xs) % 2 else (xs[len(xs) // 2 - 1] + xs[len(xs) // 2]) / 2)

def report(results, ref):
    f = lambda x, d=0: "-" if x is None else f"{x:.{d}f}"
    rows = defaultdict(list)
    for r in results:
        if r.get("error"): continue
        for k in ("mid", "end"): rows[(r["task"], r[k]["variant"])].append({**r[k], "cut": r.get("cut"), "verdict": r["verdict"]})
    order = ["plain", "plain-check", "sattva-noverify", "sattva"]
    out = []
    for tid in [t for t in TASKS if any(k[0] == t for k in rows)]:
        rf = ref.get(tid, {})
        out += [f"### {tid}", "", f"Reference: hidden {rf.get('hidden')}, {rf.get('code_lines')} code / {rf.get('test_lines')} "
                f"test lines, {rf.get('files')} files.", "",
                "| variant | n | all hidden pass | hidden (each run) | rules | code lines (median) | cost $ (median) "
                "| time s (median) | user answers (median) |", "|---|--:|--:|---|--:|--:|--:|--:|--:|"]
        for v in order:
            cs = rows.get((tid, v))
            if not cs: continue
            out.append(f"| {v} | {len(cs)} | {sum(c['correct'] for c in cs)}/{len(cs)} | {', '.join(c['hidden'] for c in cs)} "
                       f"| {sum(c['rules'] for c in cs)}/{len(cs)} | {f(med(c['code_lines'] for c in cs))} "
                       f"| {f(med(c['cost'] for c in cs), 2)} | {f(med(c['time_s'] for c in cs))} | {f(med(c['rounds'] for c in cs))} |")
        groups = TASKS[tid].get("groups")
        if groups:
            out += ["", "| requirement | " + " | ".join(v for v in order if rows.get((tid, v))) + " |",
                    "|---|" + "--:|" * sum(1 for v in order if rows.get((tid, v)))]
            for g, name in groups.items():
                cells = []
                for v in order:
                    cs = rows.get((tid, v))
                    if not cs: continue
                    tests = [n for n in cs[0]["per"] if n.startswith(g)]
                    cells.append(f"{sum(all(c['per'].get(n) for n in tests) for c in cs)}/{len(cs)}")
                out.append(f"| {name} | " + " | ".join(cells) + " |")
        cuts = [r.get("cut") for r in results if r["task"] == tid and not r.get("error")]
        if TASKS[tid].get("interrupt_turns"):
            out += ["", f"Implement session cut: {sum(1 for x in cuts if x)}/{len(cuts)} cells (the rest finished within "
                        f"{TASKS[tid]['interrupt_turns']} turns)."]
        out.append("")
    spend = sum(r["end"]["cost"] for r in results if not r.get("error"))
    sim = sum(r.get("sim_cost") or 0 for r in results)
    out.append(f"cells: {len(results)} · spend (arms): ${spend:.2f} · simulated user: ${sim:.2f} · errors: "
               f"{sum(1 for r in results if r.get('error'))} · killed: {sum(1 for r in results if r.get('killed'))}")
    return "\n".join(out)

# ---------------------------------------------------------------- main
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--task", default="all")
    ap.add_argument("--arms", default="all")
    ap.add_argument("--runs", type=int, default=3)
    ap.add_argument("--model", default="opus")
    ap.add_argument("--effort", default="medium")
    ap.add_argument("--workers", type=int, default=3)
    ap.add_argument("--cap", type=float, default=140.0)
    ap.add_argument("--cache", default=str(HERE / "runs" / "_templates"))
    ap.add_argument("--selftest", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--rescore", metavar="RUN_DIR")
    a = ap.parse_args()
    if a.rescore: return rescore(a.rescore)
    tids = list(TASKS) if a.task == "all" else a.task.split(",")
    arms = list(ARMS) if a.arms == "all" else a.arms.split(",")
    if a.dry_run:
        for tid in tids:
            cut = TASKS[tid].get("interrupt_turns")
            print(f"{tid}  (user: {TASKS[tid]['persona']})")
            print(f"  plain-check: plan* | implement*{f' --max-turns {cut} | resume*' if cut else ''} | [checkpoint plain] | check*")
            print(f"  sattva:      /sattva:plan* | approve if draft | /sattva:implement*{f' --max-turns {cut} | /sattva:implement*' if cut else ''}"
                  f" | [checkpoint sattva-noverify] | /sattva:verify | up to {FIX_PAIRS} x (fix* | verify)")
        print(f"\n* = the simulated user answers questions, up to {MAX_ROUNDS} times per session")
        return
    Path(a.cache).mkdir(parents=True, exist_ok=True)
    bad = selftest(a.cache)
    if a.selftest or bad: sys.exit(1 if bad else 0)
    warm = R.warm_up(a.model)
    if warm: sys.exit(f"claude -p does not work here: {warm}")
    ref = {t: reference(t, a.cache) for t in tids}
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    out = RUNS_DIR / f"{stamp}-wins"; out.mkdir(parents=True, exist_ok=True)
    meta = {"date": stamp, "mode": "wins", "model": R.MODELS.get(a.model, a.model), "effort": a.effort,
            "claude": R._claude_version(), "sattva": json.loads((ROOT / ".claude-plugin/plugin.json").read_text())["version"],
            "sattva_commit": R._git(ROOT, "rev-parse", "--short", "HEAD").stdout.strip(), "reference": ref}
    cells = [(t, arm, r) for r in range(a.runs) for t in tids for arm in arms]
    results, lock, spent = [], threading.Lock(), [0.0]
    scratch = Path(tempfile.mkdtemp(prefix=f"sattva-wins-{stamp}-"))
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
            except Exception as e: res = {"task": t, "arm": arm, "cell": f"{t}__{arm}__{r}", "error": str(e)[:300]}
            if res is None: print(f"  skipped {t}/{arm}#{r}: cap reached", flush=True); continue
            with lock:
                spent[0] += (res.get("end") or {}).get("cost") or 0
                spent[0] += res.get("sim_cost") or 0
                results.append(res)
            m, e = res.get("mid") or {}, res.get("end") or {}
            print(f"  {t}/{arm}#{r} mid={m.get('hidden')} end={e.get('hidden')} rules={e.get('rules')} code={e.get('code_lines')} "
                  f"answers={e.get('rounds')} cut={res.get('cut')} cost=${e.get('cost')} spent=${spent[0]:.2f} "
                  f"{res.get('error') or ''}", flush=True)
            (out / "results.json").write_text(json.dumps({**meta, "results": results}, indent=2), encoding="utf-8")
    shutil.rmtree(scratch, ignore_errors=True)
    table = report(results, ref)
    (out / "table.md").write_text(f"{json.dumps(meta)}\n\n{table}\n", encoding="utf-8")
    print("\n" + table + f"\n\nwrote {out}", flush=True)

if __name__ == "__main__":
    main()
