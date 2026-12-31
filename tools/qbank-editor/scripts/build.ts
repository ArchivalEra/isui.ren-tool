#!/usr/bin/env node
/**
 * Zero-bundler TypeScript/ESM build for qbank-editor.
 * Reuses qbank-search's normalize/parser/rich-renderer/preview CSS, shirone-reader shell,
 * and local KaTeX (.woff2) assets so the built slot is 100% standalone and offline-ready.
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
    throw new Error("shirone-reader not found in tools/qbank-editor/node_modules; run pnpm --dir tools/qbank-editor install");
  }
  const dest = path.join(destRoot, "assets", "shirone-reader");
  fs.mkdirSync(dest, { recursive: true });
  for (const rel of ["src/shirone-reader.css", "src/math.css", "src/shirone-reader.js", "LICENSE"]) {
    fs.copyFileSync(path.join(pkgDir, rel), path.join(dest, path.basename(rel)));
  }
}

function copyKatexAssets(destRoot: string): void {
  const katexDist = path.join(ROOT, "node_modules", "katex", "dist");
  if (!fs.existsSync(katexDist)) {
    throw new Error("katex not found in tools/qbank-editor/node_modules; run pnpm --dir tools/qbank-editor install");
  }
  const assetsDir = path.join(destRoot, "assets", "katex");
  const fontsDir = path.join(assetsDir, "fonts");
  fs.mkdirSync(fontsDir, { recursive: true });

  fs.copyFileSync(path.join(katexDist, "katex.min.js"), path.join(assetsDir, "katex.min.js"));
  const katexLicense = path.join(ROOT, "node_modules", "katex", "LICENSE");
  if (fs.existsSync(katexLicense)) {
    fs.copyFileSync(katexLicense, path.join(assetsDir, "LICENSE"));
  }

  const cssRaw = fs.readFileSync(path.join(katexDist, "katex.min.css"), "utf8");
  const cssWoff2Only = cssRaw.replace(/src:([^;}]+)/g, (_m, srcList: string) => {
    const woff2 = srcList
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.includes(".woff2"));
    return woff2.length > 0 ? `src:${woff2.join(",")}` : `src:${srcList}`;
  });
  fs.writeFileSync(path.join(assetsDir, "katex.min.css"), cssWoff2Only, "utf8");

  const srcFonts = path.join(katexDist, "fonts");
  for (const name of fs.readdirSync(srcFonts)) {
    if (name.endsWith(".woff2")) {
      fs.copyFileSync(path.join(srcFonts, name), path.join(fontsDir, name));
    }
  }
}

function resolveQbankSearchDir(): string {
  const installed = path.join(ROOT, "node_modules", "qbank-search");
  if (!fs.existsSync(path.join(installed, "web", "rich.js"))) {
    throw new Error("qbank-search (with web/rich.js) not found in tools/qbank-editor/node_modules; run pnpm --dir tools/qbank-editor install");
  }
  return installed;
}

function buildWebSlot(): void {
  const qsearchDir = resolveQbankSearchDir();
  const outDir = path.join(ROOT, "dist");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const chunks: string[] = ['(() => {\n"use strict";'];
  for (const file of ["normalize.ts", "parser.ts"]) {
    const raw = fs.readFileSync(path.join(qsearchDir, "src", file), "utf8");
    chunks.push(`/* --- qbank-search/src/${file} --- */\n${stripModuleSyntaxForBrowser(stripTs(raw))}`);
  }
  const richRaw = fs.readFileSync(path.join(qsearchDir, "web", "rich.js"), "utf8");
  chunks.push(`/* --- qbank-search/web/rich.js --- */\n${stripModuleSyntaxForBrowser(richRaw)}`);
  for (const file of ["image-utils.js", "table-utils.js", "app.js"]) {
    const raw = fs.readFileSync(path.join(ROOT, "web", file), "utf8");
    chunks.push(`/* --- web/${file} --- */\n${stripModuleSyntaxForBrowser(raw)}`);
  }
  chunks.push("})();\n");

  const fragmentHtml = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const html = renderToolShell({
    lang: "zh-CN",
    title: "qbank-editor · 题库编辑器",
    description:
      "纯前端零后端结构化 JSONL 题库编辑器：粘贴/拖拽图片离线转 WebP 或 SVG（配图槽折叠防卡顿）、可视化表格编辑器（支持 Excel/飞书粘贴与双向回读）、KaTeX 实时预览与严格 validateJsonlRecord 校验。",
    siteTitle: "isui.ren工具库",
    siteHomeHref: "../",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "qbank-editor/" },
    nav: [{ label: "qbank-editor", href: "./", active: true }],
    breadcrumbs: [{ label: "qbank-editor" }],
    stylesheets: [
      "./assets/shirone-reader/shirone-reader.css",
      "./assets/shirone-reader/math.css",
      "./assets/katex/katex.min.css",
      "./qbank-preview.css",
      "./tool.css",
    ],
    headHtml:
      '<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="https://isui.ren/tool/qbank-editor/">\n  <link rel="icon" href="../favicon.svg" type="image/svg+xml">',
    contentHtml: fragmentHtml,
    footerHtml:
      '<div class="qeditor-foot"><span>MPL-2.0</span><span aria-hidden="true">·</span><a href="./LICENSE" target="_blank" rel="noopener noreferrer">LICENSE</a><span aria-hidden="true">·</span><span>qbank-search schema</span><span aria-hidden="true">·</span><span>local-only editing</span></div>',
    scripts: [
      "./assets/shirone-reader/shirone-reader.js",
      "./assets/katex/katex.min.js",
      "./tool.js",
    ],
  });

  const bootScript =
    '<script>(function(){try{var r=document.documentElement,m=localStorage.getItem("theme")||(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");r.setAttribute("data-theme",m==="dark"?"dark":"light");var h=localStorage.getItem("theme-hue");if(h!==null&&/^\\d+$/.test(h)){r.style.setProperty("--hue",h);r.style.setProperty("--primary-h",h);}var f=localStorage.getItem("site-font-size");if(f!==null&&/^\\d+$/.test(f)){var fn=Math.max(14,Math.min(25,parseInt(f,10)));r.style.fontSize=fn+"px";r.style.setProperty("--base-font-size",fn+"px");}var w=localStorage.getItem("shirone-sidebar-width");if(w!==null&&/^\\d+$/.test(w)&&window.innerWidth>860){var wn=parseInt(w,10);if(wn>=240&&wn<=580)r.style.setProperty("--sidebar-width",wn+"px");}}catch(e){}})();</script>';
  const withBoot = html
    .replace(/(<link\b[^>]*\brel="stylesheet")/i, `${bootScript}\n  $1`)
    .replace(
      /(<script\b[^>]*src="\.\/assets\/katex\/katex\.min\.js"[^>]*)\s+defer\b/i,
      "$1",
    );

  fs.writeFileSync(path.join(outDir, "tool.js"), chunks.join("\n"), "utf8");
  fs.copyFileSync(path.join(qsearchDir, "web", "tool.css"), path.join(outDir, "qbank-preview.css"));
  fs.copyFileSync(path.join(ROOT, "web", "tool.css"), path.join(outDir, "tool.css"));
  fs.writeFileSync(path.join(outDir, "index.html"), withBoot, "utf8");
  fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(outDir, "LICENSE"));
  copyReaderAssets(outDir);
  copyKatexAssets(outDir);
}

buildWebSlot();
console.log("Built qbank-editor -> dist/");
