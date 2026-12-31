import assert from "node:assert/strict";
import fs from "node:fs";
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
