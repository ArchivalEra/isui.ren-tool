#!/usr/bin/env python3
"""Markdown local link and anchor fragment gate (adapted from GONGCHENGSHUXUE20260917/reflect-local/repo_hook_lib.py)."""
from __future__ import annotations

import os
import posixpath
import re
import sys
from urllib.parse import unquote, urlsplit

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "zreflect"))

import i18n  # noqa: E402
import knobs  # noqa: E402

_SKIP_FILES = frozenset({"HISTORY.md"})
_FENCE_RE = re.compile(r"```.*?```", re.S)
_INLINE_CODE_RE = re.compile(r"`[^`\n]*`")
_LINK_RE = re.compile(r"!?\[[^\]\n]*\]\(([^\s)]+)(?:\s+[^)]*)?\)")
_HEADING_RE = re.compile(r"^#{1,6}\s+(.+)$")


def _strip_code(text: str) -> str:
    return _INLINE_CODE_RE.sub("", _FENCE_RE.sub("", text))


def anchors(text: str) -> set[str]:
    """Collect explicit `{#id}`, HTML `id="..."`, and heading slugs from markdown text."""
    body = _FENCE_RE.sub("", text)
    ids = set(re.findall(r"\{#([A-Za-z_][A-Za-z0-9_-]*)\}", body))
    ids |= set(re.findall(r'\bid="([^"]+)"', body))
    used: set[str] = set()
    for line in body.splitlines():
        match = _HEADING_RE.match(line)
        if not match:
            continue
        heading = re.sub(r"<[^>]+>", "", match.group(1)).strip()
        slug = re.sub(r"[^\w\u4e00-\u9fa5-]+", "-", heading).strip("-").lower()
        if not slug:
            continue
        if slug in used:
            n = 2
            while f"{slug}-{n}" in used:
                n += 1
            slug = f"{slug}-{n}"
        used.add(slug)
    return ids | used


def local_links(path: str, text: str) -> list[tuple[str, str]]:
    """Return `(resolved_relpath, fragment)` pairs for non-external markdown links."""
    out: list[tuple[str, str]] = []
    for raw in _LINK_RE.findall(_strip_code(text)):
        parsed = urlsplit(raw.strip("<>"))
        if parsed.scheme:
            continue
        frag = unquote(parsed.fragment)
        target_path = unquote(parsed.path)
        if not target_path:
            if frag:
                out.append((path, frag))
            continue
        resolved = posixpath.normpath(posixpath.join(posixpath.dirname(path), target_path))
        out.append((resolved, frag))
    return out


def _check_one_link(
    source: str,
    target: str,
    frag: str,
    files: dict[str, str],
    existing_check,
    anchor_cache: dict[str, set[str]],
) -> str | None:
    if target not in files and not (existing_check is not None and existing_check(target)):
        return f"{source}: broken local link -> {target}"
    if not frag or target not in files:
        return None
    if target not in anchor_cache:
        anchor_cache[target] = anchors(files[target])
    if frag not in anchor_cache[target]:
        return f"{source}: broken anchor -> {target}#{frag}"
    return None


def check_links(files: dict[str, str], existing_check=None) -> list[str]:
    """Check local relative file targets and `#anchor` fragments across markdown `files`."""
    problems: list[str] = []
    anchor_cache: dict[str, set[str]] = {}
    for path, text in sorted(files.items()):
        if not path.endswith(".md") or path in _SKIP_FILES:
            continue
        for target, frag in local_links(path, text):
            err = _check_one_link(path, target, frag, files, existing_check, anchor_cache)
            if err:
                problems.append(err)
    return problems


def _collect_markdown(repo: str = REPO) -> dict[str, str]:
    docs: dict[str, str] = {}
    candidates = set(knobs.get_list("REFLECT_DOCS")) | set(knobs.get_list("REFLECT_READMES"))
    candidates.update(("AGENTS.md", "README.md", "README.zh.md", "README.de.md"))
    for rel in sorted(candidates):
        if not rel or rel in _SKIP_FILES or not rel.endswith(".md"):
            continue
        full = os.path.join(repo, rel)
        if os.path.isfile(full):
            with open(full, encoding="utf-8") as fh:
                docs[rel] = fh.read()
    qdir = os.path.join(repo, "questions")
    if os.path.isdir(qdir):
        for name in sorted(os.listdir(qdir)):
            if name.endswith(".md"):
                rel = posixpath.join("questions", name)
                with open(os.path.join(qdir, name), encoding="utf-8") as fh:
                    docs[rel] = fh.read()
    return docs


def run(_argv: list[str]) -> int:
    """Validate relative links and `#anchor` fragments in repo markdown docs."""
    docs = _collect_markdown()
    problems = check_links(docs, existing_check=lambda rel: os.path.exists(os.path.join(REPO, rel)))
    if problems:
        for item in problems:
            print(f"FAIL: {item}", file=sys.stderr)
        return 1
    print(f"OK ({len(docs)} markdown files checked)")
    return 0


def _cases():
    return [
        ("missing_target_rejected", lambda: bool(check_links({"a.md": "[x](missing.md)\n"}))),
        ("missing_anchor_rejected", lambda: bool(check_links({"a.md": "[x](b.md#nope)\n", "b.md": "# Real\n"}))),
        ("valid_anchor_passes", lambda: check_links({"a.md": "[x](b.md#real)\n", "b.md": "# Real\n"}) == []),
        ("same_page_anchor_passes", lambda: check_links({"a.md": "# Top\n\n[back](#top)\n"}) == []),
        ("external_url_with_fragment_ignored", lambda: check_links({"a.md": "[web](https://example.com/p#sec)\n"}) == []),
        ("code_block_link_ignored", lambda: check_links({"a.md": "```\n[x](missing.md#nope)\n```\n"}) == []),
    ]


if __name__ == "__main__":
    raise SystemExit(i18n.main_selftest_or(sys.argv[1:], "Markdown link and anchor gate", _cases, run))
