#!/usr/bin/env python3
"""Live-doc path gate (adapted from GONGCHENGSHUXUE20260917/reflect-local/check_doc_paths.py)."""
from __future__ import annotations

import os
import re
import subprocess
import sys

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "zreflect"))

import i18n  # noqa: E402
import knobs  # noqa: E402

DEFAULT_DOCS = ("AGENTS.md", "README.md", "README.zh.md", "README.de.md")
ROOTS = frozenset({
    "zreflect",
    "reflect-local",
    "questions",
    "docs",
    "site",
    "scripts",
    "_shared",
    "skills",
    "assets",
    ".github",
    ".githooks",
})
EXTS = (".py", ".mjs", ".js", ".ts", ".mts", ".md", ".json", ".toml", ".sh", ".txt", ".css", ".yml", ".yaml")
PLACEHOLDER = ("<", ">", "*", "…", "{{", "[[", "${")


def looks_like_path(tok: str) -> bool:
    """Return True if `tok` looks like a concrete repo-relative file path."""
    if not tok or any(p in tok for p in PLACEHOLDER):
        return False
    if not tok.endswith(EXTS):
        return False
    first = tok.split("/", 1)[0]
    return first in ROOTS


def extract_paths(text: str) -> list[tuple[int, str]]:
    """Extract backtick-quoted repo-local path candidates as `(lineno, path)`."""
    out: list[tuple[int, str]] = []
    for lineno, line in enumerate(text.splitlines(), 1):
        for tok in re.findall(r"`([^`\n]+)`", line):
            tok = tok.strip()
            if looks_like_path(tok):
                out.append((lineno, tok))
    return out


def _git_ignored(repo: str, tok: str) -> bool:
    try:
        proc = subprocess.run(
            ["git", "-C", repo, "check-ignore", "-q", "--", tok],
            capture_output=True,
            timeout=30,
            check=False,
        )
        return proc.returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def check(docs: dict[str, str], ignored=None, repo: str | None = None) -> tuple[list[tuple[str, int, str]], list[tuple[str, int, str]]]:
    """Return `(problems, skipped)` for backtick-quoted paths in `docs`."""
    base = repo or REPO
    ask_ignored = ignored if ignored is not None else (lambda tok: _git_ignored(base, tok))
    problems: list[tuple[str, int, str]] = []
    skipped: list[tuple[str, int, str]] = []
    for rel, text in docs.items():
        for lineno, tok in extract_paths(text):
            if os.path.exists(os.path.join(base, tok)):
                continue
            if ask_ignored(tok):
                skipped.append((rel, lineno, tok))
                continue
            problems.append((rel, lineno, tok))
    return problems, skipped


def _doc_list() -> list[str]:
    seen: list[str] = []
    for name in (*knobs.get_list("REFLECT_DOCS"), *knobs.get_list("REFLECT_READMES"), *DEFAULT_DOCS):
        if name and name not in seen:
            seen.append(name)
    return seen


def _read_docs(repo: str = REPO) -> dict[str, str]:
    docs: dict[str, str] = {}
    for rel in _doc_list():
        path = os.path.join(repo, rel)
        if os.path.isfile(path):
            with open(path, encoding="utf-8") as fh:
                docs[rel] = fh.read()
    return docs


def run(_argv: list[str]) -> int:
    """Verify that concrete repo paths cited in live docs exist (or are gitignored)."""
    docs = _read_docs()
    if not docs:
        print("FAIL: zero live docs found to scan", file=sys.stderr)
        return 1
    problems, skipped = check(docs)
    if problems:
        for rel, lineno, tok in problems:
            print(f"FAIL: {rel}:{lineno}: missing path `{tok}`", file=sys.stderr)
        return 1
    note = f", {len(skipped)} gitignored skipped" if skipped else ""
    print(f"OK ({len(docs)} live docs checked{note})")
    return 0


def _cases():
    nothing = lambda _t: False  # noqa: E731
    only_docs = lambda t: t.startswith("docs/")  # noqa: E731
    return [
        ("placeholder_ignored", lambda: not looks_like_path("src/<name>.py")),
        ("wildcard_ignored", lambda: not looks_like_path("questions/*.md")),
        ("bare_filename_ignored", lambda: check({"a.md": "see `build.mjs`"}, ignored=nothing)[0] == []),
        ("missing_path_fails_with_lineno", lambda: check({"a.md": "ok\nsee `site/no_such_file.py`"}, ignored=nothing)[0] == [("a.md", 2, "site/no_such_file.py")]),
        ("gitignored_path_skipped_visibly", lambda: check({"a.md": "see `docs/local.md`"}, ignored=only_docs) == ([], [("a.md", 1, "docs/local.md")])),
        ("unignored_missing_still_fails", lambda: bool(check({"a.md": "see `docs/missing.md`"}, ignored=nothing)[0])),
    ]


if __name__ == "__main__":
    raise SystemExit(i18n.main_selftest_or(sys.argv[1:], "Live-doc path gate", _cases, run))
