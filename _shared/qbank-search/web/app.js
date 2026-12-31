/* --- web/app.ts --- */
/**
 * Zero-dependency browser controller for the JSONL question-bank search tool slot
 * rendered inside the S26 shirone-reader shell.
 * Theme, hue (0-360°), font-size, top bar, breadcrumbs, sidebar, and footer are
 * governed exclusively by shirone-reader.
 * Strictly uses DOM APIs only — zero HTML string sinks, zero inline style writes.
 */

const rootEl = document.querySelector(".shirone-tool-qsearch");
const IS_CUSTOM_MODE = rootEl?.dataset.bankMode === "custom";
const srcParamAttr = rootEl?.dataset.srcParam;
const urlFormAttr = rootEl?.dataset.urlForm;
const catalogAttr = rootEl?.dataset.catalog;
const siteSearchHintAttr = rootEl?.dataset.siteSearchHint;
const ALLOW_SRC_PARAM = srcParamAttr === "on" || (IS_CUSTOM_MODE && srcParamAttr !== "off");
const ALLOW_URL_FORM = urlFormAttr === "on" || (IS_CUSTOM_MODE && urlFormAttr !== "off");
const ALLOW_CATALOG = catalogAttr === "on" || (IS_CUSTOM_MODE && catalogAttr !== "off");
const { lang: UI_LANG, t, markTextLang } = createSearchI18n();
if (globalThis.QBANK_SEARCH_LOCALE) {
  applySearchI18n(rootEl, t);
}
const LOCAL_TYPE_LABEL = (key) => t(`type.${key}`);
const LOCAL_HIT_LABEL = (raw) => t(`hit.${raw}`);
const DEFAULT_BANK_NAME = IS_CUSTOM_MODE ? t("bank.customName") : t("bank.builtinName");
const DEFAULT_BANK_NOTE = IS_CUSTOM_MODE ? t("bank.customNote") : t("bank.builtinNote");
const INITIAL_TITLE = document.title;
const PAGE_SIZE = 50;
const DEFER_AFTER_INDEX = 6;
const LIVE_DEBOUNCE_MS = 220;
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;

const bankDataEl = document.getElementById("bank-data");
const BUILTIN_ITEMS = IS_CUSTOM_MODE
  ? []
  : parseBankJsonl(bankDataEl?.textContent ?? "").items;

const builtinBanksEl = document.getElementById("builtin-banks");
function readBuiltinBanksManifest() {
  if (!builtinBanksEl) return [];
  try {
    const parsed = JSON.parse(builtinBanksEl.textContent ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (b) =>
        b &&
        typeof b === "object" &&
        typeof b.id === "string" &&
        typeof b.label === "string" &&
        typeof b.url === "string",
    );
  } catch {
    return [];
  }
}
const BUILTIN_BANKS = IS_CUSTOM_MODE ? readBuiltinBanksManifest() : [];
const builtinBankCache = new Map();
let activeFetchToken = 0;

const DISPLAY_PREFS_KEY = "qbank-display-prefs";
const DISPLAY_PANEL_META = [
  { key: "hint", label: t("display.hint") },
  { key: "answer", label: t("display.answer") },
  { key: "solution", label: t("display.solution") },
  { key: "review", label: t("display.review") },
];

function loadDisplayPrefs() {
  const defaults = { hint: false, answer: false, solution: false, review: false };
  try {
    const raw = globalThis.localStorage?.getItem(DISPLAY_PREFS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return defaults;
    return {
      hint: Boolean(parsed.hint),
      answer: Boolean(parsed.answer),
      solution: Boolean(parsed.solution),
      review: Boolean(parsed.review),
    };
  } catch {
    return defaults;
  }
}

function saveDisplayPrefs(prefs) {
  try {
    globalThis.localStorage?.setItem(DISPLAY_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
  }
}

const state = {
  bankName: DEFAULT_BANK_NAME,
  bankNote: DEFAULT_BANK_NOTE,
  isBuiltin: true,
  activeBuiltinId: "",
  activeRawText: "",
  activeDownloadName: "",
  isCatalog: false,
  items: BUILTIN_ITEMS,
  activeType: "ALL",
  mode: "all",
  query: "",
  shownLimit: PAGE_SIZE,
  currentMatches: [],
  answerSheetOpen: false,
  answerSheetScope: "visible",
  display: loadDisplayPrefs(),
};

function requireEl(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element: #${id}`);
  return el;
}

const els = {
  title: requireEl("bank-title"),
  subtitle: requireEl("bank-subtitle"),
  form: requireEl("search-form"),
  query: requireEl("query"),
  clearBtn: requireEl("clear-btn"),
  mode: requireEl("mode"),
  typeChips: requireEl("type-chips"),
  displayChips: document.getElementById("display-chips"),
  resultsHeading: requireEl("results-heading"),
  statusBar: requireEl("status-bar"),
  liveRegion: requireEl("live-region"),
  results: requireEl("results"),
  loadMoreBtn: requireEl("load-more-btn"),
  answerSheet: document.getElementById("answer-sheet"),
  importBtn: document.getElementById("import-btn"),
  builtinBankSelect: document.getElementById("builtin-bank-select"),
  downloadBankBtn: document.getElementById("download-bank-btn"),
  exportAnkiBtn: document.getElementById("export-anki-btn"),
  resetBtn: document.getElementById("reset-btn"),
  fileInput: document.getElementById("file-input"),
  dropOverlay: document.getElementById("drop-overlay"),
  specDetails: document.getElementById("jsonl-spec"),
  exampleCode: document.getElementById("jsonl-example"),
  copyExampleBtn: document.getElementById("copy-example-btn"),
  downloadExampleBtn: document.getElementById("download-example-btn"),
  lightbox: document.getElementById("fig-lightbox"),
  lightboxImg: document.getElementById("fig-lightbox-img"),
  lightboxCaption: document.getElementById("fig-lightbox-caption"),
  toast: requireEl("toast"),
};

let toastTimer = 0;
let liveTimer = 0;
let jumpHighlightTimer = 0;
let jumpedCardEl = null;
let chipSignature = "";
const chipButtons = new Map();
let dragDepth = 0;

function showToast(msg, isError = false) {
  els.toast.classList.toggle("error", isError);
  if (els.toast.textContent === msg) {
    els.toast.textContent = "";
    window.setTimeout(() => {
      els.toast.textContent = msg;
    }, 10);
  } else {
    els.toast.textContent = msg;
  }
  els.toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => els.toast.classList.remove("show"), isError ? 2600 : 1600);
}

function announceStatus(msg) {
  clearTimeout(liveTimer);
  liveTimer = window.setTimeout(() => {
    els.liveRegion.textContent = msg;
  }, LIVE_DEBOUNCE_MS);
}

function copyFallback(text) {
  const prevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.setAttribute("aria-hidden", "true");
  ta.className = "qsearch-copy-buffer";
  document.body.appendChild(ta);
  try {
    ta.select();
    return document.execCommand("copy");
  } finally {
    document.body.removeChild(ta);
    if (prevFocus && prevFocus.isConnected) prevFocus.focus({ preventScroll: true });
  }
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      showToast(t("toast.copied", { label }));
      return;
    }
    if (copyFallback(text)) {
      showToast(t("toast.copied", { label }));
      return;
    }
    showToast(t("toast.copyFailed"), true);
  } catch {
    showToast(t("toast.copyFailed"), true);
  }
}

function collectMatchRanges(
  normStr,
  charMap,
  parsedQuery,
) {
  const needles = normStr.includes(parsedQuery.norm)
    ? [parsedQuery.norm]
    : [...parsedQuery.segments].sort((a, b) => b.length - a.length);

  const ranges = [];
  for (const needle of needles) {
    if (!needle) continue;
    let pos = 0;
    while (pos < normStr.length) {
      const idx = normStr.indexOf(needle, pos);
      if (idx === -1) break;
      const endIdx = idx + needle.length - 1;
      if (charMap[idx] && charMap[endIdx]) {
        ranges.push([charMap[idx][0], charMap[endIdx][1]]);
      }
      pos = idx + needle.length;
    }
  }
  return ranges;
}

function mergeRanges(ranges) {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [[sorted[0][0], sorted[0][1]]];
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr[0] <= prev[1]) prev[1] = Math.max(prev[1], curr[1]);
    else merged.push([curr[0], curr[1]]);
  }
  return merged;
}

function appendHighlighted(
  parent,
  text,
  parsedQuery,
) {
  const raw = String(text ?? "");
  if (!raw || !parsedQuery || !parsedQuery.norm) {
    parent.appendChild(document.createTextNode(raw));
    return;
  }

  const { norm, charMap } = normalizeWithMap(raw);
  const ranges = collectMatchRanges(norm, charMap, parsedQuery);
  if (ranges.length === 0) {
    parent.appendChild(document.createTextNode(raw));
    return;
  }

  let cursor = 0;
  for (const [start, end] of mergeRanges(ranges)) {
    if (start > cursor) parent.appendChild(document.createTextNode(raw.slice(cursor, start)));
    const mark = document.createElement("mark");
    mark.textContent = raw.slice(start, end);
    parent.appendChild(mark);
    cursor = end;
  }
  if (cursor < raw.length) parent.appendChild(document.createTextNode(raw.slice(cursor)));
}

/* --- Rich content renderer adapter (implementation lives in web/rich.js) --- */

function queryHitsRaw(raw, parsedQuery) {
  if (!parsedQuery || !parsedQuery.norm) return false;
  const hay = normalizeText(raw);
  if (!hay) return false;
  if (hay.includes(parsedQuery.norm)) return true;
  return parsedQuery.segments.some((s) => s && hay.includes(s));
}

function openLightbox(src, caption) {
  if (!els.lightbox || !els.lightboxImg) return;
  els.lightboxImg.src = src;
  els.lightboxImg.alt = caption || "";
  if (els.lightboxCaption) els.lightboxCaption.textContent = caption || t("card.lightboxFallback");
  if (typeof els.lightbox.showModal === "function") {
    els.lightbox.showModal();
  } else {
    els.lightbox.setAttribute("open", "");
  }
}

function richOpts(parsedQuery) {
  return {
    highlight: parsedQuery ? (parent, text) => appendHighlighted(parent, text, parsedQuery) : null,
    isHit: parsedQuery ? (tex) => queryHitsRaw(tex, parsedQuery) : null,
    onImageClick: (src, caption) => openLightbox(src, caption),
    t,
  };
}

function countTypes(items) {
  const map = new Map();
  for (const it of items) {
    map.set(it.type, (map.get(it.type) || 0) + 1);
  }
  return map;
}

const CUSTOM_OPTION_VALUE = "__custom__";

function syncBuiltinSelectDisplay() {
  const sel = els.builtinBankSelect;
  if (!sel) return;
  let customOpt = null;
  for (const child of sel.children || []) {
    if (child.value === CUSTOM_OPTION_VALUE) {
      customOpt = child;
      break;
    }
  }
  const showCustom = IS_CUSTOM_MODE && !state.isBuiltin && state.items.length > 0;
  if (showCustom) {
    if (!customOpt) {
      customOpt = document.createElement("option");
      customOpt.value = CUSTOM_OPTION_VALUE;
      sel.appendChild(customOpt);
    }
    customOpt.textContent = t("bank.customOpt");
    sel.value = CUSTOM_OPTION_VALUE;
  } else {
    if (customOpt && typeof customOpt.remove === "function") customOpt.remove();
    sel.value = state.activeBuiltinId;
  }
}

function renderHeader() {
  if (IS_CUSTOM_MODE) {
    els.title.textContent = DEFAULT_BANK_NAME;
    document.title = INITIAL_TITLE;
  } else {
    els.title.textContent = state.bankName;
    document.title = state.isBuiltin ? INITIAL_TITLE : `${state.bankName} | ${DEFAULT_BANK_NAME}`;
  }
  const parts = [];
  if (IS_CUSTOM_MODE && state.items.length === 0) {
    parts.push(
      BUILTIN_BANKS.length > 0
        ? t("bank.emptyWithBuiltin")
        : t("bank.emptyCustom"),
    );
  } else {
    const counts = countTypes(state.items);
    parts.push(t("bank.count", { count: state.items.length }));
    for (const [k, v] of counts) parts.push(`${LOCAL_TYPE_LABEL(k)} ${v}`);
  }
  if (state.bankNote) parts.push(state.bankNote);
  els.subtitle.textContent = parts.join(" · ");
  if (els.resetBtn) els.resetBtn.hidden = IS_CUSTOM_MODE ? state.items.length === 0 : true;
  if (els.downloadBankBtn) els.downloadBankBtn.hidden = !state.activeRawText;
  if (els.exportAnkiBtn) els.exportAnkiBtn.hidden = state.items.length === 0;
  if (els.specDetails) els.specDetails.open = state.items.length === 0;
  syncBuiltinSelectDisplay();
}

function syncChipStates() {
  for (const [value, btn] of chipButtons) {
    btn.setAttribute("aria-pressed", String(state.activeType === value));
  }
}

function renderTypeChips() {
  const counts = countTypes(state.items);
  const entries = [["ALL", t("type.all", { count: state.items.length })]];
  for (const [t, n] of counts) entries.push([t, `${LOCAL_TYPE_LABEL(t)} (${n})`]);
  const sig = entries.map(([k, l]) => `${k}\x00${l}`).join("\x01");

  if (sig === chipSignature && chipButtons.size > 0) {
    syncChipStates();
    return;
  }

  chipSignature = sig;
  chipButtons.clear();
  const frag = document.createDocumentFragment();
  for (const [value, label] of entries) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = label;
    btn.setAttribute("aria-pressed", String(state.activeType === value));
    btn.addEventListener("click", () => {
      state.activeType = value;
      state.shownLimit = PAGE_SIZE;
      syncChipStates();
      runSearch();
    });
    chipButtons.set(value, btn);
    frag.appendChild(btn);
  }
  els.typeChips.replaceChildren(frag);
}

function makeBadge(text, extraClass = "") {
  const span = document.createElement("span");
  span.className = extraClass ? `badge ${extraClass}` : "badge";
  span.textContent = text;
  return span;
}

function buildStrengthLabel(match) {
  if (match.matchKind === "cross-field") return t("match.crossField", { strength: match.strength });
  if (match.matchKind === "field-segments") return t("match.segments", { strength: match.strength });
  return t("match.default", { strength: match.strength });
}

function isBankLinkUrl(raw) {
  const s = String(raw ?? "").trim();
  return /^https?:\/\//i.test(s) && /\.(?:jsonl|jsonl\.txt|txt)(?:[?#]|$)/i.test(s) && isSafeBankUrl(s);
}

function buildCopyActions(item) {
  const actions = document.createElement("div");
  actions.className = "card-actions";

  const bankUrl = typeof item.answer === "string" ? item.answer.trim() : "";
  if ((ALLOW_URL_FORM || ALLOW_SRC_PARAM || ALLOW_CATALOG) && isBankLinkUrl(bankUrl)) {
    const loadBtn = document.createElement("button");
    loadBtn.type = "button";
    loadBtn.className = "btn btn-sm btn-primary";
    loadBtn.textContent = t("card.openBank");
    loadBtn.setAttribute("aria-label", t("card.openBankAria", { title: item.question }));
    loadBtn.addEventListener("click", () => {
      void loadBankFromUrl(bankUrl, item.question);
    });
    actions.appendChild(loadBtn);
  }

  const copyAnsBtn = document.createElement("button");
  copyAnsBtn.type = "button";
  copyAnsBtn.className = "btn btn-sm";
  copyAnsBtn.textContent = t("card.copyAnswer");
  copyAnsBtn.setAttribute("aria-label", t("card.copyAnswerAria", { id: item.id }));
  copyAnsBtn.addEventListener("click", () => {
    void copyText(item.answerText, t("card.copyAnswerLabel"));
  });
  actions.appendChild(copyAnsBtn);

  const copyAllBtn = document.createElement("button");
  copyAllBtn.type = "button";
  copyAllBtn.className = "btn btn-sm";
  copyAllBtn.textContent = t("card.copyAll");
  copyAllBtn.setAttribute("aria-label", t("card.copyAllAria", { id: item.id }));
  copyAllBtn.addEventListener("click", () => {
    const optText =
      item.type === "boolean" || isSubjectiveType(item.type)
        ? ""
        : "\n" + item.choices.map((o, i) => `${choiceKey(i)}. ${o}`).join("\n");
  const hintsText = Array.isArray(item.hints) && item.hints.length > 0
      ? `\n${t("card.hintsPrefix")}${item.hints.join(" / ")}`
      : "";
    const expText = item.explanation ? `\n${t("card.explanationPrefix")}${item.explanation}` : "";
    const revText = item.review ? `\n${t("card.reviewPrefix")}${item.review}` : "";
    void copyText(`${item.question}${optText}${hintsText}\n${t("card.answerPrefix")}${item.answerText}${expText}${revText}`, t("card.copyAllLabel"));
  });
  actions.appendChild(copyAllBtn);

  if (!isBankLinkUrl(bankUrl)) {
    const copyJsonlBtn = document.createElement("button");
    copyJsonlBtn.type = "button";
    copyJsonlBtn.className = "btn btn-sm";
    copyJsonlBtn.textContent = t("card.copyJsonl");
    copyJsonlBtn.setAttribute("aria-label", t("card.copyJsonlAria", { id: item.id }));
    copyJsonlBtn.addEventListener("click", () => {
      void copyText(JSON.stringify(snapshotPublicItems([item])[0]), "JSONL");
    });
    actions.appendChild(copyJsonlBtn);
  }
  return actions;
}

function buildCardMeta(match, parsedQuery) {
  const { item } = match;
  const meta = document.createElement("div");
  meta.className = "card-meta";

  const qid = document.createElement("span");
  qid.className = "qid";
  appendHighlighted(qid, item.id, state.mode === "all" ? parsedQuery : null);
  meta.appendChild(qid);

  meta.appendChild(makeBadge(LOCAL_TYPE_LABEL(item.type), "badge-accent"));
  if (item.category) {
    meta.appendChild(makeBadge(item.category, match.hitFields.includes("category") ? "badge-secondary" : ""));
  }
  if (Array.isArray(item.tags)) {
    for (const tag of item.tags) meta.appendChild(makeBadge(`#${tag}`));
  }
  if (item.duplicates && item.duplicates > 1) {
    meta.appendChild(makeBadge(t("card.duplicates", { count: item.duplicates })));
  }
  if (item.examOnly) meta.appendChild(makeBadge(t("card.examOnly"), "badge-warn"));

  const onlyQuestion = match.hitFields.length === 1 && match.hitFields[0] === "question";
  if (match.hitFields.length > 0 && !onlyQuestion) {
    meta.appendChild(makeBadge(t("card.hitPrefix", { fields: match.hitFields.map(LOCAL_HIT_LABEL).join("/") })));
  }
  if (parsedQuery.norm && match.matchKind !== "exact") {
    meta.appendChild(makeBadge(buildStrengthLabel(match), "badge-warn"));
  }
  meta.appendChild(buildCopyActions(item));
  return meta;
}

function detectBankPanels(items) {
  const avail = { hint: false, answer: true, solution: false, review: false };
  for (const it of items) {
    if (Array.isArray(it.hints) && it.hints.length > 0) avail.hint = true;
    if (it.explanation) avail.solution = true;
    if (it.review) avail.review = true;
    if (avail.hint && avail.solution && avail.review) break;
  }
  return avail;
}

function applyDisplayToggleToRenderedCards(panelKey, isOpen) {
  if (!els.results || typeof els.results.querySelectorAll !== "function") return;
  const detailsList = els.results.querySelectorAll(`details[data-panel="${panelKey}"]`);
  for (const d of detailsList) {
    d.open = isOpen;
  }
  if (panelKey === "answer") {
    const cards = els.results.querySelectorAll(".card");
    for (const card of cards) {
      card.classList.toggle("answer-revealed", isOpen);
    }
  }
}

function renderDisplayChips() {
  if (!els.displayChips) return;
  if (state.items.length === 0) {
    els.displayChips.replaceChildren();
    return;
  }
  const avail = detectBankPanels(state.items);
  const frag = document.createDocumentFragment();
  for (const meta of DISPLAY_PANEL_META) {
    if (!avail[meta.key]) continue;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "chip";
    btn.textContent = meta.label;
    btn.setAttribute("data-display-key", meta.key);
    btn.setAttribute("aria-pressed", String(state.display[meta.key]));
    btn.addEventListener("click", () => {
      const next = !state.display[meta.key];
      state.display[meta.key] = next;
      saveDisplayPrefs(state.display);
      btn.setAttribute("aria-pressed", String(next));
      applyDisplayToggleToRenderedCards(meta.key, next);
    });
    frag.appendChild(btn);
    if (meta.key === "answer") {
      const sheetBtn = document.createElement("button");
      sheetBtn.type = "button";
      sheetBtn.id = "answer-sheet-btn";
      sheetBtn.className = "chip chip-action";
      sheetBtn.textContent = t("sheet.openBtn");
      sheetBtn.setAttribute("data-action", "answer-sheet");
      sheetBtn.setAttribute("aria-pressed", String(state.answerSheetOpen));
      sheetBtn.setAttribute("aria-controls", "answer-sheet");
      sheetBtn.addEventListener("click", () => {
        toggleAnswerSheet();
      });
      frag.appendChild(sheetBtn);
    }
  }
  els.displayChips.replaceChildren(frag);
}

function cardDomId(id) {
  return `qcard-${id}`;
}

function syncAnswerSheetButton() {
  const btn = document.getElementById("answer-sheet-btn");
  if (btn) btn.setAttribute("aria-pressed", String(state.answerSheetOpen));
}

let cancelActiveScroll = null;

function cancelPendingScroll() {
  if (typeof cancelActiveScroll === "function") {
    const fn = cancelActiveScroll;
    cancelActiveScroll = null;
    fn();
  }
}

function getScrollOffsetTop(el) {
  let offset = 0;
  try {
    const cs = typeof window.getComputedStyle === "function" ? window.getComputedStyle(el) : null;
    const margin = Number.parseFloat(cs?.scrollMarginTop || "0");
    if (Number.isFinite(margin) && margin > 0) offset = Math.max(offset, margin);
  } catch {
    // ignore
  }
  return offset;
}

function scrollToTarget(target, opts = {}) {
  if (!target) return;
  cancelPendingScroll();

  if (opts.focus !== false) {
    target.setAttribute?.("tabindex", "-1");
  }

  const reducedMotion = Boolean(
    typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)")?.matches,
  );
  const initialBehavior = reducedMotion ? "auto" : "smooth";

  let cancelled = false;
  let rafId = 0;
  let settleTimer = 0;
  let hardStopTimer = 0;
  let ro = null;
  let corrections = 0;
  const maxCorrections = 2;

  const userEvents = [
    ["wheel", () => cleanup()],
    ["touchstart", () => cleanup()],
    [
      "keydown",
      (e) => {
        const k = e?.key;
        if (
          k === "ArrowUp" ||
          k === "ArrowDown" ||
          k === "PageUp" ||
          k === "PageDown" ||
          k === "Home" ||
          k === "End" ||
          k === " "
        ) {
          cleanup();
        }
      },
    ],
  ];

  const onScrollEnd = () => {
    maybeCorrect("scrollend");
  };

  function cleanup() {
    if (cancelled) return;
    cancelled = true;
    if (rafId && typeof window.cancelAnimationFrame === "function") {
      window.cancelAnimationFrame(rafId);
      rafId = 0;
    }
    clearTimeout(settleTimer);
    clearTimeout(hardStopTimer);
    if (ro) {
      ro.disconnect?.();
      ro = null;
    }
    window.removeEventListener?.("scrollend", onScrollEnd);
    for (const [evt, fn] of userEvents) {
      window.removeEventListener?.(evt, fn);
    }
    if (cancelActiveScroll === cleanup) cancelActiveScroll = null;
  }

  function needsCorrection() {
    if (typeof target.getBoundingClientRect !== "function") return false;
    const expectedTop = getScrollOffsetTop(target);
    const rect = target.getBoundingClientRect();
    return Math.abs(rect.top - expectedTop) > 6;
  }

  function maybeCorrect(reason) {
    if (cancelled || corrections >= maxCorrections) {
      cleanup();
      return;
    }
    if (reason === "scrollend" || needsCorrection()) {
      if (needsCorrection()) {
        corrections += 1;
        target.scrollIntoView?.({ behavior: "auto", block: "start" });
      }
    }
    if (reason === "scrollend" || corrections >= maxCorrections) {
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(cleanup, 120);
    }
  }

  function runInitialScroll() {
    if (cancelled) return;
    rafId = 0;
    target.scrollIntoView?.({ behavior: initialBehavior, block: "start" });
    if (opts.focus !== false) {
      target.focus?.({ preventScroll: true });
    }
    // Schedule steady-state correction window to compensate for content-visibility: auto reflow.
    if (typeof window.addEventListener === "function") {
      window.addEventListener("scrollend", onScrollEnd, { once: true });
      for (const [evt, fn] of userEvents) {
        window.addEventListener(evt, fn, { passive: true });
      }
    }
    const ResizeObs = globalThis.ResizeObserver || window.ResizeObserver;
    const observeRoot = els.results || target.parentElement;
    if (typeof ResizeObs === "function" && observeRoot) {
      try {
        ro = new ResizeObs(() => {
          clearTimeout(settleTimer);
          settleTimer = window.setTimeout(() => maybeCorrect("resize"), 80);
        });
        ro.observe(observeRoot);
      } catch {
        ro = null;
      }
    }
    settleTimer = window.setTimeout(() => maybeCorrect("idle"), 260);
    hardStopTimer = window.setTimeout(cleanup, 1200);
  }

  cancelActiveScroll = cleanup;

  if (typeof window.requestAnimationFrame === "function") {
    rafId = window.requestAnimationFrame(runInitialScroll);
  } else {
    runInitialScroll();
  }
}

function jumpToQuestionCard(itemId, matchIndex) {
  if (typeof matchIndex === "number" && matchIndex >= state.shownLimit) {
    state.shownLimit = Math.ceil((matchIndex + 1) / PAGE_SIZE) * PAGE_SIZE;
    runSearch();
  }
  const target = document.getElementById(cardDomId(itemId));
  if (!target) return;
  if (jumpedCardEl && jumpedCardEl !== target) {
    jumpedCardEl.classList.remove("card-jump-highlight");
  }
  target.classList.add("card-jump-highlight");
  jumpedCardEl = target;
  clearTimeout(jumpHighlightTimer);
  jumpHighlightTimer = window.setTimeout(() => {
    target.classList.remove("card-jump-highlight");
    if (jumpedCardEl === target) jumpedCardEl = null;
  }, 1600);
  scrollToTarget(target);
}

function formatObjectiveSheetKey(item) {
  if (item.type === "boolean") {
    return formatAnswerText(item.choices, item.answer, item.type);
  }
  return Array.isArray(item.answer) ? item.answer.map(choiceKey).join("") : "";
}

function formatAltSummary(item) {
  if (!Array.isArray(item.altAnswers) || item.altAnswers.length === 0) return "";
  if (isSubjectiveType(item.type)) return item.altAnswers.join(" | ");
  return item.altAnswers
    .map((indices) =>
      item.type === "boolean"
        ? formatAnswerText(item.choices, indices, item.type)
        : indices.map(choiceKey).join(""),
    )
    .filter(Boolean)
    .join(" / ");
}

function compareQuestionIds(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function renderAnswerSheet() {
  if (!els.answerSheet) return;
  if (!state.answerSheetOpen || state.items.length === 0) {
    els.answerSheet.hidden = true;
    els.answerSheet.replaceChildren();
    return;
  }

  const totalMatches = state.currentMatches.length;
  const visibleCount = Math.min(totalMatches, state.shownLimit);
  const isTruncated = totalMatches > visibleCount;
  const effectiveScope = isTruncated && state.answerSheetScope === "all" ? "all" : "visible";
  const sliced =
    effectiveScope === "all"
      ? state.currentMatches.map((match, matchIndex) => ({ item: match.item, matchIndex }))
      : state.currentMatches
          .slice(0, visibleCount)
          .map((match, matchIndex) => ({ item: match.item, matchIndex }));

  // Unified flat list sorted strictly by natural ID order (no objective/subjective split).
  sliced.sort((a, b) => compareQuestionIds(a.item.id, b.item.id));

  const trimmedQ = state.query.trim();
  const parsedQuery = trimmedQ ? parseQuery(trimmedQ) : null;
  const highlightQuery =
    parsedQuery && parsedQuery.norm && state.mode !== "question" ? parsedQuery : null;

  const frag = document.createDocumentFragment();
  const header = document.createElement("div");
  header.className = "answer-sheet-header";

  const headingGroup = document.createElement("div");
  const title = document.createElement("h2");
  title.id = "answer-sheet-title";
  title.className = "answer-sheet-title";
  title.setAttribute("tabindex", "-1");
  title.textContent = t("sheet.title");
  headingGroup.appendChild(title);

  const countLabel =
    effectiveScope === "visible" && isTruncated
      ? t("sheet.countVisible", { shown: sliced.length, total: totalMatches })
      : t("sheet.countAll", { count: sliced.length });
  const metaParts = [state.bankName, countLabel, t("sheet.sortedById")];
  if (state.activeType !== "ALL") metaParts.push(t("sheet.typeMeta", { label: LOCAL_TYPE_LABEL(state.activeType) }));
  if (trimmedQ) metaParts.push(t("sheet.queryMeta", { query: trimmedQ }));
  const meta = document.createElement("p");
  meta.className = "answer-sheet-meta";
  meta.textContent = metaParts.join(" · ");
  headingGroup.appendChild(meta);
  header.appendChild(headingGroup);

  const actions = document.createElement("div");
  actions.className = "answer-sheet-actions";
  if (isTruncated) {
    const scopeGroup = document.createElement("div");
    scopeGroup.className = "answer-sheet-scope";
    scopeGroup.setAttribute("role", "group");
    scopeGroup.setAttribute("aria-label", t("sheet.scopeAria"));

    const visBtn = document.createElement("button");
    visBtn.type = "button";
    visBtn.className = "chip";
    visBtn.setAttribute("data-sheet-scope", "visible");
    visBtn.setAttribute("aria-pressed", String(effectiveScope === "visible"));
    visBtn.textContent = t("sheet.scopeVisible", { count: visibleCount });
    visBtn.addEventListener("click", () => {
      state.answerSheetScope = "visible";
      renderAnswerSheet();
    });

    const allBtn = document.createElement("button");
    allBtn.type = "button";
    allBtn.className = "chip";
    allBtn.setAttribute("data-sheet-scope", "all");
    allBtn.setAttribute("aria-pressed", String(effectiveScope === "all"));
    allBtn.textContent = t("sheet.scopeAll", { count: totalMatches });
    allBtn.addEventListener("click", () => {
      state.answerSheetScope = "all";
      renderAnswerSheet();
    });

    scopeGroup.appendChild(visBtn);
    scopeGroup.appendChild(allBtn);
    actions.appendChild(scopeGroup);
  }
  const printBtn = document.createElement("button");
  printBtn.type = "button";
  printBtn.className = "btn btn-sm";
  printBtn.textContent = t("sheet.print");
  printBtn.addEventListener("click", () => {
    window.print?.();
  });
  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "btn btn-sm";
  closeBtn.textContent = t("sheet.close");
  closeBtn.addEventListener("click", () => {
    toggleAnswerSheet(false);
  });
  actions.appendChild(printBtn);
  actions.appendChild(closeBtn);
  header.appendChild(actions);
  frag.appendChild(header);

  if (sliced.length === 0) {
    const empty = document.createElement("p");
    empty.className = "answer-sheet-empty";
    empty.textContent = t("sheet.empty");
    frag.appendChild(empty);
  } else {
    const list = document.createElement("div");
    list.className = "answer-sheet-list";
    list.setAttribute("role", "list");
    for (const { item, matchIndex } of sliced) {
      const isSubj = isSubjectiveType(item.type);
      const row = document.createElement("div");
      row.className = "answer-sheet-row";
      row.setAttribute("role", "listitem");

      const link = document.createElement("a");
      link.className = "answer-sheet-qid answer-sheet-id-link";
      link.setAttribute("href", `#${cardDomId(item.id)}`);
      link.textContent = item.id;
      link.addEventListener("click", (e) => {
        e.preventDefault();
        jumpToQuestionCard(item.id, matchIndex);
      });
      row.appendChild(link);

      const body = document.createElement("div");
      body.className = "answer-sheet-body";
      const altText = formatAltSummary(item);
      if (isSubj) {
        appendRichBlock(body, item.answerText, richOpts(highlightQuery));
        if (altText) {
          const altLine = document.createElement("div");
          altLine.className = "answer-sheet-alt";
          const altLabel = document.createElement("span");
          altLabel.className = "answer-label";
          altLabel.textContent = t("sheet.seeAlso");
          altLine.appendChild(altLabel);
          const altSpan = document.createElement("span");
          appendInline(altSpan, altText, richOpts(highlightQuery));
          altLine.appendChild(altSpan);
          body.appendChild(altLine);
        }
      } else {
        const val = document.createElement("span");
        val.className = "answer-sheet-obj-val";
        val.textContent = formatObjectiveSheetKey(item);
        if (altText) {
          const altDot = document.createElement("span");
          altDot.className = "answer-sheet-alt-dot";
          altDot.textContent = "*";
          val.setAttribute("title", t("sheet.seeAlsoTitle", { text: altText }));
          val.appendChild(altDot);
        }
        body.appendChild(val);
      }
      row.appendChild(body);
      list.appendChild(row);
    }
    frag.appendChild(list);
  }

  els.answerSheet.hidden = false;
  els.answerSheet.replaceChildren(frag);
}

function toggleAnswerSheet(forceState) {
  const next = typeof forceState === "boolean" ? forceState : !state.answerSheetOpen;
  state.answerSheetOpen = next;
  syncAnswerSheetButton();
  renderAnswerSheet();
  if (next && els.answerSheet && !els.answerSheet.hidden) {
    const titleEl = document.getElementById("answer-sheet-title") || els.answerSheet;
    scrollToTarget(titleEl);
  } else if (!next) {
    cancelPendingScroll();
  }
}

function makeDisclosurePanel(panelKey, summaryLabel, defaultOpen, isHit, buildBodyFn) {
  const det = document.createElement("details");
  det.className = `m3-disclosure qbank-panel-${panelKey}`;
  det.setAttribute("data-panel", panelKey);
  if (defaultOpen) det.open = true;
  const summary = document.createElement("summary");
  summary.className = "m3-disclosure__summary";
  const indicator = document.createElement("span");
  indicator.className = "m3-disclosure__indicator";
  indicator.setAttribute("aria-hidden", "true");
  const titleSpan = document.createElement("span");
  titleSpan.className = "m3-disclosure__title";
  titleSpan.textContent = isHit ? `${summaryLabel}${t("card.hitSuffix")}` : summaryLabel;
  summary.appendChild(indicator);
  summary.appendChild(titleSpan);
  det.appendChild(summary);
  const body = document.createElement("div");
  body.className = "m3-disclosure__content";
  buildBodyFn(body);
  det.appendChild(body);
  return det;
}

function buildChoicesList(item, parsedQuery) {
  const correctIndices = getCorrectOptionIndices(item);
  const maxLen = item.choices.reduce((m, o) => Math.max(m, o.length), 0);
  const hasRich = item.choices.some((o) => /[$\\`!|]/.test(o));
  const ul = document.createElement("ul");
  ul.className = !hasRich && maxLen <= 18 ? "options cols-2" : "options";
  ul.setAttribute("role", "list");

  item.choices.forEach((opt, idx) => {
    const hit = correctIndices.has(idx);
    const li = document.createElement("li");
    li.className = hit ? "option is-correct" : "option";

    const mark = document.createElement("span");
    mark.className = "opt-mark";
    mark.setAttribute("aria-hidden", "true");
    if (hit) {
      const circle = document.createElement("span");
      circle.className = "opt-mark-circle";
      circle.textContent = `○ ${choiceKey(idx)}.`;
      const check = document.createElement("span");
      check.className = "opt-mark-check";
      check.textContent = `✓ ${choiceKey(idx)}.`;
      mark.appendChild(circle);
      mark.appendChild(check);
    } else {
      mark.textContent = `○ ${choiceKey(idx)}.`;
    }
    li.appendChild(mark);

    if (hit) {
      const srHit = document.createElement("span");
      srHit.className = "visually-hidden sr-correct";
      srHit.textContent = t("card.correctSr");
      li.appendChild(srHit);
    }

    const textSpan = document.createElement("span");
    textSpan.className = "opt-body";
    markTextLang(textSpan, opt);
    appendInline(textSpan, opt, richOpts(state.mode === "all" ? parsedQuery : null));
    li.appendChild(textSpan);
    ul.appendChild(li);
  });
  return ul;
}

function buildAnswerDisclosure(item, parsedQuery, card) {
  const ansKeys =
    item.type === "boolean" || isSubjectiveType(item.type)
      ? ""
      : item.answer.map(choiceKey).join("");
  const isHit = Boolean(parsedQuery.norm && state.mode !== "question" && queryHitsRaw(item.answerText, parsedQuery));
  const det = makeDisclosurePanel("answer", t("display.answer"), state.display.answer, isHit, (body) => {
    const ansRow = document.createElement("div");
    ansRow.className = "qbank-answer-row";
    if (ansKeys) {
      const keyBadge = document.createElement("span");
      keyBadge.className = "badge badge-accent qbank-answer-key";
      keyBadge.textContent = ansKeys;
      ansRow.appendChild(keyBadge);
    }
    const ansBody = document.createElement("div");
    ansBody.className = "answer-body";
    appendRichBlock(ansBody, item.answerText, richOpts(state.mode === "question" ? null : parsedQuery));
    ansRow.appendChild(ansBody);
    body.appendChild(ansRow);

    if (item.altAnswers && item.altAnswers.length > 0) {
      const altLine = document.createElement("div");
      altLine.className = "alt-answer-line";
      const altLabel = document.createElement("span");
      altLabel.className = "answer-label";
      altLabel.textContent = t("card.altLabel");
      altLine.appendChild(altLabel);
      const altText = document.createElement("span");
      const altJoined = isSubjectiveType(item.type)
        ? item.altAnswers.join(" | ")
        : item.altAnswers
            .map((indices) => indices.map((i) => item.choices[i]).filter(Boolean).join(" / "))
            .join(" | ");
      appendInline(altText, altJoined, richOpts(state.mode === "question" ? null : parsedQuery));
      altLine.appendChild(altText);
      body.appendChild(altLine);
    }
  });
  det.addEventListener("toggle", () => {
    card.classList.toggle("answer-revealed", Boolean(det.open));
  });
  return det;
}

function emitHostEvent(name, detail) {
  if (!rootEl || typeof rootEl.dispatchEvent !== "function" || typeof CustomEvent !== "function") {
    return;
  }
  rootEl.dispatchEvent(new CustomEvent(name, { bubbles: true, detail }));
}

function snapshotPublicItems(items) {
  return items.map((item) => {
    const rec = {
      id: item.id,
      type: item.type,
      question: item.question,
      choices: Array.isArray(item.choices) ? [...item.choices] : [],
      answer: Array.isArray(item.answer) ? [...item.answer] : item.answer,
      category: item.category,
    };
    if (item.duplicates !== undefined) rec.duplicates = item.duplicates;
    if (item.examOnly !== undefined) rec.examOnly = item.examOnly;
    if (item.altAnswers !== undefined) rec.altAnswers = item.altAnswers;
    if (item.hints !== undefined) rec.hints = item.hints;
    if (item.explanation !== undefined) rec.explanation = item.explanation;
    if (item.review !== undefined) rec.review = item.review;
    if (item.source !== undefined) rec.source = item.source;
    if (item.tags !== undefined) rec.tags = item.tags;
    return rec;
  });
}

function getCurrentBankJsonl() {
  if (state.activeRawText) return state.activeRawText;
  if (state.items.length === 0) return "";
  return `${snapshotPublicItems(state.items).map((rec) => JSON.stringify(rec)).join("\n")}\n`;
}

function emitBankChange() {
  emitHostEvent("qbank:bank-change", {
    bankName: state.bankName,
    isCatalog: state.isCatalog,
    items: snapshotPublicItems(state.items),
    getJsonl: getCurrentBankJsonl,
  });
}

function buildCard(match, parsedQuery, index) {
  const { item } = match;
  const card = document.createElement("article");
  card.id = cardDomId(item.id);
  card.setAttribute("data-qid", item.id);
  const baseClass = index >= DEFER_AFTER_INDEX ? "card card-deferred" : "card";
  card.className = state.display.answer ? `${baseClass} answer-revealed` : baseClass;
  card.appendChild(buildCardMeta(match, parsedQuery));

  const stem = document.createElement("div");
  stem.className = "stem stem-rich";
  markTextLang(stem, item.question);
  appendRichBlock(stem, item.question, richOpts(state.mode === "answer" ? null : parsedQuery));
  card.appendChild(stem);

  if (item.type !== "boolean" && !isSubjectiveType(item.type)) {
    card.appendChild(buildChoicesList(item, parsedQuery));
  }

  if (Array.isArray(item.hints) && item.hints.length > 0) {
    item.hints.forEach((hintText, idx) => {
      const label = item.hints.length === 1 ? t("card.hintSingle") : t("card.hintNth", { n: idx + 1 });
      const isHit = Boolean(parsedQuery.norm && state.mode === "all" && queryHitsRaw(hintText, parsedQuery));
      card.appendChild(
        makeDisclosurePanel("hint", label, state.display.hint, isHit, (body) => {
          markTextLang(body, hintText);
          appendRichBlock(body, hintText, richOpts(state.mode === "all" ? parsedQuery : null));
        }),
      );
    });
  }

  card.appendChild(buildAnswerDisclosure(item, parsedQuery, card));

  if (item.explanation) {
    const isHit = Boolean(parsedQuery.norm && state.mode === "all" && queryHitsRaw(item.explanation, parsedQuery));
    card.appendChild(
      makeDisclosurePanel("solution", t("card.solution"), state.display.solution, isHit, (body) => {
        markTextLang(body, item.explanation);
        appendRichBlock(body, item.explanation, richOpts(state.mode === "all" ? parsedQuery : null));
      }),
    );
  }

  if (item.review) {
    const isHit = Boolean(parsedQuery.norm && state.mode === "all" && queryHitsRaw(item.review, parsedQuery));
    card.appendChild(
      makeDisclosurePanel("review", t("card.review"), state.display.review, isHit, (body) => {
        markTextLang(body, item.review);
        appendRichBlock(body, item.review, richOpts(state.mode === "all" ? parsedQuery : null));
      }),
    );
  }

  if (item.source) {
    const src = document.createElement("div");
    src.className = "qbank-source";
    src.textContent = `${t("card.sourcePrefix")}${item.source}`;
    card.appendChild(src);
  }

  return card;
}

function computeMatches(
  rawQuery,
  parsedQuery,
) {
  if (rawQuery && !parsedQuery.norm) {
    return {
      matches: [],
      summaryText: t("search.invalidQuery"),
      emptyMessage: t("search.invalidQueryMsg", { query: rawQuery }),
    };
  }
  if (!parsedQuery.norm) {
    const filtered =
      state.activeType === "ALL"
        ? state.items
        : state.items.filter((it) => it.type === state.activeType);
    const matches = filtered.map((item) => ({
      item,
      rank: 0,
      strength: 100,
      coverRatio: 0,
      hitRatio: 0,
      hitLen: 0,
      matchKind: "exact",
      hitFields: [],
      hitSegments: [],
    }));
    const shownNote = matches.length > state.shownLimit ? t("search.shownNote", { shown: state.shownLimit }) : "";
    return { matches, summaryText: t("search.browseSummary", { count: matches.length, total: matches.length, note: shownNote }) };
  }

  const types = state.activeType === "ALL" ? null : [state.activeType];
  const rs = searchBank(state.items, rawQuery, { mode: state.mode, types, limit: 0 });
  const parts = [];
  if (rs.counts.question > 0) parts.push(t("search.bdQuestion", { count: rs.counts.question }));
  if (rs.counts.answerOrChoice > 0) parts.push(t("search.bdAnswer", { count: rs.counts.answerOrChoice }));
  if (rs.counts.category > 0) parts.push(t("search.bdCategory", { count: rs.counts.category }));
  if (rs.counts.extra > 0) parts.push(t("search.bdExtra", { count: rs.counts.extra }));
  const shownNote = rs.total > state.shownLimit ? t("search.shownNote", { shown: state.shownLimit }) : "";
  const breakdown = parts.length > 0 ? t("search.breakdown", { parts: parts.join(" · ") }) : "";
  return { matches: rs.results, summaryText: t("search.hitSummary", { count: rs.total, total: rs.total, note: shownNote, breakdown }) };
}

function runSearch() {
  const rawQuery = state.query.trim();
  const parsedQuery = parseQuery(rawQuery);
  const { matches, summaryText, emptyMessage } = computeMatches(rawQuery, parsedQuery);

  state.currentMatches = matches;
  els.statusBar.textContent = summaryText;
  announceStatus(summaryText);

  if (matches.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent =
      emptyMessage ??
      (parsedQuery.norm
        ? t("search.noMatches", { query: rawQuery })
        : t("search.emptyBank"));
    els.results.replaceChildren(empty);
    els.loadMoreBtn.hidden = true;
    renderAnswerSheet();
    emitHostEvent("qbank:results-rendered", {
      bankName: state.bankName,
      renderedCount: 0,
      totalCount: 0,
    });
    return;
  }

  const visible = matches.slice(0, state.shownLimit);
  const frag = document.createDocumentFragment();
  visible.forEach((m, idx) => frag.appendChild(buildCard(m, parsedQuery, idx)));
  els.results.replaceChildren(frag);

  const remaining = matches.length - visible.length;
  if (remaining > 0) {
    els.loadMoreBtn.textContent = t("search.loadMore", { count: remaining });
    els.loadMoreBtn.hidden = false;
  } else {
    els.loadMoreBtn.hidden = true;
  }
  renderAnswerSheet();
  emitHostEvent("qbank:results-rendered", {
    bankName: state.bankName,
    renderedCount: visible.length,
    totalCount: matches.length,
  });
}

function resetFilters() {
  state.query = "";
  els.query.value = "";
  els.clearBtn.hidden = true;
  state.mode = "all";
  els.mode.value = "all";
  state.activeType = "ALL";
  state.shownLimit = PAGE_SIZE;
}

function syncBankQueryParam(bankId) {
  try {
    if (typeof window.history?.replaceState !== "function" || !window.location?.href) return;
    const url = new URL(window.location.href);
    if (bankId) url.searchParams.set("bank", bankId);
    else url.searchParams.delete("bank");
    window.history.replaceState(window.history.state ?? null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // ignore in restricted environments
  }
}

function resetDisplayPrefs() {
  state.display = { hint: false, answer: false, solution: false, review: false };
  saveDisplayPrefs(state.display);
}

function applyLoadedBank(opts) {
  state.bankName = opts.bankName;
  state.bankNote = opts.bankNote;
  state.isBuiltin = opts.isBuiltin;
  state.activeBuiltinId = opts.activeBuiltinId ?? "";
  state.activeRawText = opts.rawText ?? "";
  state.activeDownloadName = opts.downloadName ?? "";
  state.isCatalog = Boolean(opts.isCatalog);
  state.items = opts.items;
  state.answerSheetOpen = false;
  state.answerSheetScope = "visible";
  resetFilters();
  resetDisplayPrefs();
  renderHeader();
  renderTypeChips();
  renderDisplayChips();
  emitBankChange();
  runSearch();
}

async function selectBuiltinBank(bankId) {
  const token = ++activeFetchToken;
  if (!bankId) {
    applyLoadedBank({
      bankName: DEFAULT_BANK_NAME,
      bankNote: DEFAULT_BANK_NOTE,
      isBuiltin: true,
      activeBuiltinId: "",
      rawText: "",
      downloadName: "",
      items: [],
    });
    syncBankQueryParam("");
    return;
  }
  const spec = BUILTIN_BANKS.find((b) => b.id === bankId);
  if (!spec) {
    showToast(t("bank.notFound", { id: bankId }), true);
    if (els.builtinBankSelect) els.builtinBankSelect.value = state.activeBuiltinId;
    return;
  }

  const cached = builtinBankCache.get(spec.id);
  if (cached) {
    applyLoadedBank({
      bankName: spec.label,
      bankNote: spec.note || t("bank.offlineNote"),
      isBuiltin: true,
      activeBuiltinId: spec.id,
      rawText: cached.rawText,
      downloadName: spec.downloadName || `${spec.id}.jsonl`,
      items: cached.items,
    });
    syncBankQueryParam(spec.id);
    showToast(t("bank.switched", { label: spec.label, count: cached.items.length }));
    return;
  }

  const prevId = state.activeBuiltinId;
  if (els.builtinBankSelect) els.builtinBankSelect.disabled = true;
  els.subtitle.textContent = t("bank.loading", { label: spec.label });
  try {
    if (typeof globalThis.fetch !== "function") {
      throw new Error("fetch is unavailable in this environment");
    }
    const resp = await globalThis.fetch(spec.url);
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const rawText = await resp.text();
    if (token !== activeFetchToken) return;
    const { items } = parseBankJsonl(rawText);
    if (items.length === 0) {
      throw new Error(t("bank.noItemsParsed"));
    }
    builtinBankCache.set(spec.id, { rawText, items });
    applyLoadedBank({
      bankName: spec.label,
      bankNote: spec.note || t("bank.offlineNote"),
      isBuiltin: true,
      activeBuiltinId: spec.id,
      rawText,
      downloadName: spec.downloadName || `${spec.id}.jsonl`,
      items,
    });
    syncBankQueryParam(spec.id);
    showToast(t("bank.loaded", { label: spec.label, count: items.length }));
  } catch (err) {
    if (token !== activeFetchToken) return;
    state.activeBuiltinId = prevId;
    renderHeader();
    showToast(t("bank.loadFailed", { label: spec.label, error: err instanceof Error ? err.message : String(err) }), true);
  } finally {
    if (token === activeFetchToken && els.builtinBankSelect) {
      els.builtinBankSelect.disabled = false;
    }
  }
}

function populateBuiltinBankSelect() {
  if (!IS_CUSTOM_MODE || !els.builtinBankSelect || BUILTIN_BANKS.length === 0) return;
  const wrap = els.builtinBankSelect.closest?.(".builtin-select-wrap") ?? els.builtinBankSelect.parentElement;
  if (wrap) wrap.hidden = false;
  const frag = document.createDocumentFragment();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = t("bank.selectBuiltin");
  frag.appendChild(placeholder);
  for (const b of BUILTIN_BANKS) {
    const opt = document.createElement("option");
    opt.value = b.id;
    markTextLang(opt, b.label);
    opt.textContent = typeof b.count === "number" ? t("bank.builtinCount", { label: b.label, count: b.count }) : b.label;
    frag.appendChild(opt);
  }
  els.builtinBankSelect.replaceChildren(frag);
  els.builtinBankSelect.addEventListener("change", () => {
    if (els.builtinBankSelect.value === CUSTOM_OPTION_VALUE) return;
    void selectBuiltinBank(els.builtinBankSelect.value);
  });
}

function downloadFile(content, filename, mime, toastLabel) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(toastLabel);
}

function loadBankText(rawText, meta) {
  const { items } = parseBankJsonl(rawText);
  if (items.length === 0) {
    throw new Error(t("bank.noItemsParsed"));
  }
  applyLoadedBank({
    bankName: meta.bankName,
    bankNote: meta.bankNote,
    isBuiltin: meta.isBuiltin,
    activeBuiltinId: meta.activeBuiltinId ?? "",
    rawText,
    downloadName: meta.downloadName,
    isCatalog: Boolean(meta.isCatalog),
    items,
  });
  syncBankQueryParam(meta.activeBuiltinId ?? "");
  return items;
}

function loadImportedFile(file) {
  if (!file) return;
  if (!/\.(jsonl|txt)$/i.test(file.name)) {
    showToast(t("bank.invalidFile"), true);
    return;
  }
  if (file.size > MAX_IMPORT_BYTES) {
    showToast(t("bank.fileTooLarge"), true);
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => showToast(t("bank.fileReadError"), true);
  reader.onload = () => {
    try {
      activeFetchToken += 1;
      const items = loadBankText(String(reader.result ?? ""), {
        bankName: file.name.replace(/\.jsonl\.txt$/i, "").replace(/\.(jsonl|txt)$/i, ""),
        bankNote: t("bank.localImport", { name: file.name }),
        isBuiltin: false,
        activeBuiltinId: "",
        downloadName: file.name,
      });
      showToast(t("bank.loadedSimple", { count: items.length }));
    } catch (err) {
      showToast(t("bank.importFailed", { error: err instanceof Error ? err.message : String(err) }), true);
    }
  };
  reader.readAsText(file, "utf-8");
}

function hasDraggedFiles(e) {
  const types = e.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes("Files"));
}

function isEditableTarget(el) {
  if (!(el instanceof HTMLElement)) return false;
  return (
    el.isContentEditable ||
    el.tagName === "INPUT" ||
    el.tagName === "TEXTAREA" ||
    el.tagName === "SELECT"
  );
}

// Search & bank events (theme & palette are owned by shirone-reader shell)
els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  runSearch();
});
els.query.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (e.isComposing || e.keyCode === 229) return;
    runSearch();
  }
});
els.query.addEventListener("input", () => {
  state.query = els.query.value;
  state.shownLimit = PAGE_SIZE;
  els.clearBtn.hidden = !state.query;
  runSearch();
});
els.clearBtn.addEventListener("click", () => {
  els.query.value = "";
  state.query = "";
  state.shownLimit = PAGE_SIZE;
  els.clearBtn.hidden = true;
  els.query.focus();
  runSearch();
});
els.mode.addEventListener("change", () => {
  const value = els.mode.value;
  state.mode = value === "question" || value === "answer" ? value : "all";
  state.shownLimit = PAGE_SIZE;
  runSearch();
});
els.loadMoreBtn.addEventListener("click", () => {
  const prevShown = Math.min(state.shownLimit, state.currentMatches.length);
  state.shownLimit += PAGE_SIZE;
  runSearch();
  if (els.loadMoreBtn.hidden) {
    const targetCard = els.results.children[prevShown];
    if (targetCard instanceof HTMLElement) {
      targetCard.setAttribute("tabindex", "-1");
      targetCard.focus();
    } else {
      els.resultsHeading.focus();
    }
  }
});
if (els.importBtn && els.fileInput) {
  const fileInput = els.fileInput;
  els.importBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => {
    loadImportedFile(fileInput.files?.[0]);
    fileInput.value = "";
  });
}
if (els.downloadBankBtn) {
  els.downloadBankBtn.addEventListener("click", () => {
    if (!state.activeRawText) return;
    const filename = state.activeDownloadName || `${state.activeBuiltinId || "qbank"}.jsonl`;
    downloadFile(state.activeRawText, filename, "application/x-ndjson;charset=utf-8", t("bank.downloaded", { name: filename }));
  });
}
if (els.resetBtn) {
  els.resetBtn.addEventListener("click", () => {
    activeFetchToken += 1;
    applyLoadedBank({
      bankName: DEFAULT_BANK_NAME,
      bankNote: DEFAULT_BANK_NOTE,
      isBuiltin: true,
      activeBuiltinId: "",
      rawText: "",
      downloadName: "",
      items: BUILTIN_ITEMS,
    });
    syncBankQueryParam("");
    els.query.focus();
    showToast(IS_CUSTOM_MODE ? t("bank.cleared") : t("bank.reset"));
  });
}
if (els.copyExampleBtn && els.exampleCode) {
  const exampleCode = els.exampleCode;
  els.copyExampleBtn.addEventListener("click", () => {
    void copyText(`${(exampleCode.textContent ?? "").trim()}\n`, t("card.copyExampleLabel"));
  });
}
function escapeAnkiHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll("\t", " ")
    .replace(/\r\n|\r|\n/g, "<br>");
}

function formatAnkiTag(raw) {
  return String(raw ?? "").trim().replace(/\s+/g, "_");
}

function formatAnkiChoiceAnswer(choices, indices) {
  return indices.map((idx) => `${choiceKey(idx)}. ${choices[idx] ?? ""}`).map(escapeAnkiHtml).join("<br>");
}

function buildAnkiTsv(items, bankName) {
  const lines = [
    "#separator:tab",
    "#html:true",
    "#guid column:1",
    "#tags column:4",
  ];
  const deckTag = formatAnkiTag(bankName);
  for (const item of items) {
    const typeLabel = LOCAL_TYPE_LABEL(item.type) ?? item.type;
    const stem = `[${escapeAnkiHtml(typeLabel)}] ${escapeAnkiHtml(item.question)}`;
    let front = stem;
    let back = "";
    if (item.type === "boolean") {
      back = `<b>${escapeAnkiHtml(formatAnswerText(item.choices, item.answer, item.type))}</b>`;
    } else if (isSubjectiveType(item.type)) {
      back = escapeAnkiHtml(formatAnswerText(item.choices, item.answer, item.type));
    } else {
      const optionsHtml = item.choices
        .map((choice, idx) => `${choiceKey(idx)}. ${escapeAnkiHtml(choice)}`)
        .join("<br>");
      front = `${stem}<br>${optionsHtml}`;
      const keys = item.answer.map((idx) => choiceKey(idx)).join("、");
      back = `<b>${escapeAnkiHtml(keys)}</b><br>${formatAnkiChoiceAnswer(item.choices, item.answer)}`;
    }
    if (item.altAnswers && item.altAnswers.length > 0) {
      const altText = item.altAnswers
        .map((alt) => {
          if (isSubjectiveType(item.type)) return escapeAnkiHtml(String(alt));
          return item.type === "boolean"
            ? escapeAnkiHtml(formatAnswerText(item.choices, alt, item.type))
            : escapeAnkiHtml(alt.map((idx) => choiceKey(idx)).join("、"));
        })
        .join(" / ");
      back += `<br><small>${t("anki.alt", { text: altText })}</small>`;
    }
    if (item.explanation) {
      back += `<br><hr><small>${escapeAnkiHtml(item.explanation)}</small>`;
    }
    if (item.review) {
      back += `<br><small>${t("anki.review", { text: escapeAnkiHtml(item.review) })}</small>`;
    }
    if (item.source) {
      back += `<br><small>${t("anki.source", { text: escapeAnkiHtml(item.source) })}</small>`;
    }
    const tags = [];
    for (const rawTag of [
      deckTag,
      formatAnkiTag(item.category),
      formatAnkiTag(typeLabel),
      ...(Array.isArray(item.tags) ? item.tags.map(formatAnkiTag) : []),
    ]) {
      if (rawTag && !tags.includes(rawTag)) tags.push(rawTag);
    }
    const guid = String(item.id).replace(/[\t\r\n]+/g, "");
    lines.push([guid, front, back, tags.join(" ")].join("\t"));
  }
  return `${lines.join("\n")}\n`;
}

if (els.exportAnkiBtn) {
  els.exportAnkiBtn.addEventListener("click", () => {
    if (state.items.length === 0) return;
    const tsv = buildAnkiTsv(state.items, state.bankName);
    const safeBase = state.bankName.replace(/[\\/:*?"<>|\s]+/g, "-").replace(/^-+|-+$/g, "") || "qbank";
    const filename = `${safeBase}-anki.txt`;
    downloadFile(tsv, filename, "text/tab-separated-values;charset=utf-8", t("bank.exportedAnki", { count: state.items.length, name: filename }));
  });
}

if (els.downloadExampleBtn && els.exampleCode) {
  const exampleCode = els.exampleCode;
  els.downloadExampleBtn.addEventListener("click", () => {
    downloadFile(`${(exampleCode.textContent ?? "").trim()}\n`, "example-bank.jsonl", "application/x-ndjson;charset=utf-8", t("bank.downloadedExample"));
  });
}

function isShellOverlayOpen() {
  const searchPanel = document.getElementById("search-panel");
  if (searchPanel && !searchPanel.hidden) return true;
  const palettePopover = document.getElementById("palette-popover");
  return Boolean(palettePopover && palettePopover.classList.contains("open"));
}

function handleGlobalKeydown(e) {
  if (e.isComposing || e.keyCode === 229) return;
  const plainSlash = e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey;
  if (plainSlash && !isEditableTarget(document.activeElement) && !isShellOverlayOpen()) {
    e.preventDefault();
    els.query.focus();
    els.query.select();
    return;
  }
  if (e.key === "Escape" && !isShellOverlayOpen() && document.activeElement !== els.mode && state.query) {
    els.query.value = "";
    state.query = "";
    state.shownLimit = PAGE_SIZE;
    els.clearBtn.hidden = true;
    runSearch();
  }
}

document.addEventListener("keydown", handleGlobalKeydown);

// Drag & drop import events (custom mode only)
if (IS_CUSTOM_MODE && els.dropOverlay) {
  const dropOverlay = els.dropOverlay;
  window.addEventListener("dragenter", (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth += 1;
    dropOverlay.classList.add("show");
  });
  window.addEventListener("dragover", (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    if (dragDepth === 0) return;
    if (e.relatedTarget === null) {
      dragDepth = 0;
    } else {
      dragDepth = Math.max(0, dragDepth - 1);
    }
    if (dragDepth === 0) dropOverlay.classList.remove("show");
  });
  window.addEventListener("blur", () => {
    dragDepth = 0;
    dropOverlay.classList.remove("show");
  });
  window.addEventListener("drop", (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    dropOverlay.classList.remove("show");
    loadImportedFile(e.dataTransfer?.files?.[0]);
  });
}

// Fallback for browsers without native <dialog closedby="any"> light-dismiss (e.g. Safari).
if (els.lightbox && typeof globalThis.HTMLDialogElement === "function" && !("closedBy" in globalThis.HTMLDialogElement.prototype)) {
  const dialog = els.lightbox;
  dialog.addEventListener("click", (event) => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside =
      rect.top <= event.clientY &&
      event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX &&
      event.clientX <= rect.left + rect.width;
    if (!inside && typeof dialog.close === "function") dialog.close();
  });
}

populateBuiltinBankSelect();
renderHeader();
renderTypeChips();
renderDisplayChips();
emitBankChange();
runSearch();
let initialBankHandled = false;
if (IS_CUSTOM_MODE && BUILTIN_BANKS.length > 0 && window.location?.search) {
  try {
    const initialBank = new URLSearchParams(window.location.search).get("bank");
    if (initialBank && BUILTIN_BANKS.some((b) => b.id === initialBank)) {
      initialBankHandled = true;
      void selectBuiltinBank(initialBank);
    }
  } catch {
    // ignore invalid search string
  }
}

/* --- Direct URL (?src=) loader: controllable via data-src-param / data-url-form / data-catalog --- */
function isSafeBankUrl(raw) {
  const value = String(raw ?? "").trim();
  if (!value) return false;
  if (/^(javascript|data|vbscript|file):/i.test(value)) return false;
  try {
    const resolved = new URL(value, window.location.href);
    return resolved.protocol === "http:" || resolved.protocol === "https:";
  } catch {
    return false;
  }
}

function bankNameFromUrl(rawUrl) {
  try {
    const u = new URL(rawUrl, window.location.href);
    const seg = decodeURIComponent(u.pathname.split("/").filter(Boolean).pop() || "remote-bank");
    return seg.replace(/\.jsonl\.txt$/i, "").replace(/\.(jsonl|txt)$/i, "") || "remote-bank";
  } catch {
    return "remote-bank";
  }
}

function syncSrcQueryParam(rawUrl) {
  if (!ALLOW_SRC_PARAM) return;
  try {
    if (typeof window.history?.replaceState !== "function" || !window.location?.href) return;
    const url = new URL(window.location.href);
    if (rawUrl) url.searchParams.set("src", rawUrl);
    else url.searchParams.delete("src");
    window.history.replaceState(window.history.state ?? null, "", `${url.pathname}${url.search}${url.hash}`);
  } catch {
    // ignore in restricted environments
  }
}

async function loadBankFromUrl(rawUrl, customTitle = "") {
  const trimmed = String(rawUrl ?? "").trim();
  if (!trimmed) return;
  if (!isSafeBankUrl(trimmed)) {
    showToast(t("bank.invalidUrl"), true);
    return;
  }
  const token = ++activeFetchToken;
  const label = customTitle || bankNameFromUrl(trimmed);
  els.subtitle.textContent = t("bank.loading", { label });
  try {
    const resp = await globalThis.fetch(trimmed);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const rawText = await resp.text();
    if (token !== activeFetchToken) return;
    const isCatalog = ALLOW_CATALOG && trimmed === ACTIVE_CATALOG_URL;
    const items = loadBankText(rawText, {
      bankName: label,
      bankNote: isCatalog ? t("bank.catalogNote", { count: itemsCountNote(rawText) }) : t("bank.remoteBank", { url: trimmed }),
      isBuiltin: false,
      activeBuiltinId: "",
      downloadName: `${bankNameFromUrl(trimmed)}.jsonl`,
      isCatalog,
    });
    if (catalogBtn) catalogBtn.hidden = !ALLOW_CATALOG || isCatalog;
    syncSrcQueryParam(isCatalog ? "" : trimmed);
    if (urlInput) urlInput.value = isCatalog ? "" : trimmed;
    showToast(t("bank.loaded", { label, count: items.length }));
  } catch (err) {
    if (token !== activeFetchToken) return;
    renderHeader();
    const rawMsg = err instanceof Error ? err.message : String(err);
    const hint = /failed to fetch/i.test(rawMsg)
      ? t("bank.corsHint")
      : "";
    showToast(t("bank.urlLoadFailed", { error: rawMsg, hint }), true);
  }
}

function itemsCountNote(rawText) {
  return String(rawText ?? "").split(/\r?\n/).filter((l) => l.trim()).length;
}

const urlForm = document.getElementById("url-load-form");
const urlInput = document.getElementById("bank-url-input");
const catalogBtn = document.getElementById("catalog-btn");
const srcParamHint = document.getElementById("src-param-hint");
const siteSearchHint = document.getElementById("site-search-hint");
let ACTIVE_CATALOG_URL = rootEl?.dataset.catalogUrl || "./subscription.jsonl";

if (srcParamHint) {
  srcParamHint.hidden = !ALLOW_SRC_PARAM;
}
if (siteSearchHint) {
  const hasHostSiteSearch = Boolean(
    document.getElementById("search-panel") || document.getElementById("search-toggle"),
  );
  siteSearchHint.hidden =
    siteSearchHintAttr === "on"
      ? false
      : siteSearchHintAttr === "off"
        ? true
        : !hasHostSiteSearch;
}

if (catalogBtn) {
  if (ALLOW_CATALOG) {
    catalogBtn.addEventListener("click", () => {
      void loadBankFromUrl(ACTIVE_CATALOG_URL, t("bank.catalog"));
    });
  } else {
    catalogBtn.hidden = true;
  }
}

if (urlForm) {
  if (ALLOW_URL_FORM && urlInput) {
    urlForm.hidden = false;
    urlForm.addEventListener("submit", (e) => {
      e.preventDefault();
      void loadBankFromUrl(urlInput.value);
    });
  } else {
    urlForm.hidden = true;
  }
}

if (typeof window !== "undefined" && !initialBankHandled && (ALLOW_SRC_PARAM || ALLOW_CATALOG)) {
  try {
    const params = new URLSearchParams(window.location?.search || "");
    const initialSrc = ALLOW_SRC_PARAM ? params.get("src") : null;
    const initialSub = ALLOW_SRC_PARAM ? params.get("sub") : null;
    const initialQ = ALLOW_SRC_PARAM ? params.get("q") || "" : "";
    if (initialSub && isSafeBankUrl(initialSub)) {
      ACTIVE_CATALOG_URL = initialSub;
    }
    const targetUrl = initialSrc || (ALLOW_CATALOG ? ACTIVE_CATALOG_URL : "");
    const targetTitle = initialSrc ? "" : t("bank.catalog");
    if (initialSrc && urlInput && ALLOW_URL_FORM) urlInput.value = initialSrc;
    if (targetUrl) {
      void loadBankFromUrl(targetUrl, targetTitle).then(() => {
        if (initialQ) {
          state.query = initialQ;
          els.query.value = initialQ;
          els.clearBtn.hidden = false;
          runSearch();
        }
      });
    }
  } catch {
    // ignore invalid query string
  }
}

