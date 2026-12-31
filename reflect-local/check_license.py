#!/usr/bin/env python3
"""Consumer gate enforcing Static-Contract l2.1 license, ORT, and _shared package boundaries."""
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


def _check_one_pkg(pkg_dir: str, pkg: str, root_license: str, comps: dict) -> list[str]:
    pjson_path = os.path.join(pkg_dir, "package.json")
    if not os.path.isdir(pkg_dir) or not os.path.isfile(pjson_path):
        return []
    comp_key = pkg.replace("-", "_")
    comp = comps.get(comp_key)
    if not comp:
        return [f"licenses.json missing component {comp_key!r} for _shared/{pkg}"]
    with open(pjson_path, encoding="utf-8") as fh:
        pjson = json.load(fh)
    errs: list[str] = []
    if comp.get("version") != pjson.get("version"):
        errs.append(f"_shared/{pkg}: package.json version={pjson.get('version')!r} != {comp.get('version')!r}")
    if comp.get("license") != pjson.get("license"):
        errs.append(f"_shared/{pkg}: package.json license={pjson.get('license')!r} != {comp.get('license')!r}")
    if pjson.get("license") != root_license and not os.path.isfile(os.path.join(pkg_dir, "LICENSE")):
        errs.append(f"_shared/{pkg}: non-root license {pjson.get('license')!r} missing LICENSE file")
    return errs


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
    shared_dir = os.path.join(repo, "_shared")
    if os.path.isdir(shared_dir):
        for pkg in sorted(os.listdir(shared_dir)):
            if pkg.startswith((".", "_")):
                continue
            errs.extend(_check_one_pkg(os.path.join(shared_dir, pkg), pkg, str(root_pkg.get("license")), comps))
    return errs


def _mit_boundary_errors(repo: str = REPO) -> list[str]:
    reader_dir = os.path.join(repo, "_shared", "shirone-reader")
    pjson_path = os.path.join(reader_dir, "package.json")
    if not os.path.isfile(pjson_path):
        return []
    try:
        proc = subprocess.run(
            ["pnpm", "--dir", reader_dir, "pack", "--dry-run", "--json"],
            cwd=repo,
            capture_output=True,
            text=True,
            encoding="utf-8",
            check=False,
        )
    except OSError as exc:
        return [f"shirone-reader pack check failed to launch: {exc}"]
    if proc.returncode != 0:
        return [f"shirone-reader pack --dry-run failed: {(proc.stderr or proc.stdout).strip()}"]
    data = json.loads(proc.stdout)
    packed = {entry["path"] for entry in data.get("files", [])}
    leaked = sorted(
        p for p in packed if p not in {"LICENSE", "README.md", "package.json"} and not p.startswith(("src/", "locales/"))
    )
    errs: list[str] = []
    if leaked:
        errs.append(f"shirone-reader MIT tarball leaked non-MIT files: {leaked}")
    with open(pjson_path, encoding="utf-8") as fh:
        pkg = json.load(fh)
    targets = {val.removeprefix("./") for val in (pkg.get("exports") or {}).values() if isinstance(val, str)}
    missing_disk = sorted(t for t in targets if not os.path.isfile(os.path.join(reader_dir, t)))
    missing_pack = sorted(targets - packed)
    if missing_disk:
        errs.append(f"shirone-reader exports missing on disk: {missing_disk}")
    if missing_pack:
        errs.append(f"shirone-reader exports missing in tarball: {missing_pack}")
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
            sys.stderr.write(f"FAIL [{label}]:\n{res.stdout}{res.stderr}")
            return 1

    errs = _pkg_sync_errors(REPO) + _mit_boundary_errors(REPO)
    if errs:
        for err in errs:
            print(f"FAIL [pkg_sync]: {err}", file=sys.stderr)
        return 1

    print("OK (l2.1 licenses.json + ORT policy + _shared package license sync + MIT tarball boundary)")
    return 0


def _selftest() -> int:
    with tempfile.TemporaryDirectory() as tmp:
        os.makedirs(os.path.join(tmp, "_shared", "alpha"))
        with open(os.path.join(tmp, "package.json"), "w", encoding="utf-8") as fh:
            json.dump({"version": "0.1.0", "license": "AGPL-3.0-only"}, fh)
        with open(os.path.join(tmp, "_shared", "alpha", "package.json"), "w", encoding="utf-8") as fh:
            json.dump({"version": "1.0.0", "license": "MPL-2.0"}, fh)
        with open(os.path.join(tmp, "_shared", "alpha", "LICENSE"), "w", encoding="utf-8") as fh:
            fh.write("MPL-2.0\n")
        with open(os.path.join(tmp, "licenses.json"), "w", encoding="utf-8") as fh:
            json.dump({
                "schema": "l2.1",
                "version": "0.1.0",
                "license": "AGPL-3.0-only",
                "components": {"alpha": {"version": "1.0.0", "license": "MPL-2.0"}},
            }, fh)
        if _pkg_sync_errors(tmp):
            print("FAIL: expected clean sync", file=sys.stderr)
            return 1
        with open(os.path.join(tmp, "_shared", "alpha", "package.json"), "w", encoding="utf-8") as fh:
            json.dump({"version": "9.9.9", "license": "MIT"}, fh)
        errs = _pkg_sync_errors(tmp)
        if len(errs) < 2:
            print(f"FAIL: expected mismatch errors, got {errs}", file=sys.stderr)
            return 1
    print("OK (check_license selftest)")
    return 0


if __name__ == "__main__":
    if "--selftest" in sys.argv[1:]:
        raise SystemExit(_selftest())
    raise SystemExit(run())
