import assert from "node:assert/strict";
import fs from "node:fs";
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
  assert.match(badRes.errors[0].message, /第 4 行 JSON 语法错误/);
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
    const copyAll = findAll(dialog, (n) => n.tag === "button" && n.textContent === "复制全部 JSONL")[0];
    const dlAll = findAll(dialog, (n) => n.tag === "button" && n.textContent === "下载 .jsonl")[0];
    const openEd = findAll(dialog, (n) => n.tag === "button" && n.textContent === "复制并打开 qbank-editor")[0];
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
