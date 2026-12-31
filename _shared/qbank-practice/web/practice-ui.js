/**
 * Zero-framework, pure-DOM practice runtime UI controller for qbank-practice.
 * - Zero inline staging code: integrates optionally with `options.stage` / `globalThis.qbankStage`.
 * - Progressive compatibility:
 *     1) `qbank-search` mode (`.shirone-tool-qsearch` + `qbank:bank-change` / `qbank:results-rendered`)
 *     2) Article rich mode (`script.qbank-record` + `.qcard[data-qid]`)
 *     3) Legacy fallback mode (only `details[data-answer]` present)
 * - SPA lifecycle: `rescan()` and `destroy()`.
 * - Pure DOM APIs only (zero innerHTML).
 */

import { applyPracticeI18n, createPracticeI18n } from "./i18n.js";
import {
  VALID_MODES,
  buildJsonl,
  buildModeKey,
  buildProgressKey,
  computeStats,
  createProgressStore,
  isCatalogLink,
  isObjectiveCorrect,
  isSubjectiveRecord,
  isToolShell,
  normalizeMode,
  normalizeSiteRoot,
  shouldAutoMountPractice,
  stripIndexFields,
} from "./practice-core.js";

const MODE_KEYS = ["practice", "hidden", "collapsed", "expanded"];

async function defaultCopyText(text) {
  if (globalThis.navigator?.clipboard && typeof globalThis.navigator.clipboard.writeText === "function") {
    try {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through
    }
  }
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  document.body?.appendChild(ta);
  ta.select?.();
  try {
    return typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    ta.remove?.();
  }
}

function defaultDownloadText(content, filename) {
  if (typeof Blob !== "function" || typeof URL?.createObjectURL !== "function") return false;
  const blob = new Blob([content], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body?.appendChild(a);
  a.click?.();
  a.remove?.();
  globalThis.setTimeout?.(() => URL.revokeObjectURL(url), 1000);
  return true;
}

function sanitizeFilename(raw, fallback = "qbank-practice") {
  const s = String(raw || "")
    .trim()
    .replace(/[^\w.\-\u4e00-\u9fff]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return s || fallback;
}

function makeNoopApi(siteRoot) {
  return {
    active: false,
    siteRoot,
    getMode: () => "collapsed",
    setMode: () => {},
    getStats: () => ({ total: 0, done: 0, correct: 0, wrong: 0, left: 0 }),
    resetProgress: () => {},
    rescan: () => {},
    destroy: () => {},
    getHeaderElement: () => null,
    mountHeader: () => null,
  };
}

/**
 * Create a qbank-practice runtime instance.
 *
 * @param {{
 *   siteRoot?: string,
 *   headerMount?: Element | null,
 *   stage?: { stage: (records: object[], sourceLabel?: string) => any } | null,
 *   storage?: Storage | null,
 *   defaultMode?: "practice" | "hidden" | "collapsed" | "expanded",
 *   downloadPrefix?: string,
 *   copyFn?: (text: string) => Promise<boolean> | boolean,
 *   downloadFn?: (content: string, filename: string) => boolean,
 *   force?: boolean,
 *   instanceId?: string,
 * }} [options]
 */
export function createQbankPractice(options = {}) {
  const doc = globalThis.document;
  const siteRoot = normalizeSiteRoot(
    options.siteRoot !== undefined ? options.siteRoot : doc?.body?.getAttribute?.("data-site-root") || "/",
  );

  if (!doc || (!options.force && !shouldAutoMountPractice(doc))) {
    return makeNoopApi(siteRoot);
  }

  const storage = options.storage !== undefined ? options.storage : globalThis.localStorage ?? null;
  const i18n = createPracticeI18n(options);
  const t = i18n.t;
  const hasRuntimeLocale = Boolean(
    (globalThis.QBANK_PRACTICE_LOCALE && typeof globalThis.QBANK_PRACTICE_LOCALE === "object") ||
    options.localeJson ||
    options.messages,
  );
  if (hasRuntimeLocale && doc) {
    applyPracticeI18n(doc, t);
  }
  const copyFn = typeof options.copyFn === "function" ? options.copyFn : defaultCopyText;
  const downloadFn = typeof options.downloadFn === "function" ? options.downloadFn : defaultDownloadText;
  const hasExplicitStage = options.stage !== undefined;
  const resolveStage = () => {
    const s = hasExplicitStage ? options.stage : globalThis.qbankStage;
    return s && typeof s.stage === "function" ? s : null;
  };

  let isQsearchPage = false;
  let isLegacyOnly = false;
  let activeIsCatalog = false;
  let activeBankName = "";
  let currentMode = options.defaultMode || "practice";
  let isBulkToggling = false;
  let toastTimer = 0;
  let progressStore = null;
  let progress = {};
  let orderedIds = [];
  const records = new Map();
  const cardCleanups = [];
  let destroyed = false;

  const menuId = `qbank-practice-menu-${options.instanceId || "main"}`;

  // --- Toast notification (pure DOM) ---
  const toastEl = doc.createElement("div");
  toastEl.className = "qbank-practice-toast";
  toastEl.setAttribute("role", "status");
  toastEl.setAttribute("aria-live", "polite");
  toastEl.hidden = true;
  doc.body?.appendChild?.(toastEl);

  function toast(msg, isError = false) {
    toastEl.classList.toggle("is-error", isError);
    toastEl.textContent = msg;
    toastEl.hidden = false;
    globalThis.clearTimeout?.(toastTimer);
    toastTimer =
      globalThis.setTimeout?.(() => {
        toastEl.hidden = true;
      }, isError ? 2800 : 2200) || 0;
  }

  function makeMenuButton(label, cls, attrs = {}) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = cls;
    btn.textContent = label;
    for (const [k, v] of Object.entries(attrs)) btn.setAttribute(k, v);
    return btn;
  }

  // --- Build top-bar split button (`0/N 练习中 ▾`) ---
  const splitWrap = doc.createElement("div");
  splitWrap.className = "qbank-practice-split ans-split-wrap";
  splitWrap.hidden = true;

  const mainBtn = makeMenuButton(t("header.practiceInitial"), "ans-split-btn ans-split-main", {
    "data-state": "practice",
  });
  const caretBtn = makeMenuButton("▾", "ans-split-btn ans-split-caret", {
    "data-state": "practice",
    "aria-haspopup": "menu",
    "aria-expanded": "false",
    "aria-controls": menuId,
    "aria-label": t("header.menuAria"),
  });
  const menuEl = doc.createElement("div");
  menuEl.id = menuId;
  menuEl.className = "ans-split-menu";
  menuEl.setAttribute("role", "menu");
  menuEl.hidden = true;

  const statEl = doc.createElement("div");
  statEl.className = "ans-menu-stat";
  const divAfterStat = doc.createElement("div");
  divAfterStat.className = "split-divider";

  const modeButtons = new Map();
  for (const mode of MODE_KEYS) {
    const b = doc.createElement("button");
    b.type = "button";
    b.className = "ans-menu-item";
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", "false");
    b.setAttribute("data-ans-mode", mode);
    const labelSpan = doc.createElement("span");
    labelSpan.textContent = t(`mode.${mode}`);
    const checkSpan = doc.createElement("span");
    checkSpan.className = "ans-menu-check";
    checkSpan.setAttribute("aria-hidden", "true");
    checkSpan.textContent = "✓";
    b.append(labelSpan, checkSpan);
    modeButtons.set(mode, b);
  }

  const stageDivider = doc.createElement("div");
  stageDivider.className = "split-divider";
  const stageAllBtn = makeMenuButton(t("menu.stageAll", { count: 0 }), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "stage-all",
  });
  const stageWrongBtn = makeMenuButton(t("menu.stageWrong", { count: 0 }), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "stage-wrong",
  });

  const exportDivider = doc.createElement("div");
  exportDivider.className = "split-divider";
  const copyGroupLabel = doc.createElement("div");
  copyGroupLabel.className = "ans-menu-label";
  copyGroupLabel.setAttribute("role", "presentation");
  copyGroupLabel.textContent = t("menu.copyGroup");
  const copyAllBtn = makeMenuButton(t("menu.copyAll", { count: 0 }), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "copy-all",
  });
  const copyWrongBtn = makeMenuButton(t("menu.copyWrong", { count: 0 }), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "copy-wrong",
  });
  const dlGroupLabel = doc.createElement("div");
  dlGroupLabel.className = "ans-menu-label";
  dlGroupLabel.setAttribute("role", "presentation");
  dlGroupLabel.textContent = t("menu.dlGroup");
  const dlAllBtn = makeMenuButton(t("menu.dlAll", { count: 0 }), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "dl-all",
  });
  const dlWrongBtn = makeMenuButton(t("menu.dlWrong", { count: 0 }), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "dl-wrong",
  });
  const resetDivider = doc.createElement("div");
  resetDivider.className = "split-divider";
  const resetBtn = makeMenuButton(t("menu.reset"), "ans-menu-item", {
    role: "menuitem",
    "data-ans-act": "reset",
  });

  menuEl.append(
    statEl,
    divAfterStat,
    ...modeButtons.values(),
    stageDivider,
    stageAllBtn,
    stageWrongBtn,
    exportDivider,
    copyGroupLabel,
    copyAllBtn,
    copyWrongBtn,
    dlGroupLabel,
    dlAllBtn,
    dlWrongBtn,
    resetDivider,
    resetBtn,
  );
  splitWrap.append(mainBtn, caretBtn, menuEl);

  function closeMenu() {
    menuEl.hidden = true;
    caretBtn.setAttribute("aria-expanded", "false");
  }

  function currentDownloadPrefix() {
    if (options.downloadPrefix) return sanitizeFilename(options.downloadPrefix);
    return sanitizeFilename(activeBankName, "qbank-practice");
  }

  function updateHeader() {
    const hasStage = Boolean(resolveStage()) && !isLegacyOnly;
    const stats = computeStats(orderedIds, progress);
    const hasLegacyDetails = isLegacyOnly && doc.querySelectorAll?.("details[data-answer]").length > 0;
    const shouldShow = (isLegacyOnly && hasLegacyDetails) || (stats.total > 0 && !activeIsCatalog);
    splitWrap.hidden = !shouldShow;

    statEl.hidden = isLegacyOnly;
    divAfterStat.hidden = isLegacyOnly;
    const practiceBtn = modeButtons.get("practice");
    if (practiceBtn) practiceBtn.hidden = isLegacyOnly;

    stageDivider.hidden = !hasStage;
    stageAllBtn.hidden = !hasStage;
    stageWrongBtn.hidden = !hasStage;

    exportDivider.hidden = isLegacyOnly;
    copyGroupLabel.hidden = isLegacyOnly;
    copyAllBtn.hidden = isLegacyOnly;
    copyWrongBtn.hidden = isLegacyOnly;
    dlGroupLabel.hidden = isLegacyOnly;
    dlAllBtn.hidden = isLegacyOnly;
    dlWrongBtn.hidden = isLegacyOnly;
    resetDivider.hidden = isLegacyOnly;
    resetBtn.hidden = isLegacyOnly;

    if (isLegacyOnly) {
      const labelMap = {
        hidden: t("header.legacyHidden"),
        collapsed: t("header.legacyCollapsed"),
        expanded: t("header.legacyExpanded"),
      };
      mainBtn.textContent = labelMap[currentMode] || t("header.legacyCollapsed");
      mainBtn.title = t("header.legacyTitle");
    } else if (currentMode === "practice") {
      mainBtn.textContent = t("header.practiceText", { done: stats.done, total: stats.total });
      mainBtn.title = t("header.practiceTitle", stats);
    } else if (currentMode === "hidden") {
      mainBtn.textContent = t("header.hiddenText", { total: stats.total });
      mainBtn.title = t("header.enterPracticeTitle");
    } else if (currentMode === "collapsed") {
      mainBtn.textContent = t("header.collapsedText", { total: stats.total });
      mainBtn.title = t("header.enterPracticeTitle");
    } else {
      mainBtn.textContent = t("header.expandedText", { total: stats.total });
      mainBtn.title = t("header.enterPracticeTitle");
    }

    mainBtn.setAttribute("data-state", currentMode);
    caretBtn.setAttribute("data-state", currentMode);
    statEl.textContent = t("header.stat", stats);
    stageAllBtn.textContent = t("menu.stageAll", { count: stats.total });
    stageWrongBtn.textContent = t("menu.stageWrong", { count: stats.wrong });
    copyAllBtn.textContent = t("menu.copyAll", { count: stats.total });
    copyWrongBtn.textContent = t("menu.copyWrong", { count: stats.wrong });
    dlAllBtn.textContent = t("menu.dlAll", { count: stats.total });
    dlWrongBtn.textContent = t("menu.dlWrong", { count: stats.wrong });

    for (const [m, b] of modeButtons.entries()) {
      b.setAttribute("aria-checked", String(m === currentMode));
    }
  }

  function renderArticleCardState(card) {
    const id = card.getAttribute("data-qid");
    const rec = records.get(id);
    if (!rec) return;
    const st = progress[id] || null;
    const badge = card.querySelector?.("[data-status-badge]");
    card.removeAttribute?.("data-result");
    if (badge) badge.hidden = true;

    const opts = Array.from(card.querySelectorAll?.(".qcard-opts li") || []);
    for (const li of opts) li.classList?.remove("is-selected", "is-correct", "is-wrong");

    if (currentMode === "practice" && st) {
      const picked = Array.isArray(st.picked) ? st.picked : [];
      if (Array.isArray(rec.answer)) {
        const correctSet = new Set(rec.answer);
        if (st.result) {
          opts.forEach((li, idx) => {
            if (correctSet.has(idx)) li.classList?.add("is-correct");
            else if (picked.includes(idx)) li.classList?.add("is-wrong");
          });
        } else {
          opts.forEach((li, idx) => {
            if (picked.includes(idx)) li.classList?.add("is-selected");
          });
        }
      }
      if (st.result) {
        card.setAttribute("data-result", st.result);
        if (badge) {
          badge.hidden = false;
          badge.className = st.result === "correct" ? "qchip qchip-ok" : "qchip qchip-err";
          badge.textContent = st.result === "correct" ? t("badge.correct") : t("badge.wrong");
        }
      }
    }

    for (const b of card.querySelectorAll?.("[data-self-grade]") || []) {
      b.setAttribute("aria-pressed", String(st?.result === b.getAttribute("data-self-grade")));
    }
  }

  function renderQsearchCardState(card) {
    const id = card.getAttribute("data-qid");
    const rec = records.get(id);
    if (!rec || isCatalogLink(rec)) return;
    const st = progress[id] || null;
    const answered = Boolean(st?.result);
    const hideSpoiler = currentMode === "hidden" || (currentMode === "practice" && !answered);
    card.classList?.toggle("qp-hide-spoiler", hideSpoiler);

    const badge = card.querySelector?.("[data-status-badge]");
    card.removeAttribute?.("data-result");
    if (badge) badge.hidden = true;

    const opts = Array.from(card.querySelectorAll?.(".options > .option") || []);
    for (const li of opts) li.classList?.remove("qp-is-selected", "qp-is-correct", "qp-is-wrong");

    if (currentMode === "practice" && st) {
      const picked = Array.isArray(st.picked) ? st.picked : [];
      if (Array.isArray(rec.answer)) {
        const correctSet = new Set(rec.answer);
        if (st.result) {
          opts.forEach((li, idx) => {
            if (correctSet.has(idx)) li.classList?.add("qp-is-correct");
            else if (picked.includes(idx)) li.classList?.add("qp-is-wrong");
          });
        } else {
          opts.forEach((li, idx) => {
            if (picked.includes(idx)) li.classList?.add("qp-is-selected");
          });
        }
      }
      if (st.result) {
        card.setAttribute("data-result", st.result);
        if (badge) {
          badge.hidden = false;
          badge.className = st.result === "correct" ? "qchip qchip-ok" : "qchip qchip-err";
          badge.textContent = st.result === "correct" ? t("badge.correct") : t("badge.wrong");
        }
      }
    }

    for (const b of card.querySelectorAll?.("[data-bool-pick]") || []) {
      const idx = Number(b.getAttribute("data-bool-pick"));
      b.classList?.remove("q-mini-btn-ok", "q-mini-btn-err");
      b.setAttribute("aria-pressed", "false");
      if (currentMode === "practice" && st?.result) {
        const isAns = Array.isArray(rec.answer) && rec.answer[0] === idx;
        const wasPicked = Array.isArray(st.picked) && st.picked[0] === idx;
        if (isAns) {
          b.classList?.add("q-mini-btn-ok");
          b.setAttribute("aria-pressed", "true");
        } else if (wasPicked) {
          b.classList?.add("q-mini-btn-err");
          b.setAttribute("aria-pressed", "true");
        }
      }
    }

    for (const b of card.querySelectorAll?.("[data-self-grade]") || []) {
      b.setAttribute("aria-pressed", String(st?.result === b.getAttribute("data-self-grade")));
    }

    const submitMulti = card.querySelector?.("[data-submit-multi]");
    if (submitMulti) submitMulti.hidden = answered;
    const redoBtn = card.querySelector?.("[data-redo]");
    if (redoBtn) redoBtn.hidden = !answered;
  }

  function enhanceQsearchCard(card) {
    if (card.dataset?.qpBound === "1") return;
    const id = card.getAttribute("data-qid");
    const rec = records.get(id);
    if (!rec || isCatalogLink(rec)) return;
    if (!card.dataset) card.dataset = {};
    card.dataset.qpBound = "1";

    const actions = card.querySelector?.(".card-actions");
    const meta = card.querySelector?.(".card-meta");
    if (meta && !card.querySelector?.("[data-status-badge]")) {
      const badge = doc.createElement("span");
      badge.className = "qchip";
      badge.setAttribute("data-status-badge", "");
      badge.hidden = true;
      meta.insertBefore?.(badge, actions || null);
    }

    const opts = Array.from(card.querySelectorAll?.(".options > .option") || []);
    opts.forEach((li, idx) => {
      li.addEventListener("click", () => {
        if (currentMode !== "practice") return;
        if (rec.type === "single") {
          const ok = isObjectiveCorrect(rec, [idx]);
          progress[id] = { picked: [idx], result: ok ? "correct" : "wrong" };
          progressStore?.save(progress);
          const det = card.querySelector?.('details[data-panel="answer"]');
          if (det) det.open = true;
          renderQsearchCardState(card);
          updateHeader();
        } else if (rec.type === "multi") {
          const prev = progress[id]?.result ? [] : [...(progress[id]?.picked || [])];
          const pos = prev.indexOf(idx);
          if (pos === -1) prev.push(idx);
          else prev.splice(pos, 1);
          prev.sort((a, b) => a - b);
          progress[id] = { picked: prev };
          progressStore?.save(progress);
          renderQsearchCardState(card);
        }
      });
    });

    const bar = doc.createElement("div");
    bar.className = "q-practice-bar";
    if (rec.type === "multi") {
      const btn = makeMenuButton(t("card.submitMulti"), "q-mini-btn q-mini-btn-primary", { "data-submit-multi": "" });
      btn.addEventListener("click", () => {
        const picked = [...(progress[id]?.picked || [])].sort((a, b) => a - b);
        if (picked.length === 0) {
          toast(t("card.selectOne"), true);
          return;
        }
        const ok = isObjectiveCorrect(rec, picked);
        progress[id] = { picked, result: ok ? "correct" : "wrong" };
        progressStore?.save(progress);
        const det = card.querySelector?.('details[data-panel="answer"]');
        if (det) det.open = true;
        renderQsearchCardState(card);
        updateHeader();
      });
      bar.appendChild(btn);
    } else if (rec.type === "boolean") {
      [t("card.boolTrue"), t("card.boolFalse")].forEach((label, idx) => {
        const b = makeMenuButton(label, "q-mini-btn", { "data-bool-pick": String(idx) });
        b.addEventListener("click", () => {
          if (currentMode !== "practice") return;
          const ok = isObjectiveCorrect(rec, [idx]);
          progress[id] = { picked: [idx], result: ok ? "correct" : "wrong" };
          progressStore?.save(progress);
          const det = card.querySelector?.('details[data-panel="answer"]');
          if (det) det.open = true;
          renderQsearchCardState(card);
          updateHeader();
        });
        bar.appendChild(b);
      });
    } else if (isSubjectiveRecord(rec)) {
      const okBtn = makeMenuButton(t("card.selfCorrect"), "q-mini-btn q-mini-btn-ok", { "data-self-grade": "correct" });
      const errBtn = makeMenuButton(t("card.selfWrong"), "q-mini-btn q-mini-btn-err", { "data-self-grade": "wrong" });
      for (const b of [okBtn, errBtn]) {
        b.addEventListener("click", () => {
          progress[id] = { result: b.getAttribute("data-self-grade") };
          progressStore?.save(progress);
          const det = card.querySelector?.('details[data-panel="answer"]');
          if (det) det.open = true;
          renderQsearchCardState(card);
          updateHeader();
        });
      }
      bar.append(okBtn, errBtn);
    }

    if (rec.type === "single" || rec.type === "multi" || rec.type === "boolean") {
      const redoBtn = makeMenuButton(t("card.redo"), "q-mini-btn", { "data-redo": "" });
      redoBtn.hidden = true;
      redoBtn.addEventListener("click", () => {
        delete progress[id];
        progressStore?.save(progress);
        const det = card.querySelector?.('details[data-panel="answer"]');
        if (det) det.open = false;
        renderQsearchCardState(card);
        updateHeader();
      });
      bar.appendChild(redoBtn);
    }

    if (bar.children.length > 0) {
      const firstDet = card.querySelector?.("details[data-panel]");
      card.insertBefore?.(bar, firstDet || null);
    }
  }

  function applyDetailsBulk(run) {
    if (isBulkToggling) return;
    isBulkToggling = true;
    const finish = () => {
      isBulkToggling = false;
    };
    try {
      run();
    } finally {
      if (typeof globalThis.requestAnimationFrame === "function") {
        globalThis.requestAnimationFrame(finish);
      } else {
        finish();
      }
    }
  }

  function applyMode(mode, persist = true) {
    const scope = isQsearchPage ? "qsearch" : "article";
    const next = normalizeMode(mode, scope, isLegacyOnly);
    currentMode = next;

    if (persist && storage && typeof storage.setItem === "function") {
      const mk = buildModeKey({ siteRoot, scope: isQsearchPage ? "qsearch" : "article" });
      try {
        storage.setItem(mk, next);
      } catch {
        // ignore quota
      }
    }

    const html = doc.documentElement;
    html?.classList?.toggle("answers-practice", next === "practice");
    html?.classList?.toggle("answers-hidden", next === "hidden");

    applyDetailsBulk(() => {
      if (isQsearchPage) {
        for (const card of doc.querySelectorAll?.(".shirone-tool-qsearch .card[data-qid]") || []) {
          const id = card.getAttribute("data-qid");
          const rec = records.get(id);
          if (!rec || isCatalogLink(rec)) continue;
          enhanceQsearchCard(card);
          const done = Boolean(progress[id]?.result);
          const ansDet = card.querySelector?.('details[data-panel="answer"]');
          if (ansDet) {
            ansDet.open = next === "expanded" || (next === "practice" && done);
          }
          if (next === "practice" && !done) {
            for (const d of card.querySelectorAll?.('details[data-panel="solution"], details[data-panel="review"]') || []) {
              d.open = false;
            }
          }
          renderQsearchCardState(card);
        }
      } else if (isLegacyOnly) {
        for (const det of doc.querySelectorAll?.("details[data-answer]") || []) {
          det.open = next === "expanded";
        }
      } else {
        for (const card of doc.querySelectorAll?.(".qcard") || []) {
          const det = card.querySelector?.("details[data-answer]");
          const id = card.getAttribute("data-qid");
          const done = Boolean(progress[id]?.result);
          if (det) det.open = next === "expanded" || (next === "practice" && done);
          renderArticleCardState(card);
        }
      }
    });
    updateHeader();
  }

  function clearArticleBindings() {
    while (cardCleanups.length > 0) {
      const fn = cardCleanups.pop();
      try {
        fn();
      } catch {
        // ignore
      }
    }
  }

  function bindArticleCards() {
    clearArticleBindings();
    for (const card of doc.querySelectorAll?.(".qcard") || []) {
      const id = card.getAttribute("data-qid");
      const rec = records.get(id);
      if (!rec) continue;

      const copyBtn = card.querySelector?.(".q-copy-btn");
      if (copyBtn) {
        const onCopy = async () => {
          const ok = await copyFn(JSON.stringify(stripIndexFields(rec)));
          toast(ok ? t("toast.copiedLine", { id }) : t("toast.copyFailed"), !ok);
        };
        copyBtn.addEventListener("click", onCopy);
        cardCleanups.push(() => copyBtn.removeEventListener?.("click", onCopy));
      }

      const opts = Array.from(card.querySelectorAll?.(".qcard-opts li") || []);
      opts.forEach((li, idx) => {
        const onOpt = () => {
          if (currentMode !== "practice") return;
          if (rec.type === "single" || rec.type === "boolean") {
            const ok = isObjectiveCorrect(rec, [idx]);
            progress[id] = { picked: [idx], result: ok ? "correct" : "wrong" };
            progressStore?.save(progress);
            const det = card.querySelector?.("details[data-answer]");
            if (det) det.open = true;
            renderArticleCardState(card);
            updateHeader();
          } else if (rec.type === "multi") {
            const prev = progress[id]?.result ? [] : [...(progress[id]?.picked || [])];
            const pos = prev.indexOf(idx);
            if (pos === -1) prev.push(idx);
            else prev.splice(pos, 1);
            prev.sort((a, b) => a - b);
            progress[id] = { picked: prev };
            progressStore?.save(progress);
            renderArticleCardState(card);
          }
        };
        li.addEventListener("click", onOpt);
        cardCleanups.push(() => li.removeEventListener?.("click", onOpt));
      });

      const submitMulti = card.querySelector?.("[data-submit-multi]");
      if (submitMulti) {
        const onSubmit = () => {
          const picked = [...(progress[id]?.picked || [])].sort((a, b) => a - b);
          if (picked.length === 0) {
            toast(t("card.selectOne"), true);
            return;
          }
          const ok = isObjectiveCorrect(rec, picked);
          progress[id] = { picked, result: ok ? "correct" : "wrong" };
          progressStore?.save(progress);
          const det = card.querySelector?.("details[data-answer]");
          if (det) det.open = true;
          renderArticleCardState(card);
          updateHeader();
        };
        submitMulti.addEventListener("click", onSubmit);
        cardCleanups.push(() => submitMulti.removeEventListener?.("click", onSubmit));
      }

      for (const btn of card.querySelectorAll?.("[data-self-grade]") || []) {
        const onGrade = () => {
          progress[id] = { result: btn.getAttribute("data-self-grade") };
          progressStore?.save(progress);
          const det = card.querySelector?.("details[data-answer]");
          if (det) det.open = true;
          renderArticleCardState(card);
          updateHeader();
        };
        btn.addEventListener("click", onGrade);
        cardCleanups.push(() => btn.removeEventListener?.("click", onGrade));
      }
    }
  }

  function loadSavedMode(scope) {
    const fallback = normalizeMode(options.defaultMode, scope, isLegacyOnly);
    if (!storage || typeof storage.getItem !== "function") return fallback;
    try {
      const v = storage.getItem(buildModeKey({ siteRoot, scope }));
      if (VALID_MODES.includes(v)) return normalizeMode(v, scope, isLegacyOnly);
    } catch {
      // ignore
    }
    return fallback;
  }

  function rescan() {
    if (destroyed) return;
    clearArticleBindings();
    records.clear();
    orderedIds = [];
    activeIsCatalog = false;
    isQsearchPage = Boolean(doc.querySelector?.(".shirone-tool-qsearch"));
    activeBankName = (doc.title || "").split(/[·|]/)[0].trim() || globalThis.location?.pathname || t("default.pageName");

    if (isQsearchPage) {
      isLegacyOnly = false;
      currentMode = loadSavedMode("qsearch");
      applyMode(currentMode, false);
      return;
    }

    for (const s of doc.querySelectorAll?.("script.qbank-record") || []) {
      try {
        const rec = JSON.parse(s.textContent || "{}");
        if (rec && rec.id && !isCatalogLink(rec)) {
          records.set(rec.id, stripIndexFields(rec));
          orderedIds.push(rec.id);
        }
      } catch {
        // skip malformed record script
      }
    }

    if (orderedIds.length === 0) {
      isLegacyOnly = (doc.querySelectorAll?.("details[data-answer]").length || 0) > 0;
      progressStore = null;
      progress = {};
      currentMode = loadSavedMode("article");
      applyMode(currentMode, false);
      return;
    }

    isLegacyOnly = false;
    const pk = buildProgressKey({
      siteRoot,
      scope: "article",
      pathKey: globalThis.location?.pathname || "/",
      bankName: activeBankName,
      orderedIds,
    });
    progressStore = createProgressStore(pk, storage);
    progress = progressStore.load();
    currentMode = loadSavedMode("article");
    bindArticleCards();
    applyMode(currentMode, false);
  }

  // --- Wire top-bar split button & global listeners ---
  const onMainClick = () => {
    if (isLegacyOnly) {
      applyMode(currentMode === "expanded" ? "collapsed" : "expanded");
    } else {
      applyMode(currentMode === "practice" ? "collapsed" : "practice");
    }
  };
  const onCaretClick = (e) => {
    e.stopPropagation?.();
    const open = menuEl.hidden;
    if (open) updateHeader();
    menuEl.hidden = !open;
    caretBtn.setAttribute("aria-expanded", String(open));
  };
  const onMenuClick = async (e) => {
    const modeBtn = e.target?.closest?.("[data-ans-mode]");
    if (modeBtn) {
      applyMode(modeBtn.getAttribute("data-ans-mode"));
      closeMenu();
      return;
    }
    const actBtn = e.target?.closest?.("[data-ans-act]");
    const act = actBtn?.getAttribute("data-ans-act");
    if (!act) return;

    const total = orderedIds.length;
    const wrongIds = orderedIds.filter((id) => progress[id]?.result === "wrong");
    const prefix = currentDownloadPrefix();
    const stageApi = resolveStage();

    if (act === "stage-all") {
      if (!stageApi) {
        toast(t("toast.noStage"), true);
      } else {
        try {
          stageApi.stage(orderedIds.map((id) => records.get(id)), activeBankName);
        } catch (err) {
          toast(t("toast.stageFailed", { error: err instanceof Error ? err.message : String(err) }), true);
        }
      }
    } else if (act === "stage-wrong") {
      if (!stageApi) {
        toast(t("toast.noStage"), true);
      } else if (wrongIds.length === 0) {
        toast(t("toast.noWrongStage"));
      } else {
        try {
          stageApi.stage(wrongIds.map((id) => records.get(id)), t("toast.wrongSource", { name: activeBankName }));
        } catch (err) {
          toast(t("toast.stageFailed", { error: err instanceof Error ? err.message : String(err) }), true);
        }
      }
    } else if (act === "copy-all") {
      const ok = await copyFn(buildJsonl(orderedIds, records));
      toast(ok ? t("toast.copiedAll", { count: total }) : t("toast.copyFailed"), !ok);
    } else if (act === "copy-wrong") {
      if (wrongIds.length === 0) {
        toast(t("toast.noWrongCopy"));
      } else {
        const ok = await copyFn(buildJsonl(wrongIds, records));
        toast(ok ? t("toast.copiedWrong", { count: wrongIds.length }) : t("toast.copyFailed"), !ok);
      }
    } else if (act === "dl-all") {
      const fname = `${prefix}-all.jsonl`;
      const ok = downloadFn(`${buildJsonl(orderedIds, records)}\n`, fname);
      toast(ok ? t("toast.dlAll", { count: total, name: fname }) : t("toast.dlFailed"), !ok);
    } else if (act === "dl-wrong") {
      if (wrongIds.length === 0) {
        toast(t("toast.noWrongDl"));
      } else {
        const fname = `${prefix}-wrong.jsonl`;
        const ok = downloadFn(`${buildJsonl(wrongIds, records)}\n`, fname);
        toast(ok ? t("toast.dlWrong", { count: wrongIds.length, name: fname }) : t("toast.dlFailed"), !ok);
      }
    } else if (act === "reset") {
      progress = {};
      progressStore?.save(progress);
      applyMode(currentMode, false);
      toast(t("toast.reset", { total }));
    }
    closeMenu();
  };

  const onDocClick = (e) => {
    if (!menuEl.hidden && !menuEl.contains?.(e.target) && e.target !== caretBtn) {
      closeMenu();
    }
  };
  const onDocKeydown = (e) => {
    if (e.key === "Escape" && !menuEl.hidden) {
      e.preventDefault?.();
      closeMenu();
      caretBtn.focus?.();
    }
  };
  const onBankChange = (e) => {
    if (!isQsearchPage) return;
    const detail = e?.detail;
    if (!detail || !Array.isArray(detail.items)) return;
    activeBankName = detail.bankName || t("default.bankName");
    activeIsCatalog = Boolean(detail.isCatalog) || (detail.items.length > 0 && detail.items.every(isCatalogLink));
    records.clear();
    orderedIds = [];
    for (const item of detail.items) {
      if (!item || !item.id || isCatalogLink(item)) continue;
      records.set(item.id, stripIndexFields(item));
      orderedIds.push(item.id);
    }
    const pk = buildProgressKey({
      siteRoot,
      scope: "qsearch",
      bankName: activeBankName,
      orderedIds,
    });
    progressStore = createProgressStore(pk, storage);
    progress = progressStore.load();
    applyMode(currentMode, false);
  };
  const onResultsRendered = () => {
    if (isQsearchPage) applyMode(currentMode, false);
  };

  mainBtn.addEventListener("click", onMainClick);
  caretBtn.addEventListener("click", onCaretClick);
  menuEl.addEventListener("click", onMenuClick);
  doc.addEventListener?.("click", onDocClick);
  doc.addEventListener?.("keydown", onDocKeydown);
  doc.addEventListener?.("qbank:bank-change", onBankChange);
  doc.addEventListener?.("qbank:results-rendered", onResultsRendered);

  function mountHeader(el) {
    if (el && typeof el.appendChild === "function") {
      el.appendChild(splitWrap);
      return splitWrap;
    }
    return null;
  }

  if (options.headerMount) {
    mountHeader(options.headerMount);
  }

  rescan();

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearArticleBindings();
    globalThis.clearTimeout?.(toastTimer);
    doc.removeEventListener?.("click", onDocClick);
    doc.removeEventListener?.("keydown", onDocKeydown);
    doc.removeEventListener?.("qbank:bank-change", onBankChange);
    doc.removeEventListener?.("qbank:results-rendered", onResultsRendered);
    doc.documentElement?.classList?.remove("answers-practice", "answers-hidden");
    splitWrap.remove?.();
    toastEl.remove?.();
  }

  return {
    active: true,
    siteRoot,
    getMode: () => currentMode,
    setMode: (mode) => applyMode(mode, true),
    getStats: () => computeStats(orderedIds, progress),
    resetProgress: () => {
      progress = {};
      progressStore?.save(progress);
      applyMode(currentMode, false);
    },
    rescan,
    destroy,
    getHeaderElement: () => splitWrap,
    mountHeader,
  };
}
