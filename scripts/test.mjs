#!/usr/bin/env node
/**
 * Self-contained node:test suite for scripts/build.mjs, nav-structure.mjs, and render.mjs.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  buildSite,
  copyTree,
  loadServeManifest,
  validateAssetRule,
  validatePageEntry,
} from "./build.mjs";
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
  urlSegmentsOf,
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

test("validatePageEntry enforces route safety, non-served prefixes, 5-way label match, and license file", () => {
  withTempDir((dir) => {
    writeFile(path.join(dir, "_shared", "qbank-search", "dist", "index.html"), "<h1>old</h1>");
    writeFile(path.join(dir, "_shared", "qbank-search", "package.json"), JSON.stringify({ license: "MPL-2.0" }));
    writeFile(path.join(dir, "_shared", "qbank-search", "LICENSE"), "MPL-2.0");

    const custom = validatePageEntry(
      {
        route: "工具包/自定义题库/",
        label: "自定义题库",
        source: "_shared/qbank-search",
        publishDir: "dist",
        summary: "Custom route decoupled from package name.",
        category: "utility",
        status: "ready",
        build: ["pnpm", "build"],
        test: ["pnpm", "test"],
        updated: "2026-12-31",
        featured: true,
      },
      { repoRoot: dir },
    );
    assert.equal(custom.sitePath, "工具包/自定义题库/");
    assert.equal(custom.destDir, "工具包/自定义题库");
    assert.equal(custom.slug, "qbank-search");
    assert.equal(custom.label, "自定义题库");
    assert.equal(custom.license, "MPL-2.0");

    // Reject label != URL segment
    assert.throws(() =>
      validatePageEntry(
        { route: "qbank-search/", label: "自定义题库", source: "_shared/qbank-search", publishDir: "dist", summary: "x" },
        { repoRoot: dir },
      ),
    );
    // Reject underscore/dot non-served segments & reserved names
    assert.throws(() =>
      validatePageEntry(
        { route: "_shared/qbank-search/", label: "qbank-search", source: "_shared/qbank-search", publishDir: "dist", summary: "x" },
        { repoRoot: dir },
      ),
    );
    assert.throws(() =>
      validatePageEntry(
        { route: "assets/foo/", label: "foo", source: "_shared/qbank-search", publishDir: "dist", summary: "x" },
        { repoRoot: dir },
      ),
    );
    // Reject escaping source
    assert.throws(() =>
      validatePageEntry(
        { route: "demo/", label: "demo", source: "../outside", publishDir: "dist", summary: "x" },
        { repoRoot: dir },
      ),
    );
    // Reject non-root license without LICENSE file
    writeFile(path.join(dir, "_shared", "nolic", "index.html"), "ok");
    writeFile(path.join(dir, "_shared", "nolic", "package.json"), JSON.stringify({ license: "MIT" }));
    assert.throws(() =>
      validatePageEntry(
        { route: "nolic/", label: "nolic", source: "_shared/nolic", summary: "x" },
        { repoRoot: dir },
      ),
    );

    // Asset rule validation
    const asset = validateAssetRule(
      { from: "_shared/shirone-reader", to: "assets/shirone-reader", files: ["LICENSE"] },
      { repoRoot: dir },
    );
    assert.equal(asset.to, "assets/shirone-reader");
    assert.throws(() =>
      validateAssetRule({ from: "_shared/x", to: "_bad", files: ["a.js"] }, { repoRoot: dir }),
    );
  });
});

test("copyTree applies skipNames and skipDirs recursively", () => {
  withTempDir((dir) => {
    const src = path.join(dir, "src");
    const dest = path.join(dir, "dest");
    writeFile(path.join(src, "index.html"), "ok");
    writeFile(path.join(src, "sub", "pages.json"), "{}");
    writeFile(path.join(src, "sub", "keep.js"), "1");
    writeFile(path.join(src, "node_modules", "pkg", "index.js"), "secret");
    copyTree(src, dest, {
      skipNames: new Set(["pages.json"]),
      skipDirs: new Set(["node_modules"]),
    });
    assert.ok(fs.existsSync(path.join(dest, "index.html")));
    assert.ok(fs.existsSync(path.join(dest, "sub", "keep.js")));
    assert.equal(fs.existsSync(path.join(dest, "sub", "pages.json")), false);
    assert.equal(fs.existsSync(path.join(dest, "node_modules")), false);
  });
});

test("loadServeManifest never auto-discovers unwhitelisted _shared directories", () => {
  withTempDir((dir) => {
    writeFile(path.join(dir, "_shared", "secret-pkg", "dist", "index.html"), "hidden");
    writeFile(path.join(dir, "_shared", "alpha", "dist", "index.html"), "alpha");
    const manifestPath = path.join(dir, "site", "pages.json");
    writeFile(
      manifestPath,
      JSON.stringify({
        schema: 1,
        assets: [],
        pages: [
          { route: "alpha/", label: "alpha", source: "_shared/alpha", publishDir: "dist", summary: "ok" },
          { route: "broken/", label: "wrong-label", source: "_shared/alpha", publishDir: "dist", summary: "bad" },
        ],
      }),
    );

    assert.throws(() => loadServeManifest(manifestPath, { repoRoot: dir }));
    const partial = loadServeManifest(manifestPath, { repoRoot: dir, allowPartial: true });
    assert.deepEqual(
      partial.pages.map((p) => p.sitePath),
      ["alpha/"],
    );
    assert.equal(partial.errors.length, 1);
    assert.equal(partial.pages.some((p) => p.slug === "secret-pkg"), false);
  });
});

test("buildSite enforces serve whitelist, custom route 5-way stamping, LKG preservation, and hides _shared", () => {
  withTempDir((dir) => {
    const outDir = path.join(dir, "dist");
    const lkgDir = path.join(dir, "lkg");
    const siteDir = path.join(dir, "site");
    const manifestPath = path.join(siteDir, "pages.json");

    fs.cpSync(path.join(REPO_ROOT, "site"), siteDir, { recursive: true });
    writeFile(path.join(dir, "README.md"), "# isui.ren-tool\n\nHome body.\n");
    writeFile(path.join(dir, "_shared", "unlisted", "dist", "index.html"), "MUST NOT BE SERVED");
    writeFile(
      path.join(dir, "_shared", "reader", "src", "shirone-reader.css"),
      ":root{--md-sys-color-primary:#000}",
    );
    writeFile(path.join(dir, "_shared", "reader", "src", "shirone-reader.js"), "// reader");
    writeFile(path.join(dir, "_shared", "reader", "LICENSE"), "MIT");
    writeFile(
      path.join(dir, "_shared", "pkg-a", "dist", "index.html"),
      '<!doctype html><html><head><title>OLD</title></head><body><div class="m3-drawer"><div class="drawer-header-toolbar"></div><span class="sidebar-brand-text">OLD</span><div class="drawer-nav-scroll-area"></div><div id="sidebar-resizer"></div></div><nav class="top-bar-breadcrumbs"></nav><a class="sidebar-brand" href="./"></a><a class="top-bar-mobile-title" href="./">OLD</a><button id="drawer-toggle">☰</button><button id="drawer-collapse-btn">×</button><button id="palette-toggle">Aa</button><h1 id="bank-title">OLD H1</h1><link rel="canonical" href="https://old.example/"></body></html>',
    );
    writeFile(path.join(dir, "_shared", "pkg-a", "package.json"), JSON.stringify({ license: "MPL-2.0" }));
    writeFile(path.join(dir, "_shared", "pkg-a", "LICENSE"), "MPL-2.0");

    writeFile(
      manifestPath,
      JSON.stringify({
        schema: 1,
        siteTitle: "isui.ren-tool",
        assets: [
          {
            from: "_shared/reader",
            to: "assets/shirone-reader",
            files: ["src/shirone-reader.css", "src/shirone-reader.js", "LICENSE"],
          },
        ],
        pages: [
          {
            route: "自定义页/",
            label: "自定义页",
            source: "_shared/pkg-a",
            publishDir: "dist",
            summary: "Decoupled route <test>.",
          },
          {
            route: "flaky/",
            label: "wrong",
            source: "_shared/pkg-a",
            publishDir: "dist",
            summary: "Broken entry.",
          },
        ],
      }),
    );

    const res = buildSite({
      manifestPath,
      siteDir,
      outDir,
      repoRoot: dir,
      lkgDir,
      allowPartial: true,
      generatedAt: "2026-12-31T00:00:00.000Z",
    });

    assert.equal(res.errors.length, 1);
    assert.equal(fs.existsSync(path.join(outDir, "_shared")), false);
    assert.equal(fs.existsSync(path.join(outDir, "unlisted")), false);
    assert.equal(fs.existsSync(path.join(outDir, "pages.json")), false);
    assert.ok(fs.existsSync(path.join(outDir, "自定义页", "index.html")));

    const pageHtml = fs.readFileSync(path.join(outDir, "自定义页", "index.html"), "utf8");
    assert.match(pageHtml, /<title>自定义页 \| isui\.ren-tool<\/title>/);
    assert.match(pageHtml, /<h1 id="bank-title">自定义页<\/h1>/);
    assert.match(pageHtml, /data-site-path="自定义页\/"/);
    assert.match(pageHtml, /data-path="自定义页\/"/);
    assert.match(pageHtml, /<span class="current-crumb" aria-current="page">自定义页<\/span>/);
  });
});

test("repository build emits serve-whitelisted dist with 5-way unity and zero _shared leakage", () => {
  withTempDir((dir) => {
    const outDir = path.join(dir, "dist");
    const res = buildSite({ outDir, generatedAt: "2026-12-31T00:00:00.000Z" });
    assert.equal(fs.existsSync(path.join(outDir, "_shared")), false);
    assert.equal(fs.existsSync(path.join(outDir, "shirone-reader")), false);
    assert.equal(fs.existsSync(path.join(outDir, "pages.json")), false);
    assert.ok(fs.existsSync(path.join(outDir, "assets", "shirone-reader", "shirone-reader.css")));
    assert.ok(fs.existsSync(path.join(outDir, "assets", "shirone-reader", "shirone-reader.js")));
    assert.ok(fs.existsSync(path.join(outDir, "assets", "shirone-reader", "LICENSE")));
    assert.ok(fs.existsSync(path.join(outDir, "hub.css")));
    assert.ok(res.pages.some((t) => t.sitePath === "qbank-search/"));
    assert.ok(fs.existsSync(path.join(outDir, "qbank-search", "index.html")));
    assert.ok(fs.existsSync(path.join(outDir, "qbank-search", "LICENSE")));
    assert.ok(fs.existsSync(path.join(outDir, "qbank-search", "assets", "katex", "katex.min.js")));
    assert.equal(fs.existsSync(path.join(outDir, "qbank-search", "node_modules")), false);

    const html = fs.readFileSync(path.join(outDir, "index.html"), "utf8");
    assert.match(html, new RegExp(`<title>${SITE_TITLE}</title>`));
    assert.match(html, new RegExp(`<h1[^>]*>${SITE_TITLE}</h1>`));
    assert.match(html, new RegExp(`<span class="sidebar-brand-text">${SITE_TITLE}</span>`));
    assert.match(html, /href="\.\/qbank-search\/"/);
    assert.match(html, /data-root="\.\/"/);
    assert.match(html, /data-site-path=""/);
    assert.match(html, /data-node-id="page:qbank-search"/);
    assert.match(html, /data-path="qbank-search\/"/);
    assert.match(html, /aria-label="Breadcrumb"/);
    assert.match(html, /src="\.\/assets\/drawer-sync\.js"/);
    assert.ok(
      html.indexOf('localStorage.getItem("theme")') !== -1 &&
        html.indexOf('localStorage.getItem("theme")') < html.indexOf('rel="stylesheet"'),
      "hub must run synchronous theme boot script before first stylesheet",
    );
    assert.match(html, /id="drawer-toggle"[^>]*><svg/);
    assert.match(html, /id="drawer-collapse-btn"[^>]*><svg/);
    assert.match(html, /id="palette-toggle"[^>]*><svg/);
    assert.match(html, /<img class="site-title-icon" src="\.\/assets\/favicon\/brand\.webp"/);
    assert.equal(html.split('class="site-title-icon"').length - 1, 1);
    assert.equal(html.includes('<div class="site-footer">'), false);
    assert.equal(/isui\.ren\/(heart|repo|Mijo)\//.test(html), false);

    for (const page of res.pages) {
      const pHtml = fs.readFileSync(path.join(outDir, page.destDir, page.entry), "utf8");
      assert.match(pHtml, new RegExp(`<title>${page.label} \\| ${SITE_TITLE}</title>`));
      assert.match(pHtml, new RegExp(`<h1[^>]*>${page.label}</h1>`));
      assert.match(pHtml, new RegExp(`data-site-path="${page.sitePath}"`));
      assert.match(
        pHtml,
        new RegExp(`<span class="current-crumb" aria-current="page">${page.label}</span>`),
      );
      assert.equal(/isui\.ren\/(heart|repo|Mijo)\//.test(pHtml), false);
    }

    const navJson = JSON.parse(fs.readFileSync(path.join(outDir, "assets", "nav-structure.json"), "utf8"));
    assert.equal(navJson.v, 1);
    assert.deepEqual(navJson.nodes, [
      { id: "page:qbank-editor", label: "qbank-editor", href: "qbank-editor/" },
      { id: "page:qbank-search", label: "qbank-search", href: "qbank-search/" },
      { id: "page:qbank-practice", label: "qbank-practice", href: "qbank-practice/" },
      { id: "page:qbank-stage", label: "qbank-stage", href: "qbank-stage/" },
    ]);

    assert.match(renderMarkdown("<script>bad</script>\n\n[x](javascript:alert(1))"), /&lt;script&gt;/);
    assert.equal(renderMarkdown("[x](javascript:alert(1))").includes("javascript:"), false);
    assert.match(renderToolPage({ tools: [], generatedAt: res.generatedAt }), /No pages listed/);
    assert.match(renderNotFoundPage(), /Back to \/tool\//);
  });
});

test("nav-structure supports flat and nested routes with strict URL-segment trails", () => {
  assert.equal(sitePathOf("", "index.html"), "");
  assert.equal(sitePathOf("qbank-search", "index.html"), "qbank-search/");
  assert.equal(sitePathOf("工具包/自定义题库/", "index.html"), "工具包/自定义题库/");
  assert.equal(sitePathOf("calc", "app.html"), "calc/app.html");
  assert.deepEqual(urlSegmentsOf("工具包/自定义题库/"), ["工具包", "自定义题库"]);
  assert.equal(rootRelOf(""), "./");
  assert.equal(rootRelOf("qbank-search/"), "../");
  assert.equal(rootRelOf("工具包/自定义题库/"), "../../");
  assert.equal(canonicalUrlOf("qbank-search/"), "https://isui.ren/tool/qbank-search/");

  const nested = buildNavModel(
    [{ route: "工具包/自定义题库/", label: "自定义题库", slug: "qbank-search", entry: "index.html" }],
    "工具包/自定义题库/",
  );
  assert.deepEqual(nested.nodes, [
    {
      id: "group:工具包",
      label: "工具包",
      children: [{ id: "page:工具包/自定义题库", label: "自定义题库", href: "工具包/自定义题库/" }],
    },
  ]);
  assert.deepEqual(nested.activeIds, ["page:工具包/自定义题库"]);
  assert.deepEqual(nested.expandedIds, ["group:工具包"]);
  assert.deepEqual(
    buildBreadcrumbs(nested.nodes, "工具包/自定义题库/", "../../").map((c) => c.label),
    ["工具包", "自定义题库"],
  );
  assert.equal(
    renderBreadcrumbsHtml(buildBreadcrumbs(nested.nodes, "qbank-search/", "../", "qbank-search")),
    '<span class="current-crumb" aria-current="page">qbank-search</span>',
  );

  const navHtml = renderNavHtml(nested.nodes, "工具包/自定义题库/", "../../");
  assert.match(navHtml, /data-node-id="group:工具包"/);
  assert.match(navHtml, /class="drawer-nav-item active" data-node-id="page:工具包\/自定义题库"/);
  assert.deepEqual(collectActive(nested.nodes, ""), { activeIds: [], expandedIds: [] });
  assert.match(DRAWER_SYNC_JS, /function collectActive\(/);
  assert.match(DRAWER_SYNC_JS, /assets\/nav-structure\.json/);
});

test("hub stylesheet consumes shirone-reader M3E tokens with subgrid and content-visibility", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "site", "hub.css"), "utf8");
  assert.match(css, /var\(--md-sys-color-primary\)/);
  assert.match(css, /var\(--md-sys-color-surface-container-low\)/);
  assert.match(css, /grid-template-rows:\s*subgrid;/);
  assert.match(css, /content-visibility:\s*auto;/);
});
