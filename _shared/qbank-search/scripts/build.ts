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
import {
  checkSearchLocaleCoverage,
  getSearchFallbackChain,
  normalizeSearchLocale,
  parseSearchLocaleJson,
} from "../web/i18n.js";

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
    throw new Error("shirone-reader not found in _shared/qbank-search/node_modules; run pnpm --dir _shared/qbank-search install");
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
    throw new Error("katex not found in _shared/qbank-search/node_modules; run pnpm --dir _shared/qbank-search install");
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

const READER_KEYS = new Set([
  "expandAll",
  "collapseAll",
  "copied",
  "copyFailed",
  "moduleContent",
  "moduleShell",
  "moduleJs",
  "listSep",
  "detailOpen",
  "detailClose",
  "staleMessage",
  "showAnswers",
  "hideAnswers",
  "answerCount",
  "answerMenuLabel",
  "answerHidden",
  "answerCollapsed",
  "answerExpanded",
  "hueLabel",
]);
const ANSWER_COUNT_PLURAL_RE = /^answerCount\.(zero|one|two|few|many|other)$/;

function escapeHtmlText(value: string): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeHtmlAttr(value: string): string {
  return escapeHtmlText(value).replaceAll('"', "&quot;");
}

function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

function setHtmlAttr(openTag: string, attrName: string, attrVal: string): string {
  const escaped = escapeHtmlAttr(attrVal);
  const re = new RegExp(`(^|\\s)${attrName}=(?:"[^"]*"|'[^']*')`);
  if (re.test(openTag)) {
    return openTag.replace(re, (_m, lead: string) => `${lead}${attrName}="${escaped}"`);
  }
  return openTag.replace(/\s*(\/?>)$/, (_m, close: string) => ` ${attrName}="${escaped}"${close}`);
}

function localizeFragmentHtml(html: string, lookup: (key: string) => string): string {
  let out = html.replace(
    /<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*\bdata-i18n(-html)?="([^"]+)"[^>]*)>([\s\S]*?)<\/\1>/g,
    (_m, tag: string, attrs: string, isHtml: string | undefined, key: string) => {
      const value = lookup(key);
      const body = isHtml ? value : escapeHtmlText(value);
      return `<${tag}${attrs}>${body}</${tag}>`;
    },
  );
  const attrPairs: Array<[string, string]> = [
    ["data-i18n-placeholder", "placeholder"],
    ["data-i18n-aria-label", "aria-label"],
    ["data-i18n-title", "title"],
  ];
  out = out.replace(/<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g, (openTag) => {
    let tag = openTag;
    for (const [dataAttr, targetAttr] of attrPairs) {
      const re = new RegExp(`\\b${dataAttr}="([^"]+)"`);
      const match = re.exec(tag);
      if (match) {
        tag = setHtmlAttr(tag, targetAttr, lookup(match[1]));
      }
    }
    return tag;
  });
  return out;
}

function splitShellAndToolMessages(messages: Record<string, string>): {
  shellMessages: Record<string, string>;
  toolMessages: Record<string, string>;
} {
  const shellMessages: Record<string, string> = Object.create(null);
  const toolMessages: Record<string, string> = Object.create(null);
  for (const [key, value] of Object.entries(messages)) {
    if (key.startsWith("shell.") || READER_KEYS.has(key) || ANSWER_COUNT_PLURAL_RE.test(key)) {
      shellMessages[key] = value;
    } else {
      toolMessages[key] = value;
    }
  }
  return { shellMessages, toolMessages };
}

function parseLocaleCliArgs(argv: string[]): { lang: string; localePath: string } {
  let rawLang = "en-US";
  let localePath = "";
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--lang" && argv[i + 1]) rawLang = argv[++i];
    else if (argv[i] === "--locale" && argv[i + 1]) localePath = path.resolve(argv[++i]);
  }
  return { lang: normalizeSearchLocale(rawLang), localePath };
}

function findBundledLocaleFile(lang: string): string {
  for (const candidate of getSearchFallbackChain(lang)) {
    if (candidate === "en-US") continue;
    const p = path.join(ROOT, "locales", `${candidate}.json`);
    if (fs.existsSync(p)) return p;
  }
  return "";
}

function buildWebSlot(): void {
  const { lang, localePath } = parseLocaleCliArgs(process.argv.slice(2));
  const baseEnPath = path.join(ROOT, "locales", "en-US.json");
  const baseEnRaw = fs.readFileSync(baseEnPath, "utf8");
  const { messages: baseEnMessages } = parseSearchLocaleJson(baseEnRaw, "en-US.json");

  const resolvedLocalePath = localePath || (lang !== "en-US" ? findBundledLocaleFile(lang) : "");
  let rawLocaleJson = "";
  let toolMessages: Record<string, string> = Object.create(null);
  let shellLocaleJson = "";

  if (resolvedLocalePath) {
    rawLocaleJson = fs.readFileSync(resolvedLocalePath, "utf8");
    const parsed = parseSearchLocaleJson(rawLocaleJson, path.basename(resolvedLocalePath));
    const split = splitShellAndToolMessages(parsed.messages);
    toolMessages = split.toolMessages;
    if (localePath && Object.keys(split.shellMessages).length > 0) {
      shellLocaleJson = JSON.stringify(split.shellMessages);
    }
    if (Object.keys(toolMessages).length > 0) {
      const cov = checkSearchLocaleCoverage(baseEnMessages, toolMessages, lang);
      for (const msg of cov.warnings) {
        console.warn(msg);
      }
    }
  }

  const hasToolMessages = Object.keys(toolMessages).length > 0;
  const localeBootJson = shellLocaleJson
    ? (hasToolMessages ? JSON.stringify(toolMessages) : "")
    : rawLocaleJson;
  const shouldEmitLocaleBoot = Boolean(lang !== "en-US" || (localePath && hasToolMessages));
  const localeBootPayload = localeBootJson ? { lang, localeJson: localeBootJson } : { lang };
  const localeBoot = shouldEmitLocaleBoot
    ? `<script>globalThis.QBANK_SEARCH_LOCALE=${serializeForScript(localeBootPayload)};</script>\n  `
    : "";

  const outDir = path.join(ROOT, "dist");
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const chunks: string[] = ['(() => {\n"use strict";'];
  for (const file of ["normalize.ts", "parser.ts", "search.ts"]) {
    const raw = fs.readFileSync(path.join(ROOT, "src", file), "utf8");
    chunks.push(`/* --- src/${file} --- */\n${stripModuleSyntaxForBrowser(stripTs(raw))}`);
  }
  chunks.push(`/* --- locales/en-US.json --- */\nglobalThis.__QBANK_SEARCH_BASE_EN_US__ = ${serializeForScript(baseEnMessages)};`);
  const i18nRaw = fs.readFileSync(path.join(ROOT, "web", "i18n.js"), "utf8");
  chunks.push(`/* --- web/i18n.js --- */\n${stripModuleSyntaxForBrowser(i18nRaw)}`);
  const richRaw = fs.readFileSync(path.join(ROOT, "web", "rich.js"), "utf8");
  chunks.push(`/* --- web/rich.js --- */\n${stripModuleSyntaxForBrowser(richRaw)}`);
  const appRaw = fs.readFileSync(path.join(ROOT, "web", "app.js"), "utf8");
  chunks.push(appRaw);
  chunks.push("})();\n");

  const fragmentHtml = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const localizedFragment = localizeFragmentHtml(
    fragmentHtml,
    (key) => (Object.prototype.hasOwnProperty.call(toolMessages, key) ? toolMessages[key] : (baseEnMessages[key] ?? key)),
  );
  const shellOptions: Parameters<typeof renderToolShell>[0] & { localeJson?: string } = {
    lang,
    ...(shellLocaleJson ? { localeJson: shellLocaleJson } : {}),
    title: "qbank-search | isui.ren-tool",
    description:
      "Local-only strict JSONL (.jsonl / .jsonl.txt) question-bank search tool with ?src= loading, drag-and-drop import, offline KaTeX, Markdown tables, image lightbox, and Anki export.",
    siteTitle: "isui.ren-tool",
    siteHomeHref: "../",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "qbank-search/", "data-lang": lang },
    nav: [{ label: "qbank-search", href: "./", active: true }],
    breadcrumbs: [{ label: "qbank-search" }],
    stylesheets: [
      "./assets/shirone-reader/shirone-reader.css",
      "./assets/shirone-reader/math.css",
      "./assets/katex/katex.min.css",
      "./tool.css",
    ],
    headHtml:
      `${localeBoot}<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="https://isui.ren/tool/qbank-search/">\n  <link rel="icon" href="../favicon.svg" type="image/svg+xml">`,
    contentHtml: localizedFragment,
    footerHtml:
      '<div class="qsearch-foot"><span>MPL-2.0</span><span aria-hidden="true">·</span><a href="./LICENSE" target="_blank" rel="noopener noreferrer">LICENSE</a><span aria-hidden="true">·</span><span>shirone-reader (MIT)</span><span aria-hidden="true">·</span><span>local-only parsing</span></div>',
    scripts: [
      "./assets/shirone-reader/shirone-reader.js",
      "./assets/katex/katex.min.js",
      "./tool.js",
    ],
  };
  const html = renderToolShell(shellOptions);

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
