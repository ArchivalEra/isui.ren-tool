#!/usr/bin/env node
/**
 * Serve-whitelist static site aggregator for isui.ren/tool/.
 *
 * Non-served code/packages live under _shared/<pkg>/ (never auto-published).
 * Only assets and pages explicitly whitelisted in site/pages.json enter dist/.
 *
 * Every served page enforces 5-way identity parity:
 *   URL segment == dist dir/file == sidebar label == breadcrumb label == H1 == <title> prefix
 *
 * Usage:
 *   node scripts/build.mjs [--manifest site/pages.json] [--site-dir site] [--out-dir dist]
 *                          [--only routeOrSlug[,...]] [--run-build] [--run-test]
 *                          [--strict] [--allow-partial] [--lkg-dir dir] [--check]
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  CATEGORY_LABELS,
  DRAWER_SYNC_JS,
  SITE_TITLE,
  SITE_URL,
  buildBreadcrumbs,
  buildNavModel,
  renderBreadcrumbsHtml,
  renderNavHtml,
  rootRelOf,
  sitePathOf,
  stampBrandIcon,
  stampChromeButtons,
  stampThemeBoot,
  urlSegmentsOf,
} from "./nav-structure.mjs";
import {
  STATUS_LABELS,
  escapeHtml,
  renderNotFoundPage,
  renderToolPage,
} from "./render.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_CATEGORIES = new Set(Object.keys(CATEGORY_LABELS).filter((k) => k !== "all"));
const VALID_STATUSES = new Set(Object.keys(STATUS_LABELS));
const ROOT_LICENSE = "AGPL-3.0-only";
const DEFAULT_SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".pnpm-store", "__pycache__"]);
const RESERVED_ROOT_SEGS = new Set(["assets", "index", "404", "manifest", "licenses", "license"]);

function parseArgs(argv) {
  const opts = {
    manifestPath: path.join(REPO_ROOT, "site", "pages.json"),
    siteDir: path.join(REPO_ROOT, "site"),
    outDir: path.join(REPO_ROOT, "dist"),
    repoRoot: REPO_ROOT,
    lkgDir: null,
    only: null,
    runBuild: false,
    runTest: false,
    strict: false,
    allowPartial: false,
    checkOnly: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--manifest" && argv[i + 1]) {
      opts.manifestPath = path.resolve(argv[++i]);
    } else if (arg === "--site-dir" && argv[i + 1]) {
      opts.siteDir = path.resolve(argv[++i]);
    } else if (arg === "--out-dir" && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
    } else if (arg === "--repo-root" && argv[i + 1]) {
      opts.repoRoot = path.resolve(argv[++i]);
    } else if (arg === "--lkg-dir" && argv[i + 1]) {
      opts.lkgDir = path.resolve(argv[++i]);
    } else if (arg === "--only" && argv[i + 1]) {
      opts.only = new Set(
        argv[++i]
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
    } else if (arg === "--run-build") {
      opts.runBuild = true;
    } else if (arg === "--run-test") {
      opts.runTest = true;
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--allow-partial") {
      opts.allowPartial = true;
    } else if (arg === "--check") {
      opts.checkOnly = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function isSafeRelativePath(rel, { allowDot = false } = {}) {
  if (typeof rel !== "string" || !rel || rel.startsWith("/") || rel.includes("\\")) {
    return false;
  }
  const normalized = path.posix.normalize(rel);
  if (allowDot && normalized === ".") return true;
  if (
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    path.posix.isAbsolute(normalized)
  ) {
    return false;
  }
  return true;
}

function isWithinDir(child, parent) {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function normalizeStringArray(value, field, id) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v.trim())) {
    throw new Error(`${id}: "${field}" must be an array of non-empty strings`);
  }
  return value.map((v) => v.trim());
}

function normalizeArgv(value, field, id) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== "string" || !v)) {
    throw new Error(`${id}: "${field}" must be null or a non-empty argv string array`);
  }
  return value;
}

function readPackageLicense(sourceDir, fallback) {
  const pkgPath = path.join(sourceDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      if (typeof pkg.license === "string" && pkg.license.trim()) {
        return pkg.license.trim();
      }
    } catch {
      // fall through to explicit manifest field
    }
  }
  return fallback;
}

function validateRouteSegments(route, entry) {
  const sp = sitePathOf(route, entry);
  const segs = urlSegmentsOf(sp);
  if (!sp || segs.length === 0) {
    throw new Error(`route "${route}" resolves to an empty site path`);
  }
  for (const seg of segs) {
    if (!seg || seg === "." || seg === ".." || seg.startsWith("_") || seg.startsWith(".")) {
      throw new Error(`route "${route}" contains forbidden segment "${seg}" (underscore/dot segments are non-served)`);
    }
  }
  if (RESERVED_ROOT_SEGS.has(segs[0].toLowerCase())) {
    throw new Error(`route "${route}" collides with reserved root path "${segs[0]}"`);
  }
  return { sitePath: sp, segments: segs };
}

export function validatePageEntry(raw, { repoRoot = REPO_ROOT, checkEntryExists = true } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("pages[] entry must be a JSON object");
  }
  if (typeof raw.route !== "string" || !isSafeRelativePath(raw.route)) {
    throw new Error(`invalid "route": ${String(raw.route)}`);
  }
  const entryRaw = raw.entry ?? "index.html";
  if (!isSafeRelativePath(entryRaw)) {
    throw new Error(`${raw.route}: unsafe "entry" path (${entryRaw})`);
  }
  const entry = path.posix.normalize(entryRaw);
  const { sitePath, segments } = validateRouteSegments(raw.route, entry);
  const leaf = segments[segments.length - 1];

  const label = typeof raw.label === "string" ? raw.label.trim() : "";
  if (!label) {
    throw new Error(`${sitePath}: missing non-empty "label"`);
  }
  if (label !== leaf) {
    throw new Error(
      `${sitePath}: 5-way mismatch — "label" (${label}) must equal URL leaf segment (${leaf})`,
    );
  }

  if (typeof raw.source !== "string" || !isSafeRelativePath(raw.source)) {
    throw new Error(`${sitePath}: unsafe or missing "source" (${String(raw.source)})`);
  }
  const sourceRel = path.posix.normalize(raw.source);
  const sourceDir = path.resolve(repoRoot, sourceRel);
  if (!isWithinDir(sourceDir, repoRoot)) {
    throw new Error(`${sitePath}: "source" escapes repository root (${raw.source})`);
  }
  const slug = path.posix.basename(sourceRel);

  const publishDirRaw = raw.publishDir ?? ".";
  if (!isSafeRelativePath(publishDirRaw, { allowDot: true })) {
    throw new Error(`${sitePath}: unsafe "publishDir" path (${publishDirRaw})`);
  }
  const publishDir = path.posix.normalize(publishDirRaw);
  const publishRoot = path.resolve(sourceDir, publishDir);
  if (!isWithinDir(publishRoot, sourceDir)) {
    throw new Error(`${sitePath}: "publishDir" escapes source directory (${publishDirRaw})`);
  }
  const entryFull = path.resolve(publishRoot, entry);
  if (!isWithinDir(entryFull, publishRoot)) {
    throw new Error(`${sitePath}: entry escapes publishDir (${entry})`);
  }
  if (checkEntryExists && !fs.existsSync(entryFull)) {
    throw new Error(`${sitePath}: entry file not found in ${sourceRel}/${publishDir} (${entry})`);
  }

  if (typeof raw.summary !== "string" || !raw.summary.trim()) {
    throw new Error(`${sitePath}: missing non-empty "summary"`);
  }
  const category = raw.category ?? "utility";
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(
      `${sitePath}: invalid "category" (${category}); expected one of ${[...VALID_CATEGORIES].join(", ")}`,
    );
  }
  const status = raw.status ?? "ready";
  if (!VALID_STATUSES.has(status)) {
    throw new Error(
      `${sitePath}: invalid "status" (${status}); expected one of ${[...VALID_STATUSES].join(", ")}`,
    );
  }

  const license = readPackageLicense(sourceDir, typeof raw.license === "string" ? raw.license.trim() : ROOT_LICENSE);
  if (!license) {
    throw new Error(`${sitePath}: missing license in ${sourceRel}/package.json or manifest`);
  }
  if (license !== ROOT_LICENSE && checkEntryExists && !fs.existsSync(path.join(sourceDir, "LICENSE"))) {
    throw new Error(`${sitePath}: non-root license "${license}" requires ${sourceRel}/LICENSE`);
  }

  let updated = null;
  if (raw.updated !== undefined && raw.updated !== null && raw.updated !== "") {
    if (typeof raw.updated !== "string" || !DATE_RE.test(raw.updated)) {
      throw new Error(`${sitePath}: "updated" must use YYYY-MM-DD format`);
    }
    updated = raw.updated;
  }

  if (raw.featured !== undefined && typeof raw.featured !== "boolean") {
    throw new Error(`${sitePath}: "featured" must be a boolean`);
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    throw new Error(`${sitePath}: "enabled" must be a boolean`);
  }
  if (raw.listed !== undefined && typeof raw.listed !== "boolean") {
    throw new Error(`${sitePath}: "listed" must be a boolean`);
  }

  let upstream = null;
  if (raw.upstream !== undefined && raw.upstream !== null) {
    if (typeof raw.upstream !== "object" || Array.isArray(raw.upstream)) {
      throw new Error(`${sitePath}: "upstream" must be an object`);
    }
    upstream = raw.upstream;
  }

  const destDir = entry === "index.html" ? sitePath.replace(/\/+$/, "") : path.posix.dirname(sitePath);
  return {
    route: sitePath,
    sitePath,
    destDir,
    label,
    title: label,
    slug,
    source: sourceRel,
    sourceDir,
    publishDir,
    entry,
    summary: raw.summary.trim(),
    category,
    status,
    license,
    featured: Boolean(raw.featured),
    enabled: raw.enabled !== false,
    listed: raw.listed !== false,
    updated,
    tags: normalizeStringArray(raw.tags, "tags", sitePath),
    keywords: normalizeStringArray(raw.keywords, "keywords", sitePath),
    upstream,
    build: normalizeArgv(raw.build, "build", sitePath),
    test: normalizeArgv(raw.test, "test", sitePath),
  };
}

export function validateAssetRule(raw, { repoRoot = REPO_ROOT } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("assets[] entry must be a JSON object");
  }
  if (typeof raw.from !== "string" || !isSafeRelativePath(raw.from)) {
    throw new Error(`assets[]: invalid "from" (${String(raw.from)})`);
  }
  if (typeof raw.to !== "string" || !isSafeRelativePath(raw.to)) {
    throw new Error(`assets[]: invalid "to" (${String(raw.to)})`);
  }
  const toNorm = path.posix.normalize(raw.to);
  if (toNorm.split("/").some((seg) => seg.startsWith("_") || seg.startsWith("."))) {
    throw new Error(`assets[]: destination "${toNorm}" must not contain underscore/dot segments`);
  }
  const fromDir = path.resolve(repoRoot, path.posix.normalize(raw.from));
  if (!isWithinDir(fromDir, repoRoot)) {
    throw new Error(`assets[]: "from" escapes repo root (${raw.from})`);
  }
  if (!Array.isArray(raw.files) || raw.files.length === 0) {
    throw new Error(`assets[${raw.from}]: "files" must be a non-empty array of relative file paths`);
  }
  const files = raw.files.map((f) => {
    if (!isSafeRelativePath(f)) {
      throw new Error(`assets[${raw.from}]: unsafe file path (${String(f)})`);
    }
    return path.posix.normalize(f);
  });
  return { from: path.posix.normalize(raw.from), fromDir, to: toNorm, files };
}

function sortPages(pages) {
  return pages.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    const rank = { ready: 0, beta: 1, wip: 2 };
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    const dateA = a.updated || "";
    const dateB = b.updated || "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.label.localeCompare(b.label);
  });
}

export function loadServeManifest(
  manifestPath,
  { repoRoot = REPO_ROOT, allowPartial = false, checkEntryExists = true, only = null } = {},
) {
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`serve manifest not found: ${manifestPath}`);
  }
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (!raw || typeof raw !== "object" || raw.schema !== 1) {
    throw new Error(`serve manifest must be a JSON object with schema=1: ${manifestPath}`);
  }
  if (!Array.isArray(raw.assets) || !Array.isArray(raw.pages)) {
    throw new Error(`serve manifest must declare "assets" and "pages" arrays: ${manifestPath}`);
  }

  const assets = raw.assets.map((entry) => validateAssetRule(entry, { repoRoot }));
  const seenRoutes = new Set();
  const pages = [];
  const errors = [];

  for (const entry of raw.pages) {
    const id = String(entry?.route || entry?.source || "<unknown>");
    if (only && !only.has(entry?.route) && !only.has(entry?.label) && !only.has(path.posix.basename(String(entry?.source || "")))) {
      continue;
    }
    try {
      const page = validatePageEntry(entry, { repoRoot, checkEntryExists });
      if (!page.enabled) continue;
      if (seenRoutes.has(page.sitePath)) {
        throw new Error(`duplicate served route: ${page.sitePath}`);
      }
      seenRoutes.add(page.sitePath);
      pages.push(page);
    } catch (err) {
      if (!allowPartial) throw err;
      errors.push({ slug: id, error: err.message });
    }
  }

  return {
    lang: typeof raw.lang === "string" && raw.lang.trim() ? raw.lang.trim() : "en-US",
    siteUrl: typeof raw.siteUrl === "string" && raw.siteUrl ? raw.siteUrl : SITE_URL,
    siteTitle: typeof raw.siteTitle === "string" && raw.siteTitle ? raw.siteTitle : SITE_TITLE,
    assets,
    pages: sortPages(pages),
    errors,
  };
}

function runCommand(argv, cwd, label) {
  const res = spawnSync(argv[0], argv.slice(1), {
    cwd,
    stdio: "inherit",
    shell: false,
  });
  if (res.error) {
    throw new Error(`${label} failed to launch: ${res.error.message}`);
  }
  if (res.status !== 0) {
    throw new Error(`${label} exited with code ${res.status}`);
  }
}

export function copyTree(src, dest, { skipNames = new Set(), skipDirs = new Set() } = {}) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (entry.name.startsWith(".") || skipNames.has(entry.name)) continue;
    if (entry.isSymbolicLink()) continue;
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      if (skipDirs.has(entry.name)) continue;
      copyTree(srcPath, destPath, { skipNames, skipDirs });
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function stampToolPageChrome(entryPath, page, navModel) {
  if (!entryPath.endsWith(".html") || !fs.existsSync(entryPath)) return;
  const html = fs.readFileSync(entryPath, "utf8");
  if (!html.includes("m3-drawer") || !html.includes("top-bar-breadcrumbs")) return;

  const sitePath = page.sitePath;
  const rootRel = rootRelOf(sitePath);
  const breadcrumbs = buildBreadcrumbs(navModel.nodes, sitePath, rootRel, page.label);
  const navHtml = renderNavHtml(navModel.nodes, sitePath, rootRel);
  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);
  const hasGroups = navModel.nodes.some((n) => Array.isArray(n.children) && n.children.length > 0);
  const expectedTitle = `${page.label} | ${SITE_TITLE}`;

  const escRootRel = escapeHtml(rootRel);
  const escSitePath = escapeHtml(sitePath);
  const escLabel = escapeHtml(page.label);
  const escTitle = escapeHtml(expectedTitle);
  const escCanonical = escapeHtml(`${SITE_URL}${sitePath}`);

  let next = html.replace(/<html(\s[^>]*)?>/i, (tag, attrs = "") => {
    if (/\bdata-root=/.test(attrs)) return tag.replace(/\bdata-root="[^"]*"/, `data-root="${escRootRel}"`);
    return `<html${attrs} data-root="${escRootRel}">`;
  });
  next = next.replace(/<body(\s[^>]*)?>/i, (tag, attrs = "") => {
    if (/\bdata-site-path=/.test(attrs)) {
      return tag.replace(/\bdata-site-path="[^"]*"/, `data-site-path="${escSitePath}"`);
    }
    return `<body${attrs} data-site-path="${escSitePath}">`;
  });
  next = next.replace(/<title>[\s\S]*?<\/title>/i, `<title>${escTitle}</title>`);
  next = next.replace(/<h1(\b[^>]*)>[\s\S]*?<\/h1>/i, `<h1$1>${escLabel}</h1>`);
  if (/<link\b[^>]*\brel="canonical"[^>]*>/i.test(next)) {
    next = next.replace(
      /<link\b[^>]*\brel="canonical"[^>]*>/i,
      `<link rel="canonical" href="${escCanonical}">`,
    );
  }
  next = next.replace(
    /<div class="drawer-nav-scroll-area">[\s\S]*?<\/div>\s*(?=<div id="sidebar-resizer")/i,
    `<div class="drawer-nav-scroll-area">${navHtml}</div>\n      `,
  );
  next = next.replace(
    /<nav class="top-bar-breadcrumbs"[^>]*>[\s\S]*?<\/nav>/i,
    `<nav class="top-bar-breadcrumbs" aria-label="Breadcrumb">${breadcrumbsHtml}</nav>`,
  );
  if (!hasGroups) {
    next = next.replace(
      /<div class="drawer-header-toolbar">/,
      '<div class="drawer-header-toolbar" style="display:none">',
    );
  }
  next = next.replace(
    /<span class="sidebar-brand-text">[\s\S]*?<\/span>/i,
    `<span class="sidebar-brand-text">${escapeHtml(SITE_TITLE)}</span>`,
  );
  next = next.replace(
    /(<a\b[^>]*\bclass="top-bar-mobile-title"[^>]*>)[\s\S]*?(<\/a>)/i,
    `$1${escapeHtml(SITE_TITLE)}$2`,
  );
  next = stampThemeBoot(stampChromeButtons(stampBrandIcon(next, rootRel)));
  const syncTag = `<script src="${rootRel}assets/drawer-sync.js" defer></script>`;
  if (!next.includes("assets/drawer-sync.js")) {
    next = next.replace(/<\/body>/i, `  ${syncTag}\n</body>`);
  }
  fs.writeFileSync(entryPath, next, "utf8");
}

function readLkgManifest(lkgDir) {
  if (!lkgDir) return [];
  const manifestPath = path.join(lkgDir, "manifest.json");
  if (!fs.existsSync(manifestPath)) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
    return Array.isArray(parsed.tools) ? parsed.tools : [];
  } catch {
    return [];
  }
}

export function buildSite({
  manifestPath = path.join(REPO_ROOT, "site", "pages.json"),
  siteDir = path.join(REPO_ROOT, "site"),
  outDir = path.join(REPO_ROOT, "dist"),
  repoRoot = REPO_ROOT,
  lkgDir = null,
  only = null,
  runBuild = false,
  runTest = false,
  strict = false,
  allowPartial = false,
  checkOnly = false,
  generatedAt = new Date().toISOString(),
} = {}) {
  const tolerant = allowPartial && !strict;
  const manifestSpec = loadServeManifest(manifestPath, {
    repoRoot,
    allowPartial: tolerant,
    checkEntryExists: !runBuild,
    only,
  });

  const errors = [...manifestSpec.errors];
  const readyPages = [];

  if (checkOnly && !runBuild && !runTest) {
    return { tools: manifestSpec.pages, pages: manifestSpec.pages, errors, generatedAt, outDir: null };
  }

  if (!fs.existsSync(siteDir)) {
    throw new Error(`site directory not found: ${siteDir}`);
  }

  const stageDir = path.join(path.dirname(outDir), `.stage-${path.basename(outDir)}-${process.pid}`);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  try {
    // Seed with LKG slots first if provided (so unchanged or failed routes stay live).
    const lkgTools = readLkgManifest(lkgDir);
    const lkgByKey = new Map(lkgTools.map((t) => [t.route || `${t.slug}/`, t]));
    if (lkgDir && fs.existsSync(lkgDir)) {
      for (const prev of lkgTools) {
        const key = (prev.route || prev.slug || "").replace(/\/+$/, "");
        if (!key) continue;
        const prevDir = path.join(lkgDir, key);
        if (fs.existsSync(prevDir)) {
          copyTree(prevDir, path.join(stageDir, key));
        }
      }
    }

    // Copy static site chrome (skip serve manifest itself).
    copyTree(siteDir, stageDir, { skipNames: new Set(["pages.json"]) });

    // Copy only explicitly whitelisted runtime assets (e.g. _shared/shirone-reader -> assets/shirone-reader).
    for (const rule of manifestSpec.assets) {
      const destDir = path.join(stageDir, rule.to);
      fs.mkdirSync(destDir, { recursive: true });
      for (const relFile of rule.files) {
        const fromFile = path.resolve(rule.fromDir, relFile);
        if (!isWithinDir(fromFile, rule.fromDir) || !fs.existsSync(fromFile)) {
          throw new Error(`missing whitelisted asset: ${rule.from}/${relFile}`);
        }
        fs.copyFileSync(fromFile, path.join(destDir, path.basename(relFile)));
      }
    }

    const processedRoutes = new Set();

    for (const page of manifestSpec.pages) {
      try {
        if (runTest && page.test) {
          runCommand(page.test, page.sourceDir, `${page.label} test`);
        }
        if (runBuild && page.build) {
          runCommand(page.build, page.sourceDir, `${page.label} build`);
        }

        const publishRoot = path.resolve(page.sourceDir, page.publishDir);
        const entryFull = path.resolve(publishRoot, page.entry);
        if (!fs.existsSync(entryFull)) {
          throw new Error(
            `${page.sitePath}: entry file not found in ${page.source}/${page.publishDir} (${page.entry})`,
          );
        }

        if (!checkOnly) {
          const slotTmp = path.join(stageDir, `.tmp-${page.slug}-${process.pid}`);
          const slotDest = path.join(stageDir, page.destDir);
          fs.rmSync(slotTmp, { recursive: true, force: true });
          const skipDirs = page.publishDir === "." ? DEFAULT_SKIP_DIRS : new Set([".git"]);
          const skipNames =
            page.publishDir === "."
              ? new Set(["package.json", "pnpm-lock.yaml", "tsconfig.json"])
              : new Set();
          copyTree(publishRoot, slotTmp, { skipNames, skipDirs });
          const licenseSrc = path.join(page.sourceDir, "LICENSE");
          if (fs.existsSync(licenseSrc) && !fs.existsSync(path.join(slotTmp, "LICENSE"))) {
            fs.copyFileSync(licenseSrc, path.join(slotTmp, "LICENSE"));
          }
          fs.mkdirSync(path.dirname(slotDest), { recursive: true });
          fs.rmSync(slotDest, { recursive: true, force: true });
          fs.renameSync(slotTmp, slotDest);
        }

        readyPages.push({ ...page, buildStatus: "ok" });
        processedRoutes.add(page.sitePath);
      } catch (err) {
        if (!tolerant) throw err;
        errors.push({ slug: page.sitePath, error: err.message });
        const fallback = lkgByKey.get(page.sitePath);
        if (fallback && fs.existsSync(path.join(stageDir, page.destDir))) {
          readyPages.push({
            ...fallback,
            route: fallback.route || page.sitePath,
            sitePath: fallback.route || page.sitePath,
            destDir: page.destDir,
            label: fallback.label || fallback.slug,
            title: fallback.label || fallback.slug,
            entry: fallback.entry || "index.html",
            license: fallback.license || ROOT_LICENSE,
            listed: fallback.listed !== false,
            tags: fallback.tags || [],
            keywords: fallback.keywords || [],
            buildStatus: "lkg-fallback",
          });
          processedRoutes.add(page.sitePath);
        }
      }
    }

    if (only && lkgDir) {
      for (const prev of lkgTools) {
        const key = prev.route || `${prev.slug}/`;
        if (processedRoutes.has(key)) continue;
        const destDir = key.replace(/\/+$/, "");
        if (fs.existsSync(path.join(stageDir, destDir))) {
          readyPages.push({
            ...prev,
            route: key,
            sitePath: key,
            destDir,
            label: prev.label || prev.slug,
            title: prev.label || prev.slug,
            entry: prev.entry || "index.html",
            license: prev.license || ROOT_LICENSE,
            listed: prev.listed !== false,
            tags: prev.tags || [],
            keywords: prev.keywords || [],
            buildStatus: prev.buildStatus || "lkg-preserved",
          });
        }
      }
    }

    if (checkOnly) {
      return { tools: sortPages(readyPages), pages: sortPages(readyPages), errors, generatedAt, outDir: null };
    }

    sortPages(readyPages);
    const listedPages = readyPages.filter((t) => t.listed !== false);

    // Unified single-source-of-truth nav tree + drawer-sync runtime (S26-1 pattern).
    const sharedNavModel = buildNavModel(listedPages, null);
    const assetsDir = path.join(stageDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(
      path.join(assetsDir, "nav-structure.json"),
      `${JSON.stringify({ v: 1, nodes: sharedNavModel.nodes })}\n`,
      "utf8",
    );
    fs.writeFileSync(path.join(assetsDir, "drawer-sync.js"), DRAWER_SYNC_JS, "utf8");

    // Stamp 5-way unified chrome across every whitelisted page.
    for (const page of listedPages) {
      const entryPath = path.join(stageDir, page.destDir, page.entry || "index.html");
      stampToolPageChrome(entryPath, page, sharedNavModel);
    }

    const manifest = {
      schema: 1,
      lang: manifestSpec.lang,
      siteUrl: manifestSpec.siteUrl,
      siteTitle: manifestSpec.siteTitle,
      generatedAt,
      count: listedPages.length,
      degraded: errors.map((e) => e.slug),
      tools: listedPages.map((t) => ({
        slug: t.slug,
        route: t.sitePath,
        label: t.label,
        title: t.label,
        source: t.source,
        summary: t.summary,
        category: t.category,
        status: t.status,
        license: t.license,
        entry: t.entry,
        path: `./${t.sitePath}`,
        featured: Boolean(t.featured),
        updated: t.updated || null,
        tags: t.tags || [],
        buildStatus: t.buildStatus || "ok",
      })),
    };

    const readerCssPath = path.join(stageDir, "assets", "shirone-reader", "shirone-reader.css");
    const hubCssPath = path.join(siteDir, "hub.css");
    const faviconPath = path.join(siteDir, "favicon.svg");
    const inlineCss = [
      fs.existsSync(readerCssPath) ? fs.readFileSync(readerCssPath, "utf8") : "",
      fs.existsSync(hubCssPath) ? fs.readFileSync(hubCssPath, "utf8") : "",
    ]
      .filter(Boolean)
      .join("\n");
    const faviconDataUri = fs.existsSync(faviconPath)
      ? `data:image/svg+xml,${encodeURIComponent(fs.readFileSync(faviconPath, "utf8").trim())}`
      : "";

    const readmePath = path.join(repoRoot, "README.md");
    const readme = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, "utf8") : "";
    const rootLicensePath = path.join(repoRoot, "LICENSE");
    if (fs.existsSync(rootLicensePath)) {
      fs.copyFileSync(rootLicensePath, path.join(stageDir, "LICENSE"));
    }
    const rootLicensesManifestPath = path.join(repoRoot, "licenses.json");
    if (fs.existsSync(rootLicensesManifestPath)) {
      fs.copyFileSync(rootLicensesManifestPath, path.join(stageDir, "licenses.json"));
    }

    fs.writeFileSync(
      path.join(stageDir, "index.html"),
      renderToolPage({ tools: listedPages, generatedAt, readme }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(stageDir, "404.html"),
      renderNotFoundPage({ css: inlineCss, faviconDataUri }),
      "utf8",
    );
    fs.writeFileSync(path.join(stageDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    fs.writeFileSync(path.join(stageDir, ".nojekyll"), "", "utf8");

    fs.rmSync(outDir, { recursive: true, force: true });
    fs.renameSync(stageDir, outDir);

    return { tools: listedPages, pages: listedPages, errors, generatedAt, outDir };
  } catch (err) {
    fs.rmSync(stageDir, { recursive: true, force: true });
    throw err;
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  const result = buildSite(opts);
  for (const e of result.errors) {
    console.warn(`WARN [${e.slug}]: ${e.error}`);
  }
  if (opts.checkOnly) {
    console.log(`OK: validated ${result.pages.length} whitelisted page(s) (${result.errors.length} degraded)`);
  } else {
    console.log(
      `Built ${result.pages.length} whitelisted page(s) -> ${result.outDir} (${result.errors.length} degraded)`,
    );
  }
}
