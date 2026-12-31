import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import {
  createStagingStore,
  normalizeSiteRoot,
  parseAndValidateJsonl,
  stagingStorageKey,
  stripQbankFence,
} from "../web/stage-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

// Seed base en-US messages for direct tests of unbuilt ../web/stage-core.js.
(globalThis as Record<string, unknown>).__QBANK_STAGE_BASE_EN_US__ = JSON.parse(
  fs.readFileSync(path.join(ROOT, "locales", "en-US.json"), "utf8"),
);

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem(k: string) {
      return map.has(k) ? map.get(k)! : null;
    },
    setItem(k: string, v: string) {
      map.set(k, String(v));
    },
    removeItem(k: string) {
      map.delete(k);
    },
    clear() {
      map.clear();
    },
    key(i: number) {
      return Array.from(map.keys())[i] ?? null;
    },
    get length() {
      return map.size;
    },
  };
}

function makeMockDom() {
  type MockEl = {
    tag: string;
    id: string;
    className: string;
    textContent: string;
    value: string;
    hidden: boolean;
    disabled: boolean;
    open: boolean;
    returnValue: string;
    href: string;
    target: string;
    rel: string;
    type: string;
    placeholder: string;
    attrs: Record<string, string>;
    children: MockEl[];
    listeners: Record<string, Array<(e?: unknown) => void>>;
    classList: {
      toggle: (cls: string, force?: boolean) => void;
    };
    setAttribute: (k: string, v: string) => void;
    getAttribute: (k: string) => string | null;
    hasAttribute: (k: string) => boolean;
    addEventListener: (t: string, fn: (e?: unknown) => void) => void;
    append: (...nodes: MockEl[]) => void;
    appendChild: (node: MockEl) => MockEl;
    replaceChildren: (...nodes: MockEl[]) => void;
    remove: () => void;
    showModal: () => void;
    close: () => void;
    focus: () => void;
    getBoundingClientRect: () => { left: number; right: number; top: number; bottom: number };
  };

  const makeEl = (tag: string, id = ""): MockEl => {
    const el: MockEl = {
      tag,
      id,
      className: "",
      textContent: "",
      value: "",
      hidden: false,
      disabled: false,
      open: false,
      returnValue: "",
      href: "",
      target: "",
      rel: "",
      type: "",
      placeholder: "",
      attrs: {},
      children: [],
      listeners: {},
      classList: {
        toggle() {},
      },
      setAttribute(k, v) {
        this.attrs[k] = String(v);
        if (k === "id") this.id = String(v);
      },
      getAttribute(k) {
        return this.attrs[k] ?? null;
      },
      hasAttribute(k) {
        return Object.prototype.hasOwnProperty.call(this.attrs, k);
      },
      addEventListener(t, fn) {
        (this.listeners[t] ??= []).push(fn);
      },
      append(...nodes) {
        this.children.push(...nodes);
      },
      appendChild(node) {
        this.children.push(node);
        return node;
      },
      replaceChildren(...nodes) {
        this.children = [...nodes];
      },
      remove() {},
      showModal() {
        this.open = true;
      },
      close() {
        this.open = false;
        for (const fn of this.listeners.close ?? []) fn({});
      },
      focus() {},
      getBoundingClientRect() {
        return { left: 100, right: 500, top: 100, bottom: 400 };
      },
    };
    return el;
  };

  const body = makeEl("body");
  const doc = {
    body,
    createElement: (tag: string) => makeEl(tag),
    createElementNS: (_ns: string, tag: string) => makeEl(tag),
    createTextNode: (text: string) => {
      const n = makeEl("#text");
      n.textContent = text;
      return n;
    },
    getElementById: () => null,
    querySelector: () => null,
  };

  const storageListeners: Array<(e: unknown) => void> = [];
  const win = {
    addEventListener(t: string, fn: (e: unknown) => void) {
      if (t === "storage") storageListeners.push(fn);
    },
    removeEventListener(t: string, fn: (e: unknown) => void) {
      if (t === "storage") {
        const idx = storageListeners.indexOf(fn);
        if (idx >= 0) storageListeners.splice(idx, 1);
      }
    },
    dispatchStorage(event: unknown) {
      for (const fn of [...storageListeners]) fn(event);
    },
  };

  return { doc, win, body, makeEl };
}

function collectText(node: { textContent?: string; children?: unknown[] }): string {
  let out = node.textContent ?? "";
  for (const c of node.children ?? []) {
    if (c && typeof c === "object") out += collectText(c as { textContent?: string; children?: unknown[] });
  }
  return out;
}

function findAll(
  node: { className?: string; tag?: string; children?: unknown[] },
  pred: (n: { className?: string; tag?: string; attrs?: Record<string, string>; textContent?: string }) => boolean,
): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  if (pred(node as { className?: string; tag?: string; attrs?: Record<string, string>; textContent?: string })) {
    out.push(node as unknown as Record<string, unknown>);
  }
  for (const c of node.children ?? []) {
    if (c && typeof c === "object") {
      out.push(...findAll(c as { className?: string; tag?: string; children?: unknown[] }, pred));
    }
  }
  return out;
}

const Q1 = {
  id: "math-001",
  type: "single",
  question: "1 + 1 = ?",
  choices: ["2", "3"],
  answer: [0],
  category: "数学",
};

const Q2 = {
  id: "math-002",
  type: "calc",
  question: "求 $\\int_0^1 x\\,dx$",
  choices: [],
  answer: "1/2",
  category: "数学",
};

test("normalizeSiteRoot and stagingStorageKey isolate same-origin site roots cleanly", () => {
  assert.equal(normalizeSiteRoot(""), "/");
  assert.equal(normalizeSiteRoot("/"), "/");
  assert.equal(normalizeSiteRoot("///"), "/");
  assert.equal(normalizeSiteRoot("S26-1_202703/"), "/S26-1_202703");
  assert.equal(normalizeSiteRoot("/repo/S26-1_202609///"), "/repo/S26-1_202609");

  assert.equal(stagingStorageKey("/repo/S26-1_202609"), "qbank-staging:v1:/repo/S26-1_202609");
  assert.equal(stagingStorageKey("/repo/S26-1_202703/"), "qbank-staging:v1:/repo/S26-1_202703");

  const storage = createMemoryStorage();
  const s26a = createStagingStore({ siteRoot: "/repo/S26-1_202609", storage });
  const s26b = createStagingStore({ siteRoot: "/repo/S26-1_202703", storage });

  s26a.stage([Q1], "期中复习");
  assert.equal(s26a.list().length, 1);
  assert.equal(s26b.list().length, 0);

  s26b.stage([Q2], "期末练习");
  assert.equal(s26a.list().map((e) => e.record.id).join(","), "math-001");
  assert.equal(s26b.list().map((e) => e.record.id).join(","), "math-002");
});

test("stage deduplicates/overwrites by id with accurate added/updated/total counts and rejects invalid batches atomically", () => {
  const storage = createMemoryStorage();
  const store = createStagingStore({ siteRoot: "/S26-1_202703", storage });

  assert.deepEqual(store.stage([Q1, Q2], "首轮"), { added: 2, updated: 0, total: 2 });

  const q1Updated = { ...Q1, question: "1 + 1 等于几？" };
  const q3 = {
    id: "math-003",
    type: "boolean",
    question: "2 是质数。",
    choices: ["正确", "错误"],
    answer: [0],
    category: "数学",
  };
  assert.deepEqual(store.stage([q1Updated, q3], "二轮"), { added: 1, updated: 1, total: 3 });
  assert.equal(store.list()[0].record.question, "1 + 1 等于几？");
  assert.equal(store.list()[0].from, "二轮");

  // Bad record in a batch must throw and leave existing 3 entries untouched.
  assert.throws(
    () => store.stage([Q1, { id: "bad-id!", type: "single", question: "oops", choices: ["a", "b"], answer: [0], category: "" }], "坏批次"),
    /第 2 行/,
  );
  assert.equal(store.list().length, 3);
  assert.equal(store.list()[0].from, "二轮");

  // Export format is canonical single-line JSONL per record (no markdown fences).
  const jsonl = store.toJsonl();
  assert.equal(jsonl.includes("```"), false);
  const parsedLines = jsonl.split("\n").map((l) => JSON.parse(l));
  assert.deepEqual(parsedLines.map((r) => r.id), ["math-001", "math-002", "math-003"]);

  assert.deepEqual(store.remove("math-002"), { removed: true, total: 2 });
  assert.deepEqual(store.remove("nonexistent"), { removed: false, total: 2 });
  assert.deepEqual(store.clear(), { total: 0 });
  assert.equal(store.toJsonl(), "");
});

test("parseAndValidateJsonl supports ```qbank fences, reports exact line numbers, and never pollutes", () => {
  const empty = parseAndValidateJsonl("  \n\t\n");
  assert.equal(empty.ok, false);
  assert.equal(empty.errors[0].lineno, 1);

  const fenced = `说明文字\n\`\`\`qbank\n${JSON.stringify(Q1)}\n${JSON.stringify(Q2)}\n\`\`\`\n`;
  const unwrapped = stripQbankFence(fenced);
  assert.equal(unwrapped.split("\n").length, fenced.split("\n").length);

  const okRes = parseAndValidateJsonl(fenced);
  assert.equal(okRes.ok, true);
  assert.equal(okRes.records.length, 2);
  assert.equal(okRes.errors.length, 0);

  // Broken JSON on line 4 and invalid schema (answer out of bounds) on line 5 inside ```qbank fence
  const badFenced = [
    "前言",
    "```qbank",
    JSON.stringify(Q1),
    "{broken",
    JSON.stringify({ ...Q1, id: "bad-ans", answer: [9] }),
    "```",
  ].join("\n");
  const badRes = parseAndValidateJsonl(badFenced);
  assert.equal(badRes.ok, false);
  assert.equal(badRes.records.length, 0);
  assert.equal(badRes.errors.length, 2);
  assert.equal(badRes.errors[0].lineno, 4);
  assert.match(badRes.errors[0].message, /Line 4 JSON syntax error/);
  assert.equal(badRes.errors[1].lineno, 5);
  assert.match(badRes.errors[1].message, /第 5 行无效/);
});

test("storage event syncs subscribers only for matching key (or null clear)", () => {
  const storage = createMemoryStorage();
  const store = createStagingStore({ siteRoot: "/repo/S26-1_202703", storage });
  const events: Array<{ len: number; reason: string }> = [];
  const unsub = store.subscribe((entries, meta) => {
    events.push({ len: entries.length, reason: String((meta as { reason: string }).reason) });
  });

  // Unrelated site root event is ignored.
  assert.equal(store.handleStorageEvent({ key: "qbank-staging:v1:/repo/S26-1_202609" }), false);
  assert.equal(events.length, 0);

  // Another tab writes to the same key.
  storage.setItem(store.key, JSON.stringify([{ record: Q1, from: "tab-2", savedAt: "2026-12-31T00:00:00Z" }]));
  assert.equal(store.handleStorageEvent({ key: store.key }), true);
  assert.deepEqual(events[0], { len: 1, reason: "storage" });

  // Storage clear (key === null) also notifies.
  storage.clear();
  assert.equal(store.handleStorageEvent({ key: null }), true);
  assert.deepEqual(events[1], { len: 0, reason: "storage" });

  unsub();
  store.handleStorageEvent({ key: store.key });
  assert.equal(events.length, 2);
});

test("built qbank-stage bundle exposes standalone page, ESM API, IIFE, CSS, XSS safety, and full UI flow", async () => {
  const distDir = path.join(ROOT, "dist");
  const html = fs.readFileSync(path.join(distDir, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(distDir, "qbank-stage.css"), "utf8");
  const iife = fs.readFileSync(path.join(distDir, "qbank-stage.iife.js"), "utf8");

  assert.ok(fs.existsSync(path.join(distDir, "LICENSE")));
  assert.ok(fs.existsSync(path.join(distDir, "qbank-stage.js")));
  assert.ok(fs.existsSync(path.join(distDir, "tool.js")));
  assert.ok(fs.existsSync(path.join(distDir, "tool.css")));
  assert.ok(fs.existsSync(path.join(distDir, "assets/shirone-reader/shirone-reader.js")));

  assert.match(html, /qbank-stage-inline/);
  assert.match(html, /localStorage/);
  assert.match(html, /tool\.isui\.ren/);
  assert.match(html, /data-slash-owner="tool"/);

  // CSS strictly uses tokens, explicit viewport centering (immune to host `* { margin: 0 }`), scroll containment, and print hiding.
  assert.match(css, /dialog\.qbank-stage-dialog\s*\{[^}]*margin:\s*auto/);
  assert.match(css, /dialog\.qbank-stage-dialog\s*\{[^}]*inset:\s*0/);
  assert.match(css, /dialog\.qbank-stage-dialog:modal\s*\{[^}]*overscroll-behavior:\s*contain/);
  assert.match(css, /dialog\.qbank-stage-dialog::backdrop\s*\{[^}]*overscroll-behavior:\s*contain/);
  assert.match(css, /@media print/);
  assert.match(css, /var\(--md-sys-color-/);
  assert.equal(/#fff|#000|rgba\(/.test(css), false);

  // ESM bundle imports cleanly and exposes the full API.
  const esm = await import(pathToFileURL(path.join(distDir, "qbank-stage.js")).href);
  assert.equal(typeof esm.createQbankStage, "function");
  assert.equal(typeof esm.createStagingStore, "function");
  assert.equal(typeof esm.parseAndValidateJsonl, "function");
  assert.equal(typeof esm.validateJsonlRecord, "function");

  // Drive full UI lifecycle using mock DOM (including XSS payload & storage sync).
  const { doc, win, body } = makeMockDom();
  const storage = createMemoryStorage();
  const copied: string[] = [];
  const downloads: Array<{ content: string; name: string }> = [];
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevOpen = globalThis.open;
  const openedUrls: string[] = [];
  globalThis.document = doc as unknown as Document;
  globalThis.window = win as unknown as Window & typeof globalThis;
  globalThis.open = ((u: string) => {
    openedUrls.push(String(u));
    return null;
  }) as typeof globalThis.open;

  try {
    const headerMount = doc.createElement("div");
    const stage = esm.createQbankStage({
      siteRoot: "/S26-1_202703",
      editorUrl: "https://isui.ren/tool/qbank-editor/",
      searchUrl: "https://isui.ren/tool/qbank-search/",
      storage,
      headerMount,
      copyFn: async (t: string) => {
        copied.push(t);
        return true;
      },
      downloadFn: (c: string, n: string) => {
        downloads.push({ content: c, name: n });
        return true;
      },
    });

    assert.equal(stage.key, "qbank-staging:v1:/S26-1_202703");
    assert.equal(headerMount.children.length, 1);
    const triggerBtn = headerMount.children[0];
    const badge = triggerBtn.children[1];
    assert.equal(badge.hidden, true);

    const xssQ = {
      ...Q1,
      id: "xss-01",
      question: '<script>alert("xss")</script> 题干安全检查',
    };
    const res = stage.stage([xssQ], "<b>来源</b>");
    assert.deepEqual(res, { added: 1, updated: 0, total: 1 });
    assert.equal(badge.hidden, false);
    assert.equal(badge.textContent, "1");

    // Verify dialog uses closedby="any", renders XSS safely as textContent, zero innerHTML.
    const dialog = body.children.find((c) => c.tag === "dialog")!;
    assert.equal(dialog.getAttribute("closedby"), "any");
    assert.equal(collectText(dialog).includes('<script>alert("xss")</script>'), true);
    assert.equal(findAll(dialog, (n) => n.tag === "script").length, 0);

    stage.open();
    assert.equal(dialog.open, true);
    const copyAll = findAll(dialog, (n) => n.tag === "button" && n.textContent === "Copy all JSONL")[0];
    const dlAll = findAll(dialog, (n) => n.tag === "button" && n.textContent === "Download .jsonl")[0];
    const openEd = findAll(dialog, (n) => n.tag === "button" && n.textContent === "Copy & open qbank-editor")[0];
    assert.ok(copyAll && dlAll && openEd);

    (copyAll.listeners as Record<string, Array<() => void>>).click[0]();
    (dlAll.listeners as Record<string, Array<() => void>>).click[0]();
    (openEd.listeners as Record<string, Array<() => void>>).click[0]();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(copied.length, 2);
    assert.equal(JSON.parse(copied[0]).id, "xss-01");
    assert.equal(downloads.length, 1);
    assert.equal(openedUrls[0], "https://isui.ren/tool/qbank-editor/");

    // Cross-tab storage event updates badge count automatically.
    storage.setItem(stage.key, JSON.stringify([{ record: Q1, from: "other-tab", savedAt: "2026-12-31T00:00:00Z" }, { record: Q2, from: "other-tab", savedAt: "2026-12-31T00:00:00Z" }]));
    win.dispatchStorage({ key: stage.key });
    assert.equal(badge.textContent, "2");

    stage.close();
    assert.equal(dialog.open, false);
    stage.destroy();

    // IIFE attaches window.QbankStage cleanly without throwing.
    const iifeSandbox = {
      URL,
      Blob,
      console,
      setTimeout,
      clearTimeout,
      localStorage: storage,
      document: doc,
      window: win,
    };
    vm.runInNewContext(iife, iifeSandbox);
    assert.equal(typeof (iifeSandbox as { QbankStage?: { createQbankStage?: unknown } }).QbankStage?.createQbankStage, "function");
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.open = prevOpen;
  }
});

test("qbank-stage locales en-US.json and zh-CN.json have zero missing/extra keys and cover fragment.html data-i18n* attributes", async () => {
  const esm = await import(pathToFileURL(path.join(ROOT, "dist", "qbank-stage.js")).href);
  const enRaw = fs.readFileSync(path.join(ROOT, "locales", "en-US.json"), "utf8");
  const zhRaw = fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8");
  const enParsed = esm.parseStageLocaleJson(enRaw, "en-US.json");
  const zhParsed = esm.parseStageLocaleJson(zhRaw, "zh-CN.json");

  assert.deepEqual(enParsed.warnings, []);
  assert.deepEqual(zhParsed.warnings, []);

  const cov = esm.checkStageLocaleCoverage(enParsed.messages, zhParsed.messages, "zh-CN");
  assert.deepEqual(cov.missing, []);
  assert.deepEqual(cov.extra, []);
  assert.deepEqual(cov.warnings, []);

  assert.equal(fs.existsSync(path.join(ROOT, "locales", "en-US.jsonl")), false);
  assert.equal(fs.existsSync(path.join(ROOT, "locales", "zh-CN.jsonl")), false);

  const frag = fs.readFileSync(path.join(ROOT, "web", "fragment.html"), "utf8");
  const attrRe = /\bdata-i18n(?:-(?:html|placeholder|aria-label|title))?="([^"]+)"/g;
  const usedKeys: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(frag)) !== null) usedKeys.push(match[1]);
  assert.ok(usedKeys.length > 0);
  for (const key of usedKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(enParsed.messages, key), `missing en-US key for fragment: ${key}`);
    assert.ok(Object.prototype.hasOwnProperty.call(zhParsed.messages, key), `missing zh-CN key for fragment: ${key}`);
  }
  assert.match(enParsed.messages["page.boundaryBody"], /tool\.isui\.ren/);
});

test("qbank-stage built i18n runtime handles BCP 47/POSIX, fallback chains, strict JSON, duplicates, plural coverage, Intl.PluralRules, and applyStageI18n", async () => {
  const esm = await import(pathToFileURL(path.join(ROOT, "dist", "qbank-stage.js")).href);

  // Normalization
  assert.equal(esm.normalizeStageLocale("en"), "en-US");
  assert.equal(esm.normalizeStageLocale("zh"), "zh-CN");
  assert.equal(esm.normalizeStageLocale("zh_CN.UTF-8@hans"), "zh-CN");
  assert.equal(esm.normalizeStageLocale("zh-hant-tw"), "zh-Hant-TW");
  assert.equal(esm.normalizeStageLocale("en_GB.UTF-8"), "en-GB");
  assert.equal(esm.normalizeStageLocale(""), "en-US");

  // Fallback chain
  assert.deepEqual(esm.getStageFallbackChain("en-US"), ["en-US"]);
  assert.deepEqual(esm.getStageFallbackChain("en"), ["en-US"]);
  assert.deepEqual(esm.getStageFallbackChain("en-GB"), ["en-GB", "en", "en-US"]);
  assert.deepEqual(esm.getStageFallbackChain("zh-Hant-TW"), ["zh-Hant-TW", "zh-Hant", "zh", "zh-CN", "en-US"]);
  assert.deepEqual(esm.getStageFallbackChain("zh-CN"), ["zh-CN", "zh", "en-US"]);
  assert.deepEqual(esm.getStageFallbackChain("zh_CN.UTF-8@hans"), ["zh-CN", "zh", "en-US"]);
  assert.deepEqual(esm.getStageFallbackChain("fr-FR"), ["fr-FR", "fr", "en-US"]);

  // Duplicate key scanner (top-level only, respects escapes and nesting)
  assert.deepEqual(
    esm.findDuplicateJsonKeys('{"a":"1","nested":{"a":"2","b":[1,2,3]},"a":"3","k\\u0031":"x","k1":"y"}'),
    ["a", "k1"],
  );
  assert.deepEqual(esm.findDuplicateJsonKeys('{"a":"{\\"a\\":1}","b":[1,{"a":2}]}'), []);

  // Strict JSON parsing throws
  assert.throws(() => esm.parseStageLocaleJson("{bad", "bad.json"), SyntaxError);
  assert.throws(() => esm.parseStageLocaleJson('["a"]', "arr.json"), TypeError);
  assert.throws(() => esm.parseStageLocaleJson("null", "null.json"), TypeError);
  assert.throws(() => esm.parseStageLocaleJson('{"": "empty"}', "empty.json"), TypeError);
  assert.throws(() => esm.parseStageLocaleJson('{"a": 123}', "num.json"), TypeError);

  // Duplicate warning (last value wins)
  const dupWarns: string[] = [];
  const dupRes = esm.parseStageLocaleJson('{"a":"first","a":"second"}', "dup.json", (m: string) => dupWarns.push(m));
  assert.equal(dupRes.messages.a, "second");
  assert.equal(dupWarns.length, 1);
  assert.match(dupWarns[0], /duplicate key "a"/);

  // Plural-aware coverage check
  const base = {
    "plain": "Hello",
    "items.one": "{count} item",
    "items.other": "{count} items",
  };
  const zhOk = esm.checkStageLocaleCoverage(base, { plain: "你好", "items.other": "{count} 题" }, "zh-CN");
  assert.deepEqual(zhOk.missing, []);
  assert.deepEqual(zhOk.extra, []);

  const ruMissing = esm.checkStageLocaleCoverage(base, { plain: "Привет", "items.one": "1", "items.few": "2", "items.other": "5" }, "ru");
  assert.deepEqual(ruMissing.missing, ["items.many"]);
  assert.deepEqual(ruMissing.extra, []);

  const withExtra = esm.checkStageLocaleCoverage(base, { "items.other": "{count} 题", "unknown.key": "x" }, "zh-CN");
  assert.deepEqual(withExtra.missing, ["plain"]);
  assert.deepEqual(withExtra.extra, ["unknown.key"]);

  // Intl.PluralRules runtime
  const enI18n = esm.createStageI18n({ lang: "en-US", warn: () => {} });
  assert.equal(enI18n.t("ui.triggerLabel", { count: 0 }), "JSONL Staging (0 items)");
  assert.equal(enI18n.t("ui.triggerLabel", { count: 1 }), "JSONL Staging (1 item)");
  assert.equal(enI18n.t("ui.triggerLabel", { count: 2 }), "JSONL Staging (2 items)");
  assert.equal(enI18n.t("ui.panelTitle", { count: 1 }), "JSONL Staging (1 item)");
  assert.equal(enI18n.t("ui.panelTitle", { count: 3 }), "JSONL Staging (3 items)");

  const zhJson = fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8");
  const zhI18n = esm.createStageI18n({ lang: "zh-CN", localeJson: zhJson, warn: () => {} });
  assert.equal(zhI18n.t("ui.triggerLabel", { count: 1 }), "JSONL 暂存区（1 题）");
  assert.equal(zhI18n.t("ui.triggerLabel", { count: 2 }), "JSONL 暂存区（2 题）");
  assert.equal(zhI18n.t("ui.copiedAll", { count: 1 }), "已复制全部 1 题 JSONL");
  assert.equal(zhI18n.t("ui.copiedAll", { count: 5 }), "已复制全部 5 题 JSONL");

  // Finding #4: plural fallback does not leak English .one into pack, and falls back to en-US plural rules when missing from pack
  const frPartialI18n = esm.createStageI18n({
    lang: "fr-FR",
    baseMessages: { "items.one": "{count} item", "items.other": "{count} items" },
    messages: { "items.other": "{count} élément(s)" },
    warn: () => {},
  });
  assert.equal(frPartialI18n.t("items", { count: 1 }), "1 élément(s)");
  assert.equal(frPartialI18n.t("items", { count: 2 }), "2 élément(s)");

  const zhMissingPluralI18n = esm.createStageI18n({
    lang: "zh-CN",
    baseMessages: { "items.one": "{count} item", "items.other": "{count} items" },
    messages: {},
    warn: () => {},
  });
  assert.equal(zhMissingPluralI18n.t("items", { count: 1 }), "1 item");
  assert.equal(zhMissingPluralI18n.t("items", { count: 2 }), "2 items");

  // Finding #11: single-pass variable interpolation skips undefined/null and missing keys
  const interpI18n = esm.createStageI18n({
    lang: "en-US",
    baseMessages: { tpl: "{a} {b} {missing} {undef} {nul}" },
    warn: () => {},
  });
  assert.equal(
    interpI18n.t("tpl", { a: "{b}", b: "B", undef: undefined, nul: null }),
    "{b} B {missing} {undef} {nul}",
  );

  // applyStageI18n updates all 5 data-i18n* attribute forms
  const makeNode = (attr: string, key: string) => ({
    textContent: "",
    innerHTML: "",
    attrs: { [attr]: key } as Record<string, string>,
    getAttribute(k: string) {
      return this.attrs[k] ?? null;
    },
    setAttribute(k: string, v: string) {
      this.attrs[k] = v;
    },
  });
  const nText = makeNode("data-i18n", "ui.close");
  const nHtml = makeNode("data-i18n-html", "rich");
  const nPh = makeNode("data-i18n-placeholder", "ui.pastePlaceholder");
  const nAria = makeNode("data-i18n-aria-label", "ui.closeAria");
  const nTitle = makeNode("data-i18n-title", "ui.openSearch");
  const map: Record<string, unknown[]> = {
    "[data-i18n]": [nText],
    "[data-i18n-html]": [nHtml],
    "[data-i18n-placeholder]": [nPh],
    "[data-i18n-aria-label]": [nAria],
    "[data-i18n-title]": [nTitle],
  };
  const customI18n = esm.createStageI18n({
    lang: "en-US",
    messages: { rich: "<b>Bold</b>" },
    warn: () => {},
  });
  esm.applyStageI18n({ querySelectorAll: (sel: string) => map[sel] ?? [] }, customI18n.t);
  assert.equal(nText.textContent, "Close");
  assert.equal(nHtml.innerHTML, "<b>Bold</b>");
  assert.equal(nPh.attrs.placeholder, customI18n.t("ui.pastePlaceholder"));
  assert.equal(nAria.attrs["aria-label"], "Close staging panel");
  assert.equal(nTitle.attrs.title, "Open qbank-search");

  // Runtime override triggers applyStageI18n inside createQbankStage
  const { doc, win } = makeMockDom();
  const appliedNodes = [makeNode("data-i18n", "page.boundaryLabel")];
  (doc as unknown as { querySelectorAll: (s: string) => unknown[] }).querySelectorAll = (s: string) =>
    s === "[data-i18n]" ? appliedNodes : [];
  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  globalThis.document = doc as unknown as Document;
  globalThis.window = win as unknown as Window & typeof globalThis;
  try {
    const inst = esm.createQbankStage({
      siteRoot: "/rt",
      storage: createMemoryStorage(),
      lang: "zh-CN",
      localeJson: zhJson,
    });
    assert.equal(appliedNodes[0].textContent, "物理边界说明：");
    inst.destroy();
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }
});

test("qbank-stage build smoke test supports --lang zh-CN, custom --locale with shell.*/answerCount.* passthrough, HTML code tags, $$ preservation, and U+2028/U+2029 escaping", () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "qstage-i18n-"));
  const zhOut = path.join(tmpBase, "zh");
  const customOut = path.join(tmpBase, "custom");
  const customLocale = path.join(tmpBase, "custom.json");
  try {
    // Finding #7: default en-US dist keeps <code> tags inside subtitle
    const enHtml = fs.readFileSync(path.join(ROOT, "dist", "index.html"), "utf8");
    assert.match(enHtml, /data-i18n-html="page\.subtitle"[^>]*>[\s\S]*?<code>qbank-search<\/code>/);

    execFileSync(process.execPath, [path.join(ROOT, "scripts", "build.ts"), "--lang", "zh-CN", "--out", zhOut], {
      cwd: ROOT,
      stdio: "pipe",
    });
    const zhHtml = fs.readFileSync(path.join(zhOut, "index.html"), "utf8");
    assert.match(zhHtml, /<html[^>]*\blang="zh-CN"/);
    assert.match(zhHtml, /globalThis\.QBANK_STAGE_LOCALE=/);
    assert.match(zhHtml, /物理边界说明：/);
    assert.match(zhHtml, /<code>qbank-search<\/code>/);
    assert.match(zhHtml, /<code>\.\/qbank-stage\.js<\/code>/);

    // Finding #3, #6, #13: shell.*/answerCount.* split before coverage check & boot JSON; $$ preserved; \u2028/\u2029 escaped
    const baseJson = JSON.parse(fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8"));
    baseJson["page.boundaryLabel"] = "Custom $$100 Boundary:\u2028\u2029";
    baseJson["shell.expandAll"] = "Expand Everything";
    baseJson["expandAll"] = "Expand Everything";
    baseJson["answerCount.one"] = "{count} answer";
    baseJson["answerCount.other"] = "{count} answers";
    fs.writeFileSync(customLocale, JSON.stringify(baseJson, null, 2), "utf8");

    const customStderr = execFileSync(
      process.execPath,
      [
        "-e",
        `const r = require("node:child_process").spawnSync(process.execPath, [${JSON.stringify(path.join(ROOT, "scripts", "build.ts"))}, "--lang", "zh_CN.UTF-8@hans", "--locale", ${JSON.stringify(customLocale)}, "--out", ${JSON.stringify(customOut)}], { cwd: ${JSON.stringify(ROOT)}, encoding: "utf8" });
         if (r.status !== 0) process.exit(1);
         process.stdout.write(r.stderr);`,
      ],
      { encoding: "utf8" },
    );
    assert.equal(customStderr.includes("unknown key"), false, `unexpected unknown key warning: ${customStderr}`);

    const customHtml = fs.readFileSync(path.join(customOut, "index.html"), "utf8");
    assert.match(customHtml, /<html[^>]*\blang="zh-CN"/);
    assert.ok(customHtml.includes("Custom $$100 Boundary:"), "expected $$ to be preserved literally");
    const bootMatch = /<script>globalThis\.QBANK_STAGE_LOCALE=([^\n]+);<\/script>/.exec(customHtml);
    assert.ok(bootMatch, "expected QBANK_STAGE_LOCALE boot script");
    assert.equal(bootMatch[1].includes("\u2028"), false, "raw U+2028 must be escaped in boot script");
    assert.equal(bootMatch[1].includes("\u2029"), false, "raw U+2029 must be escaped in boot script");
    assert.equal(bootMatch[1].includes("\\u2028"), true, "expected \\u2028 escape in boot script");
    assert.equal(bootMatch[1].includes("\\u2029"), true, "expected \\u2029 escape in boot script");
    const bootObj = JSON.parse(bootMatch[1]) as { lang: string; localeJson: string };
    const injectedToolMessages = JSON.parse(bootObj.localeJson) as Record<string, string>;
    assert.equal("shell.expandAll" in injectedToolMessages, false);
    assert.equal("expandAll" in injectedToolMessages, false);
    assert.equal("answerCount.one" in injectedToolMessages, false);
    assert.equal("answerCount.other" in injectedToolMessages, false);
    assert.equal(injectedToolMessages["page.boundaryLabel"], "Custom $$100 Boundary:\u2028\u2029");

    // Finding #3, #5 & #6: verify localizeFragmentHtml and extractShellLocaleJson in scripts/build.ts
    const buildSrc = fs.readFileSync(path.join(ROOT, "scripts", "build.ts"), "utf8");
    const fnStart = buildSrc.indexOf("function escapeAttr(");
    const fnEnd = buildSrc.indexOf("function build(): void");
    assert.ok(fnStart >= 0 && fnEnd > fnStart);
    const helpersCode = buildSrc
      .slice(fnStart, fnEnd)
      .replace(/:\s*\{[^}]*\}/g, "")
      .replace(/:\s*Record<string,\s*string>/g, "")
      .replace(/:\s*string\s*\|\s*undefined/g, "")
      .replace(/:\s*boolean/g, "")
      .replace(/:\s*string/g, "");
    const helpers = vm.runInNewContext(
      `${helpersCode}; ({ localizeFragmentHtml, extractShellLocaleJson, splitLocaleMessages });`,
    ) as {
      localizeFragmentHtml: (h: string, m: Record<string, string>) => string;
      extractShellLocaleJson: (m: Record<string, string>) => string | undefined;
      splitLocaleMessages: (m: Record<string, string>) => { shellMessages: Record<string, string>; toolMessages: Record<string, string> };
    };

    const shellJson = helpers.extractShellLocaleJson({
      "shell.expandAll": "Expand",
      expandAll: "Expand",
      "answerCount.zero": "0",
      "answerCount.one": "1",
      "answerCount.two": "2",
      "answerCount.few": "few",
      "answerCount.many": "many",
      "answerCount.other": "{count}",
      "answerCount.bogus": "nope",
      "page.boundaryLabel": "Boundary",
    });
    assert.ok(shellJson);
    const shellObj = JSON.parse(shellJson) as Record<string, string>;
    for (const k of [
      "shell.expandAll",
      "expandAll",
      "answerCount.zero",
      "answerCount.one",
      "answerCount.two",
      "answerCount.few",
      "answerCount.many",
      "answerCount.other",
    ]) {
      assert.ok(k in shellObj, `expected shell key ${k}`);
    }
    assert.equal("answerCount.bogus" in shellObj, false);
    assert.equal("page.boundaryLabel" in shellObj, false);

    const localized = helpers.localizeFragmentHtml(
      '<button data-i18n-title="btn.title">x</button><input title=\'old\' data-i18n-title="btn.title"><span data-i18n="lbl"></span><p data-i18n-html="rich"></p>',
      { "btn.title": "Cost $$50", lbl: "Pay $$20", rich: "<b>$$30</b>" },
    );
    assert.equal(
      localized,
      '<button data-i18n-title="btn.title" title="Cost $$50">x</button><input title="Cost $$50" data-i18n-title="btn.title"><span data-i18n="lbl">Pay $$20</span><p data-i18n-html="rich"><b>$$30</b></p>',
    );
  } finally {
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
});
