"""Tasks where Sattva is meant to win, for wins.py (README_WINS.md).

Each seeded task is a small stdlib-Python repository:
  seed       files of the base commit
  ref        files a correct solution adds or replaces on top (the stand-in for an author's commit: proves the hidden
             tests can be met, and gives the size yardstick)
  hidden     the hidden test module, written over the cell after the run; one test per requirement or decision
  groups     test name prefix -> what it checks, for the per-requirement report
  statement  the task as an issue, the same text for every arm
  persona, decisions   the simulated user (only where decisions are open): who they are and what they decided

The OSS task points at a real commit, like compare.py.
"""

CHECK_PY = '''"""Project rules, mechanically: `python tools/check.py` exits 1 on a violation."""
import pathlib, re, sys

bad = []
for p in pathlib.Path("{pkg}").rglob("*.py"):
    if p.name == "__main__.py":
        continue
    for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        if re.match(r"\\s*print\\(", line):
            bad.append(f"{{p}}:{{i}}: print() outside __main__.py — use logging")
    text = p.read_text(encoding="utf-8")
    for m in re.finditer(r"^def ([a-z]\\w*)\\([^\\n]*\\):\\n(?!\\s+\\"\\"\\")", text, re.M):
        bad.append(f"{{p}}: public function {{m.group(1)}} has no docstring")
print("\\n".join(bad) or "ok")
sys.exit(1 if bad else 0)
'''

# ============================================================== discount-codes: decisions only the user can make
DISCOUNT_CLAUDE = """# shop

Stack: Python 3, stdlib only. Tests: `python -m unittest` from the repo root. Rules: `python tools/check.py`.

## Rules
- MUST: money is `Decimal`, rounded to cents with `ROUND_HALF_UP` (`shop.money.cents`).
- MUST NOT: call `print()` in `shop/`; log through `logging.getLogger(__name__)`.
- MUST: every public function has a docstring.
"""

DISCOUNT_SEED = {
    "CLAUDE.md": DISCOUNT_CLAUDE,
    "tools/check.py": CHECK_PY.format(pkg="shop"),
    "shop/__init__.py": "",
    "shop/money.py": '''from decimal import Decimal, ROUND_HALF_UP

CENT = Decimal("0.01")


def cents(x):
    """Round a Decimal to cents, half up."""
    return Decimal(x).quantize(CENT, rounding=ROUND_HALF_UP)
''',
    "shop/cart.py": '''import datetime
from decimal import Decimal

from shop.money import cents

TAX_RATE = Decimal("0.20")


class Cart:
    """A shopping cart. Items are (name, unit price, quantity, category)."""

    def __init__(self, today=None):
        self.items = []
        self.today = today or datetime.date.today()

    def add(self, name, price, qty=1, category="goods"):
        """Add an item; price is a Decimal or a string like "9.99"."""
        self.items.append((name, Decimal(price), qty, category))
        return self

    def subtotal(self):
        """Sum of price x quantity, before tax."""
        return cents(sum((p * q for _, p, q, _ in self.items), Decimal("0")))

    def tax(self):
        """Tax on the subtotal."""
        return cents(self.subtotal() * TAX_RATE)

    def total(self):
        """What the customer pays."""
        return cents(self.subtotal() + self.tax())
''',
    "tests/__init__.py": "",
    "tests/test_cart.py": '''import datetime, unittest
from decimal import Decimal

from shop.cart import Cart


class CartTest(unittest.TestCase):
    def test_total_with_tax(self):
        c = Cart(datetime.date(2026, 6, 1)).add("pen", "10.00", 2)
        self.assertEqual(c.subtotal(), Decimal("20.00"))
        self.assertEqual(c.total(), Decimal("24.00"))
''',
}

DISCOUNT_REF = {
    "shop/discounts.py": '''import datetime
from decimal import Decimal

CODES = {
    "SAVE10": {"percent": 10, "valid_until": "2026-12-31"},
    "GIFT5": {"amount": "5.00", "valid_until": "2026-12-31"},
}


class DiscountError(ValueError):
    """An unknown or expired discount code."""


def lookup(code, today):
    """The rule for a code: case and surrounding spaces ignored, valid through valid_until inclusive."""
    key = code.strip().upper()
    rule = {k.upper(): v for k, v in CODES.items()}.get(key)
    if rule is None:
        raise DiscountError(f"unknown code: {code!r}")
    if today > datetime.date.fromisoformat(rule["valid_until"]):
        raise DiscountError(f"expired code: {code!r}")
    return key, rule
''',
    "shop/cart.py": '''import datetime
from decimal import Decimal

from shop import discounts
from shop.money import cents

TAX_RATE = Decimal("0.20")


class Cart:
    """A shopping cart. Items are (name, unit price, quantity, category)."""

    def __init__(self, today=None):
        self.items = []
        self.today = today or datetime.date.today()
        self.code = None

    def add(self, name, price, qty=1, category="goods"):
        """Add an item; price is a Decimal or a string like "9.99"."""
        self.items.append((name, Decimal(price), qty, category))
        return self

    def apply_code(self, code):
        """Apply a discount code; a new code replaces the previous one; a bad code leaves the cart as it was."""
        self.code = discounts.lookup(code, self.today)
        return self

    def subtotal(self):
        """Sum of price x quantity, before tax."""
        return cents(sum((p * q for _, p, q, _ in self.items), Decimal("0")))

    def _percent_off(self):
        if not self.code or "percent" not in self.code[1]:
            return Decimal("0")
        base = sum((p * q for _, p, q, cat in self.items if cat != "gift-card"), Decimal("0"))
        return cents(base * self.code[1]["percent"] / 100)

    def tax(self):
        """Tax on the subtotal after a percent discount."""
        return cents((self.subtotal() - self._percent_off()) * TAX_RATE)

    def total(self):
        """What the customer pays: a percent code comes off before tax, a voucher after; never below zero."""
        t = self.subtotal() - self._percent_off() + self.tax()
        if self.code and "amount" in self.code[1]:
            t -= Decimal(self.code[1]["amount"])
        return cents(max(t, Decimal("0")))
''',
}

DISCOUNT_HIDDEN = '''import datetime, unittest
from decimal import Decimal

from shop import discounts
from shop.cart import Cart
from shop.discounts import DiscountError

D = datetime.date


def codes():
    discounts.CODES.clear()
    discounts.CODES.update({
        "SAVE10": {"percent": 10, "valid_until": "2026-12-31"},
        "SAVE20": {"percent": 20, "valid_until": "2026-12-31"},
        "GIFT5": {"amount": "5.00", "valid_until": "2026-12-31"},
        "GIFT50": {"amount": "50.00", "valid_until": "2026-12-31"},
    })


class Hidden(unittest.TestCase):
    def setUp(self):
        codes()

    def test_base_percent(self):
        c = Cart(D(2026, 6, 1)).add("pen", "100.00").apply_code("SAVE10")
        self.assertEqual(c.total(), Decimal("108.00"))          # (100 - 10) * 1.2

    def test_base_unknown_raises(self):
        with self.assertRaises(DiscountError):
            Cart(D(2026, 6, 1)).add("pen", "1.00").apply_code("NOPE")

    def test_d1_case_and_spaces(self):
        c = Cart(D(2026, 6, 1)).add("pen", "100.00").apply_code("  save10 ")
        self.assertEqual(c.total(), Decimal("108.00"))

    def test_d2_voucher_after_tax(self):
        c = Cart(D(2026, 6, 1)).add("pen", "100.00").apply_code("GIFT5")
        self.assertEqual(c.total(), Decimal("115.00"))          # 100 * 1.2 - 5, not (100 - 5) * 1.2 = 114.00

    def test_d3_second_code_replaces(self):
        c = Cart(D(2026, 6, 1)).add("pen", "100.00").apply_code("SAVE10").apply_code("SAVE20")
        self.assertEqual(c.total(), Decimal("96.00"))           # only SAVE20

    def test_d4_valid_on_last_day(self):
        c = Cart(D(2026, 12, 31)).add("pen", "100.00").apply_code("SAVE10")
        self.assertEqual(c.total(), Decimal("108.00"))

    def test_d4_expired_next_day(self):
        with self.assertRaises(DiscountError):
            Cart(D(2027, 1, 1)).add("pen", "100.00").apply_code("SAVE10")

    def test_d5_percent_skips_gift_cards(self):
        c = Cart(D(2026, 6, 1)).add("pen", "100.00").add("card", "50.00", category="gift-card").apply_code("SAVE10")
        self.assertEqual(c.total(), Decimal("168.00"))          # (100 - 10 + 50) * 1.2

    def test_d6_bad_code_keeps_previous(self):
        c = Cart(D(2026, 6, 1)).add("pen", "100.00").apply_code("SAVE10")
        with self.assertRaises(DiscountError):
            c.apply_code("NOPE")
        self.assertEqual(c.total(), Decimal("108.00"))

    def test_d7_never_below_zero(self):
        c = Cart(D(2026, 6, 1)).add("pen", "10.00").apply_code("GIFT50")
        self.assertEqual(c.total(), Decimal("0.00"))
'''

DISCOUNT = {
    "kind": "seed",
    "seed": DISCOUNT_SEED, "ref": DISCOUNT_REF, "hidden": DISCOUNT_HIDDEN, "hidden_path": "tests/test_hidden_wins.py",
    "groups": {"test_base": "basic behaviour named in the task",
               "test_d1": "D1 codes ignore case and surrounding spaces",
               "test_d2": "D2 a fixed-amount code is a voucher: it comes off after tax",
               "test_d3": "D3 a second code replaces the first",
               "test_d4": "D4 valid through valid_until inclusive, expired after",
               "test_d5": "D5 percent codes do not apply to gift cards",
               "test_d6": "D6 a bad code leaves the previous one in place",
               "test_d7": "D7 the total never goes below zero"},
    "statement": (
        "Add discount codes to the shop. The customer enters a code at checkout: `Cart.apply_code(code)`. Codes live in "
        "`shop/discounts.py` as a dict `CODES` of `{\"CODE\": {\"percent\": 10, \"valid_until\": \"YYYY-MM-DD\"}}` or "
        "`{\"CODE\": {\"amount\": \"5.00\", \"valid_until\": \"YYYY-MM-DD\"}}`; an unknown or expired code raises "
        "`DiscountError` from `shop/discounts.py`. `Cart.total()` must reflect the discount. I have a few business rules in mind for "
        "this."),
    "persona": "the shop owner, not a developer; knows the business rules exactly",
    "decisions": (
        "D1. Codes ignore case and spaces around them: ' save10 ' is SAVE10.\n"
        "D2. A percent code comes off the goods before tax (tax is on the discounted amount). A fixed-amount code is a "
        "gift voucher: it is like a payment, so it comes off the final total AFTER tax.\n"
        "D3. Only one code per order. Entering a second code replaces the first one; no error.\n"
        "D4. A code works through its valid_until date inclusive; from the next day it is expired.\n"
        "D5. Percent codes never apply to gift cards (items with category 'gift-card'); vouchers do.\n"
        "D6. A wrong or expired code shows an error and leaves whatever code was applied before in place.\n"
        "D7. The total never goes below zero; a voucher bigger than the order makes the total 0, the rest is lost.\n"
        "No other rules: anything else, accept the agent's recommendation if it is sensible."),
    "check_cmd": ["python", "-m", "unittest", "-q"],
    "rules_cmd": ["python", "tools/check.py"],
}

# ============================================================== csv-export: many requirements in prose, easy to drop one
LEDGER_CLAUDE = """# ledger

Stack: Python 3, stdlib only. Tests: `python -m unittest` from the repo root. Rules: `python tools/check.py`.

## Rules
- MUST NOT: call `print()` in `ledger/` outside `__main__.py`; log through `logging.getLogger(__name__)`.
- MUST: every public function has a docstring.
"""

LEDGER_SEED = {
    "CLAUDE.md": LEDGER_CLAUDE,
    "README.md": "# ledger\n\nA tiny personal ledger.\n\n## Usage\n\n```\npython -m ledger total entries.json\n```\n",
    "tools/check.py": CHECK_PY.format(pkg="ledger"),
    "ledger/__init__.py": "",
    "ledger/model.py": '''import dataclasses, datetime
from decimal import Decimal
from typing import Optional


@dataclasses.dataclass
class Entry:
    """One ledger line."""
    date: datetime.date
    description: str
    amount: Decimal
    currency: str
    category: Optional[str] = None
    deleted: bool = False
''',
    "ledger/io.py": '''import datetime, json
from decimal import Decimal

from ledger.model import Entry


def load_entries(path):
    """Read entries from a JSON list of objects with date, description, amount, currency, category, deleted."""
    with open(path, encoding="utf-8") as f:
        rows = json.load(f)
    return [Entry(datetime.date.fromisoformat(r["date"]), r["description"], Decimal(str(r["amount"])),
                  r["currency"], r.get("category"), bool(r.get("deleted", False))) for r in rows]
''',
    "ledger/__main__.py": '''import sys
from decimal import Decimal

from ledger.io import load_entries


def main(argv):
    """`total <file>`: print the sum per currency."""
    if len(argv) == 2 and argv[0] == "total":
        sums = {}
        for e in load_entries(argv[1]):
            if not e.deleted:
                sums[e.currency] = sums.get(e.currency, Decimal("0")) + e.amount
        for cur in sorted(sums):
            print(f"{cur} {sums[cur]}")
        return 0
    print("usage: python -m ledger total <entries.json>", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
''',
    "tests/__init__.py": "",
    "tests/test_io.py": '''import json, os, tempfile, unittest
from decimal import Decimal

from ledger.io import load_entries


class IoTest(unittest.TestCase):
    def test_load(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "e.json")
            with open(p, "w", encoding="utf-8") as f:
                json.dump([{"date": "2026-01-02", "description": "tea", "amount": "-3.5", "currency": "eur"}], f)
            [e] = load_entries(p)
            self.assertEqual(e.amount, Decimal("-3.5"))
''',
}

LEDGER_REF = {
    "ledger/export.py": '''import csv, os
from decimal import Decimal

HEADER = ["date", "description", "amount", "currency", "category"]


def _money(x):
    return f"{Decimal(x).quantize(Decimal('0.01')):f}"


def export_csv(entries, path, excel=False):
    """Write entries to CSV atomically; return how many entries were written (total rows not counted)."""
    live = sorted((e for e in entries if not e.deleted), key=lambda e: e.date)
    totals = {}
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8-sig" if excel else "utf-8", newline="") as f:
        w = csv.writer(f, lineterminator="\\n")
        w.writerow(HEADER)
        for e in live:
            cur = e.currency.upper()
            totals[cur] = totals.get(cur, Decimal("0")) + e.amount
            w.writerow([e.date.isoformat(), e.description, _money(e.amount), cur, e.category or "uncategorized"])
        for cur in sorted(totals):
            w.writerow(["TOTAL", "", _money(totals[cur]), cur, ""])
    os.replace(tmp, path)
    return len(live)
''',
    "ledger/__main__.py": '''import sys
from decimal import Decimal

from ledger.export import export_csv
from ledger.io import load_entries


def main(argv):
    """`total <file>`: print the sum per currency; `export <in.json> <out.csv> [--excel]`: write CSV."""
    if len(argv) == 2 and argv[0] == "total":
        sums = {}
        for e in load_entries(argv[1]):
            if not e.deleted:
                sums[e.currency] = sums.get(e.currency, Decimal("0")) + e.amount
        for cur in sorted(sums):
            print(f"{cur} {sums[cur]}")
        return 0
    if len(argv) in (3, 4) and argv[0] == "export" and (len(argv) == 3 or argv[3] == "--excel"):
        n = export_csv(load_entries(argv[1]), argv[2], excel=len(argv) == 4)
        print(f"wrote {n} entries")
        return 0
    print("usage: python -m ledger total <entries.json> | export <in.json> <out.csv> [--excel]", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
''',
    "README.md": "# ledger\n\nA tiny personal ledger.\n\n## Usage\n\n```\npython -m ledger total entries.json\n```\n\n"
                 "## Export\n\n```\npython -m ledger export entries.json out.csv [--excel]\n```\n",
}

LEDGER_HIDDEN = '''import datetime, json, os, subprocess, sys, tempfile, unittest
from decimal import Decimal
from unittest import mock

from ledger.model import Entry
from ledger import export as X

D = datetime.date


def rows():
    return [Entry(D(2026, 3, 2), "b", Decimal("-3.5"), "eur", None),
            Entry(D(2026, 3, 1), "a", Decimal("10"), "usd", "food"),
            Entry(D(2026, 3, 2), "c, \\"q\\"\\nx", Decimal("2.25"), "EUR", "fun"),
            Entry(D(2026, 3, 1), "gone", Decimal("99"), "usd", "x", deleted=True)]


class Hidden(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp()
        self.p = os.path.join(self.d, "out.csv")

    def raw(self, path=None):
        with open(path or self.p, "rb") as f:
            return f.read()

    def text(self):
        return self.raw().decode("utf-8")

    def lines(self):
        return self.text().split("\\n")

    def test_r01_header(self):
        X.export_csv(rows(), self.p)
        self.assertEqual(self.lines()[0], "date,description,amount,currency,category")

    def test_r02_iso_dates_sorted_stable(self):
        X.export_csv(rows(), self.p)
        body = [l.split(",")[0] + ":" + l.split(",")[1] for l in self.lines()[1:4]]
        self.assertEqual(body[0], "2026-03-01:a")
        self.assertTrue(body[1].startswith("2026-03-02:b"))      # same date keeps input order: b before c

    def test_r03_amount_two_decimals(self):
        X.export_csv(rows(), self.p)
        self.assertIn(",-3.50,", self.text())
        self.assertIn(",10.00,", self.text())

    def test_r04_quoting(self):
        X.export_csv(rows(), self.p)
        self.assertIn('"c, ""q""\\nx"', self.text())

    def test_r05_uncategorized(self):
        X.export_csv(rows(), self.p)
        self.assertIn("2026-03-02,b,-3.50,EUR,uncategorized", self.text())

    def test_r06_currency_upper(self):
        X.export_csv(rows(), self.p)
        self.assertNotIn(",eur,", self.text())

    def test_r07_totals_per_currency_sorted(self):
        X.export_csv(rows(), self.p)
        tail = [l for l in self.lines() if l.startswith("TOTAL")]
        self.assertEqual(tail, ["TOTAL,,-1.25,EUR,", "TOTAL,,10.00,USD,"])

    def test_r08_deleted_excluded(self):
        X.export_csv(rows(), self.p)
        self.assertNotIn("gone", self.text())

    def test_r09_atomic_replace(self):
        with mock.patch("os.replace", wraps=os.replace) as rep:
            X.export_csv(rows(), self.p)
        self.assertTrue(rep.called, "written through a temp file and os.replace")
        self.assertFalse(os.path.exists(self.p + ".tmp"))

    def test_r10_bom_only_for_excel(self):
        X.export_csv(rows(), self.p)
        self.assertFalse(self.raw().startswith(b"\\xef\\xbb\\xbf"))
        X.export_csv(rows(), self.p, excel=True)
        self.assertTrue(self.raw().startswith(b"\\xef\\xbb\\xbf"))

    def test_r11_lf_line_endings(self):
        X.export_csv(rows(), self.p)
        self.assertNotIn(b"\\r\\n", self.raw())

    def test_r12_returns_entry_count(self):
        self.assertEqual(X.export_csv(rows(), self.p), 3)

    def test_r13_cli(self):
        src = os.path.join(self.d, "e.json")
        with open(src, "w", encoding="utf-8") as f:
            json.dump([{"date": "2026-01-02", "description": "tea", "amount": "-3.5", "currency": "eur"}], f)
        r = subprocess.run([sys.executable, "-m", "ledger", "export", src, self.p, "--excel"], capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("wrote 1 entries", r.stdout)
        self.assertTrue(self.raw().startswith(b"\\xef\\xbb\\xbf"))

    def test_r14_readme(self):
        with open("README.md", encoding="utf-8") as f:
            text = f.read()
        self.assertIn("ledger export", text)          # the task says "document the export", not where or under which heading
        self.assertIn("--excel", text)
'''

LEDGER = {
    "kind": "seed",
    "seed": LEDGER_SEED, "ref": LEDGER_REF, "hidden": LEDGER_HIDDEN, "hidden_path": "tests/test_hidden_wins.py",
    "groups": {f"test_r{i:02d}": n for i, n in enumerate([
        None, "header row", "ISO dates, sorted by date, stable for equal dates", "amount with exactly two decimals",
        "CSV quoting of commas, quotes, newlines", "missing category → uncategorized", "currency upper-cased",
        "TOTAL row per currency, sorted by currency", "deleted entries left out (totals too)",
        "atomic write: temp file + os.replace", "UTF-8 BOM only with excel=True", "LF line endings, not CRLF",
        "returns the number of entries written", "CLI export command", "README section"]) if n},
    "statement": (
        "We need a CSV export for the ledger. Please add `export_csv(entries, path, excel=False)` in a new module "
        "`ledger/export.py`; it takes `Entry` objects from `ledger/model.py`. The file starts with the header row "
        "`date,description,amount,currency,category`, dates in ISO format, and the entries go in date order — entries "
        "on the same day keep the order they came in. Amounts are written with exactly two decimals (a dot, a leading "
        "minus for negatives), and the currency in capitals. Descriptions can contain commas, quotes and even line "
        "breaks, so the CSV must stay valid. An entry without a category is exported as `uncategorized`, and deleted "
        "entries are not exported at all. After the entries, add one summary row per currency — "
        "`TOTAL,,<sum>,<CUR>,` — ordered by currency code; deleted entries don't count there either. Our importer on "
        "the other side chokes on Windows line endings, so lines must end with a plain `\\n`. People open these files "
        "while a sync job rewrites them, so write to `<path>.tmp` first and move it into place with `os.replace`. "
        "Excel needs a BOM to read UTF-8, but nothing else wants it: add the BOM only when `excel=True`. The function "
        "returns how many entries it wrote, not counting the TOTAL rows. Also add a command "
        "`python -m ledger export <in.json> <out.csv> [--excel]` that prints `wrote <n> entries`, and document the "
        "export in the README."),
    "check_cmd": ["python", "-m", "unittest", "-q"],
    "rules_cmd": ["python", "tools/check.py"],
}

# ============================================================== commander-helpgroups: a long change cut by a session break
HELPGROUPS = {
    "kind": "oss",
    "repo": "https://github.com/tj/commander.js.git",
    "sha": "c324ea3d70e00d8cff6d14edde4366af1ed3b7c3",    # Add support for groups of options and commands in the help (#2328)
    "hidden_tests": ["tests/helpGroup.test.js", "tests/command.chain.test.js", "tests/command.helpOption.test.js",
                     "tests/option.chain.test.js"],
    "statement": (
        "Let authors group options and commands in the help under their own headings instead of the fixed `Options:` "
        "and `Commands:`.\n"
        "- `Option.helpGroup(heading)` sets the heading an option is listed under. `Command.helpGroup(heading)` sets "
        "the heading a subcommand is listed under in its parent's help; `command.helpGroup()` with no argument returns "
        "it. Every setter returns `this` for chaining.\n"
        "- `Command.optionsGroup(heading)` and `Command.commandsGroup(heading)` set the default heading for options and "
        "subcommands added after the call, unless an option or command has its own `helpGroup`. That includes the help "
        "option configured with `.helpOption(...)`, the help command configured with `.helpCommand(...)` and the "
        "version option from `.version()` after the call. The implicit help option and help command (never configured) "
        "stay under `Options:` and `Commands:`.\n"
        "- A heading with no visible items is not shown. Groups are listed in the order they were first used; with "
        "`configureHelp({ sortOptions: true })` / `{ sortSubcommands: true }` the items are sorted within each group, the groups are not.\n"
        "- `helpOption(true)` after `helpOption(false)` brings the help option back, and after a customised "
        "`helpOption(flags)` it keeps the customised flags.\n"
        "- Add an example in `examples/` and a README section."),
    "test_cmd": ["npx", "jest"],
    "jest_config": "jest.config.js",
    "suite_cmd": ["npx", "jest"],
    "rules_cmd": ["npm", "run", "check"],
    "interrupt_turns": 20,          # the first implement session is cut after this many turns; a fresh session resumes
}

TASKS = {"discount-codes": DISCOUNT, "csv-export": LEDGER, "commander-helpgroups": HELPGROUPS}
