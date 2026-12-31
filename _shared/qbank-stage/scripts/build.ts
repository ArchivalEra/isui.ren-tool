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
import {
  checkStageLocaleCoverage,
  getStageFallbackChain,
  normalizeStageLocale,
  parseStageLocaleJson,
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
    throw new Error("shirone-reader not found in _shared/qbank-stage/node_modules; run pnpm --dir _shared/qbank-stage install");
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
    throw new Error("qbank-search not found in _shared/qbank-stage/node_modules; run pnpm --dir _shared/qbank-stage install");
  }
  return installed;
}

function buildSharedCoreSource(qsearchDir: string): string {
  const parts: string[] = [];
  for (const file of ["normalize.ts", "parser.ts"]) {
    const raw = fs.readFileSync(path.join(qsearchDir, "src", file), "utf8");
    parts.push(`/* --- qbank-search/src/${file} --- */\n${stripModuleSyntaxForBrowser(stripTs(raw))}`);
  }
  for (const file of ["i18n.js", "stage-core.js", "stage-ui.js"]) {
    const raw = fs.readFileSync(path.join(ROOT, "web", file), "utf8");
    parts.push(`/* --- web/${file} --- */\n${stripModuleSyntaxForBrowser(raw)}`);
  }
  return parts.join("\n");
}

function parseLocaleCliArgs(argv: string[]): { lang: string; localePath: string; outDir: string } {
  let rawLang = "en-US";
  let localePath = "";
  let outDir = path.join(ROOT, "dist");
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === "--lang" && argv[i + 1]) rawLang = argv[++i];
    else if (argv[i] === "--locale" && argv[i + 1]) localePath = path.resolve(argv[++i]);
    else if (argv[i] === "--out" && argv[i + 1]) outDir = path.resolve(argv[++i]);
  }
  return { lang: normalizeStageLocale(rawLang), localePath, outDir };
}

function resolveBuiltinLocalePath(lang: string): string {
  for (const candidate of getStageFallbackChain(lang)) {
    if (candidate === "en-US") break;
    const p = path.join(ROOT, "locales", `${candidate}.json`);
    if (fs.existsSync(p)) return p;
  }
  return "";
}

function escapeAttr(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function escapeText(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function localizeFragmentHtml(html: string, messages: Record<string, string>): string {
  let out = html.replace(/<([a-zA-Z0-9-]+)([^>]*?)>/g, (full, tag: string, rawAttrs: string) => {
    let attrs = rawAttrs;
    for (const [dataAttr, targetAttr] of [
      ["data-i18n-placeholder", "placeholder"],
      ["data-i18n-aria-label", "aria-label"],
      ["data-i18n-title", "title"],
    ]) {
      const m = new RegExp(`(?:^|\\s)${dataAttr}="([^"]+)"`).exec(attrs);
      if (m && Object.prototype.hasOwnProperty.call(messages, m[1])) {
        const esc = escapeAttr(messages[m[1]]);
        const re = new RegExp(`(^|\\s)${targetAttr}=(?:"[^"]*"|'[^']*')`);
        attrs = re.test(attrs)
          ? attrs.replace(re, (_m, p1: string) => `${p1}${targetAttr}="${esc}"`)
          : attrs.replace(/\s*(\/?)$/, (_m, slash: string) => ` ${targetAttr}="${esc}"${slash ? ` ${slash}` : ""}`);
      }
    }
    return attrs === rawAttrs ? full : `<${tag}${attrs}>`;
  });
  out = out.replace(
    /<([a-zA-Z0-9-]+)([^>]*\sdata-i18n="([^"]+)"[^>]*)>([\s\S]*?)<\/\1>/g,
    (full, tag: string, attrs: string, key: string) =>
      Object.prototype.hasOwnProperty.call(messages, key) ? `<${tag}${attrs}>${escapeText(messages[key])}</${tag}>` : full,
  );
  out = out.replace(
    /<([a-zA-Z0-9-]+)([^>]*\sdata-i18n-html="([^"]+)"[^>]*)>([\s\S]*?)<\/\1>/g,
    (full, tag: string, attrs: string, key: string) =>
      Object.prototype.hasOwnProperty.call(messages, key) ? `<${tag}${attrs}>${messages[key]}</${tag}>` : full,
  );
  return out;
}

const SHELL_LOCALE_KEYS = new Set([
  "expandAll", "collapseAll", "copied", "copyFailed", "moduleContent", "moduleShell", "moduleJs",
  "listSep", "detailOpen", "detailClose", "staleMessage", "showAnswers", "hideAnswers",
  "answerCount", "answerMenuLabel", "answerHidden", "answerCollapsed", "answerExpanded", "hueLabel",
]);
const SHELL_ANSWER_COUNT_PLURAL_RE = /^answerCount\.(zero|one|two|few|many|other)$/;

function isShellLocaleKey(key: string): boolean {
  return key.startsWith("shell.") || SHELL_LOCALE_KEYS.has(key) || SHELL_ANSWER_COUNT_PLURAL_RE.test(key);
}

function splitLocaleMessages(
  messages: Record<string, string>,
): { shellMessages: Record<string, string>; toolMessages: Record<string, string> } {
  const shellMessages: Record<string, string> = {};
  const toolMessages: Record<string, string> = {};
  for (const [k, v] of Object.entries(messages)) {
    if (isShellLocaleKey(k)) {
      shellMessages[k] = v;
    } else {
      toolMessages[k] = v;
    }
  }
  return { shellMessages, toolMessages };
}

function extractShellLocaleJson(messages: Record<string, string>): string | undefined {
  const { shellMessages } = splitLocaleMessages(messages);
  return Object.keys(shellMessages).length > 0 ? JSON.stringify(shellMessages) : undefined;
}

function build(): void {
  const qsearchDir = resolveQbankSearchDir();
  const baseParsed = parseStageLocaleJson(
    fs.readFileSync(path.join(ROOT, "locales", "en-US.json"), "utf8"),
    "en-US.json",
  );
  const baseEnMessages: Record<string, string> = baseParsed.messages;
  const baseBanner = `globalThis.__QBANK_STAGE_BASE_EN_US__ = ${JSON.stringify(baseEnMessages)};`;

  const { lang, localePath, outDir } = parseLocaleCliArgs(process.argv.slice(2));
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const coreSrc = `${baseBanner}\n${buildSharedCoreSource(qsearchDir)}`;
  const exportsList =
    "createQbankStage, createStagingStore, createStageI18n, normalizeStageLocale, getStageFallbackChain, findDuplicateJsonKeys, parseStageLocaleJson, checkStageLocaleCoverage, applyStageI18n, parseAndValidateJsonl, normalizeSiteRoot, stagingStorageKey, stripQbankFence, validateJsonlRecord";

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

  const resolvedLocalePath = localePath || (lang !== "en-US" ? resolveBuiltinLocalePath(lang) : "");
  const rawLocaleJson = resolvedLocalePath ? fs.readFileSync(resolvedLocalePath, "utf8") : "";
  let mergedMessages = baseEnMessages;
  let toolLocaleJson = "";
  let shellLocaleJson: string | undefined;
  if (rawLocaleJson) {
    const label = resolvedLocalePath || `${lang}.json`;
    const parsed = parseStageLocaleJson(rawLocaleJson, label);
    let toolMessages: Record<string, string>;
    if (localePath) {
      const { shellMessages, toolMessages: splitTool } = splitLocaleMessages(parsed.messages);
      toolMessages = splitTool;
      toolLocaleJson = Object.keys(toolMessages).length > 0 ? JSON.stringify(toolMessages) : "";
      shellLocaleJson = extractShellLocaleJson(shellMessages);
    } else {
      toolMessages = parsed.messages;
      toolLocaleJson = rawLocaleJson;
    }
    if (Object.keys(toolMessages).length > 0) {
      const cov = checkStageLocaleCoverage(baseEnMessages, toolMessages, lang);
      for (const w of cov.warnings) console.warn(w);
      mergedMessages = { ...baseEnMessages, ...toolMessages };
    }
  }
  const localeBoot = toolLocaleJson
    ? `<script>globalThis.QBANK_STAGE_LOCALE=${JSON.stringify({ lang, localeJson: toolLocaleJson }).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029")};</script>\n  `
    : "";
  const fragmentHtml = localizeFragmentHtml(
    fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8"),
    mergedMessages,
  );
  const html = renderToolShell({
    lang,
    ...(shellLocaleJson ? { localeJson: shellLocaleJson } : {}),
    title: "qbank-stage | isui.ren-tool",
    description:
      "Zero-coupling, site-root-anchored JSONL staging area backed by qbank-search strict validation and cross-tab storage sync.",
    siteTitle: "isui.ren-tool",
    siteHomeHref: "../",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "qbank-stage/", "data-site-root": "/tool", "data-lang": lang },
    nav: [{ label: "qbank-stage", href: "./", active: true }],
    breadcrumbs: [{ label: "qbank-stage" }],
    stylesheets: ["./assets/shirone-reader/shirone-reader.css", "./tool.css"],
    headHtml:
      `${localeBoot}<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="https://isui.ren/tool/qbank-stage/">\n  <link rel="icon" href="../favicon.svg" type="image/svg+xml">`,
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
