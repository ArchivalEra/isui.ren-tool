import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { encodeSvgDataUrl, safeImageUrl } from "qbank-search/web/rich.js";
import {
  applyEditorI18n,
  checkEditorLocaleCoverage,
  createEditorI18n,
  findDuplicateJsonKeys,
  getEditorFallbackChain,
  normalizeEditorLocale,
  parseEditorLocaleJson,
} from "../web/i18n.js";
import {
  buildImageSnippet,
  collapseDataImages,
  estimateDataUrlBytes,
  expandFigureTokens,
  extractFigureRefs,
  replaceFigureRef,
  sanitizeAltText,
} from "../web/image-utils.js";
import {
  buildMatrixLatex,
  createEmptyTable,
  escapeTableCell,
  findTableAtCursor,
  parseClipboardTable,
  parseMarkdownTableLines,
  serializeMarkdownTable,
  transposeTable,
} from "../web/table-utils.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

test("image-utils collapses data:image payloads into fig:N slots and expands losslessly", () => {
  const slots = new Map();
  const nextId = { value: 1 };
  const svgUrl = encodeSvgDataUrl('<svg xmlns="http://www.w3.org/2000/svg"><text>(a)</text></svg>');
  assert.equal(svgUrl.includes("("), false);
  assert.equal(svgUrl.includes(")"), false);
  assert.equal(safeImageUrl(svgUrl), svgUrl);

  const raw = `题干\n![电路图](${svgUrl})\n重复\n![同图](${svgUrl})`;
  const collapsed = collapseDataImages(raw, slots, nextId);
  assert.equal(slots.size, 1);
  assert.equal(collapsed.includes("data:image/"), false);
  assert.match(collapsed, /!\[电路图\]\(fig:1\)/);
  assert.match(collapsed, /!\[同图\]\(fig:1\)/);

  const expanded = expandFigureTokens(collapsed, slots);
  assert.equal(expanded, raw);

  const refs = extractFigureRefs(collapsed);
  assert.equal(refs.length, 2);
  assert.equal(refs[0].standalone, true);
  assert.equal(refs[0].isSlot, true);

  const updated = replaceFigureRef(collapsed, refs[0], "新图注", "fig:1", true);
  assert.match(updated, /!\[新图注\]\(fig:1\)/);

  assert.equal(sanitizeAltText("a]\nb"), "a） b");
  assert.ok(estimateDataUrlBytes(svgUrl) > 30);
  assert.equal(buildImageSnippet("图", "fig:1", true, "前文", "后文"), "\n![图](fig:1)\n");
});

test("table-utils round-trips GFM tables, preserves math pipes, parses TSV, transposes, and builds matrices", () => {
  assert.equal(escapeTableCell("a | b"), "a \\| b");
  assert.equal(escapeTableCell("$|x| + 1$"), "$|x| + 1$");
  assert.equal(escapeTableCell("第一行\n第二行"), "第一行 第二行");

  const model = {
    headers: ["参数", "符号", "绝对值"],
    aligns: ["left", "center", "right"],
    rows: [
      ["电压", "$U$", "$|u| = 12$"],
      ["备注", "a|b", "`x|y`"],
    ],
  };
  const md = serializeMarkdownTable(model);
  assert.match(md, /\| --- \| :---: \| ---: \|/);
  assert.match(md, /a\\\|b/);
  assert.match(md, /`x\|y`/);
  assert.match(md, /\$\|u\| = 12\$/);

  const doc = `前文\n\n${md}\n\n后文`;
  const found = findTableAtCursor(doc, doc.indexOf("电压"));
  assert.ok(found);
  assert.deepEqual(found.model.headers, model.headers);
  assert.deepEqual(found.model.aligns, model.aligns);
  assert.equal(found.model.rows[1][1], "a|b");
  assert.equal(found.model.rows[1][2], "`x|y`");
  assert.equal(findTableAtCursor(doc, 0), null);

  const pasted = parseClipboardTable("甲\t乙\t丙\n1\t$x^2$\t3");
  assert.ok(pasted);
  assert.deepEqual(pasted.headers, ["甲", "乙", "丙"]);
  assert.deepEqual(pasted.rows[0], ["1", "$x^2$", "3"]);

  const parsedMd = parseMarkdownTableLines(md.split("\n"));
  assert.ok(parsedMd);
  const tr = transposeTable(createEmptyTable(2, 3));
  assert.equal(tr.headers.length, 3);
  assert.equal(tr.rows.length, 2);

  assert.equal(
    buildMatrixLatex(2, 2, "pmatrix", [["1", "2"], ["3", "4"]]),
    "$$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$$",
  );
});

test("built qbank-editor bundle ships standalone assets, reuses qbank-search core, and boots cleanly in VM", () => {
  const distDir = path.join(ROOT, "dist");
  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const js = fs.readFileSync(path.join(distDir, "tool.js"), "utf8");
  const css = fs.readFileSync(path.join(distDir, "tool.css"), "utf8");

  assert.ok(fs.existsSync(path.join(distDir, "LICENSE")));
  assert.ok(fs.existsSync(path.join(distDir, "qbank-preview.css")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/shirone-reader/shirone-reader.js")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/katex/katex.min.js")));
  assert.ok(fs.readdirSync(path.join(distDir, "assets/katex/fonts")).some((f) => f.endsWith(".woff2")));

  assert.match(html, /id="image-dialog"/);
  assert.match(html, /id="img-quality"/);
  assert.match(html, /id="table-dialog"/);
  assert.match(html, /id="matrix-dialog"/);
  assert.match(html, /id="paste-dialog"/);
  assert.match(html, /role="tablist" aria-label="Editor mode"/);
  assert.match(html, /id="tab-visual"[^>]*aria-selected="true"/);
  assert.match(html, /id="panel-jsonl"[^>]*hidden/);
  assert.equal(/id="tab-(?:visual|jsonl)"[^>]*aria-controls=/.test(html), false);
  assert.match(html, /id="import-menu"/);
  assert.match(html, /id="output-menu"/);
  assert.match(html, /id="import-jsonl-btn"[^>]*>Open \.jsonl file</);
  assert.match(html, /id="paste-jsonl-btn"[^>]*>Paste text</);
  assert.match(html, /id="copy-line-jsonl-btn"[^>]*>Copy line JSONL</);
  assert.match(html, /id="copy-all-jsonl-btn"[^>]*>Copy all JSONL</);
  assert.match(html, /id="export-jsonl-btn"[^>]*>Download \.jsonl</);
  assert.match(html, /id="copy-md-block-btn"[^>]*>Copy as Markdown block</);
  assert.match(html, /id="dup-item-btn"[^>]*>Duplicate</);
  assert.equal(/id="copy-qbank-(?:one|all)-btn"/.test(html), false);
  assert.equal(/id="jsonl-copy-all-btn"/.test(html), false);
  assert.equal(/id="copy-raw-line-btn"/.test(html), false);
  assert.match(html, /id="prev-item-btn"/);
  assert.match(html, /id="next-item-btn"/);
  assert.match(html, /id="katex-missing-banner"/);
  assert.match(html, /<script src="\.\/assets\/katex\/katex\.min\.js"><\/script>/);
  assert.match(html, /data-slash-owner="tool"/);
  assert.match(html, /qbank-preview\.css/);

  assert.match(js, /validateJsonlRecord/);
  assert.match(js, /collapseDataImages/);
  assert.match(js, /serializeMarkdownTable/);
  assert.match(js, /encodeImageFile/);
  assert.match(js, /qbank-editor-draft-v1/);
  assert.match(js, /startViewTransition/);
  assert.match(css, /\.shirone-tool-qeditor/);
  assert.match(css, /\.editor-dialog\s*\{[^}]*margin:\s*auto/);
  assert.match(css, /\.editor-dialog\s*\{[^}]*inset:\s*0/);
  assert.match(css, /view-transition-name:\s*qeditor-mode-stage/);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
  assert.match(css, /mode-tab\[aria-selected="true"\]::after/);
  assert.match(
    css,
    /:root:not\(\[data-mode="light"\]\):not\(\[data-theme="light"\]\):not\(\[data-theme="gray"\]\):not\(\[data-theme="green"\]\):not\(\[data-theme="cream"\]\) \.shirone-tool-qeditor/,
  );

  // Lightweight VM boot smoke check: renders initial sample item, validates it, and renders KaTeX.
  const byId = new Map<string, ReturnType<typeof makeEl>>();
  const makeEl = (tag: string, id = "") => {
    const el = {
      tag,
      id,
      value: "",
      checked:
        id === "pv-hint" ||
        id === "pv-answer" ||
        id === "pv-solution" ||
        id === "pv-review" ||
        id === "img-webp-toggle" ||
        id === "jsonl-fold-figs",
      hidden: id === "panel-jsonl",
      disabled: false,
      open: false,
      selectionStart: 0,
      selectionEnd: 0,
      scrollTop: 0,
      tabIndex: 0,
      textContent: "",
      className: "",
      children: [] as unknown[],
      attrs: {} as Record<string, string>,
      listeners: {} as Record<string, Array<() => void>>,
      classList: {
        add() {},
        remove() {},
        toggle() {},
        contains() {
          return false;
        },
      },
      setAttribute(k: string, v: string) {
        this.attrs[k] = v;
      },
      getAttribute(k: string) {
        return this.attrs[k] ?? null;
      },
      addEventListener(t: string, fn: () => void) {
        (this.listeners[t] ??= []).push(fn);
      },
      appendChild(c: unknown) {
        this.children.push(c);
        return c;
      },
      append(...cs: unknown[]) {
        this.children.push(...cs);
      },
      replaceChildren(...cs: Array<{ tag?: string; children?: unknown[] }>) {
        this.children = [];
        for (const c of cs) {
          if (c && c.tag === "frag" && Array.isArray(c.children)) {
            this.children.push(...c.children);
          } else {
            this.children.push(c);
          }
        }
      },
      querySelector() {
        return null;
      },
      focus() {},
      remove() {},
      removeAttribute() {},
    };
    if (id) byId.set(id, el);
    return el;
  };

  let katexCount = 0;
  const copied: string[] = [];
  const sandbox = {
    URL,
    Blob,
    console,
    setTimeout,
    clearTimeout,
    navigator: {
      clipboard: {
        async writeText(text: string) {
          copied.push(text);
        },
      },
    },
    localStorage: {
      store: new Map<string, string>(),
      getItem(k: string) {
        return this.store.get(k) ?? null;
      },
      setItem(k: string, v: string) {
        this.store.set(k, v);
      },
      removeItem(k: string) {
        this.store.delete(k);
      },
    },
    katex: {
      render(tex: string, wrap: { textContent: string }) {
        katexCount += 1;
        wrap.textContent = `K(${tex})`;
      },
    },
    document: {
      body: makeEl("body", "body"),
      getElementById(id: string) {
        return byId.get(id) ?? makeEl("div", id);
      },
      createElement(tag: string) {
        return makeEl(tag);
      },
      createDocumentFragment() {
        return makeEl("frag");
      },
      createTextNode(text: string) {
        return { textContent: text };
      },
      querySelector() {
        return null;
      },
      querySelectorAll() {
        return [];
      },
    },
    window: {
      addEventListener() {},
      setTimeout,
    },
  };

  vm.runInNewContext(js, sandbox);
  assert.equal(byId.get("validation-badge")?.textContent, "✓ Valid");
  assert.equal(byId.get("f-id")?.value, "demo-0001");
  // The sample SVG data URL must be collapsed into a short fig:1 placeholder inside textarea.
  assert.match(String(byId.get("f-question")?.value), /\(fig:1\)/);
  assert.equal(String(byId.get("f-question")?.value).includes("data:image/"), false);
  // Expanded JSONL output must restore the real data:image/svg+xml URL.
  assert.match(String(byId.get("raw-jsonl-code")?.textContent), /data:image\/svg\+xml;charset=utf-8,/);
  assert.ok(katexCount > 0, "expected KaTeX preview rendering on initial sample item");

  // Seamless switch: Visual -> JSONL keeps fig:1 folded cleanly.
  const tabJsonl = byId.get("tab-jsonl")!;
  const tabVisual = byId.get("tab-visual")!;
  const jsonlTa = byId.get("jsonl-editor-textarea")!;
  tabJsonl.listeners.click[0]();
  assert.equal(byId.get("panel-visual")?.hidden, true);
  assert.equal(byId.get("panel-jsonl")?.hidden, false);
  assert.equal(tabJsonl.getAttribute("aria-selected"), "true");
  assert.match(String(jsonlTa.value), /\(fig:1\)/);
  assert.equal(String(jsonlTa.value).includes("data:image/"), false);

  // Add a second valid record + a broken line, place cursor on line 2, switch back to Visual.
  const line1 = String(jsonlTa.value);
  const line2 = JSON.stringify({
    id: "demo-0002",
    type: "boolean",
    question: "水星离太阳最近。",
    choices: ["正确", "错误"],
    answer: [0],
    category: "通识",
  });
  const line3 = "{broken json";
  jsonlTa.value = `${line1}\n${line2}\n${line3}`;
  jsonlTa.selectionStart = line1.length + 2;
  tabVisual.listeners.click[0]();
  assert.equal(byId.get("panel-visual")?.hidden, false);
  assert.equal(byId.get("panel-jsonl")?.hidden, true);
  assert.equal(tabVisual.getAttribute("aria-selected"), "true");
  // Cursor line 2 selects demo-0002 in Visual mode, and broken line 3 stays preserved!
  assert.equal(byId.get("f-id")?.value, "demo-0002");
  assert.equal(byId.get("item-strip")?.children.length, 3);
  assert.match(String(byId.get("editor-status")?.textContent), /1 needs fix/);

  // Prev / Next buttons navigate across entries (not reorder).
  byId.get("prev-item-btn")!.listeners.click[0]();
  assert.equal(byId.get("f-id")?.value, "demo-0001");
  byId.get("next-item-btn")!.listeners.click[0]();
  assert.equal(byId.get("f-id")?.value, "demo-0002");
  assert.equal(byId.get("katex-missing-banner")?.hidden, true);

  // Output menu actions copy pure JSONL without ```qbank fences; Markdown block is secondary.
  byId.get("copy-line-jsonl-btn")!.listeners.click[0]();
  byId.get("copy-all-jsonl-btn")!.listeners.click[0]();
  byId.get("copy-md-block-btn")!.listeners.click[0]();
  assert.equal(copied.length, 3);
  assert.equal(copied[0].includes("```"), false);
  assert.equal(JSON.parse(copied[0].trim()).id, "demo-0002");
  assert.equal(copied[1].includes("```"), false);
  assert.equal(copied[1].trim().split("\n").length, 3);
  assert.match(copied[2], /^```qbank\n/);
  assert.match(copied[2], /\n```\n$/);

  // Duplicate action clones item with toast "已创建副本".
  byId.get("dup-item-btn")!.listeners.click[0]();
  assert.equal(byId.get("item-strip")?.children.length, 4);
  assert.equal(byId.get("toast")?.textContent, "Duplicated item");
});

test("qbank-editor i18n locale packs have 100% coverage and cover every fragment data-i18n* key", () => {
  const enRaw = fs.readFileSync(path.join(ROOT, "locales", "en-US.json"), "utf8");
  const zhRaw = fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8");
  const enWarnings: string[] = [];
  const zhWarnings: string[] = [];
  const enParsed = parseEditorLocaleJson(enRaw, "en-US.json", (m) => enWarnings.push(m));
  const zhParsed = parseEditorLocaleJson(zhRaw, "zh-CN.json", (m) => zhWarnings.push(m));

  assert.deepEqual(enWarnings, []);
  assert.deepEqual(zhWarnings, []);
  assert.deepEqual(enParsed.warnings, []);
  assert.deepEqual(zhParsed.warnings, []);

  // No legacy .jsonl locale packs remain.
  assert.equal(fs.existsSync(path.join(ROOT, "locales", "en-US.jsonl")), false);
  assert.equal(fs.existsSync(path.join(ROOT, "locales", "zh-CN.jsonl")), false);

  // zh-CN coverage vs en-US (plural-aware: zh-CN only needs .other).
  const cov = checkEditorLocaleCoverage(enParsed.messages, zhParsed.messages, "zh-CN");
  assert.deepEqual(cov.missing, []);
  assert.deepEqual(cov.extra, []);
  assert.deepEqual(cov.warnings, []);
  assert.equal(Object.prototype.hasOwnProperty.call(zhParsed.messages, "editor.statusCount.one"), false);
  assert.equal(zhParsed.messages["editor.statusCount.other"], "共 {count} 题");
  assert.equal(zhParsed.messages["editor.demoCategory"], "电路");

  // All 6 type.* keys exist in both locales.
  for (const typeKey of ["type.single", "type.multi", "type.boolean", "type.fill", "type.short", "type.calc"]) {
    assert.equal(typeof enParsed.messages[typeKey], "string");
    assert.equal(typeof zhParsed.messages[typeKey], "string");
  }

  // Every data-i18n* attribute in web/fragment.html exists in locales/en-US.json.
  const fragment = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const keyRe = /\bdata-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/g;
  const fragmentKeys = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = keyRe.exec(fragment)) !== null) {
    fragmentKeys.add(m[1]);
  }
  assert.ok(fragmentKeys.size > 100, `expected >100 data-i18n* keys, got ${fragmentKeys.size}`);
  const missingInEn = [...fragmentKeys].filter(
    (k) => !Object.prototype.hasOwnProperty.call(enParsed.messages, k),
  );
  assert.deepEqual(missingInEn, []);
});

test("qbank-editor i18n helpers handle POSIX/BCP47 normalization, fallback chains, strict JSON, duplicates, coverage, and Intl.PluralRules", () => {
  // Normalization
  assert.equal(normalizeEditorLocale("en"), "en-US");
  assert.equal(normalizeEditorLocale("zh"), "zh-CN");
  assert.equal(normalizeEditorLocale("zh_CN.UTF-8@hans"), "zh-CN");
  assert.equal(normalizeEditorLocale("zh-Hant-TW"), "zh-Hant-TW");
  assert.equal(normalizeEditorLocale("fr_ca.utf8"), "fr-CA");
  assert.equal(normalizeEditorLocale("  "), "en-US");

  // Canonical fallback chains
  assert.deepEqual(getEditorFallbackChain("en-US"), ["en-US"]);
  assert.deepEqual(getEditorFallbackChain("en-GB"), ["en-GB", "en", "en-US"]);
  assert.deepEqual(getEditorFallbackChain("zh-Hant-TW"), ["zh-Hant-TW", "zh-Hant", "zh", "zh-CN", "en-US"]);
  assert.deepEqual(getEditorFallbackChain("zh_CN.UTF-8"), ["zh-CN", "zh", "en-US"]);
  assert.deepEqual(getEditorFallbackChain("fr-FR"), ["fr-FR", "fr", "en-US"]);

  // Duplicate key scanner (respects escapes, nested objects, braces inside strings)
  assert.deepEqual(findDuplicateJsonKeys('{"a":"1","b":"{a}","c":"\\"a\\"","a":"2"}'), ["a"]);
  assert.deepEqual(findDuplicateJsonKeys('{"\\u0061":"1","a":"2"}'), ["a"]);
  assert.deepEqual(findDuplicateJsonKeys('{"a":{"x":1,"x":2},"b":"ok"}'), []);

  // Strict JSON parsing
  assert.throws(() => parseEditorLocaleJson("{bad json", "bad.json"), SyntaxError);
  assert.throws(() => parseEditorLocaleJson("[]", "arr.json"), TypeError);
  assert.throws(() => parseEditorLocaleJson('"str"', "str.json"), TypeError);
  assert.throws(() => parseEditorLocaleJson("null", "null.json"), TypeError);
  assert.throws(() => parseEditorLocaleJson('{"   ":"empty"}', "empty.json"), TypeError);
  assert.throws(() => parseEditorLocaleJson('{"k":123}', "num.json"), TypeError);
  assert.throws(() => parseEditorLocaleJson('{"k":{}}', "obj.json"), TypeError);

  const dupWarns: string[] = [];
  const dupParsed = parseEditorLocaleJson('{"k":"first","k":"second"}', "dup.json", (w) => dupWarns.push(w));
  assert.equal(dupParsed.messages.k, "second");
  assert.equal(dupWarns.length, 1);
  assert.match(dupWarns[0], /duplicate key "k"/);

  // Trimmed-key duplicate collision warns cleanly
  const trimWarns: string[] = [];
  const trimParsed = parseEditorLocaleJson('{"k":"first"," k ":"second"}', "trim.json", (w) => trimWarns.push(w));
  assert.equal(trimParsed.messages.k, "second");
  assert.equal(trimWarns.length, 1);
  assert.match(trimWarns[0], /duplicate key "k"/);

  // Coverage: missing, extra, and plural-aware checks (including target-locale category validation)
  const base = {
    hello: "Hello",
    "items.one": "{count} item",
    "items.other": "{count} items",
  };
  const zhCov = checkEditorLocaleCoverage(base, { hello: "你好", "items.other": "{count} 项", bogus: "x" }, "zh-CN");
  assert.deepEqual(zhCov.missing, []);
  assert.deepEqual(zhCov.extra, ["bogus"]);
  assert.ok(zhCov.warnings.some((w) => w.includes('unknown key "bogus"')));

  const zhBadPlural = checkEditorLocaleCoverage(base, { hello: "你好", "items.other": "{count} 项", "items.few": "{count}" }, "zh-CN");
  assert.deepEqual(zhBadPlural.extra, ["items.few"]);
  assert.ok(zhBadPlural.warnings.some((w) => w.includes('unknown key "items.few"')));

  const arCov = checkEditorLocaleCoverage(
    base,
    {
      hello: "مرحبا",
      "items.zero": "0",
      "items.one": "1",
      "items.two": "2",
      "items.few": "{count} q",
      "items.many": "{count} m",
      "items.other": "{count} o",
    },
    "ar",
  );
  assert.deepEqual(arCov.missing, []);
  assert.deepEqual(arCov.extra, []);
  assert.deepEqual(arCov.warnings, []);

  const enCov = checkEditorLocaleCoverage(base, { hello: "Hi", "items.other": "{count} items" }, "en-US");
  assert.deepEqual(enCov.missing, ["items.one"]);
  assert.deepEqual(enCov.extra, []);

  // Intl.PluralRules runtime resolution (including en-US plural rules when falling back to base)
  const pluralBase = {
    ...base,
    "lines.one": "{n} line",
    "lines.other": "{n} lines",
    pair: "{a}-{b}",
  };
  const enI18n = createEditorI18n({ lang: "en-US", baseMessages: pluralBase, warn: () => {} });
  assert.equal(enI18n.t("items", { count: 1 }), "1 item");
  assert.equal(enI18n.t("items", { count: 2 }), "2 items");
  assert.equal(enI18n.t("lines", { n: 1 }), "1 line");
  assert.equal(enI18n.t("lines", { n: 0 }), "0 lines");
  // Single-pass variable interpolation & skipping undefined/null
  assert.equal(enI18n.t("pair", { a: "{b}", b: "X" }), "{b}-X");
  assert.equal(enI18n.t("pair", { a: undefined, b: null }), "{a}-{b}");

  const zhFallbackI18n = createEditorI18n({
    lang: "zh-CN",
    baseMessages: base,
    localeJson: JSON.stringify({ hello: "你好" }),
    warn: () => {},
  });
  assert.equal(zhFallbackI18n.t("items", { count: 1 }), "1 item");
  assert.equal(zhFallbackI18n.t("items", { count: 2 }), "2 items");

  const zhI18n = createEditorI18n({
    lang: "zh-CN",
    baseMessages: base,
    localeJson: JSON.stringify({ hello: "你好", "items.other": "{count} 项" }),
    warn: () => {},
  });
  assert.equal(zhI18n.t("items", { count: 1 }), "1 项");
  assert.equal(zhI18n.t("items", { count: 2 }), "2 项");
  assert.deepEqual(zhI18n.warnings, []);

  // applyEditorI18n updates textContent, innerHTML, placeholder, aria-label, title
  const makeStub = (attrName: string, key: string) => ({
    textContent: "",
    innerHTML: "",
    attrs: { [attrName]: key } as Record<string, string>,
    getAttribute(k: string) {
      return this.attrs[k] ?? null;
    },
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    },
  });
  const textEl = makeStub("data-i18n", "hello");
  const htmlEl = makeStub("data-i18n-html", "htmlKey");
  const phEl = makeStub("data-i18n-placeholder", "phKey");
  const ariaEl = makeStub("data-i18n-aria-label", "ariaKey");
  const titleEl = makeStub("data-i18n-title", "titleKey");
  const fakeRoot = {
    querySelectorAll(sel: string) {
      if (sel === "[data-i18n]") return [textEl];
      if (sel === "[data-i18n-html]") return [htmlEl];
      if (sel === "[data-i18n-placeholder]") return [phEl];
      if (sel === "[data-i18n-aria-label]") return [ariaEl];
      if (sel === "[data-i18n-title]") return [titleEl];
      return [];
    },
  };
  const stubT = (k: string) =>
    ({ hello: "你好", htmlKey: "<b>粗</b>", phKey: "占位", ariaKey: "标签", titleKey: "提示" } as Record<string, string>)[k] ?? k;
  applyEditorI18n(fakeRoot, stubT);
  assert.equal(textEl.textContent, "你好");
  assert.equal(htmlEl.innerHTML, "<b>粗</b>");
  assert.equal(phEl.attrs.placeholder, "占位");
  assert.equal(ariaEl.attrs["aria-label"], "标签");
  assert.equal(titleEl.attrs.title, "提示");
});

test("qbank-editor build --lang zh-CN localizes static fragment HTML and restores default en-US build", () => {
  const buildScript = path.join(ROOT, "scripts", "build.ts");
  const indexHtmlPath = path.join(ROOT, "dist", "index.html");
  try {
    execFileSync(process.execPath, [buildScript, "--lang", "zh-CN"], { cwd: ROOT, stdio: "pipe" });
    const zhHtml = fs.readFileSync(indexHtmlPath, "utf8");
    assert.match(zhHtml, /<html lang="zh-CN"/);
    assert.match(zhHtml, /data-lang="zh-CN"/);
    assert.match(zhHtml, /globalThis\.QBANK_EDITOR_LOCALE=/);
    assert.match(zhHtml, /新建题目/);
    assert.match(zhHtml, /可视化表单/);
    assert.equal(zhHtml.includes(">New item<"), false);
    assert.equal(zhHtml.includes(">Visual form<"), false);
    // Ensure placeholder attribute replacement didn't duplicate placeholder on single-quoted textarea.
    const jsonlTaMatch = /<textarea[^>]*id="jsonl-editor-textarea"[^>]*>/.exec(zhHtml);
    assert.ok(jsonlTaMatch);
    assert.equal((jsonlTaMatch[0].match(/(?:^|\s)placeholder=/g) || []).length, 1);
    // Ensure $$...$$ is preserved verbatim in static HTML placeholders (Finding #6).
    const qTaMatch = /<textarea[^>]*id="f-question"[^>]*>/.exec(zhHtml);
    assert.ok(qTaMatch);
    assert.match(qTaMatch[0], /placeholder="[^"]*\$\$\.\.\.\$\$[^"]*"/);
    const expTaMatch = /<textarea[^>]*id="f-explanation"[^>]*>/.exec(zhHtml);
    assert.ok(expTaMatch);
    assert.match(expTaMatch[0], /placeholder="[^"]*\$\$\.\.\.\$\$[^"]*"/);

    // Custom --locale with shell.* + answerCount.* splits cleanly without false unknown key warnings (Finding #3).
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "qeditor-locale-"));
    const customLocalePath = path.join(tmpDir, "custom.json");
    try {
      const zhMsgs = JSON.parse(fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8"));
      const customPayload = {
        ...zhMsgs,
        "shell.nav": "导航测试",
        "answerCount.one": "{count} 个答案",
        "answerCount.other": "{count} 个答案",
        "answerCount.bogus": "invalid",
      };
      fs.writeFileSync(customLocalePath, JSON.stringify(customPayload), "utf8");
      const res = spawnSync(
        process.execPath,
        [buildScript, "--lang", "zh-CN", "--locale", customLocalePath],
        { cwd: ROOT, encoding: "utf8" },
      );
      assert.equal(res.status, 0, res.stderr);
      assert.equal(res.stderr.includes('unknown key "shell.nav"'), false, `unexpected warning: ${res.stderr}`);
      assert.equal(res.stderr.includes('unknown key "answerCount.one"'), false, `unexpected warning: ${res.stderr}`);
      assert.equal(res.stderr.includes('unknown key "answerCount.other"'), false, `unexpected warning: ${res.stderr}`);
      assert.equal(res.stderr.includes('unknown key "answerCount.bogus"'), true, `expected warning for answerCount.bogus: ${res.stderr}`);
      const customHtml = fs.readFileSync(indexHtmlPath, "utf8");
      assert.match(customHtml, /<html lang="zh-CN"/);
      assert.match(customHtml, /新建题目/);
      const bootMatch = /globalThis\.QBANK_EDITOR_LOCALE=(\{.*?\});/.exec(customHtml);
      assert.ok(bootMatch);
      const bootObj = JSON.parse(bootMatch[1]);
      const bootMsgs = JSON.parse(bootObj.localeJson);
      assert.equal(Object.prototype.hasOwnProperty.call(bootMsgs, "shell.nav"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(bootMsgs, "answerCount.one"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(bootMsgs, "answerCount.other"), false);
      assert.equal(bootMsgs["answerCount.bogus"], "invalid");
      assert.equal(bootMsgs["ui.newItem"], "新建题目");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  } finally {
    execFileSync(process.execPath, [buildScript], { cwd: ROOT, stdio: "pipe" });
  }
  const enHtml = fs.readFileSync(indexHtmlPath, "utf8");
  assert.match(enHtml, /<html lang="en-US"/);
  assert.equal(enHtml.includes("globalThis.QBANK_EDITOR_LOCALE="), false);
  assert.match(enHtml, />New item</);
  const enQMatch = /<textarea[^>]*id="f-question"[^>]*>/.exec(enHtml);
  assert.ok(enQMatch);
  assert.match(enQMatch[0], /placeholder="[^"]*\$\$\.\.\.\$\$[^"]*"/);
  const enExpMatch = /<textarea[^>]*id="f-explanation"[^>]*>/.exec(enHtml);
  assert.ok(enExpMatch);
  assert.match(enExpMatch[0], /placeholder="[^"]*\$\$\.\.\.\$\$[^"]*"/);
});
