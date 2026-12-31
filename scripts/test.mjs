#!/usr/bin/env node
/**
 * Self-contained node:test suite for scripts/build.mjs and scripts/render.mjs.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildSite, copyTree, discoverTools, validateToolManifest } from "./build.mjs";
import {
  DRAWER_SYNC_JS,
  SITE_URL,
  buildBreadcrumbs,
  buildNavModel,
  canonicalUrlOf,
  collectActive,
  renderBreadcrumbsHtml,
  renderNavHtml,
  rootRelOf,
  sitePathOf,
} from "./nav-structure.mjs";
import { SITE_TITLE, escapeHtml, renderMarkdown, renderNotFoundPage, renderToolPage } from "./render.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "isui-tool-test-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
}

test("escapeHtml neutralizes HTML special characters", () => {
  assert.equal(
    escapeHtml(`<script>alert("x"&'y')</script>`),
    "&lt;script&gt;alert(&quot;x&quot;&amp;&#39;y&#39;)&lt;/script&gt;",
  );
});

test("validateToolManifest enforces publishDir, entry safety, license LICENSE file, and argv arrays", () => {
  withTempDir((dir) => {
    const toolDir = path.join(dir, "unit-conv");
    writeFile(path.join(toolDir, "dist", "index.html"), "<h1>ok</h1>");
    writeFile(path.join(toolDir, "LICENSE"), "MPL-2.0");

    const valid = validateToolManifest(
      {
        title: "Unit Converter",
        summary: "Quick conversions.",
        category: "utility",
        status: "ready",
        publishDir: "dist",
        license: "MPL-2.0",
        build: ["pnpm", "build"],
        test: ["pnpm", "test"],
        tags: ["math", "offline"],
        updated: "2026-12-29",
        featured: true,
      },
      "unit-conv",
      toolDir,
    );
    assert.equal(valid.slug, "unit-conv");
    assert.equal(valid.publishDir, "dist");
    assert.equal(valid.license, "MPL-2.0");
    assert.deepEqual(valid.build, ["pnpm", "build"]);

    assert.throws(() => validateToolManifest({ title: "x", summary: "y" }, "Bad_Slug", toolDir));
    assert.throws(() =>
      validateToolManifest({ title: "x", summary: "y", publishDir: "../out" }, "unit-conv", toolDir),
    );
    assert.throws(() =>
      validateToolManifest({ title: "x", summary: "y", entry: "../evil.html" }, "unit-conv", toolDir),
    );
    assert.throws(() =>
      validateToolManifest(
        { title: "x", summary: "y", publishDir: "dist", build: "pnpm build" },
        "unit-conv",
        toolDir,
      ),
    );

    const noLicDir = path.join(dir, "no-lic");
    writeFile(path.join(noLicDir, "index.html"), "ok");
    assert.throws(() =>
      validateToolManifest({ title: "x", summary: "y", license: "MIT" }, "no-lic", noLicDir),
    );
  });
});

test("copyTree applies skipNames and skipDirs recursively", () => {
  withTempDir((dir) => {
    const src = path.join(dir, "src");
    const dest = path.join(dir, "dest");
    writeFile(path.join(src, "index.html"), "ok");
    writeFile(path.join(src, "sub", "tool.json"), "{}");
    writeFile(path.join(src, "sub", "keep.js"), "1");
    writeFile(path.join(src, "node_modules", "pkg", "index.js"), "secret");
    copyTree(src, dest, {
      skipNames: new Set(["tool.json"]),
      skipDirs: new Set(["node_modules"]),
    });
    assert.ok(fs.existsSync(path.join(dest, "index.html")));
    assert.ok(fs.existsSync(path.join(dest, "sub", "keep.js")));
    assert.equal(fs.existsSync(path.join(dest, "sub", "tool.json")), false);
    assert.equal(fs.existsSync(path.join(dest, "node_modules")), false);
  });
});

test("discoverTools ignores dot/underscore dirs and respects allowPartial", () => {
  withTempDir((dir) => {
    writeFile(path.join(dir, "_template", "tool.json"), "{}");
    writeFile(path.join(dir, "broken", "tool.json"), "{bad");
    writeFile(
      path.join(dir, "alpha", "tool.json"),
      JSON.stringify({ title: "Alpha", summary: "ok", category: "utility", status: "ready" }),
    );
    writeFile(path.join(dir, "alpha", "index.html"), "alpha");

    assert.throws(() => discoverTools(dir));
    const partial = discoverTools(dir, { allowPartial: true });
    assert.deepEqual(
      partial.tools.map((t) => t.slug),
      ["alpha"],
    );
    assert.equal(partial.errors.length, 1);
    assert.equal(partial.errors[0].slug, "broken");
  });
});

test("buildSite isolates broken tools, preserves LKG slots, and never leaks node_modules/src", () => {
  withTempDir((dir) => {
    const toolsDir = path.join(dir, "tools");
    const lkgDir = path.join(dir, "lkg");
    const outDir = path.join(dir, "dist");

    writeFile(
      path.join(toolsDir, "good", "tool.json"),
      JSON.stringify({
        title: "Good <Tool>",
        summary: "Uses publishDir.",
        publishDir: "dist",
        category: "dev",
        status: "ready",
      }),
    );
    writeFile(path.join(toolsDir, "good", "dist", "index.html"), "<!doctype html><title>good</title>");
    writeFile(path.join(toolsDir, "good", "src", "secret.ts"), "source");
    writeFile(path.join(toolsDir, "good", "node_modules", "x", "index.js"), "dep");

    writeFile(path.join(toolsDir, "flaky", "tool.json"), "{not json");
    writeFile(
      path.join(lkgDir, "manifest.json"),
      JSON.stringify({
        tools: [
          {
            slug: "flaky",
            title: "Flaky",
            summary: "Preserved from LKG",
            category: "utility",
            status: "ready",
            entry: "index.html",
            license: "AGPL-3.0-only",
          },
        ],
      }),
    );
    writeFile(path.join(lkgDir, "flaky", "index.html"), "lkg-ok");

    const res = buildSite({
      toolsDir,
      srcDir: path.join(REPO_ROOT, "src"),
      lkgDir,
      outDir,
      allowPartial: true,
      generatedAt: "2026-12-29T05:00:00.000Z",
    });

    assert.equal(res.errors.length, 1);
    assert.equal(res.errors[0].slug, "flaky");
    assert.ok(fs.existsSync(path.join(outDir, "good", "index.html")));
    assert.equal(fs.existsSync(path.join(outDir, "good", "src")), false);
    assert.equal(fs.existsSync(path.join(outDir, "good", "node_modules")), false);
    assert.ok(fs.existsSync(path.join(outDir, "flaky", "index.html")));

    const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
    assert.match(html, /data-slash-owner="tool"/);
    assert.match(html, /data-stale-check="off"/);
    assert.match(html, /palette-toggle/);
    assert.match(html, /href="\.\/good\/"/);
    assert.match(html, /架构原则/);
    assert.equal(html.includes("Good <Tool>"), false);
    assert.equal(/isui\.ren\/(heart|repo|Mijo)\//.test(html), false);

    const manifest = JSON.parse(fs.readFileSync(path.join(outDir, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.degraded, ["flaky"]);
    assert.equal(manifest.count, 2);
    assert.ok(manifest.tools.some((t) => t.title === "Good <Tool>"));
  });
});

test("repository build includes shirone-reader shell and qbank-search slot without cross-site nav", () => {
  withTempDir((dir) => {
    const outDir = path.join(dir, "dist");
    const res = buildSite({ outDir, generatedAt: "2026-12-29T05:00:00.000Z" });
    assert.ok(fs.existsSync(path.join(outDir, "assets", "shirone-reader", "shirone-reader.css")));
    assert.ok(fs.existsSync(path.join(outDir, "assets", "shirone-reader", "shirone-reader.js")));
    assert.ok(fs.existsSync(path.join(outDir, "hub.css")));
    assert.ok(res.tools.some((t) => t.slug === "qbank-search"));
    assert.ok(fs.existsSync(path.join(outDir, "qbank-search", "index.html")));
    assert.ok(fs.existsSync(path.join(outDir, "qbank-search", "LICENSE")));
    assert.ok(fs.existsSync(path.join(outDir, "qbank-search", "assets", "katex", "katex.min.js")));
    assert.ok(
      fs.existsSync(path.join(outDir, "qbank-search", "assets", "shirone-reader", "shirone-reader.css")),
    );
    assert.equal(fs.existsSync(path.join(outDir, "qbank-search", "node_modules")), false);

    const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
    assert.match(html, new RegExp(`<title>${SITE_TITLE}</title>`));
    assert.match(html, new RegExp(`<span class="sidebar-brand-text">${SITE_TITLE}</span>`));
    assert.match(html, /href="\.\/qbank-search\/"/);
    assert.match(html, /data-root="\.\/"/);
    assert.match(html, /data-site-path=""/);
    assert.match(html, /data-node-id="tool:qbank-search"/);
    assert.match(html, /data-path="qbank-search\/"/);
    assert.match(html, /aria-label="当前路径"/);
    assert.match(html, /src="\.\/assets\/drawer-sync\.js"/);
    assert.ok(
      html.indexOf('localStorage.getItem("theme")') !== -1 &&
        html.indexOf('localStorage.getItem("theme")') < html.indexOf('rel="stylesheet"'),
      "hub must run synchronous theme boot script before first stylesheet to prevent dark-mode flash",
    );
    assert.match(html, /shirone-sidebar-width/);
    assert.match(html, /id="drawer-toggle"[^>]*><svg/);
    assert.match(html, /id="drawer-collapse-btn"[^>]*><svg/);
    assert.match(html, /id="palette-toggle"[^>]*><svg/);
    assert.match(html, /class="sidebar-brand"><picture[^>]*><source srcset="\.\/assets\/favicon\/brand-static\.webp" media="\(prefers-reduced-motion: reduce\)">/);
    assert.match(html, /<img class="site-title-icon" src="\.\/assets\/favicon\/brand\.webp" alt="" width="48" height="48"/);
    assert.equal(html.split('class="site-title-icon"').length - 1, 1);
    assert.ok(fs.existsSync(path.join(outDir, "assets", "favicon", "brand.webp")));
    assert.ok(fs.existsSync(path.join(outDir, "assets", "favicon", "brand-static.webp")));
    assert.match(html, new RegExp(`href="${SITE_URL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"`));
    assert.equal(html.includes('<div class="site-footer">'), false);
    assert.equal(/isui\.ren\/(heart|repo|Mijo)\//.test(html), false);

    assert.ok(fs.existsSync(path.join(outDir, "assets", "nav-structure.json")));
    assert.ok(fs.existsSync(path.join(outDir, "assets", "drawer-sync.js")));
    const navJson = JSON.parse(fs.readFileSync(path.join(outDir, "assets", "nav-structure.json"), "utf8"));
    assert.equal(navJson.v, 1);
    assert.deepEqual(navJson.nodes, [
      { id: "tool:qbank-editor", label: "qbank-editor", href: "qbank-editor/" },
      { id: "tool:qbank-search", label: "qbank-search", href: "qbank-search/" },
      { id: "tool:qbank-practice", label: "qbank-practice", href: "qbank-practice/" },
      { id: "tool:qbank-stage", label: "qbank-stage", href: "qbank-stage/" },
    ]);

    assert.match(html, /<nav class="top-bar-breadcrumbs" aria-label="当前路径"><\/nav>/);
    assert.match(html, /<li class="drawer-nav-item" data-node-id="tool:qbank-search"><a href="\.\/qbank-search\/" data-path="qbank-search\/" class="drawer-nav-link"><span>qbank-search<\/span><\/a><\/li>/);
    assert.equal(html.includes("工具目录"), false);
    assert.equal(html.includes("group:tools"), false);

    const toolHtml = fs.readFileSync(path.join(outDir, "qbank-search", "index.html"), "utf8");
    assert.match(toolHtml, /data-root="\.\.\/"/);
    assert.match(toolHtml, /data-site-path="qbank-search\/"/);
    assert.match(toolHtml, /data-node-id="tool:qbank-search"/);
    assert.match(toolHtml, /class="drawer-nav-item active" data-node-id="tool:qbank-search"/);
    assert.match(toolHtml, /<nav class="top-bar-breadcrumbs" aria-label="当前路径"><span class="current-crumb" aria-current="page">qbank-search<\/span><\/nav>/);
    assert.equal(toolHtml.includes("工具目录"), false);
    assert.equal(toolHtml.includes("group:tools"), false);
    assert.match(toolHtml, /src="\.\.\/assets\/drawer-sync\.js"/);
    assert.ok(
      toolHtml.indexOf('localStorage.getItem("theme")') !== -1 &&
        toolHtml.indexOf('localStorage.getItem("theme")') < toolHtml.indexOf('rel="stylesheet"'),
      "tool page must run synchronous theme boot script before first stylesheet",
    );
    assert.match(toolHtml, /id="drawer-toggle"[^>]*><svg/);
    assert.match(toolHtml, /id="drawer-collapse-btn"[^>]*><svg/);
    assert.match(toolHtml, /id="palette-toggle"[^>]*><svg/);
    assert.match(toolHtml, /<img class="site-title-icon" src="\.\.\/assets\/favicon\/brand\.webp"/);
    assert.equal(toolHtml.split('class="site-title-icon"').length - 1, 1);
    assert.match(toolHtml, /<link rel="canonical" href="https:\/\/isui\.ren\/tool\/qbank-search\/">/);
    assert.match(toolHtml, new RegExp(`<span class="sidebar-brand-text">${SITE_TITLE}</span>`));
    assert.ok(fs.existsSync(path.join(outDir, "LICENSE")));
    assert.match(html, /href="LICENSE"/);
    assert.match(html, /架构原则/);
    assert.match(renderMarkdown("<script>bad</script>\n\n[x](javascript:alert(1))"), /&lt;script&gt;/);
    assert.equal(renderMarkdown("[x](javascript:alert(1))").includes("javascript:"), false);
    assert.equal(/isui\.ren\/(heart|repo|Mijo)\//.test(toolHtml), false);

    const emptyHtml = renderToolPage({ tools: [], generatedAt: res.generatedAt });
    assert.match(emptyHtml, /工具目录为空/);
    assert.match(renderNotFoundPage(), /返回 \/tool\//);
  });
});

test("nav-structure keeps sidebar, breadcrumbs, and canonical URL space unified", () => {
  assert.equal(sitePathOf("", "index.html"), "");
  assert.equal(sitePathOf("qbank-search", "index.html"), "qbank-search/");
  assert.equal(sitePathOf("calc", "app.html"), "calc/app.html");
  assert.equal(rootRelOf(""), "./");
  assert.equal(rootRelOf("qbank-search/"), "../");
  assert.equal(rootRelOf("a/b/"), "../../");
  assert.equal(canonicalUrlOf("qbank-search/"), "https://isui.ren/tool/qbank-search/");

  const single = buildNavModel(
    [{ slug: "qbank-search", title: "QBank Search", category: "utility", entry: "index.html" }],
    "qbank-search/",
  );
  assert.deepEqual(single.nodes, [
    { id: "tool:qbank-search", label: "qbank-search", href: "qbank-search/" },
  ]);
  assert.deepEqual(single.activeIds, ["tool:qbank-search"]);
  assert.deepEqual(single.expandedIds, []);

  assert.deepEqual(buildBreadcrumbs(single.nodes, "", "./"), []);
  const singleCrumbs = buildBreadcrumbs(single.nodes, "qbank-search/", "../");
  assert.deepEqual(
    singleCrumbs.map((c) => c.label),
    ["qbank-search"],
  );
  const crumbsHtml = renderBreadcrumbsHtml(singleCrumbs);
  assert.equal(
    crumbsHtml,
    '<span class="current-crumb" aria-current="page">qbank-search</span>',
  );

  const multi = buildNavModel(
    [
      { slug: "a", title: "Tool A", category: "utility", entry: "index.html" },
      { slug: "b", title: "Tool B", category: "dev", entry: "index.html" },
    ],
    "b/",
  );
  assert.deepEqual(multi.activeIds, ["tool:b"]);
  assert.deepEqual(multi.expandedIds, []);
  assert.deepEqual(collectActive(multi.nodes, ""), { activeIds: [], expandedIds: [] });

  const navHtml = renderNavHtml(multi.nodes, "b/", "../");
  assert.match(navHtml, /class="drawer-nav-item" data-node-id="tool:a"/);
  assert.match(navHtml, /class="drawer-nav-item active" data-node-id="tool:b"/);
  assert.equal(navHtml.includes("cat:dev"), false);
  assert.match(DRAWER_SYNC_JS, /function collectActive\(/);
  assert.match(DRAWER_SYNC_JS, /assets\/nav-structure\.json/);
});

test("hub stylesheet consumes shirone-reader M3E tokens with subgrid and content-visibility", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "src", "hub.css"), "utf8");
  assert.match(css, /var\(--md-sys-color-primary\)/);
  assert.match(css, /var\(--md-sys-color-surface-container-low\)/);
  assert.match(css, /grid-template-rows:\s*subgrid;/);
  assert.match(css, /content-visibility:\s*auto;/);
});
