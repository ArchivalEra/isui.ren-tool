#!/usr/bin/env node
/**
 * Zero-bundler TypeScript build for qbank-search.
 * Uses shirone-reader/shell (renderToolShell) directly and copies shirone-reader + KaTeX (.woff2)
 * locally so the built tool slot stays 100% standalone and offline-ready.
 */

import fs from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderToolShell } from "shirone-reader/shell";
import { parseBankJsonl } from "../src/parser.ts";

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

function rewriteTsImportsForNode(js: string, isBin = false): string {
  return js.replace(
    /(\bfrom\s+["'])(\.\.?\/[^"']+)\.ts(["'])/g,
    (_, pre: string, spec: string, post: string) => {
      const rewritten = isBin ? spec.replace(/^\.\.\/src\//, "./") : spec;
      return `${pre}${rewritten}.js${post}`;
    },
  );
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

function buildNodePackage(): void {
  const outDir = path.join(ROOT, "dist-node");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const srcFiles = ["normalize.ts", "parser.ts", "search.ts", "format.ts", "index.ts"];
  for (const file of srcFiles) {
    const raw = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
    const js = rewriteTsImportsForNode(stripTs(raw), false);
    fs.writeFileSync(path.join(outDir, file.replace(/\.ts$/, ".js")), js, "utf8");
  }

  const cliRaw = fs.readFileSync(path.join(ROOT, "bin", "qbank-search.ts"), "utf8");
  const cliJs = rewriteTsImportsForNode(stripTs(cliRaw), true);
  const cliOut = path.join(outDir, "qbank-search.js");
  fs.writeFileSync(cliOut, cliJs, "utf8");
  fs.chmodSync(cliOut, 0o755);
}

function copyReaderAssets(destRoot: string): void {
  const pkgDir = path.join(ROOT, "node_modules", "shirone-reader");
  if (!fs.existsSync(pkgDir)) {
    throw new Error("shirone-reader not found in tools/qbank-search/node_modules; run pnpm --dir tools/qbank-search install");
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
    throw new Error("katex not found in tools/qbank-search/node_modules; run pnpm --dir tools/qbank-search install");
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

function buildWebSlot(): void {
  const outDir = path.join(ROOT, "dist");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const chunks: string[] = ['(() => {\n"use strict";'];
  for (const file of ["normalize.ts", "parser.ts", "search.ts"]) {
    const raw = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
    chunks.push(`/* --- src/${file} --- */\n${stripModuleSyntaxForBrowser(stripTs(raw))}`);
  }
  const richRaw = fs.readFileSync(path.join(ROOT, "web", "rich.js"), "utf8");
  chunks.push(`/* --- web/rich.js --- */\n${stripModuleSyntaxForBrowser(richRaw)}`);
  const appRaw = fs.readFileSync(path.join(ROOT, "web", "app.js"), "utf8");
  chunks.push(appRaw);
  chunks.push("})();\n");

  const fragmentHtml = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const html = renderToolShell({
    lang: "zh-CN",
    title: "qbank-search · 自定义题库",
    description:
      "纯前端严格 JSONL 题库检索工具（.jsonl / .jsonl.txt，不解析自由文本），支持 ?src= 直链加载、本地拖入、离线 KaTeX 公式、Markdown 表格、图片灯箱与 Anki 导出。",
    siteTitle: "isui.ren工具库",
    siteHomeHref: "../",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "qbank-search/" },
    nav: [{ label: "qbank-search", href: "./", active: true }],
    breadcrumbs: [{ label: "qbank-search" }],
    stylesheets: [
      "./assets/shirone-reader/shirone-reader.css",
      "./assets/shirone-reader/math.css",
      "./assets/katex/katex.min.css",
      "./tool.css",
    ],
    headHtml:
      '<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="https://isui.ren/tool/qbank-search/">\n  <link rel="icon" href="../favicon.svg" type="image/svg+xml">',
    contentHtml: fragmentHtml,
    footerHtml:
      '<div class="qsearch-foot"><span>MPL-2.0</span><span aria-hidden="true">·</span><a href="./LICENSE" target="_blank" rel="noopener noreferrer">LICENSE</a><span aria-hidden="true">·</span><span>shirone-reader (MIT)</span><span aria-hidden="true">·</span><span>local-only parsing</span></div>',
    scripts: [
      "./assets/shirone-reader/shirone-reader.js",
      "./assets/katex/katex.min.js",
      "./tool.js",
    ],
  });

  const bootScript =
    '<script>(function(){try{var r=document.documentElement,m=localStorage.getItem("theme")||(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");r.setAttribute("data-theme",m==="dark"?"dark":"light");var h=localStorage.getItem("theme-hue");if(h!==null&&/^\\d+$/.test(h)){r.style.setProperty("--hue",h);r.style.setProperty("--primary-h",h);}var f=localStorage.getItem("site-font-size");if(f!==null&&/^\\d+$/.test(f)){var fn=Math.max(14,Math.min(25,parseInt(f,10)));r.style.fontSize=fn+"px";r.style.setProperty("--base-font-size",fn+"px");}var w=localStorage.getItem("shirone-sidebar-width");if(w!==null&&/^\\d+$/.test(w)&&window.innerWidth>860){var wn=parseInt(w,10);if(wn>=240&&wn<=580)r.style.setProperty("--sidebar-width",wn+"px");}}catch(e){}})();</script>';
  const withBoot = html.replace(/(<link\b[^>]*\brel="stylesheet")/i, `${bootScript}\n  $1`);

  fs.writeFileSync(path.join(outDir, "tool.js"), chunks.join("\n"), "utf8");
  fs.copyFileSync(path.join(ROOT, "web", "tool.css"), path.join(outDir, "tool.css"));
  fs.writeFileSync(path.join(outDir, "index.html"), withBoot, "utf8");
  fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(outDir, "LICENSE"));
  const subPath = path.join(ROOT, "subscription.jsonl");
  const subRaw = fs.existsSync(subPath) ? fs.readFileSync(subPath, "utf8") : "";
  parseBankJsonl(subRaw);
  fs.writeFileSync(path.join(outDir, "subscription.jsonl"), subRaw, "utf8");
  copyReaderAssets(outDir);
  copyKatexAssets(outDir);
}

buildNodePackage();
buildWebSlot();
console.log("Built qbank-search -> dist-node/ and dist/");
