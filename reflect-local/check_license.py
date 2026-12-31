#!/usr/bin/env python3
"""Consumer gate enforcing Static-Contract l2.1 license & ORT compliance (MPL-2.0)."""
from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile

REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
STATIC_DIR = os.path.join(REPO, "reflect-local", "static-contract")
L2_CHECKER = os.path.join(STATIC_DIR, "check-license-l2.py")
ORT_CHECKER = os.path.join(STATIC_DIR, "check-ort.py")
LIC_MANIFEST = os.path.join(REPO, "licenses.json")
DIST_DIR = os.path.join(REPO, "dist")


def _run_py(script: str, *args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, script, *args],
        cwd=REPO,
        capture_output=True,
        text=True,
        encoding="utf-8",
    )


def _pkg_sync_errors(repo: str = REPO) -> list[str]:
    errs: list[str] = []
    with open(os.path.join(repo, "package.json"), encoding="utf-8") as fh:
        root_pkg = json.load(fh)
    with open(os.path.join(repo, "licenses.json"), encoding="utf-8") as fh:
        lic = json.load(fh)

    if lic.get("schema") != "l2.1":
        errs.append(f"schema={lic.get('schema')!r} != 'l2.1'")
    if lic.get("version") != root_pkg.get("version"):
        errs.append(f"version={lic.get('version')!r} != package.json {root_pkg.get('version')!r}")
    if lic.get("license") != root_pkg.get("license"):
        errs.append(f"license={lic.get('license')!r} != package.json {root_pkg.get('license')!r}")

    comps = lic.get("components") or {}
    tools_dir = os.path.join(repo, "tools")
    if os.path.isdir(tools_dir):
        for slug in sorted(os.listdir(tools_dir)):
            if slug.startswith(".") or slug.startswith("_"):
                continue
            tdir = os.path.join(tools_dir, slug)
            if not os.path.isdir(tdir):
                continue
            tjson_path = os.path.join(tdir, "tool.json")
            pjson_path = os.path.join(tdir, "package.json")
            if not os.path.isfile(tjson_path):
                continue
            comp_key = slug.replace("-", "_")
            comp = comps.get(comp_key)
            if not comp:
                errs.append(f"licenses.json missing component {comp_key!r} for tool {slug!r}")
                continue
            with open(tjson_path, encoding="utf-8") as fh:
                tjson = json.load(fh)
            if comp.get("license") != tjson.get("license"):
                errs.append(f"{slug}: tool.json license={tjson.get('license')!r} != {comp.get('license')!r}")
            if os.path.isfile(pjson_path):
                with open(pjson_path, encoding="utf-8") as fh:
                    pjson = json.load(fh)
                if comp.get("version") != pjson.get("version"):
                    errs.append(f"{slug}: package.json version={pjson.get('version')!r} != {comp.get('version')!r}")
                if comp.get("license") != pjson.get("license"):
                    errs.append(f"{slug}: package.json license={pjson.get('license')!r} != {comp.get('license')!r}")
    return errs


def run() -> int:
    checks = [
        ("l2_selftest", L2_CHECKER, ("--selftest",)),
        ("ort_selftest", ORT_CHECKER, ("--selftest",)),
        ("l2_manifest", L2_CHECKER, (LIC_MANIFEST,)),
    ]
    if os.path.isfile(os.path.join(DIST_DIR, "licenses.json")):
        checks.append(("l2_dist", L2_CHECKER, ("--base", DIST_DIR)))

    for label, script, args in checks:
        res = _run_py(script, *args)
        if res.returncode != 0:
            sys.stdout.write(res.stdout)
            sys.stderr.write(res.stderr)
            print(f"FAIL ({label} rc={res.returncode})")
            return 1

    errs = _pkg_sync_errors()
    if errs:
        for err in errs:
            print(f"FAIL (pkg_sync): {err}")
        return 1

    print("OK (l2.1 licenses.json + ORT policy + tool/package license sync)")
    return 0


def _selftest() -> int:
    with open(LIC_MANIFEST, encoding="utf-8") as fh:
        base_doc = json.load(fh)

    legacy = dict(base_doc, schema="l2")
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8") as tmp:
        json.dump(legacy, tmp)
        tmp.flush()
        if _run_py(L2_CHECKER, tmp.name).returncode == 0:
            print("FAIL: legacy schema l2 should be rejected")
            return 1

    no_src = dict(base_doc)
    no_src.pop("source", None)
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8") as tmp:
        json.dump(no_src, tmp)
        tmp.flush()
        if _run_py(L2_CHECKER, tmp.name).returncode == 0:
            print("FAIL: missing copyleft source should be rejected")
            return 1

    if run() != 0:
        return 1
    print("OK (check_license selftest)")
    return 0


if __name__ == "__main__":
    if "--selftest" in sys.argv[1:]:
        raise SystemExit(_selftest())
    raise SystemExit(run())
