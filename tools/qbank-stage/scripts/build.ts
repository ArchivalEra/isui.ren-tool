#!/usr/bin/env node
/**
 * Zero-bundler TypeScript/ESM build for qbank-stage.
 * Produces BOTH:
 *   1. Standalone tool page: dist/index.html + tool.js + tool.css (+ shirone-reader shell)
 *   2. Embeddable host assets: dist/qbank-stage.js (ESM), dist/qbank-stage.iife.js (window.QbankStage),
 *      and dist/qbank-stage.css
 */

import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToolShell } from "shirone-reader/shell";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function isErasedLineOnly(rawLine: string, strippedLine: string): boolean {
  if (strippedLine.trim() !== "") return false;
  return rawLine.trim() !== "";
}

function collapseErasedWhitespace(raw: string, stripped: string): string {
  if (raw.length !== stripped.length) return stripped;
  const rawLines = raw.split("\n");
  const strLines = stripped.split("\n");
  const outLines: string[] = [];

  for (let li = 0; li < rawLines.length; li += 1) {
    const rLine = rawLines[li];
    const sLine = strLines[li];
    if (isErasedLineOnly(rLine, sLine)) continue;
    if (rLine === sLine) {
      outLines.push(sLine);
      continue;
    }

    let out = "";
    let i = 0;
    while (i < sLine.length) {
      if (sLine[i] !== " " && sLine[i] !== "\t") {
        out += sLine[i];
        i += 1;
        continue;
      }
      const start = i;
      let hasErased = false;
      let firstErasedChar = "";
      while (i < sLine.length && (sLine[i] === " " || sLine[i] === "\t")) {
        if (rLine[i] !== sLine[i]) {
          if (!hasErased) firstErasedChar = rLine[i];
          hasErased = true;
        }
        i += 1;
      }
      const run = sLine.slice(start, i);
      if (!hasErased) {
        out += run;
        continue;
      }
      const next = i < sLine.length ? sLine[i] : "";
      const prev = out.length > 0 ? out[out.length - 1] : "";
      if (next === "") continue;
      if (next === "," || next === ";" || next === ")" || next === "]") continue;
      if (prev === "(" || prev === "[") continue;
      if (next === "(" && firstErasedChar === "<") continue;
      if (start === 0) {
        out += run.replace(/ +$/, "");
        continue;
      }
      out += " ";
    }
    outLines.push(out);
  }
  return outLines.join("\n");
}

function stripTs(code: string): string {
  const normalized = code.replace(/\r\n?/g, "\n");
  const stripped = stripTypeScriptTypes(normalized, { mode: "strip" });
  return collapseErasedWhitespace(normalized, stripped);
}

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
    throw new Error("shirone-reader not found in tools/qbank-stage/node_modules; run pnpm --dir tools/qbank-stage install");
  }
  const dest = path.join(destRoot, "assets", "shirone-reader");
  fs.mkdirSync(dest, { recursive: true });
  for (const rel of ["src/shirone-reader.css", "src/math.css", "src/shirone-reader.js", "LICENSE"]) {
    fs.copyFileSync(path.join(pkgDir, rel), path.join(dest, path.basename(rel)));
  }
}

function resolveQbankSearchDir(): string {
  const installed = path.join(ROOT, "node_modules", "qbank-search");
  if (!fs.existsSync(path.join(installed, "src", "parser.ts"))) {
    throw new Error("qbank-search not found in tools/qbank-stage/node_modules; run pnpm --dir tools/qbank-stage install");
  }
  return installed;
}

function buildSharedCoreSource(qsearchDir: string): string {
  const parts: string[] = [];
  for (const file of ["normalize.ts", "parser.ts"]) {
    const raw = fs.readFileSync(path.join(qsearchDir, "src", file), "utf8");
    parts.push(`/* --- qbank-search/src/${file} --- */\n${stripModuleSyntaxForBrowser(stripTs(raw))}`);
  }
  for (const file of ["stage-core.js", "stage-ui.js"]) {
    const raw = fs.readFileSync(path.join(ROOT, "web", file), "utf8");
    parts.push(`/* --- web/${file} --- */\n${stripModuleSyntaxForBrowser(raw)}`);
  }
  return parts.join("\n");
}

function build(): void {
  const qsearchDir = resolveQbankSearchDir();
  const outDir = path.join(ROOT, "dist");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const coreSrc = buildSharedCoreSource(qsearchDir);
  const exportsList =
    "createQbankStage, createStagingStore, parseAndValidateJsonl, normalizeSiteRoot, stagingStorageKey, stripQbankFence, validateJsonlRecord";

  // 1. Embeddable ES module
  const esmBundle = `// qbank-stage ES module (zero runtime dependencies; reuses qbank-search validateJsonlRecord)\n${coreSrc}\nexport { ${exportsList} };\n`;
  fs.writeFileSync(path.join(outDir, "qbank-stage.js"), esmBundle, "utf8");

  // 2. Embeddable IIFE (window.QbankStage + opt-in auto-init via data-qbank-stage-auto)
  const iifeBundle = `(() => {\n"use strict";\n${coreSrc}\nconst api = { ${exportsList} };\nglobalThis.QbankStage = api;\nconst cur = typeof document !== "undefined" ? document.currentScript : null;\nconst body = typeof document !== "undefined" ? document.body : null;\nconst autoEl = cur && cur.hasAttribute("data-qbank-stage-auto") ? cur : (body && body.hasAttribute("data-qbank-stage-auto") ? body : null);\nif (autoEl && !globalThis.qbankStage) {\n  const mountSel = autoEl.getAttribute("data-header-mount") || "";\n  globalThis.qbankStage = createQbankStage({\n    siteRoot: autoEl.getAttribute("data-site-root") || (body && body.getAttribute("data-site-root")) || "/",\n    editorUrl: autoEl.getAttribute("data-editor-url") || "",\n    searchUrl: autoEl.getAttribute("data-search-url") || "",\n    downloadName: autoEl.getAttribute("data-download-name") || "qbank-staging.jsonl",\n    headerMount: mountSel ? document.querySelector(mountSel) : null,\n  });\n}\n})();\n`;
  fs.writeFileSync(path.join(outDir, "qbank-stage.iife.js"), iifeBundle, "utf8");

  // 3. Embeddable stylesheet
  const stageCss = fs.readFileSync(path.join(ROOT, "web", "qbank-stage.css"), "utf8");
  fs.writeFileSync(path.join(outDir, "qbank-stage.css"), stageCss, "utf8");

  // 4. Standalone page bundle (dist/tool.js + dist/tool.css + dist/index.html)
  const standaloneJs = `(() => {\n"use strict";\n${coreSrc}\nconst mount = document.getElementById("qbank-stage-inline");\nif (mount) {\n  const siteRoot = new URLSearchParams(globalThis.location?.search || "").get("siteRoot") || document.body?.getAttribute("data-site-root") || "/";\n  globalThis.qbankStage = createQbankStage({\n    siteRoot,\n    editorUrl: "../qbank-editor/",\n    searchUrl: "../qbank-search/",\n    inlineMount: mount,\n  });\n}\n})();\n`;
  fs.writeFileSync(path.join(outDir, "tool.js"), standaloneJs, "utf8");

  const standaloneCss = `${fs.readFileSync(path.join(ROOT, "web", "standalone.css"), "utf8")}\n${stageCss}`;
  fs.writeFileSync(path.join(outDir, "tool.css"), standaloneCss, "utf8");

  const fragmentHtml = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const html = renderToolShell({
    lang: "zh-CN",
    title: "qbank-stage · JSONL 暂存区",
    description:
      "零耦合站根锚定 JSONL 暂存区：支持独立页管理与轻量可嵌入 JS/CSS，复用 qbank-search 的 validateJsonlRecord 严格校验，按 id 去重覆盖并支持跨标签页 storage 同步。",
    siteTitle: "isui.ren工具库",
    siteHomeHref: "../",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "qbank-stage/", "data-site-root": "/tool" },
    nav: [{ label: "qbank-stage", href: "./", active: true }],
    breadcrumbs: [{ label: "qbank-stage" }],
    stylesheets: ["./assets/shirone-reader/shirone-reader.css", "./tool.css"],
    headHtml:
      '<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="https://isui.ren/tool/qbank-stage/">\n  <link rel="icon" href="../favicon.svg" type="image/svg+xml">',
    contentHtml: fragmentHtml,
    footerHtml:
      '<div class="qstage-foot"><span>MPL-2.0</span><span aria-hidden="true">·</span><a href="./LICENSE" target="_blank" rel="noopener noreferrer">LICENSE</a><span aria-hidden="true">·</span><span>qbank-search schema</span><span aria-hidden="true">·</span><span>same-origin localStorage</span></div>',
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
console.log("Built qbank-stage -> dist/");
