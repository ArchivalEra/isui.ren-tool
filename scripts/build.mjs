#!/usr/bin/env node
/**
 * Zero-dependency non-atomic static aggregator for isui.ren/tool/.
 *
 * Each tool lives in a flat self-contained directory: tools/<slug>/
 * Declared behavior lives in tools/<slug>/tool.json (not directory categories).
 *
 * Usage:
 *   node scripts/build.mjs [--tools-dir tools] [--src-dir src] [--out-dir dist]
 *                          [--only slug[,slug]] [--run-build] [--run-test]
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
} from "./nav-structure.mjs";
import {
  STATUS_LABELS,
  escapeHtml,
  renderNotFoundPage,
  renderToolPage,
} from "./render.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_CATEGORIES = new Set(Object.keys(CATEGORY_LABELS).filter((k) => k !== "all"));
const VALID_STATUSES = new Set(Object.keys(STATUS_LABELS));
const ROOT_LICENSE = "AGPL-3.0-only";
const DEFAULT_SKIP_DIRS = new Set(["node_modules", "dist", ".git", ".pnpm-store", "__pycache__"]);

function parseArgs(argv) {
  const opts = {
    toolsDir: path.join(REPO_ROOT, "tools"),
    srcDir: path.join(REPO_ROOT, "src"),
    outDir: path.join(REPO_ROOT, "dist"),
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
    if (arg === "--tools-dir" && argv[i + 1]) {
      opts.toolsDir = path.resolve(argv[++i]);
    } else if (arg === "--src-dir" && argv[i + 1]) {
      opts.srcDir = path.resolve(argv[++i]);
    } else if (arg === "--out-dir" && argv[i + 1]) {
      opts.outDir = path.resolve(argv[++i]);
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

function normalizeStringArray(value, field, slug) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((v) => typeof v !== "string" || !v.trim())) {
    throw new Error(`${slug}: "${field}" must be an array of non-empty strings`);
  }
  return value.map((v) => v.trim());
}

function normalizeArgv(value, field, slug) {
  if (value === undefined || value === null) return null;
  if (!Array.isArray(value) || value.length === 0 || value.some((v) => typeof v !== "string" || !v)) {
    throw new Error(`${slug}: "${field}" must be null or a non-empty argv string array`);
  }
  return value;
}

export function validateToolManifest(raw, slug, toolDir, { checkEntryExists = true } = {}) {
  if (!SLUG_RE.test(slug)) {
    throw new Error(`${slug}: directory slug must match ${SLUG_RE}`);
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${slug}: tool.json must be a JSON object`);
  }
  if (raw.id !== undefined && raw.id !== slug) {
    throw new Error(`${slug}: tool.json "id" (${raw.id}) must match directory name`);
  }
  if (typeof raw.title !== "string" || !raw.title.trim()) {
    throw new Error(`${slug}: missing non-empty "title"`);
  }
  if (typeof raw.summary !== "string" || !raw.summary.trim()) {
    throw new Error(`${slug}: missing non-empty "summary"`);
  }

  const category = raw.category ?? "utility";
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(
      `${slug}: invalid "category" (${category}); expected one of ${[...VALID_CATEGORIES].join(", ")}`,
    );
  }

  const status = raw.status ?? "ready";
  if (!VALID_STATUSES.has(status)) {
    throw new Error(
      `${slug}: invalid "status" (${status}); expected one of ${[...VALID_STATUSES].join(", ")}`,
    );
  }

  const publishDirRaw = raw.publishDir ?? ".";
  if (!isSafeRelativePath(publishDirRaw, { allowDot: true })) {
    throw new Error(`${slug}: unsafe "publishDir" path (${publishDirRaw})`);
  }
  const publishDir = path.posix.normalize(publishDirRaw);
  const publishRoot = path.resolve(toolDir, publishDir);
  const publishRel = path.relative(toolDir, publishRoot);
  if (publishRel.startsWith("..") || path.isAbsolute(publishRel)) {
    throw new Error(`${slug}: "publishDir" escapes tool directory (${publishDirRaw})`);
  }

  const entry = raw.entry ?? "index.html";
  if (!isSafeRelativePath(entry)) {
    throw new Error(`${slug}: unsafe "entry" path (${entry})`);
  }
  const entryFull = path.resolve(publishRoot, entry);
  const relCheck = path.relative(publishRoot, entryFull);
  if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
    throw new Error(`${slug}: entry escapes publishDir (${entry})`);
  }
  if (checkEntryExists && !fs.existsSync(entryFull)) {
    throw new Error(`${slug}: entry file not found in publishDir "${publishDir}" (${entry})`);
  }

  const license = raw.license ?? ROOT_LICENSE;
  if (typeof license !== "string" || !license.trim()) {
    throw new Error(`${slug}: "license" must be a non-empty SPDX string`);
  }
  if (license.trim() !== ROOT_LICENSE && !fs.existsSync(path.join(toolDir, "LICENSE"))) {
    throw new Error(`${slug}: non-root license "${license}" requires tools/${slug}/LICENSE`);
  }

  let icon = null;
  if (raw.icon !== undefined && raw.icon !== null && raw.icon !== "") {
    if (typeof raw.icon !== "string") {
      throw new Error(`${slug}: "icon" must be a string path or data:image/ URI`);
    }
    if (raw.icon.startsWith("data:image/")) {
      icon = raw.icon;
    } else if (isSafeRelativePath(raw.icon)) {
      const iconFull = path.resolve(publishRoot, raw.icon);
      if (checkEntryExists && !fs.existsSync(iconFull)) {
        throw new Error(`${slug}: icon file not found in publishDir (${raw.icon})`);
      }
      icon = `./${slug}/${path.posix.normalize(raw.icon)}`;
    } else {
      throw new Error(`${slug}: unsafe "icon" value (${raw.icon})`);
    }
  }

  let updated = null;
  if (raw.updated !== undefined && raw.updated !== null && raw.updated !== "") {
    if (typeof raw.updated !== "string" || !DATE_RE.test(raw.updated)) {
      throw new Error(`${slug}: "updated" must use YYYY-MM-DD format`);
    }
    updated = raw.updated;
  }

  if (raw.featured !== undefined && typeof raw.featured !== "boolean") {
    throw new Error(`${slug}: "featured" must be a boolean`);
  }
  if (raw.enabled !== undefined && typeof raw.enabled !== "boolean") {
    throw new Error(`${slug}: "enabled" must be a boolean`);
  }
  if (raw.listed !== undefined && typeof raw.listed !== "boolean") {
    throw new Error(`${slug}: "listed" must be a boolean`);
  }

  let upstream = null;
  if (raw.upstream !== undefined && raw.upstream !== null) {
    if (typeof raw.upstream !== "object" || Array.isArray(raw.upstream)) {
      throw new Error(`${slug}: "upstream" must be an object`);
    }
    upstream = raw.upstream;
  }

  const build = normalizeArgv(raw.build, "build", slug);
  const test = normalizeArgv(raw.test, "test", slug);
  const tags = normalizeStringArray(raw.tags, "tags", slug);
  const keywords = normalizeStringArray(raw.keywords, "keywords", slug);

  return {
    slug,
    title: raw.title.trim(),
    summary: raw.summary.trim(),
    category,
    status,
    publishDir,
    entry: path.posix.normalize(entry),
    license: license.trim(),
    icon,
    featured: Boolean(raw.featured),
    enabled: raw.enabled !== false,
    listed: raw.listed !== false,
    updated,
    tags,
    keywords,
    upstream,
    build,
    test,
  };
}

function sortTools(tools) {
  return tools.sort((a, b) => {
    if (a.featured !== b.featured) return a.featured ? -1 : 1;
    const rank = { ready: 0, beta: 1, wip: 2 };
    if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
    const dateA = a.updated || "";
    const dateB = b.updated || "";
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.title.localeCompare(b.title);
  });
}

export function discoverTools(
  toolsDir,
  { allowPartial = false, checkEntryExists = true, only = null } = {},
) {
  if (!fs.existsSync(toolsDir)) return { tools: [], errors: [] };
  const entries = fs
    .readdirSync(toolsDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.name.startsWith(".") && !d.name.startsWith("_"))
    .sort((a, b) => a.name.localeCompare(b.name));

  const seen = new Set();
  const tools = [];
  const errors = [];

  for (const dir of entries) {
    if (only && !only.has(dir.name)) continue;
    const toolDir = path.join(toolsDir, dir.name);
    const manifestPath = path.join(toolDir, "tool.json");
    try {
      if (!fs.existsSync(manifestPath)) {
        throw new Error(`${dir.name}: missing required tool.json`);
      }
      let raw;
      try {
        raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
      } catch (err) {
        throw new Error(`${dir.name}: invalid JSON in tool.json (${err.message})`);
      }
      const tool = validateToolManifest(raw, dir.name, toolDir, { checkEntryExists });
      if (!tool.enabled) continue;
      if (seen.has(tool.slug)) {
        throw new Error(`duplicate tool slug: ${tool.slug}`);
      }
      seen.add(tool.slug);
      tools.push(tool);
    } catch (err) {
      if (!allowPartial) throw err;
      errors.push({ slug: dir.name, error: err.message });
    }
  }

  return { tools: sortTools(tools), errors };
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

function stampToolPageChrome(entryPath, tool, navModel) {
  if (!entryPath.endsWith(".html") || !fs.existsSync(entryPath)) return;
  const html = fs.readFileSync(entryPath, "utf8");
  if (!html.includes("m3-drawer") || !html.includes("top-bar-breadcrumbs")) return;

  const sitePath = sitePathOf(tool.slug, tool.entry);
  const rootRel = rootRelOf(sitePath);
  const breadcrumbs = buildBreadcrumbs(navModel.nodes, sitePath, rootRel, tool.slug);
  const navHtml = renderNavHtml(navModel.nodes, sitePath, rootRel);
  const breadcrumbsHtml = renderBreadcrumbsHtml(breadcrumbs);
  const hasGroups = navModel.nodes.some((n) => Array.isArray(n.children) && n.children.length > 0);

  const escRootRel = escapeHtml(rootRel);
  const escSitePath = escapeHtml(sitePath);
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
  next = next.replace(
    /<div class="drawer-nav-scroll-area">[\s\S]*?<\/div>\s*(?=<div id="sidebar-resizer")/i,
    `<div class="drawer-nav-scroll-area">${navHtml}</div>\n      `,
  );
  next = next.replace(
    /<nav class="top-bar-breadcrumbs"[^>]*>[\s\S]*?<\/nav>/i,
    `<nav class="top-bar-breadcrumbs" aria-label="当前路径">${breadcrumbsHtml}</nav>`,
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
  toolsDir = path.join(REPO_ROOT, "tools"),
  srcDir = path.join(REPO_ROOT, "src"),
  outDir = path.join(REPO_ROOT, "dist"),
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
  const discovered = discoverTools(toolsDir, {
    allowPartial: tolerant,
    checkEntryExists: !runBuild,
    only,
  });

  const errors = [...discovered.errors];
  const readyTools = [];

  if (checkOnly && !runBuild && !runTest) {
    return { tools: discovered.tools, errors, generatedAt, outDir: null };
  }

  if (!fs.existsSync(srcDir)) {
    throw new Error(`source assets directory not found: ${srcDir}`);
  }

  const stageDir = path.join(path.dirname(outDir), `.stage-${path.basename(outDir)}-${process.pid}`);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });

  try {
    // Seed with LKG slots first if provided (so unchanged or failed slots stay live).
    const lkgTools = readLkgManifest(lkgDir);
    const lkgBySlug = new Map(lkgTools.map((t) => [t.slug, t]));
    if (lkgDir && fs.existsSync(lkgDir)) {
      for (const prev of lkgTools) {
        const prevDir = path.join(lkgDir, prev.slug);
        if (fs.existsSync(prevDir)) {
          copyTree(prevDir, path.join(stageDir, prev.slug));
        }
      }
    }

    copyTree(srcDir, stageDir);

    // Copy shirone-reader static assets locally (zero external CDN requests).
    const readerPkgDir = path.join(REPO_ROOT, "node_modules", "shirone-reader");
    const readerAssetDest = path.join(stageDir, "assets", "shirone-reader");
    fs.mkdirSync(readerAssetDest, { recursive: true });
    for (const rel of ["src/shirone-reader.css", "src/shirone-reader.js", "LICENSE"]) {
      const from = path.join(readerPkgDir, rel);
      if (!fs.existsSync(from)) {
        throw new Error(`missing shirone-reader asset: ${from} (run pnpm install)`);
      }
      fs.copyFileSync(from, path.join(readerAssetDest, path.basename(rel)));
    }

    const processedSlugs = new Set();

    for (const tool of discovered.tools) {
      const toolDir = path.join(toolsDir, tool.slug);
      try {
        if (runTest && tool.test) {
          runCommand(tool.test, toolDir, `${tool.slug} test`);
        }
        if (runBuild && tool.build) {
          runCommand(tool.build, toolDir, `${tool.slug} build`);
        }

        const publishRoot = path.resolve(toolDir, tool.publishDir);
        const entryFull = path.resolve(publishRoot, tool.entry);
        if (!fs.existsSync(entryFull)) {
          throw new Error(
            `${tool.slug}: entry file not found in publishDir "${tool.publishDir}" (${tool.entry})`,
          );
        }

        if (!checkOnly) {
          const slotTmp = path.join(stageDir, `.tmp-${tool.slug}`);
          const slotDest = path.join(stageDir, tool.slug);
          fs.rmSync(slotTmp, { recursive: true, force: true });
          const skipDirs = tool.publishDir === "." ? DEFAULT_SKIP_DIRS : new Set([".git"]);
          const skipNames =
            tool.publishDir === "."
              ? new Set(["tool.json", "package.json", "pnpm-lock.yaml", "tsconfig.json"])
              : new Set(["tool.json"]);
          copyTree(publishRoot, slotTmp, { skipNames, skipDirs });
          const licenseSrc = path.join(toolDir, "LICENSE");
          if (fs.existsSync(licenseSrc) && !fs.existsSync(path.join(slotTmp, "LICENSE"))) {
            fs.copyFileSync(licenseSrc, path.join(slotTmp, "LICENSE"));
          }
          fs.rmSync(slotDest, { recursive: true, force: true });
          fs.renameSync(slotTmp, slotDest);
        }

        readyTools.push({ ...tool, buildStatus: "ok" });
        processedSlugs.add(tool.slug);
      } catch (err) {
        if (!tolerant) throw err;
        errors.push({ slug: tool.slug, error: err.message });
        const fallback = lkgBySlug.get(tool.slug);
        if (fallback && fs.existsSync(path.join(stageDir, tool.slug))) {
          readyTools.push({
            ...fallback,
            entry: fallback.entry || "index.html",
            license: fallback.license || ROOT_LICENSE,
            listed: fallback.listed !== false,
            tags: fallback.tags || [],
            keywords: fallback.keywords || [],
            buildStatus: "lkg-fallback",
          });
          processedSlugs.add(tool.slug);
        }
      }
    }

    // Preserve untouched LKG tools when building with --only.
    if (only && lkgDir) {
      for (const prev of lkgTools) {
        if (processedSlugs.has(prev.slug)) continue;
        if (fs.existsSync(path.join(stageDir, prev.slug))) {
          readyTools.push({
            ...prev,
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

    // Also recover LKG for manifest-invalid tools in tolerant mode.
    if (tolerant && lkgDir) {
      for (const item of discovered.errors) {
        const fallback = lkgBySlug.get(item.slug);
        if (fallback && !processedSlugs.has(item.slug) && fs.existsSync(path.join(stageDir, item.slug))) {
          readyTools.push({
            ...fallback,
            entry: fallback.entry || "index.html",
            license: fallback.license || ROOT_LICENSE,
            listed: fallback.listed !== false,
            tags: fallback.tags || [],
            keywords: fallback.keywords || [],
            buildStatus: "lkg-fallback",
          });
        }
      }
    }

    if (checkOnly) {
      return { tools: sortTools(readyTools), errors, generatedAt, outDir: null };
    }

    sortTools(readyTools);
    const listedTools = readyTools.filter((t) => t.listed !== false);

    // Unified single-source-of-truth nav tree + drawer-sync runtime (S26-1 pattern).
    const sharedNavModel = buildNavModel(listedTools, null);
    const assetsDir = path.join(stageDir, "assets");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.writeFileSync(
      path.join(assetsDir, "nav-structure.json"),
      `${JSON.stringify({ v: 1, nodes: sharedNavModel.nodes })}\n`,
      "utf8",
    );
    fs.writeFileSync(path.join(assetsDir, "drawer-sync.js"), DRAWER_SYNC_JS, "utf8");

    // Synchronize sidebar, breadcrumbs, data-site-path, and data-root across all tool slots.
    for (const tool of listedTools) {
      const entryPath = path.join(stageDir, tool.slug, tool.entry || "index.html");
      stampToolPageChrome(entryPath, tool, sharedNavModel);
    }

    const manifest = {
      schema: 1,
      siteUrl: SITE_URL,
      generatedAt,
      count: listedTools.length,
      degraded: errors.map((e) => e.slug),
      tools: listedTools.map((t) => ({
        slug: t.slug,
        title: t.title,
        summary: t.summary,
        category: t.category,
        status: t.status,
        license: t.license,
        entry: t.entry,
        path: `./${t.slug}/${t.entry === "index.html" ? "" : t.entry}`,
        featured: Boolean(t.featured),
        updated: t.updated || null,
        tags: t.tags || [],
        buildStatus: t.buildStatus || "ok",
      })),
    };

    const readerCssPath = path.join(readerPkgDir, "src", "shirone-reader.css");
    const hubCssPath = path.join(srcDir, "hub.css");
    const faviconPath = path.join(srcDir, "favicon.svg");
    const inlineCss = [
      fs.existsSync(readerCssPath) ? fs.readFileSync(readerCssPath, "utf8") : "",
      fs.existsSync(hubCssPath) ? fs.readFileSync(hubCssPath, "utf8") : "",
    ]
      .filter(Boolean)
      .join("\n");
    const faviconDataUri = fs.existsSync(faviconPath)
      ? `data:image/svg+xml,${encodeURIComponent(fs.readFileSync(faviconPath, "utf8").trim())}`
      : "";

    const readmePath = path.join(REPO_ROOT, "README.md");
    const readme = fs.existsSync(readmePath) ? fs.readFileSync(readmePath, "utf8") : "";
    const rootLicensePath = path.join(REPO_ROOT, "LICENSE");
    if (fs.existsSync(rootLicensePath)) {
      fs.copyFileSync(rootLicensePath, path.join(stageDir, "LICENSE"));
    }
    const rootLicensesManifestPath = path.join(REPO_ROOT, "licenses.json");
    if (fs.existsSync(rootLicensesManifestPath)) {
      fs.copyFileSync(rootLicensesManifestPath, path.join(stageDir, "licenses.json"));
    }

    fs.writeFileSync(
      path.join(stageDir, "index.html"),
      renderToolPage({ tools: listedTools, generatedAt, readme }),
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

    return { tools: listedTools, errors, generatedAt, outDir };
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
    console.log(`OK: validated ${result.tools.length} tool(s) (${result.errors.length} degraded)`);
  } else {
    console.log(
      `Built ${result.tools.length} tool(s) -> ${result.outDir} (${result.errors.length} degraded)`,
    );
  }
}
