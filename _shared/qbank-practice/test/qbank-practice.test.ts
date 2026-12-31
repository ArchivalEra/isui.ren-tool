import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";
import {
  buildJsonl,
  buildModeKey,
  buildProgressKey,
  computeStats,
  fnv1aHash,
  getPracticeDirective,
  isCatalogLink,
  isObjectiveCorrect,
  isToolShell,
  normalizeMode,
  normalizeSiteRoot,
  sameIndexSet,
  shouldAutoMountPractice,
  stripIndexFields,
} from "../web/practice-core.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => {
      map.set(k, String(v));
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

type MockEl = {
  tag: string;
  id: string;
  className: string;
  textContent: string;
  hidden: boolean;
  open: boolean;
  type: string;
  dataset: Record<string, string>;
  attrs: Record<string, string>;
  children: MockEl[];
  parent: MockEl | null;
  listeners: Record<string, Array<(e?: unknown) => void>>;
  classList: {
    set: Set<string>;
    add: (...cs: string[]) => void;
    remove: (...cs: string[]) => void;
    toggle: (c: string, force?: boolean) => void;
    contains: (c: string) => boolean;
  };
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  removeAttribute: (k: string) => void;
  hasAttribute: (k: string) => boolean;
  addEventListener: (t: string, fn: (e?: unknown) => void) => void;
  removeEventListener: (t: string, fn: (e?: unknown) => void) => void;
  append: (...ns: MockEl[]) => void;
  appendChild: (n: MockEl) => MockEl;
  insertBefore: (n: MockEl, ref?: MockEl | null) => MockEl;
  remove: () => void;
  focus: () => void;
  contains: (other: unknown) => boolean;
  closest: (sel: string) => MockEl | null;
  querySelector: (sel: string) => MockEl | null;
  querySelectorAll: (sel: string) => MockEl[];
  dispatchEvent: (e: { type: string; detail?: unknown }) => void;
};

function matchesSimple(el: MockEl, sel: string): boolean {
  const s = sel.trim();
  if (!s) return false;
  if (s === ".shirone-tool-qsearch") return el.classList.contains("shirone-tool-qsearch");
  if (s === ".ans-split-menu") return el.classList.contains("ans-split-menu");
  if (s === ".qcard") return el.classList.contains("qcard");
  if (s === ".q-copy-btn") return el.classList.contains("q-copy-btn");
  if (s === ".card-actions") return el.classList.contains("card-actions");
  if (s === ".card-meta") return el.classList.contains("card-meta");
  if (s === ".qcard-opts li") {
    return el.tag === "li" && Boolean(el.parent?.classList.contains("qcard-opts"));
  }
  if (s === ".options > .option") {
    return el.classList.contains("option") && Boolean(el.parent?.classList.contains("options"));
  }
  if (s === ".card[data-qid]" || s === ".shirone-tool-qsearch .card[data-qid]") {
    return el.classList.contains("card") && el.hasAttribute("data-qid");
  }
  if (s === "script.qbank-record") return el.tag === "script" && el.classList.contains("qbank-record");
  if (s === "details[data-answer]") return el.tag === "details" && el.hasAttribute("data-answer");
  if (s === "details[data-panel]") return el.tag === "details" && el.hasAttribute("data-panel");
  if (s === 'details[data-panel="answer"]') return el.tag === "details" && el.getAttribute("data-panel") === "answer";
  if (s === 'details[data-panel="solution"]') return el.tag === "details" && el.getAttribute("data-panel") === "solution";
  if (s === 'details[data-panel="review"]') return el.tag === "details" && el.getAttribute("data-panel") === "review";
  const attrEq = /^\[([^=\]]+)="([^"]*)"\]$/.exec(s);
  if (attrEq) return el.getAttribute(attrEq[1]) === attrEq[2];
  if (s === "[data-status-badge]") return el.hasAttribute("data-status-badge");
  if (s === "[data-submit-multi]") return el.hasAttribute("data-submit-multi");
  if (s === "[data-self-grade]") return el.hasAttribute("data-self-grade");
  if (s === "[data-bool-pick]") return el.hasAttribute("data-bool-pick");
  if (s === "[data-redo]") return el.hasAttribute("data-redo");
  if (s === "[data-ans-mode]") return el.hasAttribute("data-ans-mode");
  if (s === "[data-ans-act]") return el.hasAttribute("data-ans-act");
  return false;
}

function makeEl(tag: string): MockEl {
  const clsSet = new Set<string>();
  const el: MockEl = {
    tag,
    id: "",
    className: "",
    textContent: "",
    hidden: false,
    open: false,
    type: "",
    dataset: {},
    attrs: {},
    children: [],
    parent: null,
    listeners: {},
    classList: {
      set: clsSet,
      add(...cs) {
        for (const c of cs) clsSet.add(c);
        el.className = Array.from(clsSet).join(" ");
      },
      remove(...cs) {
        for (const c of cs) clsSet.delete(c);
        el.className = Array.from(clsSet).join(" ");
      },
      toggle(c, force) {
        const next = force !== undefined ? Boolean(force) : !clsSet.has(c);
        if (next) clsSet.add(c);
        else clsSet.delete(c);
        el.className = Array.from(clsSet).join(" ");
      },
      contains(c) {
        return clsSet.has(c);
      },
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === "id") this.id = String(v);
      if (k === "class") {
        clsSet.clear();
        for (const p of String(v).split(/\s+/).filter(Boolean)) clsSet.add(p);
        this.className = String(v);
      }
    },
    getAttribute(k) {
      return this.attrs[k] ?? null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    hasAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k);
    },
    addEventListener(t, fn) {
      (this.listeners[t] ??= []).push(fn);
    },
    removeEventListener(t, fn) {
      const arr = this.listeners[t];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    append(...ns) {
      for (const n of ns) {
        n.parent = this;
        this.children.push(n);
      }
    },
    appendChild(n) {
      n.parent = this;
      this.children.push(n);
      return n;
    },
    insertBefore(n, ref) {
      n.parent = this;
      if (!ref) {
        this.children.push(n);
        return n;
      }
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(n);
      else this.children.splice(idx, 0, n);
      return n;
    },
    remove() {
      if (!this.parent) return;
      const idx = this.parent.children.indexOf(this);
      if (idx >= 0) this.parent.children.splice(idx, 1);
      this.parent = null;
    },
    focus() {},
    contains(other) {
      if (other === this) return true;
      for (const c of this.children) {
        if (c.contains(other)) return true;
      }
      return false;
    },
    closest(sel) {
      let cur: MockEl | null = this;
      while (cur) {
        if (matchesSimple(cur, sel)) return cur;
        cur = cur.parent;
      }
      return null;
    },
    querySelector(sel) {
      return this.querySelectorAll(sel)[0] ?? null;
    },
    querySelectorAll(sel) {
      const selectors = sel.split(",").map((x) => x.trim());
      const out: MockEl[] = [];
      const walk = (n: MockEl) => {
        for (const c of n.children) {
          if (selectors.some((s) => matchesSimple(c, s))) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    },
    dispatchEvent(e) {
      for (const fn of [...(this.listeners[e.type] ?? [])]) fn(e);
    },
  };
  Object.defineProperty(el, "className", {
    get() {
      return Array.from(clsSet).join(" ");
    },
    set(v: string) {
      clsSet.clear();
      for (const p of String(v).split(/\s+/).filter(Boolean)) clsSet.add(p);
    },
    enumerable: true,
    configurable: true,
  });
  return el;
}

function makeDoc(opts: { title?: string; toolShell?: boolean } = {}) {
  const html = makeEl("html");
  const body = makeEl("body");
  if (opts.toolShell) html.setAttribute("data-slash-owner", "tool");
  const docListeners: Record<string, Array<(e?: unknown) => void>> = {};
  const doc = {
    title: opts.title ?? "测试练习页 · S26",
    documentElement: html,
    body,
    createElement: (tag: string) => makeEl(tag),
    querySelector: (sel: string) => body.querySelector(sel),
    querySelectorAll: (sel: string) => body.querySelectorAll(sel),
    addEventListener(t: string, fn: (e?: unknown) => void) {
      (docListeners[t] ??= []).push(fn);
    },
    removeEventListener(t: string, fn: (e?: unknown) => void) {
      const arr = docListeners[t];
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(e: { type: string; detail?: unknown; target?: unknown }) {
      for (const fn of [...(docListeners[e.type] ?? [])]) fn(e);
    },
    listenerCount(t: string) {
      return (docListeners[t] ?? []).length;
    },
  };
  return { doc, html, body };
}

test("practice-core helpers handle scoring, altAnswers, catalog links, index stripping, and keys", () => {
  assert.equal(normalizeSiteRoot("S26-1_202703/"), "/S26-1_202703");
  assert.equal(sameIndexSet([2, 0], [0, 2]), true);
  assert.equal(sameIndexSet([0, 1], [0, 2]), false);

  const rec = {
    id: "q-1",
    type: "multi",
    question: "多选",
    choices: ["A", "B", "C"],
    answer: [0, 2],
    altAnswers: [[1, 2]],
    category: "数学",
    _all: "internal-index",
  };
  assert.equal(isObjectiveCorrect(rec, [2, 0]), true);
  assert.equal(isObjectiveCorrect(rec, [1, 2]), true);
  assert.equal(isObjectiveCorrect(rec, [0]), false);

  assert.equal(isCatalogLink({ answer: "https://example.com/bank.jsonl.txt" }), true);
  assert.equal(isCatalogLink({ answer: "42" }), false);

  const clean = stripIndexFields(rec);
  assert.equal("_all" in clean, false);
  assert.equal(clean.id, "q-1");

  const stats = computeStats(["q-1", "q-2", "q-3"], {
    "q-1": { result: "correct" },
    "q-2": { result: "wrong" },
  });
  assert.deepEqual(stats, { total: 3, done: 2, correct: 1, wrong: 1, left: 1 });

  const map = new Map([["q-1", rec]]);
  assert.equal(JSON.parse(buildJsonl(["q-1"], map)).id, "q-1");

  assert.notEqual(
    buildProgressKey({ siteRoot: "/a", scope: "article", pathKey: "/p1", bankName: "", orderedIds: [] }),
    buildProgressKey({ siteRoot: "/b", scope: "article", pathKey: "/p1", bankName: "", orderedIds: [] }),
  );
  assert.match(buildModeKey({ siteRoot: "/S26-1_202703/", scope: "qsearch" }), /\/S26-1_202703:qsearch$/);
  assert.ok(fnv1aHash("abc").length > 0);
  assert.equal(isToolShell({ documentElement: { getAttribute: (k: string) => (k === "data-shell-mode" ? "tool" : null) }, body: null }), true);
  assert.equal(normalizeMode("practice", "article", true), "collapsed");
  assert.equal(normalizeMode("invalid", "qsearch", false), "collapsed");
  assert.equal(normalizeMode("expanded", "article", true), "expanded");

  // shouldAutoMountPractice: explicit directive wins, qsearch mounts under data-slash-owner="tool", other tools skip.
  const qsearchToolDoc = makeDoc({ toolShell: true });
  const qsRoot = makeEl("div");
  qsRoot.classList.add("shirone-tool-qsearch");
  qsearchToolDoc.body.appendChild(qsRoot);
  assert.equal(shouldAutoMountPractice(qsearchToolDoc.doc), true);

  qsearchToolDoc.body.setAttribute("data-qbank-practice", "off");
  assert.equal(getPracticeDirective(qsearchToolDoc.doc), "off");
  assert.equal(shouldAutoMountPractice(qsearchToolDoc.doc), false);

  const editorToolDoc = makeDoc({ toolShell: true });
  assert.equal(shouldAutoMountPractice(editorToolDoc.doc), false);
  editorToolDoc.body.setAttribute("data-qbank-practice", "on");
  assert.equal(shouldAutoMountPractice(editorToolDoc.doc), true);
});

test("built qbank-practice bundle ships ESM/IIFE/CSS with no inline staging, tool-shell guard, legacy fallback, SPA rescan/destroy, and full scoring", async () => {
  const distDir = path.join(ROOT, "dist");
  const esmPath = path.join(distDir, "qbank-practice.js");
  const css = fs.readFileSync(path.join(distDir, "qbank-practice.css"), "utf8");
  const iife = fs.readFileSync(path.join(distDir, "qbank-practice.iife.js"), "utf8");

  assert.ok(fs.existsSync(path.join(distDir, "LICENSE")));
  assert.ok(fs.existsSync(path.join(distDir, "index.html")));
  assert.ok(fs.existsSync(esmPath));
  assert.equal(iife.includes("STAGING_KEY"), false);
  assert.equal(iife.includes("staging-dialog"), false);
  assert.match(css, /@media print/);
  assert.match(css, /@media screen\s*\{[^}]*content-visibility:\s*auto/);
  assert.match(css, /var\(--md-sys-color-/);

  const esm = await import(pathToFileURL(esmPath).href);
  const prevDoc = globalThis.document;
  const prevLoc = globalThis.location;

  try {
    // 1. Generic tool shell does not auto-mount, but qsearch page under data-slash-owner="tool" DOES mount.
    const toolEnv = makeDoc({ toolShell: true });
    globalThis.document = toolEnv.doc as unknown as Document;
    const noop = esm.createQbankPractice({ siteRoot: "/S26-1_202703" });
    assert.equal(noop.active, false);
    assert.equal(toolEnv.doc.listenerCount("click"), 0);

    const qsEnv = makeDoc({ toolShell: true });
    const qsEl = makeEl("div");
    qsEl.classList.add("shirone-tool-qsearch");
    qsEnv.body.appendChild(qsEl);
    globalThis.document = qsEnv.doc as unknown as Document;
    const qsInst = esm.createQbankPractice({ siteRoot: "/S26-1_202703" });
    assert.equal(qsInst.active, true);
    qsInst.destroy();

    // 2. Article rich mode (no stage mounted -> stage buttons gracefully hidden!)
    const art = makeDoc({ title: "第1讲练习 · S26" });
    globalThis.document = art.doc as unknown as Document;
    globalThis.location = { pathname: "/ch01" } as Location;
    const storage = createMemoryStorage();
    const headerMount = makeEl("div");
    const copied: string[] = [];

    const makeCard = (rec: object, optCount: number, isMulti = false, isSubj = false) => {
      const card = makeEl("article");
      card.classList.add("qcard");
      card.setAttribute("data-qid", (rec as { id: string }).id);
      const script = makeEl("script");
      script.classList.add("qbank-record");
      script.textContent = JSON.stringify(rec);
      const badge = makeEl("span");
      badge.setAttribute("data-status-badge", "");
      badge.hidden = true;
      const copyBtn = makeEl("button");
      copyBtn.classList.add("q-copy-btn");
      card.append(script, badge, copyBtn);
      const ul = makeEl("ul");
      ul.classList.add("qcard-opts");
      for (let i = 0; i < optCount; i += 1) {
        ul.appendChild(makeEl("li"));
      }
      if (optCount > 0) card.appendChild(ul);
      if (isMulti) {
        const sub = makeEl("button");
        sub.setAttribute("data-submit-multi", "");
        card.appendChild(sub);
      }
      if (isSubj) {
        const ok = makeEl("button");
        ok.setAttribute("data-self-grade", "correct");
        const bad = makeEl("button");
        bad.setAttribute("data-self-grade", "wrong");
        card.append(ok, bad);
      }
      const det = makeEl("details");
      det.setAttribute("data-answer", "");
      card.appendChild(det);
      return { card, ul, det, copyBtn };
    };

    const c1 = makeCard({ id: "a-1", type: "single", question: "q1", choices: ["A", "B"], answer: [1], category: "" }, 2);
    const c2 = makeCard({ id: "a-2", type: "multi", question: "q2", choices: ["A", "B", "C"], answer: [0, 2], category: "" }, 3, true);
    const c3 = makeCard({ id: "a-3", type: "calc", question: "q3", choices: [], answer: "42", category: "" }, 0, false, true);
    art.body.append(c1.card, c2.card, c3.card);

    const inst = esm.createQbankPractice({
      siteRoot: "/S26-1_202703",
      headerMount,
      storage,
      stage: null,
      copyFn: async (t: string) => {
        copied.push(t);
        return true;
      },
    });
    assert.equal(inst.active, true);
    assert.deepEqual(inst.getStats(), { total: 3, done: 0, correct: 0, wrong: 0, left: 3 });
    const header = inst.getHeaderElement()!;
    assert.equal(header.hidden, false);
    assert.equal(header.querySelector('[data-ans-act="stage-all"]')?.hidden, true);

    // Single wrong pick -> opens answer and records wrong
    c1.ul.children[0].dispatchEvent({ type: "click" });
    assert.equal(c1.det.open, true);
    assert.deepEqual(inst.getStats(), { total: 3, done: 1, correct: 0, wrong: 1, left: 2 });

    // Multi pick [0, 2] + submit -> correct
    c2.ul.children[0].dispatchEvent({ type: "click" });
    c2.ul.children[2].dispatchEvent({ type: "click" });
    c2.card.querySelector("[data-submit-multi]")!.dispatchEvent({ type: "click" });
    assert.deepEqual(inst.getStats(), { total: 3, done: 2, correct: 1, wrong: 1, left: 1 });

    // Subjective self-grade -> correct
    c3.card.querySelector('[data-self-grade="correct"]')!.dispatchEvent({ type: "click" });
    assert.deepEqual(inst.getStats(), { total: 3, done: 3, correct: 2, wrong: 1, left: 0 });

    // Copy single line JSONL
    c1.copyBtn.dispatchEvent({ type: "click" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(JSON.parse(copied[0]).id, "a-1");

    // 3. Stage buttons appear when globalThis.qbankStage is mounted LATE (even if `stage: undefined` was passed!)
    const lateEnv = makeDoc({ title: "延迟暂存 · S26" });
    globalThis.document = lateEnv.doc as unknown as Document;
    const lateCard = makeCard({ id: "l-1", type: "single", question: "q", choices: ["A", "B"], answer: [0], category: "" }, 2);
    lateEnv.body.appendChild(lateCard.card);
    const lateInst = esm.createQbankPractice({
      siteRoot: "/S26-1_202703",
      headerMount,
      storage: createMemoryStorage(),
      stage: undefined,
      instanceId: "late-stage",
    });
    assert.equal(lateInst.getHeaderElement()!.querySelector('[data-ans-act="stage-all"]')?.hidden, true);
    const lateStaged: Array<{ ids: string[] }> = [];
    (globalThis as { qbankStage?: unknown }).qbankStage = {
      stage(recs: Array<{ id: string }>) {
        lateStaged.push({ ids: recs.map((r) => r.id) });
      },
    };
    // Opening the dropdown menu refreshes stage button visibility immediately.
    const lateHeader = lateInst.getHeaderElement()!;
    lateHeader.children[1].dispatchEvent({ type: "click", stopPropagation() {} });
    assert.equal(lateHeader.querySelector('[data-ans-act="stage-all"]')?.hidden, false);
    lateInst.destroy();

    // Restore article doc for next checks
    globalThis.document = art.doc as unknown as Document;

    // Stage explicit `stage: null` stays hidden even when globalThis.qbankStage exists.
    const staged: Array<{ ids: string[]; src: string }> = [];
    (globalThis as { qbankStage?: unknown }).qbankStage = {
      stage(recs: Array<{ id: string }>, src: string) {
        staged.push({ ids: recs.map((r) => r.id), src });
      },
    };
    const instWithStage = esm.createQbankPractice({
      siteRoot: "/S26-1_202703",
      headerMount,
      storage,
      instanceId: "with-stage",
    });
    assert.equal(instWithStage.getHeaderElement()!.querySelector('[data-ans-act="stage-all"]')?.hidden, false);
    const stageWrongBtn = instWithStage.getHeaderElement()!.querySelector('[data-ans-act="stage-wrong"]')!;
    instWithStage.getHeaderElement()!.querySelector(".ans-split-menu")!.dispatchEvent({ type: "click", target: stageWrongBtn });
    assert.deepEqual(staged[0].ids, ["a-1"]);
    instWithStage.destroy();
    delete (globalThis as { qbankStage?: unknown }).qbankStage;

    // 4. SPA rescan onto a legacy page (only details[data-answer], no .qbank-record)
    // Even with explicit defaultMode: "practice", legacy-only mode normalizes to "collapsed".
    art.body.children = [];
    const legacyDet = makeEl("details");
    legacyDet.setAttribute("data-answer", "");
    art.body.appendChild(legacyDet);
    const legacyInst = esm.createQbankPractice({
      siteRoot: "/S26-1_202703",
      headerMount,
      storage: createMemoryStorage(),
      defaultMode: "practice",
      instanceId: "legacy-default",
    });
    assert.equal(legacyInst.getMode(), "collapsed");
    legacyInst.destroy();

    inst.rescan();
    assert.equal(inst.getHeaderElement()!.hidden, false);
    assert.equal(inst.getHeaderElement()!.querySelector('[data-ans-mode="practice"]')?.hidden, true);
    assert.equal(inst.getHeaderElement()!.querySelector('[data-ans-act="copy-all"]')?.hidden, true);
    inst.setMode("expanded");
    assert.equal(legacyDet.open, true);
    inst.setMode("collapsed");
    assert.equal(legacyDet.open, false);

    inst.destroy();
    assert.equal(art.doc.listenerCount("click"), 0);
    assert.equal(art.doc.listenerCount("keydown"), 0);
    assert.equal(art.doc.listenerCount("qbank:bank-change"), 0);

    // 5. IIFE attaches window.QbankPractice cleanly
    const sandbox = {
      URL,
      Blob,
      console,
      setTimeout,
      clearTimeout,
      localStorage: storage,
      document: toolEnv.doc,
      window: {},
    };
    vm.runInNewContext(iife, sandbox);
    assert.equal(typeof (sandbox as { QbankPractice?: { createQbankPractice?: unknown } }).QbankPractice?.createQbankPractice, "function");
  } finally {
    globalThis.document = prevDoc;
    globalThis.location = prevLoc;
  }
});

test("qbank-practice locales en-US.json and zh-CN.json have zero missing/extra keys and cover fragment.html data-i18n* attributes", async () => {
  const esm = await import(pathToFileURL(path.join(ROOT, "dist", "qbank-practice.js")).href);
  const enRaw = fs.readFileSync(path.join(ROOT, "locales", "en-US.json"), "utf8");
  const zhRaw = fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8");
  const enParsed = esm.parsePracticeLocaleJson(enRaw, "en-US.json");
  const zhParsed = esm.parsePracticeLocaleJson(zhRaw, "zh-CN.json");

  assert.deepEqual(enParsed.warnings, []);
  assert.deepEqual(zhParsed.warnings, []);

  const cov = esm.checkPracticeLocaleCoverage(enParsed.messages, zhParsed.messages, "zh-CN");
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
});

test("qbank-practice built i18n runtime handles BCP 47/POSIX, fallback chains, strict JSON, duplicates, plural coverage, Intl.PluralRules, and applyPracticeI18n", async () => {
  const esm = await import(pathToFileURL(path.join(ROOT, "dist", "qbank-practice.js")).href);

  // Normalization
  assert.equal(esm.normalizePracticeLocale("en"), "en-US");
  assert.equal(esm.normalizePracticeLocale("zh"), "zh-CN");
  assert.equal(esm.normalizePracticeLocale("zh_CN.UTF-8@hans"), "zh-CN");
  assert.equal(esm.normalizePracticeLocale("zh-hant-tw"), "zh-Hant-TW");
  assert.equal(esm.normalizePracticeLocale("en_GB.UTF-8"), "en-GB");
  assert.equal(esm.normalizePracticeLocale(""), "en-US");

  // Fallback chain
  assert.deepEqual(esm.getPracticeFallbackChain("en-US"), ["en-US"]);
  assert.deepEqual(esm.getPracticeFallbackChain("en"), ["en-US"]);
  assert.deepEqual(esm.getPracticeFallbackChain("en-GB"), ["en-GB", "en", "en-US"]);
  assert.deepEqual(esm.getPracticeFallbackChain("zh-Hant-TW"), ["zh-Hant-TW", "zh-Hant", "zh", "zh-CN", "en-US"]);
  assert.deepEqual(esm.getPracticeFallbackChain("zh-CN"), ["zh-CN", "zh", "en-US"]);
  assert.deepEqual(esm.getPracticeFallbackChain("zh_CN.UTF-8@hans"), ["zh-CN", "zh", "en-US"]);
  assert.deepEqual(esm.getPracticeFallbackChain("fr-FR"), ["fr-FR", "fr", "en-US"]);

  // Duplicate key scanner (top-level only, respects escapes and nesting)
  assert.deepEqual(
    esm.findDuplicateJsonKeys('{"a":"1","nested":{"a":"2","b":[1,2,3]},"a":"3","k\\u0031":"x","k1":"y"}'),
    ["a", "k1"],
  );
  assert.deepEqual(esm.findDuplicateJsonKeys('{"a":"{\\"a\\":1}","b":[1,{"a":2}]}'), []);

  // Strict JSON parsing throws
  assert.throws(() => esm.parsePracticeLocaleJson("{bad", "bad.json"), SyntaxError);
  assert.throws(() => esm.parsePracticeLocaleJson('["a"]', "arr.json"), TypeError);
  assert.throws(() => esm.parsePracticeLocaleJson("null", "null.json"), TypeError);
  assert.throws(() => esm.parsePracticeLocaleJson('{"": "empty"}', "empty.json"), TypeError);
  assert.throws(() => esm.parsePracticeLocaleJson('{"a": 123}', "num.json"), TypeError);

  // Duplicate warning (last value wins)
  const dupWarns: string[] = [];
  const dupRes = esm.parsePracticeLocaleJson('{"a":"first","a":"second"}', "dup.json", (m: string) => dupWarns.push(m));
  assert.equal(dupRes.messages.a, "second");
  assert.equal(dupWarns.length, 1);
  assert.match(dupWarns[0], /duplicate key "a"/);

  // Plural-aware coverage check
  const base = {
    plain: "Hello",
    "items.one": "{count} item",
    "items.other": "{count} items",
  };
  const zhOk = esm.checkPracticeLocaleCoverage(base, { plain: "你好", "items.other": "{count} 题" }, "zh-CN");
  assert.deepEqual(zhOk.missing, []);
  assert.deepEqual(zhOk.extra, []);

  const ruMissing = esm.checkPracticeLocaleCoverage(base, { plain: "Привет", "items.one": "1", "items.few": "2", "items.other": "5" }, "ru");
  assert.deepEqual(ruMissing.missing, ["items.many"]);
  assert.deepEqual(ruMissing.extra, []);

  const withExtra = esm.checkPracticeLocaleCoverage(base, { "items.other": "{count} 题", "unknown.key": "x" }, "zh-CN");
  assert.deepEqual(withExtra.missing, ["plain"]);
  assert.deepEqual(withExtra.extra, ["unknown.key"]);

  // Intl.PluralRules runtime
  const enI18n = esm.createPracticeI18n({ lang: "en-US", warn: () => {} });
  assert.equal(enI18n.t("toast.copiedAll", { count: 1 }), "Copied 1 item (JSONL)");
  assert.equal(enI18n.t("toast.copiedAll", { count: 3 }), "Copied all 3 items (JSONL)");
  assert.equal(enI18n.t("toast.copiedWrong", { count: 1 }), "Copied 1 wrong item (JSONL)");
  assert.equal(enI18n.t("toast.copiedWrong", { count: 2 }), "Copied 2 wrong items (JSONL)");
  assert.equal(enI18n.t("toast.dlAll", { count: 1, name: "a.jsonl" }), "Downloaded 1 item (a.jsonl)");
  assert.equal(enI18n.t("toast.dlAll", { count: 4, name: "a.jsonl" }), "Downloaded all 4 items (a.jsonl)");
  assert.equal(enI18n.t("toast.dlWrong", { count: 1, name: "w.jsonl" }), "Downloaded 1 wrong item (w.jsonl)");
  assert.equal(enI18n.t("toast.dlWrong", { count: 2, name: "w.jsonl" }), "Downloaded 2 wrong items (w.jsonl)");

  const zhJson = fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8");
  const zhI18n = esm.createPracticeI18n({ lang: "zh-CN", localeJson: zhJson, warn: () => {} });
  assert.equal(zhI18n.t("toast.copiedAll", { count: 1 }), "已复制所有题 1 题（JSONL）");
  assert.equal(zhI18n.t("toast.copiedAll", { count: 3 }), "已复制所有题 3 题（JSONL）");
  assert.equal(zhI18n.t("toast.dlWrong", { count: 1, name: "w.jsonl" }), "已下载 1 道错题（w.jsonl）");
  assert.equal(zhI18n.t("toast.dlWrong", { count: 2, name: "w.jsonl" }), "已下载 2 道错题（w.jsonl）");

  // Finding #4: plural fallback does not leak English .one into pack, and falls back to en-US plural rules when missing from pack
  const frPartialI18n = esm.createPracticeI18n({
    lang: "fr-FR",
    baseMessages: { "items.one": "{count} item", "items.other": "{count} items" },
    messages: { "items.other": "{count} élément(s)" },
    warn: () => {},
  });
  assert.equal(frPartialI18n.t("items", { count: 1 }), "1 élément(s)");
  assert.equal(frPartialI18n.t("items", { count: 2 }), "2 élément(s)");

  const zhMissingPluralI18n = esm.createPracticeI18n({
    lang: "zh-CN",
    baseMessages: { "items.one": "{count} item", "items.other": "{count} items" },
    messages: {},
    warn: () => {},
  });
  assert.equal(zhMissingPluralI18n.t("items", { count: 1 }), "1 item");
  assert.equal(zhMissingPluralI18n.t("items", { count: 2 }), "2 items");

  // Finding #11: single-pass variable interpolation skips undefined/null and missing keys
  const interpI18n = esm.createPracticeI18n({
    lang: "en-US",
    baseMessages: { tpl: "{a} {b} {missing} {undef} {nul}" },
    warn: () => {},
  });
  assert.equal(
    interpI18n.t("tpl", { a: "{b}", b: "B", undef: undefined, nul: null }),
    "{b} B {missing} {undef} {nul}",
  );

  // applyPracticeI18n updates all 5 data-i18n* attribute forms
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
  const nText = makeNode("data-i18n", "demo.barLabel");
  const nHtml = makeNode("data-i18n-html", "rich");
  const nPh = makeNode("data-i18n-placeholder", "default.bankName");
  const nAria = makeNode("data-i18n-aria-label", "header.menuAria");
  const nTitle = makeNode("data-i18n-title", "mode.practice");
  const map: Record<string, unknown[]> = {
    "[data-i18n]": [nText],
    "[data-i18n-html]": [nHtml],
    "[data-i18n-placeholder]": [nPh],
    "[data-i18n-aria-label]": [nAria],
    "[data-i18n-title]": [nTitle],
  };
  const customI18n = esm.createPracticeI18n({
    lang: "en-US",
    messages: { rich: "<em>Hi</em>" },
    warn: () => {},
  });
  esm.applyPracticeI18n({ querySelectorAll: (sel: string) => map[sel] ?? [] }, customI18n.t);
  assert.equal(nText.textContent, "Header split button preview:");
  assert.equal(nHtml.innerHTML, "<em>Hi</em>");
  assert.equal(nPh.attrs.placeholder, "bank");
  assert.equal(nAria.attrs["aria-label"], "Practice and answer menu");
  assert.equal(nTitle.attrs.title, "Practice mode");

  // Runtime override triggers applyPracticeI18n inside createQbankPractice
  const rtEnv = makeDoc({ title: "RT · S26" });
  const labelEl = makeEl("span");
  labelEl.setAttribute("data-i18n", "demo.barLabel");
  rtEnv.body.appendChild(labelEl);
  const origQsa = rtEnv.doc.querySelectorAll;
  rtEnv.doc.querySelectorAll = (sel: string) => (sel === "[data-i18n]" ? [labelEl] : origQsa(sel));
  const prevDoc = globalThis.document;
  globalThis.document = rtEnv.doc as unknown as Document;
  try {
    const inst = esm.createQbankPractice({
      siteRoot: "/rt",
      storage: createMemoryStorage(),
      force: true,
      lang: "zh-CN",
      localeJson: zhJson,
      instanceId: "rt-i18n",
    });
    assert.equal(labelEl.textContent, "顶栏分裂按钮预览：");
    inst.destroy();
  } finally {
    globalThis.document = prevDoc;
  }
});

test("qbank-practice build smoke test supports --lang zh-CN, custom --locale with shell.*/answerCount.* passthrough, HTML code tags, $$ preservation, and U+2028/U+2029 escaping", () => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "qpractice-i18n-"));
  const zhOut = path.join(tmpBase, "zh");
  const customOut = path.join(tmpBase, "custom");
  const customLocale = path.join(tmpBase, "custom.json");
  try {
    // Finding #7: default en-US dist keeps <code> tags inside subtitle
    const enHtml = fs.readFileSync(path.join(ROOT, "dist", "index.html"), "utf8");
    assert.match(enHtml, /data-i18n-html="demo\.subtitle"[^>]*>[\s\S]*?<code>0\/N Practice ▾<\/code>/);
    assert.match(enHtml, /data-i18n-html="demo\.subtitle"[^>]*>[\s\S]*?<code>qbank-stage<\/code>/);

    execFileSync(process.execPath, [path.join(ROOT, "scripts", "build.ts"), "--lang", "zh-CN", "--out", zhOut], {
      cwd: ROOT,
      stdio: "pipe",
    });
    const zhHtml = fs.readFileSync(path.join(zhOut, "index.html"), "utf8");
    assert.match(zhHtml, /<html[^>]*\blang="zh-CN"/);
    assert.match(zhHtml, /globalThis\.QBANK_PRACTICE_LOCALE=/);
    assert.match(zhHtml, /顶栏分裂按钮预览：/);
    assert.match(zhHtml, /<code>0\/N 练习 ▾<\/code>/);
    assert.match(zhHtml, /<code>qbank-stage<\/code>/);

    // Finding #3, #6, #13: shell.*/answerCount.* split before coverage check & boot JSON; $$ preserved; \u2028/\u2029 escaped
    const baseJson = JSON.parse(fs.readFileSync(path.join(ROOT, "locales", "zh-CN.json"), "utf8"));
    baseJson["demo.barLabel"] = "Custom $$100 Bar:\u2028\u2029";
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
    assert.ok(customHtml.includes("Custom $$100 Bar:"), "expected $$ to be preserved literally");
    const bootMatch = /<script>globalThis\.QBANK_PRACTICE_LOCALE=([^\n]+);<\/script>/.exec(customHtml);
    assert.ok(bootMatch, "expected QBANK_PRACTICE_LOCALE boot script");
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
    assert.equal(injectedToolMessages["demo.barLabel"], "Custom $$100 Bar:\u2028\u2029");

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
      "demo.barLabel": "Bar",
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
    assert.equal("demo.barLabel" in shellObj, false);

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
