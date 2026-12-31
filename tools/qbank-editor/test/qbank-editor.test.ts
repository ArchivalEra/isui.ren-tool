import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { encodeSvgDataUrl, safeImageUrl } from "qbank-search/web/rich.js";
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
  assert.match(html, /role="tablist" aria-label="编辑模式"/);
  assert.match(html, /id="tab-visual"[^>]*aria-selected="true"/);
  assert.match(html, /id="panel-jsonl"[^>]*hidden/);
  assert.equal(/id="tab-(?:visual|jsonl)"[^>]*aria-controls=/.test(html), false);
  assert.match(html, /id="import-menu"/);
  assert.match(html, /id="output-menu"/);
  assert.match(html, /id="import-jsonl-btn"[^>]*>打开 \.jsonl 文件</);
  assert.match(html, /id="paste-jsonl-btn"[^>]*>粘贴文本导入</);
  assert.match(html, /id="copy-line-jsonl-btn"[^>]*>复制该行 JSONL</);
  assert.match(html, /id="copy-all-jsonl-btn"[^>]*>复制全部 JSONL</);
  assert.match(html, /id="export-jsonl-btn"[^>]*>下载 \.jsonl</);
  assert.match(html, /id="copy-md-block-btn"[^>]*>复制为 Markdown 代码块</);
  assert.match(html, /id="dup-item-btn"[^>]*>创建副本</);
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
  assert.equal(byId.get("validation-badge")?.textContent, "✓ 校验通过");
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
  assert.match(String(byId.get("editor-status")?.textContent), /1 条待修/);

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
  assert.equal(byId.get("toast")?.textContent, "已创建副本");
});
