#!/usr/bin/env python3
"""Strict .gitignore exact-file whitelist + whitelist-tracked gate (S26-1 pattern)."""
from __future__ import annotations

import os
import posixpath
import subprocess
import sys
from pathlib import PurePosixPath

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "zreflect"))

import i18n  # noqa: E402

_WILDCARD_CHARS = "*?[]\\"


def whitelist_rules(gitignore_text: str) -> list[str]:
    """Return non-empty, non-comment lines from `.gitignore`."""
    return [
        line.strip()
        for line in gitignore_text.splitlines()
        if line.strip() and not line.lstrip().startswith("#")
    ]


def _parse_allowed_rules(rules: list[str]) -> tuple[set[str], list[str]]:
    allowed: set[str] = set()
    problems: list[str] = []
    for rule in rules:
        path = rule[2:] if rule.startswith("!/") else ""
        if (
            not rule.startswith("!/")
            or not path
            or any(c in path for c in _WILDCARD_CHARS)
            or path.endswith("/")
            or posixpath.normpath(path) != path
            or path.startswith("/")
            or ".." in PurePosixPath(path).parts
        ):
            problems.append(f"invalid exact whitelist rule: {rule}")
            continue
        allowed.add(path)
    return allowed, problems


def validate_whitelist(
    gitignore_text: str | None,
    tracked_files: list[str],
    *,
    repo: str | None = None,
) -> list[str]:
    """Validate exact-file rules, verify tracked files are listed, and catch untracked local hits."""
    if gitignore_text is None:
        return ["missing .gitignore (strict exact-file whitelist required)"]
    rules = whitelist_rules(gitignore_text)
    if rules[:2] != ["*", "!*/"]:
        return ["first two rules in .gitignore must be '*' and '!*/'"]
    allowed, problems = _parse_allowed_rules(rules[2:])
    tracked_set = set(tracked_files)
    problems.extend(f"tracked file not in .gitignore whitelist: {rel}" for rel in sorted(tracked_set - allowed))
    if repo is not None:
        for rel in sorted(allowed - tracked_set):
            if os.path.isfile(os.path.join(repo, rel)):
                problems.append(
                    f"whitelisted file exists on disk but is not git-added (CI ENOENT risk): {rel}",
                )
    return problems


def _git_tracked(repo: str) -> list[str]:
    proc = subprocess.run(
        ["git", "-c", "core.quotepath=false", "ls-files", "--cached", "-z"],
        cwd=repo,
        capture_output=True,
        check=True,
    )
    return [entry.decode("utf-8", errors="surrogateescape") for entry in proc.stdout.split(b"\0") if entry]


def _read_gitignore(repo: str) -> str | None:
    path = os.path.join(repo, ".gitignore")
    if not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def run(_argv: list[str]) -> int:
    """Validate repository `.gitignore` whitelist against tracked and existing on-disk files."""
    problems = validate_whitelist(_read_gitignore(REPO), _git_tracked(REPO), repo=REPO)
    if problems:
        for item in problems:
            print(f"FAIL: {item}", file=sys.stderr)
        return 1
    print("OK (strict exact-file .gitignore whitelist + tracked sync)")
    return 0


def _cases():
    import tempfile

    def _untracked_local_caught() -> bool:
        with tempfile.TemporaryDirectory() as tmp:
            open(os.path.join(tmp, "b.md"), "w", encoding="utf-8").close()
            return bool(validate_whitelist("*\n!*/\n!/a.md\n!/b.md\n", ["a.md"], repo=tmp))

    return [
        ("missing_gitignore_rejected", lambda: bool(validate_whitelist(None, ["a.md"]))),
        ("missing_header_rejected", lambda: bool(validate_whitelist("!/a.md\n", ["a.md"]))),
        ("wildcard_rule_rejected", lambda: bool(validate_whitelist("*\n!*/\n!/*.md\n", []))),
        ("dir_rule_rejected", lambda: bool(validate_whitelist("*\n!*/\n!/docs/\n", []))),
        ("dotdot_rule_rejected", lambda: bool(validate_whitelist("*\n!*/\n!/a/../b.md\n", []))),
        ("unlisted_tracked_rejected", lambda: bool(validate_whitelist("*\n!*/\n!/a.md\n", ["a.md", "b.md"]))),
        ("whitelisted_untracked_local_rejected", _untracked_local_caught),
        ("valid_exact_whitelist_passes", lambda: validate_whitelist("*\n!*/\n# note\n!/a.md\n!/sub/b.py\n", ["a.md", "sub/b.py"]) == []),
    ]


if __name__ == "__main__":
    raise SystemExit(i18n.main_selftest_or(sys.argv[1:], "Whitelist .gitignore gate", _cases, run))
