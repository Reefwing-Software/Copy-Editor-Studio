# Copyright (c) 2026 David Such
#
# This software is released under the MIT License.
# https://opensource.org/licenses/MIT

"""Command line interface.

    copyeditor-core count FILE...            visible and prose word counts
    copyeditor-core lint FILE... [--json]    house-style issues, editor style
    copyeditor-core analyse FILE [--band B]  full JSON report for one chapter
    copyeditor-core parity BOOK_ROOT         compare counts with tools/validate_repo.py
    copyeditor-core serve                    JSON-RPC 2.0 over stdio

``lint`` exits 1 when any ``error`` severity issue is found (for example an em
dash), so it can sit in a pre-commit hook beside ``make check``.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path

from . import __version__
from .analysis import Config, analyse_source
from .counts import prose_word_count, visible_word_count


def _read(path: str) -> str:
    return Path(path).read_text(encoding="utf-8")


def cmd_count(args: argparse.Namespace) -> int:
    total_visible = total_prose = 0
    for path in args.files:
        source = _read(path)
        visible, prose = visible_word_count(source), prose_word_count(source)
        total_visible += visible
        total_prose += prose
        print(f"{visible:>8,} {prose:>8,}  {path}")
    if len(args.files) > 1:
        print(f"{total_visible:>8,} {total_prose:>8,}  total")
    return 0


def cmd_lint(args: argparse.Namespace) -> int:
    errors = 0
    collected = {}
    for path in args.files:
        report = analyse_source(_read(path), Config.find(Path(path)))
        issues = [i for i in report["issues"] if args.all or i["severity"] in {"error", "warning"}]
        collected[path] = issues
        for issue in issues:
            errors += issue["severity"] == "error"
            if not args.json:
                start = issue["range"]["start"]
                print(f"{path}:{start['line']}:{start['column']}: {issue['severity']} [{issue['rule']}] "
                      f"{issue['message']}")
    if args.json:
        print(json.dumps(collected, indent=2, ensure_ascii=False))
    return 1 if errors else 0


def cmd_analyse(args: argparse.Namespace) -> int:
    report = analyse_source(_read(args.file), Config.find(Path(args.file)), args.band)
    print(json.dumps(report, indent=2, ensure_ascii=False))
    return 0


def cmd_parity(args: argparse.Namespace) -> int:
    """Run the book's own validator and compare its visible counts with ours."""
    root = Path(args.root).resolve()
    validator = root / "tools" / "validate_repo.py"
    if not validator.is_file():
        print(f"not found: {validator}", file=sys.stderr)
        return 2
    result = subprocess.run([sys.executable, str(validator), "--structure"], cwd=root,
                            capture_output=True, text=True)
    line = next((l for l in result.stdout.splitlines() if l.startswith("Visible words:")), None)
    if line is None:
        print("validator did not report visible words (did a structure check fail?)", file=sys.stderr)
        print(result.stdout + result.stderr, file=sys.stderr)
        return 2
    theirs = {int(n): int(c.replace(",", "")) for n, c in re.findall(r"Ch (\d+) ([\d,]+)", line)}
    mismatches = 0
    for number, expected in sorted(theirs.items()):
        path = root / "manuscript" / f"chapter_{number}.html"
        ours = visible_word_count(path.read_text(encoding="utf-8"))
        status = "ok" if ours == expected else "MISMATCH"
        mismatches += ours != expected
        print(f"Ch {number:>2}: validator {expected:>6,}  core {ours:>6,}  {status}")
    print(f"{len(theirs) - mismatches} of {len(theirs)} chapters match")
    return 1 if mismatches else 0


def cmd_serve(_: argparse.Namespace) -> int:
    from .rpc import serve

    return serve()


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="copyeditor-core", description=__doc__.splitlines()[0])
    parser.add_argument("--version", action="version", version=__version__)
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("count", help="word counts")
    p.add_argument("files", nargs="+")
    p.set_defaults(func=cmd_count)

    p = sub.add_parser("lint", help="house-style issues")
    p.add_argument("files", nargs="+")
    p.add_argument("--json", action="store_true")
    p.add_argument("--all", action="store_true", help="include info and hint issues")
    p.set_defaults(func=cmd_lint)

    p = sub.add_parser("analyse", help="full JSON report")
    p.add_argument("file")
    p.add_argument("--band", choices=None)
    p.set_defaults(func=cmd_analyse)

    p = sub.add_parser("parity", help="compare with the book's validator")
    p.add_argument("root")
    p.set_defaults(func=cmd_parity)

    p = sub.add_parser("serve", help="JSON-RPC over stdio")
    p.set_defaults(func=cmd_serve)

    args = parser.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
