#!/usr/bin/env node
/**
 * Zero-bundler build for qbank-practice.
 * Produces BOTH:
 *   1. Embeddable assets: dist/qbank-practice.js (ESM), dist/qbank-practice.iife.js,
 *      and dist/qbank-practice.css
 *   2. Standalone demo page: dist/index.html + dist/tool.js + dist/tool.css
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToolShell } from "shirone-reader/shell";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function stripModuleSyntaxForBrowser(js: string): string {
  const lines = js.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let skipImport = false;
  let skipExportBlock = false;

  for (const line of lines) {
    if (skipImport) {
      if (/from\s+["'][^"']+["']\s*;?\s*$/.test(line)) skipImport = false;
      continue;
    }
    if (skipExportBlock) {
      if (/\}\s*(?:from\s+["'][^"']+["'])?\s*;?\s*$/.test(line)) skipExportBlock = false;
      continue;
    }
    if (/^\s*import\s+(?:type\s+)?["'][^"']+["']\s*;?\s*$/.test(line)) continue;
    if (/^\s*import\s+/.test(line)) {
      if (!/from\s+["'][^"']+["']\s*;?\s*$/.test(line)) skipImport = true;
      continue;
    }
    if (/^\s*export\s*\{/.test(line)) {
      if (!/\}\s*(?:from\s+["'][^"']+["'])?\s*;?\s*$/.test(line)) skipExportBlock = true;
      continue;
    }
    if (/^\s*export\s+default\s+/.test(line)) {
      out.push(line.replace(/^(\s*)export\s+default\s+/, "$1"));
      continue;
    }
    out.push(
      line.replace(/^(\s*)export\s+(?=(?:async\s+)?function\b|const\b|let\b|var\b|class\b)/, "$1"),
    );
  }
  return out.join("\n");
}

function copyReaderAssets(destRoot: string): void {
  const pkgDir = path.join(ROOT, "node_modules", "shirone-reader");
  if (!fs.existsSync(pkgDir)) {
    throw new Error("shirone-reader not found in tools/qbank-practice/node_modules; run pnpm --dir tools/qbank-practice install");
  }
  const dest = path.join(destRoot, "assets", "shirone-reader");
  fs.mkdirSync(dest, { recursive: true });
  for (const rel of ["src/shirone-reader.css", "src/math.css", "src/shirone-reader.js", "LICENSE"]) {
    fs.copyFileSync(path.join(pkgDir, rel), path.join(dest, path.basename(rel)));
  }
}

function buildCoreSource(): string {
  const parts: string[] = [];
  for (const file of ["practice-core.js", "practice-ui.js"]) {
    const raw = fs.readFileSync(path.join(ROOT, "web", file), "utf8");
    parts.push(`/* --- web/${file} --- */\n${stripModuleSyntaxForBrowser(raw)}`);
  }
  return parts.join("\n");
}

function build(): void {
  const outDir = path.join(ROOT, "dist");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const coreSrc = buildCoreSource();
  const exportsList =
    "createQbankPractice, shouldAutoMountPractice, getPracticeDirective, isToolShell, normalizeMode, isObjectiveCorrect, sameIndexSet, isCatalogLink, stripIndexFields, fnv1aHash, computeStats, buildJsonl, buildProgressKey, buildModeKey, normalizeSiteRoot";

  // 1. Embeddable ES module
  const esmBundle = `// qbank-practice ES module (zero runtime dependencies)\n${coreSrc}\nexport { ${exportsList} };\n`;
  fs.writeFileSync(path.join(outDir, "qbank-practice.js"), esmBundle, "utf8");

  // 2. Embeddable IIFE (window.QbankPractice + opt-in auto-init via data-qbank-practice-auto)
  const iifeBundle = `(() => {\n"use strict";\n${coreSrc}\nconst api = { ${exportsList} };\nglobalThis.QbankPractice = api;\nconst cur = typeof document !== "undefined" ? document.currentScript : null;\nconst body = typeof document !== "undefined" ? document.body : null;\nconst autoEl = cur && cur.hasAttribute("data-qbank-practice-auto") ? cur : (body && body.hasAttribute("data-qbank-practice-auto") ? body : null);\nif (autoEl && !globalThis.qbankPractice) {\n  const force = autoEl.hasAttribute("data-force");\n  if (force || shouldAutoMountPractice(document)) {\n    const mountSel = autoEl.getAttribute("data-header-mount") || ".top-bar-right";\n    globalThis.qbankPractice = createQbankPractice({\n      siteRoot: autoEl.getAttribute("data-site-root") || (body && body.getAttribute("data-site-root")) || "/",\n      downloadPrefix: autoEl.getAttribute("data-download-prefix") || "",\n      headerMount: mountSel ? document.querySelector(mountSel) : null,\n      force,\n    });\n  }\n}\n})();\n`;
  fs.writeFileSync(path.join(outDir, "qbank-practice.iife.js"), iifeBundle, "utf8");

  // 3. Embeddable stylesheet
  const practiceCss = fs.readFileSync(path.join(ROOT, "web", "qbank-practice.css"), "utf8");
  fs.writeFileSync(path.join(outDir, "qbank-practice.css"), practiceCss, "utf8");

  // 4. Standalone demo page
  const standaloneJs = `(() => {\n"use strict";\n${coreSrc}\nconst mount = document.getElementById("qp-demo-header-mount");\nglobalThis.qbankPractice = createQbankPractice({\n  siteRoot: "/tool/qbank-practice",\n  headerMount: mount,\n  force: true,\n});\n})();\n`;
  fs.writeFileSync(path.join(outDir, "tool.js"), standaloneJs, "utf8");

  const standaloneCss = `${fs.readFileSync(path.join(ROOT, "web", "standalone.css"), "utf8")}\n${practiceCss}`;
  fs.writeFileSync(path.join(outDir, "tool.css"), standaloneCss, "utf8");

  const fragmentHtml = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const html = renderToolShell({
    lang: "zh-CN",
    title: "qbank-practice · 练习运行时",
    description:
      "零运行时依赖的 0/N 实时进度分体按钮、4 态答案控制、单选/多选/判断/主观自评与 JSONL 复制下载/暂存对接运行时。",
    siteTitle: "isui.ren工具库",
    siteHomeHref: "../",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "qbank-practice/" },
    nav: [{ label: "qbank-practice", href: "./", active: true }],
    breadcrumbs: [{ label: "qbank-practice" }],
    stylesheets: ["./assets/shirone-reader/shirone-reader.css", "./tool.css"],
    headHtml:
      '<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="https://isui.ren/tool/qbank-practice/">\n  <link rel="icon" href="../favicon.svg" type="image/svg+xml">',
    contentHtml: fragmentHtml,
    footerHtml:
      '<div class="qpractice-foot"><span>MPL-2.0</span><span aria-hidden="true">·</span><a href="./LICENSE" target="_blank" rel="noopener noreferrer">LICENSE</a><span aria-hidden="true">·</span><span>zero runtime deps</span></div>',
    scripts: ["./assets/shirone-reader/shirone-reader.js", "./tool.js"],
  });

  const bootScript =
    '<script>(function(){try{var r=document.documentElement,m=localStorage.getItem("theme")||(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");r.setAttribute("data-theme",m==="dark"?"dark":"light");var h=localStorage.getItem("theme-hue");if(h!==null&&/^\\d+$/.test(h)){r.style.setProperty("--hue",h);r.style.setProperty("--primary-h",h);}var f=localStorage.getItem("site-font-size");if(f!==null&&/^\\d+$/.test(f)){var fn=Math.max(14,Math.min(25,parseInt(f,10)));r.style.fontSize=fn+"px";r.style.setProperty("--base-font-size",fn+"px");}var w=localStorage.getItem("shirone-sidebar-width");if(w!==null&&/^\\d+$/.test(w)&&window.innerWidth>860){var wn=parseInt(w,10);if(wn>=240&&wn<=580)r.style.setProperty("--sidebar-width",wn+"px");}}catch(e){}})();</script>';
  const withBoot = html.replace(/(<link\b[^>]*\brel="stylesheet")/i, `${bootScript}\n  $1`);

  fs.writeFileSync(path.join(outDir, "index.html"), withBoot, "utf8");
  fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(outDir, "LICENSE"));
  copyReaderAssets(outDir);
}

build();
console.log("Built qbank-practice -> dist/");
