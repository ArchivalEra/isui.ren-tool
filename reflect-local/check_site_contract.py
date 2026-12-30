#!/usr/bin/env python3
"""Built-site structural contract gate for isui.ren/tool/.

Enforces pure structural alignment (mirroring S26-1's check_page_identity.py & site-root.test.mjs):
  - Zero hardcoded label blacklists: URL segments MUST equal the breadcrumb trail
    and the sidebar node label trail.
  - Page-less groups / intermediate nodes are fully supported (rendered as <span>
    without href/data-path, never href="#" or data-path="#").
  - `data-root`, `data-site-path`, canonical URL, brand icon, footer nesting,
    local asset resolution, and zero cross-site navigation.
"""
from __future__ import annotations

import json
import os
import posixpath
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser
from urllib.parse import urlsplit

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(REPO, "zreflect"))

import i18n  # noqa: E402

SITE_URL = "https://isui.ren/tool/"
CROSS_SITE_RE = re.compile(r"isui\.ren/(?:heart|repo|mijo)/", re.I)


def site_path_of(slug: str, entry: str = "index.html") -> str:
    """Return canonical site-relative path (`<slug>/` or `<slug>/<entry>`)."""
    clean_slug = slug.strip("/")
    clean_entry = (entry or "index.html").lstrip("/")
    if not clean_slug:
        return ""
    return f"{clean_slug}/" if clean_entry == "index.html" else f"{clean_slug}/{clean_entry}"


def root_rel_of(site_path: str) -> str:
    """Return relative prefix back to hub root from `site_path`."""
    clean = site_path.lstrip("/")
    slashes = clean.count("/")
    return "../" * slashes if slashes > 0 else "./"


def url_segments(site_path: str) -> list[str]:
    """Extract human-visible URL segments from a canonical site path.

    Examples:
        ""                 -> []
        "qbank-search/"    -> ["qbank-search"]
        "grp/leaf/"        -> ["grp", "leaf"]
        "grp/leaf.html"    -> ["grp", "leaf"]
        "grp/index.html"   -> ["grp"]
    """
    clean = site_path.strip("/")
    if not clean:
        return []
    parts = [p for p in clean.split("/") if p]
    if parts and parts[-1] == "index.html":
        parts.pop()
    elif parts and parts[-1].endswith(".html"):
        parts[-1] = parts[-1][:-5]
    return parts


def _classes(attrs: dict[str, str | None]) -> set[str]:
    return set((attrs.get("class") or "").split())


def _is_hidden_style(style: str | None) -> bool:
    compact = (style or "").replace(" ", "").lower()
    return "display:none" in compact


def _flatten_nav(nodes: list[dict], trail: tuple[str, ...] = ()) -> list[dict]:
    """Flatten nested nav tree into pre-order entries with ancestor label trails."""
    out: list[dict] = []
    for node in nodes:
        label = str(node.get("label") or "")
        next_trail = (*trail, label)
        children = node.get("children")
        has_kids = isinstance(children, list) and len(children) > 0
        out.append({
            "id": node.get("id"),
            "label": label,
            "href": node.get("href"),
            "trail": list(next_trail),
            "is_group": has_kids,
        })
        if has_kids:
            out.extend(_flatten_nav(children, next_trail))
    return out


def _ancestors_of(nodes: list[dict], target: str) -> set[str]:
    """Return IDs of group nodes that contain `target`."""
    found: set[str] = set()
    for node in nodes:
        children = node.get("children")
        if not isinstance(children, list) or not children:
            continue
        sub_hits = _ancestors_of(children, target)
        direct_hit = any(c.get("href") == target for c in children)
        if direct_hit or sub_hits:
            found.add(str(node.get("id")))
            found.update(sub_hits)
    return found


def _validate_data_path(dp: str | None, ctx: str) -> str | None:
    if not dp:
        return f"{ctx}: empty data-path"
    if dp.startswith(("/", "../")) or dp == "#":
        return f"{ctx}: invalid data-path={dp!r}"
    if "index.html" in dp:
        return f"{ctx}: data-path must not contain index.html ({dp!r})"
    return None


class _PageParser(HTMLParser):
    """Minimal stdlib HTML extractor for site chrome and asset references."""

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.html_root: str | None = None
        self.body_site_path: str | None = None
        self.canonicals: list[str] = []
        self.toolbar_hidden: list[bool] = []
        self.nav_groups = 0
        self.sidebar_items: list[dict[str, object]] = []
        self.breadcrumbs_aria: str | None = None
        self.has_legacy_body_crumb = False
        self.has_hash_data_path = False
        self.crumbs: list[dict[str, object]] = []
        self.brand_icons: list[str] = []
        self.reduced_sources: list[str] = []
        self.double_site_footer = False
        self.refs: list[str] = []

        self._nav_depth = 0
        self._crumbs_depth = 0
        self._footer_depth = 0
        self._cur_li: dict[str, object] | None = None
        self._capture_label = False
        self._cur_crumb: dict[str, object] | None = None

    def handle_starttag(self, tag: str, attrs_list: list[tuple[str, str | None]]) -> None:
        attrs = dict(attrs_list)
        cls = _classes(attrs)
        if attrs.get("data-path") == "#":
            self.has_hash_data_path = True
        self._collect_ref(tag, attrs, cls)
        self._track_root_tags(tag, attrs, cls)
        self._track_sidebar(tag, attrs, cls)
        self._track_crumbs(tag, attrs, cls)
        if tag == "footer" and "site-footer" in cls:
            self._footer_depth += 1
        elif tag == "div" and "site-footer" in cls and self._footer_depth > 0:
            self.double_site_footer = True

    def _collect_ref(self, tag: str, attrs: dict[str, str | None], cls: set[str]) -> None:
        if tag == "img" and "site-title-icon" in cls:
            self.brand_icons.append(attrs.get("src") or "")
        if tag == "source" and "prefers-reduced-motion" in (attrs.get("media") or ""):
            self.reduced_sources.append(attrs.get("srcset") or "")
        if tag == "nav" and "m3-breadcrumb" in cls:
            self.has_legacy_body_crumb = True
        for key in ("href", "src"):
            val = attrs.get(key)
            if val:
                self.refs.append(val)

    def _track_root_tags(self, tag: str, attrs: dict[str, str | None], cls: set[str]) -> None:
        if tag == "html" and self.html_root is None:
            self.html_root = attrs.get("data-root")
        elif tag == "body" and self.body_site_path is None:
            self.body_site_path = attrs.get("data-site-path")
        elif tag == "link" and (attrs.get("rel") or "").lower() == "canonical":
            self.canonicals.append(attrs.get("href") or "")
        elif tag == "div" and "drawer-header-toolbar" in cls:
            self.toolbar_hidden.append(_is_hidden_style(attrs.get("style")))

    def _track_sidebar(self, tag: str, attrs: dict[str, str | None], cls: set[str]) -> None:
        if tag == "div" and "drawer-nav-scroll-area" in cls:
            self._nav_depth = 1
            return
        if self._nav_depth <= 0:
            return
        if tag == "div":
            self._nav_depth += 1
        elif tag == "li":
            self._open_li(attrs, cls)
        elif tag == "a" and self._cur_li is not None and not self._cur_li["label"]:
            self._cur_li["href"] = attrs.get("href")
            self._cur_li["data_path"] = attrs.get("data-path")
            self._capture_label = True
        elif tag == "span" and "drawer-section-title-text" in cls and self._cur_li is not None:
            self._capture_label = True

    def _open_li(self, attrs: dict[str, str | None], cls: set[str]) -> None:
        is_group = "drawer-nav-group" in cls
        if is_group:
            self.nav_groups += 1
        self._cur_li = {
            "id": attrs.get("data-node-id"),
            "active": "active" in cls,
            "expanded": "expanded" in cls,
            "is_group": is_group,
            "href": None,
            "data_path": None,
            "label": "",
        }
        self._capture_label = False
        self.sidebar_items.append(self._cur_li)

    def _track_crumbs(self, tag: str, attrs: dict[str, str | None], cls: set[str]) -> None:
        if tag == "nav" and "top-bar-breadcrumbs" in cls:
            self._crumbs_depth = 1
            self.breadcrumbs_aria = attrs.get("aria-label")
            return
        if self._crumbs_depth <= 0:
            return
        if tag == "nav":
            self._crumbs_depth += 1
        elif tag in ("a", "span") and "m3-breadcrumb-sep" not in cls:
            self._cur_crumb = {
                "tag": tag,
                "href": attrs.get("href"),
                "data_path": attrs.get("data-path"),
                "current": attrs.get("aria-current") == "page",
                "is_current_cls": "current-crumb" in cls,
                "label": "",
            }
            self.crumbs.append(self._cur_crumb)

    def handle_data(self, data: str) -> None:
        if self._capture_label and self._cur_li is not None:
            self._cur_li["label"] = f"{self._cur_li['label']}{data}"
        if self._cur_crumb is not None:
            self._cur_crumb["label"] = f"{self._cur_crumb['label']}{data}"

    def _end_nav(self, tag: str) -> None:
        if tag == "div":
            self._nav_depth -= 1
        elif tag in ("a", "span") and self._capture_label:
            self._capture_label = False
        elif tag == "li":
            self._capture_label = False
            self._cur_li = None

    def _end_crumbs(self, tag: str) -> None:
        if tag == "nav":
            self._crumbs_depth -= 1
        elif tag in ("a", "span"):
            self._cur_crumb = None

    def handle_endtag(self, tag: str) -> None:
        if self._nav_depth > 0:
            self._end_nav(tag)
        if self._crumbs_depth > 0:
            self._end_crumbs(tag)
        if tag == "footer" and self._footer_depth > 0:
            self._footer_depth -= 1


def parse_page(html: str) -> _PageParser:
    """Parse HTML text into a `_PageParser`."""
    parser = _PageParser()
    parser.feed(html)
    parser.close()
    for item in parser.sidebar_items:
        item["label"] = str(item["label"]).strip()
    for crumb in parser.crumbs:
        crumb["label"] = str(crumb["label"]).strip()
    return parser


def _check_nav_entry(entry: dict, seen_ids: set[str]) -> list[str]:
    problems: list[str] = []
    nid = entry["id"]
    if not nid or not isinstance(nid, str):
        problems.append(f"nav node missing string id: {entry}")
    elif nid in seen_ids:
        problems.append(f"duplicate nav node id: {nid}")
    else:
        seen_ids.add(nid)
    href = entry["href"]
    if href is None:
        return problems
    if not isinstance(href, str):
        return [*problems, f"nav node {nid}: invalid href {href!r}"]
    dp_err = _validate_data_path(href, f"nav node {nid}")
    if dp_err:
        problems.append(dp_err)
    elif url_segments(href) != entry["trail"]:
        problems.append(
            f"nav node {nid}: label trail {entry['trail']} != URL segments {url_segments(href)} ({href!r})",
        )
    return problems


def _check_nav_model(manifest: dict, nav: dict) -> list[str]:
    if nav.get("v") != 1 or not isinstance(nav.get("nodes"), list):
        return ["assets/nav-structure.json must have v=1 and nodes list"]
    flat = _flatten_nav(nav["nodes"])
    problems: list[str] = []
    seen_ids: set[str] = set()
    for entry in flat:
        problems.extend(_check_nav_entry(entry, seen_ids))
    nav_hrefs = {e["href"] for e in flat if isinstance(e["href"], str)}
    for tool in manifest.get("tools", []):
        sp = site_path_of(tool["slug"], tool.get("entry", "index.html"))
        if sp not in nav_hrefs:
            problems.append(f"manifest tool {tool['slug']!r} ({sp!r}) missing from nav-structure.json")
    return problems


def _check_sidebar_item(item: dict, exp: dict, label: str, site_path: str, expanded_ids: set[str]) -> list[str]:
    problems: list[str] = []
    if item["id"] != exp["id"] or item["label"] != exp["label"] or bool(item["is_group"]) != exp["is_group"]:
        problems.append(f"{label}: sidebar item {item} != {exp}")
    if exp["href"] is None:
        if item["href"] is not None or item["data_path"] is not None:
            problems.append(f"{label}: page-less sidebar node {exp['id']} must not render link/data-path")
    else:
        if item["data_path"] != exp["href"]:
            problems.append(f"{label}: sidebar data-path {item['data_path']!r} != {exp['href']!r}")
        err = _validate_data_path(str(item["data_path"] or ""), f"{label} sidebar {exp['id']}")
        if err:
            problems.append(err)
    if bool(item["active"]) != (exp["href"] is not None and site_path == exp["href"]):
        problems.append(f"{label}: sidebar active mismatch for {exp['id']}")
    if exp["is_group"] and site_path != "" and bool(item["expanded"]) != (exp["id"] in expanded_ids):
        problems.append(f"{label}: sidebar expanded mismatch for {exp['id']}")
    return problems


def _check_sidebar(page: _PageParser, label: str, site_path: str, nodes: list[dict]) -> list[str]:
    flat = _flatten_nav(nodes)
    expanded_ids = _ancestors_of(nodes, site_path)
    if len(page.sidebar_items) != len(flat):
        return [f"{label}: sidebar count {len(page.sidebar_items)} != expected {len(flat)}"]
    problems: list[str] = []
    for item, exp in zip(page.sidebar_items, flat, strict=True):
        problems.extend(_check_sidebar_item(item, exp, label, site_path, expanded_ids))
    if page.nav_groups == 0 and page.toolbar_hidden and not all(page.toolbar_hidden):
        problems.append(f"{label}: visible .drawer-header-toolbar with zero groups")
    return problems


def _check_one_crumb(crumb: dict, label: str) -> list[str]:
    problems: list[str] = []
    if crumb["href"] == "#":
        problems.append(f"{label}: dead '#' breadcrumb link for {crumb['label']!r}")
    if crumb["tag"] == "a":
        dp_err = _validate_data_path(str(crumb["data_path"] or ""), f"{label} crumb {crumb['label']!r}")
        if dp_err:
            problems.append(dp_err)
    elif crumb["data_path"] is not None or crumb["href"] is not None:
        problems.append(f"{label}: non-link crumb {crumb['label']!r} must not carry href/data-path")
    return problems


def _check_crumbs(page: _PageParser, label: str, site_path: str, expected_labels: list[str]) -> list[str]:
    problems: list[str] = []
    if page.has_legacy_body_crumb:
        problems.append(f"{label}: duplicate legacy <nav class='m3-breadcrumb'> in body")
    if page.has_hash_data_path:
        problems.append(f"{label}: invalid data-path='#' attribute present")
    if page.breadcrumbs_aria != "当前路径":
        problems.append(f"{label}: breadcrumbs aria-label={page.breadcrumbs_aria!r} != '当前路径'")
    got = [str(c["label"]) for c in page.crumbs]
    if got != expected_labels:
        problems.append(f"{label}: breadcrumbs {got} != URL segments {expected_labels} for {site_path!r}")
    for crumb in page.crumbs:
        problems.extend(_check_one_crumb(crumb, label))
    if expected_labels and page.crumbs:
        leaf = page.crumbs[-1]
        if not (leaf["current"] and leaf["is_current_cls"]):
            problems.append(f"{label}: leaf breadcrumb missing aria-current='page'/current-crumb")
    return problems


def _check_local_refs(page: _PageParser, label: str, page_rel: str, dist_dir: str) -> list[str]:
    problems: list[str] = []
    base_dir = posixpath.dirname(page_rel)
    for raw in page.refs:
        parsed = urlsplit(raw)
        if parsed.scheme or raw.startswith("#"):
            continue
        clean = parsed.path
        if not clean:
            continue
        joined = posixpath.normpath(posixpath.join(base_dir, clean))
        if joined.startswith(".."):
            problems.append(f"{label}: local ref escapes dist -> {raw}")
            continue
        full = os.path.join(dist_dir, joined)
        if clean.endswith("/"):
            full = os.path.join(full, "index.html")
        if not os.path.exists(full):
            problems.append(f"{label}: broken local ref -> {raw}")
    return problems


def _check_brand_and_chrome(
    page: _PageParser,
    html: str,
    label: str,
    root_rel: str,
    site_path: str,
    check_canonical: bool,
) -> list[str]:
    problems: list[str] = []
    if page.html_root != root_rel:
        problems.append(f"{label}: data-root={page.html_root!r} != {root_rel!r}")
    if page.body_site_path != site_path:
        problems.append(f"{label}: data-site-path={page.body_site_path!r} != {site_path!r}")
    if check_canonical and page.canonicals != [f"{SITE_URL}{site_path}"]:
        problems.append(f"{label}: canonical={page.canonicals} != {[f'{SITE_URL}{site_path}']}")
    if page.double_site_footer:
        problems.append(f"{label}: double-nested .site-footer detected")
    if CROSS_SITE_RE.search(html):
        problems.append(f"{label}: cross-site navigation link detected")
    exp_icon = f"{root_rel}assets/favicon/brand.webp"
    exp_static = f"{root_rel}assets/favicon/brand-static.webp"
    if page.brand_icons != [exp_icon]:
        problems.append(f"{label}: brand icon={page.brand_icons} != {[exp_icon]}")
    if exp_static not in page.reduced_sources:
        problems.append(f"{label}: missing reduced-motion source {exp_static}")
    return problems


def check_page(
    html: str,
    *,
    label: str,
    site_path: str,
    root_rel: str,
    expected_nodes: list[dict],
    expected_crumbs: list[str] | None = None,
    check_canonical: bool = True,
    dist_dir: str | None = None,
    page_rel: str = "index.html",
) -> list[str]:
    """Validate one rendered HTML page against the structural alignment contract."""
    page = parse_page(html)
    exp_crumbs = url_segments(site_path) if expected_crumbs is None else expected_crumbs
    problems: list[str] = []
    problems.extend(_check_brand_and_chrome(page, html, label, root_rel, site_path, check_canonical))
    problems.extend(_check_sidebar(page, label, site_path, expected_nodes))
    problems.extend(_check_crumbs(page, label, site_path, exp_crumbs))
    if dist_dir is not None:
        problems.extend(_check_local_refs(page, label, page_rel, dist_dir))
    return problems


def _read_json(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


def _read_text(path: str) -> str:
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def check_dist(dist_dir: str) -> list[str]:
    """Validate an entire built `dist/` directory."""
    manifest_path = os.path.join(dist_dir, "manifest.json")
    nav_path = os.path.join(dist_dir, "assets", "nav-structure.json")
    sync_path = os.path.join(dist_dir, "assets", "drawer-sync.js")
    for req in (manifest_path, nav_path, sync_path):
        if not os.path.isfile(req):
            return [f"missing required build artifact: {os.path.relpath(req, dist_dir)}"]

    manifest = _read_json(manifest_path)
    nav_raw = _read_text(nav_path)
    nav = json.loads(nav_raw)
    problems = _check_nav_model(manifest, nav)
    if CROSS_SITE_RE.search(nav_raw):
        problems.append("assets/nav-structure.json: cross-site link detected")
    if "function collectActive(" not in _read_text(sync_path):
        problems.append("assets/drawer-sync.js: missing collectActive()")

    nodes = nav.get("nodes", []) if isinstance(nav.get("nodes"), list) else []
    problems.extend(
        check_page(
            _read_text(os.path.join(dist_dir, "index.html")),
            label="index.html",
            site_path="",
            root_rel="./",
            expected_nodes=nodes,
            dist_dir=dist_dir,
            page_rel="index.html",
        ),
    )
    for tool in manifest.get("tools", []):
        slug = tool["slug"]
        entry = tool.get("entry", "index.html")
        sp = site_path_of(slug, entry)
        page_rel = f"{slug}/{entry}"
        problems.extend(
            check_page(
                _read_text(os.path.join(dist_dir, page_rel)),
                label=page_rel,
                site_path=sp,
                root_rel=root_rel_of(sp),
                expected_nodes=nodes,
                dist_dir=dist_dir,
                page_rel=page_rel,
            ),
        )
    problems.extend(
        check_page(
            _read_text(os.path.join(dist_dir, "404.html")),
            label="404.html",
            site_path="404.html",
            root_rel=SITE_URL,
            expected_nodes=[],
            expected_crumbs=["404"],
            check_canonical=False,
        ),
    )
    return problems


def run(argv: list[str]) -> int:
    """Validate `--dist <dir>` if provided, else build fresh into a temp dir and validate."""
    if len(argv) >= 2 and argv[0] == "--dist":
        problems = check_dist(os.path.abspath(argv[1]))
    else:
        with tempfile.TemporaryDirectory(prefix="isui-contract-") as tmp:
            out_dir = os.path.join(tmp, "dist")
            proc = subprocess.run(
                ["node", "scripts/build.mjs", "--allow-partial", "--out-dir", out_dir],
                cwd=REPO,
                capture_output=True,
                text=True,
                timeout=60,
                check=False,
            )
            if proc.returncode != 0:
                print(f"FAIL: build failed: {proc.stderr or proc.stdout}", file=sys.stderr)
                return 1
            problems = check_dist(out_dir)
    if problems:
        for item in problems:
            print(f"FAIL: {item}", file=sys.stderr)
        return 1
    print("OK (URL <-> nav-structure <-> sidebar <-> breadcrumbs structurally aligned)")
    return 0


def _sample_html(
    *,
    root_rel: str = "../",
    site_path: str = "demo/",
    canonical: str | None = None,
    toolbar_style: str = "display:none",
    sidebar: str = (
        '<li class="drawer-nav-item active" data-node-id="tool:demo">'
        '<a href="../demo/" data-path="demo/" class="drawer-nav-link"><span>demo</span></a></li>'
    ),
    crumbs: str = '<span class="current-crumb" aria-current="page">demo</span>',
    footer: str = '<footer class="site-footer"><p>ok</p></footer>',
    icon: str | None = None,
) -> str:
    icon_src = icon if icon is not None else f"{root_rel}assets/favicon/brand.webp"
    canon = canonical if canonical is not None else f"{SITE_URL}{site_path}"
    icon_html = (
        f'<picture><source srcset="{root_rel}assets/favicon/brand-static.webp" '
        'media="(prefers-reduced-motion: reduce)">'
        f'<img class="site-title-icon" src="{icon_src}" alt=""></picture>'
        if icon_src
        else ""
    )
    return (
        f'<!doctype html><html data-root="{root_rel}"><head>'
        f'<link rel="canonical" href="{canon}"></head>'
        f'<body data-site-path="{site_path}">'
        f'<a href="{root_rel}" class="sidebar-brand">{icon_html}</a>'
        f'<div class="drawer-header-toolbar" style="{toolbar_style}"></div>'
        f'<div class="drawer-nav-scroll-area"><ul class="drawer-nav-list">{sidebar}</ul></div>'
        f'<nav class="top-bar-breadcrumbs" aria-label="当前路径">{crumbs}</nav>'
        f"{footer}</body></html>"
    )


def _cases():
    flat = [{"id": "tool:demo", "label": "demo", "href": "demo/"}]
    nested = [
        {
            "id": "grp:pkg",
            "label": "pkg",
            "href": None,
            "children": [{"id": "tool:leaf", "label": "leaf", "href": "pkg/leaf/"}],
        },
    ]
    nested_sidebar = (
        '<li class="drawer-nav-group expanded" data-node-id="grp:pkg">'
        '<div class="nav-group-header"><span class="drawer-section-title-text">pkg</span></div>'
        '<div class="nav-nested-wrapper"><div class="nav-nested"><ul class="drawer-nav-list">'
        '<li class="drawer-nav-item active" data-node-id="tool:leaf">'
        '<a href="../../pkg/leaf/" data-path="pkg/leaf/"><span>leaf</span></a></li>'
        "</ul></div></div></li>"
    )
    return [
        (
            "valid_flat_tool_page_passes",
            lambda: check_page(_sample_html(), label="demo/", site_path="demo/", root_rel="../", expected_nodes=flat) == [],
        ),
        (
            "valid_hub_empty_crumbs_passes",
            lambda: check_page(
                _sample_html(
                    root_rel="./",
                    site_path="",
                    sidebar='<li class="drawer-nav-item" data-node-id="tool:demo"><a href="./demo/" data-path="demo/"><span>demo</span></a></li>',
                    crumbs="",
                ),
                label="index.html",
                site_path="",
                root_rel="./",
                expected_nodes=flat,
            ) == [],
        ),
        (
            "valid_nested_pageless_group_passes",
            lambda: check_page(
                _sample_html(
                    root_rel="../../",
                    site_path="pkg/leaf/",
                    toolbar_style="",
                    sidebar=nested_sidebar,
                    crumbs='<span>pkg</span><span class="m3-breadcrumb-sep">/</span><span class="current-crumb" aria-current="page">leaf</span>',
                ),
                label="pkg/leaf/",
                site_path="pkg/leaf/",
                root_rel="../../",
                expected_nodes=nested,
            ) == [],
        ),
        (
            "nav_label_not_matching_url_fails",
            lambda: bool(
                _check_nav_model(
                    {"tools": [{"slug": "demo", "entry": "index.html"}]},
                    {"v": 1, "nodes": [{"id": "tool:demo", "label": "other", "href": "demo/"}]},
                ),
            ),
        ),
        (
            "hub_extra_crumb_fails",
            lambda: bool(
                check_page(
                    _sample_html(
                        root_rel="./",
                        site_path="",
                        sidebar='<li class="drawer-nav-item" data-node-id="tool:demo"><a href="./demo/" data-path="demo/"><span>demo</span></a></li>',
                        crumbs='<span class="current-crumb" aria-current="page">anything</span>',
                    ),
                    label="index.html",
                    site_path="",
                    root_rel="./",
                    expected_nodes=flat,
                ),
            ),
        ),
        (
            "pageless_crumb_hash_data_path_fails",
            lambda: bool(
                check_page(
                    _sample_html(
                        root_rel="../../",
                        site_path="pkg/leaf/",
                        toolbar_style="",
                        sidebar=nested_sidebar,
                        crumbs='<a href="#" data-path="#">pkg</a><span class="current-crumb" aria-current="page">leaf</span>',
                    ),
                    label="pkg/leaf/",
                    site_path="pkg/leaf/",
                    root_rel="../../",
                    expected_nodes=nested,
                ),
            ),
        ),
        (
            "crumb_anchor_without_data_path_fails",
            lambda: bool(
                check_page(
                    _sample_html(
                        root_rel="../../",
                        site_path="pkg/leaf/",
                        toolbar_style="",
                        sidebar=nested_sidebar,
                        crumbs='<a href="../">pkg</a><span class="current-crumb" aria-current="page">leaf</span>',
                    ),
                    label="pkg/leaf/",
                    site_path="pkg/leaf/",
                    root_rel="../../",
                    expected_nodes=nested,
                ),
            ),
        ),
        (
            "sidebar_active_mismatch_fails",
            lambda: bool(
                check_page(
                    _sample_html(
                        sidebar='<li class="drawer-nav-item" data-node-id="tool:demo"><a href="../demo/" data-path="demo/"><span>demo</span></a></li>',
                    ),
                    label="demo/",
                    site_path="demo/",
                    root_rel="../",
                    expected_nodes=flat,
                ),
            ),
        ),
        (
            "cross_site_link_fails",
            lambda: bool(
                check_page(
                    _sample_html(footer='<footer class="site-footer"><a href="https://isui.ren/heart/">x</a></footer>'),
                    label="demo/",
                    site_path="demo/",
                    root_rel="../",
                    expected_nodes=flat,
                ),
            ),
        ),
        (
            "double_site_footer_fails",
            lambda: bool(
                check_page(
                    _sample_html(footer='<footer class="site-footer"><div class="site-footer"></div></footer>'),
                    label="demo/",
                    site_path="demo/",
                    root_rel="../",
                    expected_nodes=flat,
                ),
            ),
        ),
        (
            "visible_toolbar_without_groups_fails",
            lambda: bool(
                check_page(
                    _sample_html(toolbar_style=""),
                    label="demo/",
                    site_path="demo/",
                    root_rel="../",
                    expected_nodes=flat,
                ),
            ),
        ),
        (
            "missing_brand_icon_fails",
            lambda: bool(
                check_page(
                    _sample_html(icon=""),
                    label="demo/",
                    site_path="demo/",
                    root_rel="../",
                    expected_nodes=flat,
                ),
            ),
        ),
    ]


if __name__ == "__main__":
    raise SystemExit(
        i18n.main_selftest_or(sys.argv[1:], "Built-site URL/sidebar/breadcrumb contract gate", _cases, run),
    )
