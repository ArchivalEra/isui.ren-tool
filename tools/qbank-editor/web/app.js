/**
 * Zero-backend browser controller for qbank-editor.
 * Reuses qbank-search's validateJsonlRecord, parseBankJsonl, choiceKey, TYPE_LABELS,
 * isSubjectiveType, formatAnswerText, and web/rich.js (appendRichBlock / appendInline /
 * splitTableCells / isTableSeparatorRow / parseTableAlignments).
 * Pure DOM APIs only — zero innerHTML, zero external requests, zero IndexedDB.
 */

const DRAFT_KEY = "qbank-editor-draft-v1";
const MAX_IMPORT_BYTES = 25 * 1024 * 1024;
const AUTOSAVE_DEBOUNCE_MS = 350;

const DEFAULT_SAMPLE_JSONL = [
  JSON.stringify({
    id: "demo-0001",
    type: "calc",
    question:
      "如图所示直流串联回路，$U_S = 12\\,\\text{V}$，$R_1 = 2\\,\\Omega$，$R_2 = 4\\,\\Omega$，求回路电流 $I$。\n![示例回路：US=12V 与 R1=2Ω、R2=4Ω 串联](data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%22-8%200%20330%20120%22%20width%3D%22330%22%20height%3D%22120%22%3E%3Crect%20x%3D%22-8%22%20y%3D%220%22%20width%3D%22330%22%20height%3D%22120%22%20fill%3D%22%23ffffff%22%2F%3E%3Cg%20fill%3D%22none%22%20stroke%3D%22%23111827%22%20stroke-width%3D%222%22%3E%3Cpath%20d%3D%22M50%2040%20V25%20H120%20M180%2025%20H270%20V40%20M270%2080%20V95%20H50%20V80%22%2F%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2260%22%20r%3D%2220%22%2F%3E%3Crect%20x%3D%22120%22%20y%3D%2215%22%20width%3D%2260%22%20height%3D%2220%22%2F%3E%3Crect%20x%3D%22260%22%20y%3D%2240%22%20width%3D%2220%22%20height%3D%2240%22%2F%3E%3C%2Fg%3E%3Cg%20font-family%3D%22sans-serif%22%20font-size%3D%2213%22%20fill%3D%22%23111827%22%3E%3Ctext%20x%3D%2246%22%20y%3D%2256%22%3E%2B%3C%2Ftext%3E%3Ctext%20x%3D%2247%22%20y%3D%2274%22%3E%E2%88%92%3C%2Ftext%3E%3Ctext%20x%3D%22-2%22%20y%3D%2264%22%3E12V%3C%2Ftext%3E%3Ctext%20x%3D%22133%22%20y%3D%2252%22%3ER1=2%CE%A9%3C%2Ftext%3E%3Ctext%20x%3D%22208%22%20y%3D%2264%22%3ER2=4%CE%A9%3C%2Ftext%3E%3C%2Fg%3E%3C%2Fsvg%3E)",
    choices: [],
    answer: "$2\\,\\text{A}$",
    category: "电路原理",
    tags: ["欧姆定律", "串联"],
    hints: ["先计算总电阻 $R = R_1 + R_2$。"],
    explanation: "| 元件 | 参数 |\n| --- | :---: |\n| $U_S$ | $12\\,\\text{V}$ |\n| $R_1 + R_2$ | $6\\,\\Omega$ |\n\n由欧姆定律得 $$I = \\frac{12}{6} = 2\\,\\text{A}.$$",
  }),
];

function req(id) {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing DOM element: #${id}`);
  return el;
}

const els = {
  status: req("editor-status"),
  tabVisual: req("tab-visual"),
  tabJsonl: req("tab-jsonl"),
  panelVisual: req("panel-visual"),
  panelJsonl: req("panel-jsonl"),
  jsonlModeBadge: req("jsonl-mode-badge"),
  jsonlFoldFigs: req("jsonl-fold-figs"),
  jsonlLocateBtn: req("jsonl-locate-btn"),
  jsonlGutter: req("jsonl-gutter"),
  jsonlTextarea: req("jsonl-editor-textarea"),
  jsonlErrorList: req("jsonl-error-list"),
  fileInput: req("jsonl-file-input"),
  importMenu: req("import-menu"),
  outputMenu: req("output-menu"),
  importBtn: req("import-jsonl-btn"),
  pasteBtn: req("paste-jsonl-btn"),
  newItemBtn: req("new-item-btn"),
  copyLineJsonlBtn: req("copy-line-jsonl-btn"),
  copyAllJsonlBtn: req("copy-all-jsonl-btn"),
  copyMdBlockBtn: req("copy-md-block-btn"),
  exportBtn: req("export-jsonl-btn"),
  clearDraftBtn: req("clear-draft-btn"),
  itemStrip: req("item-strip"),
  prevItemBtn: req("prev-item-btn"),
  nextItemBtn: req("next-item-btn"),
  activeLabel: req("active-item-label"),
  activeBadge: req("active-item-badge"),
  moveUpBtn: req("move-up-btn"),
  moveDownBtn: req("move-down-btn"),
  dupBtn: req("dup-item-btn"),
  delBtn: req("del-item-btn"),
  brokenPanel: req("broken-panel"),
  brokenMsg: req("broken-msg"),
  brokenRawInput: req("broken-raw-input"),
  reparseBtn: req("reparse-broken-btn"),
  form: req("editor-form"),
  fId: req("f-id"),
  genIdBtn: req("gen-id-btn"),
  fType: req("f-type"),
  fCategory: req("f-category"),
  fQuestion: req("f-question"),
  choicesSection: req("choices-section"),
  booleanLockHint: req("boolean-lock-hint"),
  addChoiceBtn: req("add-choice-btn"),
  choicesEditor: req("choices-editor"),
  subjAnswerSection: req("subj-answer-section"),
  fAnswer: req("f-answer"),
  extraFields: req("extra-fields"),
  addHintBtn: req("add-hint-btn"),
  hintsEditor: req("hints-editor"),
  fExplanation: req("f-explanation"),
  fReview: req("f-review"),
  fAltAnswers: req("f-alt-answers"),
  altAnswersHint: req("alt-answers-hint"),
  fTags: req("f-tags"),
  fSource: req("f-source"),
  fDuplicates: req("f-duplicates"),
  fExamOnly: req("f-exam-only"),
  pvHint: req("pv-hint"),
  pvAnswer: req("pv-answer"),
  pvSolution: req("pv-solution"),
  pvReview: req("pv-review"),
  validationBadge: req("validation-badge"),
  validationBox: req("validation-box"),
  katexMissingBanner: req("katex-missing-banner"),
  previewHost: req("preview-host"),
  rawBytesBadge: req("raw-bytes-badge"),
  rawJsonlCode: req("raw-jsonl-code"),
  // Image dialog
  imgDialog: req("image-dialog"),
  imgDialogTitle: req("image-dialog-title"),
  imgDialogCancel: req("image-dialog-cancel"),
  imgTabLocal: req("img-tab-local"),
  imgTabUrl: req("img-tab-url"),
  imgPanelLocal: req("img-panel-local"),
  imgPanelUrl: req("img-panel-url"),
  imgDropzone: req("img-dropzone"),
  imgFileInput: req("img-file-input"),
  imgCompressBar: req("img-compress-bar"),
  imgWebpToggle: req("img-webp-toggle"),
  imgMaxWidth: req("img-max-width"),
  imgQuality: req("img-quality"),
  imgQualityVal: req("img-quality-val"),
  imgUrlInput: req("img-url-input"),
  imgPreviewBox: req("img-preview-box"),
  imgPreviewEl: req("img-preview-el"),
  imgSizeMeta: req("img-size-meta"),
  imgAltInput: req("img-alt-input"),
  imgDeleteBtn: req("img-delete-btn"),
  imgApplyBtn: req("img-apply-btn"),
  // Table dialog
  tblDialog: req("table-dialog"),
  tblDialogTitle: req("table-dialog-title"),
  tblDialogCancel: req("table-dialog-cancel"),
  tblAddRowBtn: req("tbl-add-row-btn"),
  tblAddColBtn: req("tbl-add-col-btn"),
  tblTransposeBtn: req("tbl-transpose-btn"),
  tblPasteToggleBtn: req("tbl-paste-toggle-btn"),
  tblTplParamsBtn: req("tbl-tpl-params-btn"),
  tblTplTruthBtn: req("tbl-tpl-truth-btn"),
  tblTplBlankBtn: req("tbl-tpl-blank-btn"),
  tblPasteBox: req("tbl-paste-box"),
  tblPasteInput: req("tbl-paste-input"),
  tblPasteApplyBtn: req("tbl-paste-apply-btn"),
  tblPasteCancelBtn: req("tbl-paste-cancel-btn"),
  tblGridHost: req("tbl-grid-host"),
  tblPreviewHost: req("tbl-preview-host"),
  tblCopyMdBtn: req("tbl-copy-md-btn"),
  tblApplyBtn: req("tbl-apply-btn"),
  // Matrix dialog
  matDialog: req("matrix-dialog"),
  matDialogCancel: req("matrix-dialog-cancel"),
  matRows: req("mat-rows"),
  matCols: req("mat-cols"),
  matEnv: req("mat-env"),
  matGridHost: req("mat-grid-host"),
  matPreviewHost: req("mat-preview-host"),
  matApplyBtn: req("mat-apply-btn"),
  // Paste JSONL dialog
  pasteDialog: req("paste-dialog"),
  pasteDialogCancel: req("paste-dialog-cancel"),
  pasteInput: req("paste-jsonl-input"),
  pasteAppendBtn: req("paste-append-btn"),
  pasteReplaceBtn: req("paste-replace-btn"),
  globalDropOverlay: req("global-drop-overlay"),
  toast: req("toast"),
};

const state = {
  /** @type {Array<{ uid: number, ok: boolean, raw: string, error?: string, draft?: object }>} */
  entries: [],
  selectedUid: 0,
  nextUid: 1,
  slots: new Map(),
  nextFigId: { value: 1 },
  /** @type {"visual" | "jsonl"} */
  editorMode: "visual",
  jsonlLineUids: [],
  jsonlSyncTimer: 0,
  autosaveStatus: "尚未保存",
  toastTimer: 0,
  autosaveTimer: 0,
  globalDragDepth: 0,
};

const imgDialogCtx = {
  targetTextarea: null,
  editRef: null,
  mode: "local",
  file: null,
  encoded: null,
  existingSrc: "",
  existingSlotId: "",
};

const tblDialogCtx = {
  targetTextarea: null,
  replaceRange: null,
  model: createEmptyTable(2, 3),
};

const matDialogCtx = {
  targetTextarea: null,
  rows: 2,
  cols: 2,
  env: "pmatrix",
  cells: [
    ["1", "0"],
    ["0", "1"],
  ],
};

function showToast(msg, isError = false) {
  els.toast.classList.toggle("error", isError);
  els.toast.textContent = msg;
  els.toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => els.toast.classList.remove("show"), isError ? 2800 : 1700);
}

async function copyText(text, label) {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      showToast(`已复制${label}`);
      return;
    }
  } catch {
    // fallback below
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  document.body.appendChild(ta);
  ta.select();
  try {
    const ok = document.execCommand("copy");
    showToast(ok ? `已复制${label}` : "复制失败，请手动复制", !ok);
  } finally {
    ta.remove();
  }
}

function downloadTextFile(content, filename) {
  const blob = new Blob([content], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`已下载 ${filename}`);
}

function openDialog(dialog) {
  if (typeof dialog.showModal === "function") dialog.showModal();
  else dialog.setAttribute("open", "");
}

function closeDialog(dialog) {
  if (typeof dialog.close === "function") dialog.close();
  else dialog.removeAttribute("open");
}

function richOptsForEditor() {
  return {
    resolveImageSrc: (rawSrc) => {
      const key = String(rawSrc ?? "").trim();
      const slot = state.slots.get(key);
      return slot ? slot.src : rawSrc;
    },
    onImageClick: (_safeSrc, alt, rawSrc) => {
      const active = getSelectedEntry();
      if (!active || !active.ok) return;
      const hit = findImageRefAcrossActiveFields(rawSrc, alt);
      if (hit) {
        openImageDialog({ targetTextarea: hit.textarea, editRef: hit.ref });
      }
    },
  };
}

function findImageRefAcrossActiveFields(rawSrc, alt) {
  const fields = [els.fQuestion, els.fAnswer, els.fExplanation, els.fReview];
  for (const ta of fields) {
    const refs = extractFigureRefs(ta.value);
    const match = refs.find((r) => r.src === rawSrc && r.alt === alt) || refs.find((r) => r.src === rawSrc);
    if (match) return { textarea: ta, ref: match };
  }
  return null;
}

/* --- Draft creation, collapse/expand, serialization, and validation --- */

function collapseDraftFields(record) {
  const collapse = (v) => collapseDataImages(v, state.slots, state.nextFigId);
  return {
    id: record.id ?? "",
    type: record.type ?? "single",
    question: collapse(record.question ?? ""),
    choices: Array.isArray(record.choices) ? record.choices.map(collapse) : [],
    answerObj: Array.isArray(record.answer) ? [...record.answer].sort((a, b) => a - b) : [0],
    answerSubj: typeof record.answer === "string" ? collapse(record.answer) : "",
    category: record.category ?? "",
    hints: Array.isArray(record.hints) ? record.hints.map(collapse) : [],
    explanation: collapse(record.explanation ?? ""),
    review: collapse(record.review ?? ""),
    source: record.source ?? "",
    tagsText: Array.isArray(record.tags) ? record.tags.join(", ") : "",
    duplicates: record.duplicates !== undefined ? String(record.duplicates) : "",
    examOnly: Boolean(record.examOnly),
    altAnswersText: formatAltAnswersForEdit(record),
  };
}

function formatAltAnswersForEdit(record) {
  if (!Array.isArray(record.altAnswers) || record.altAnswers.length === 0) return "";
  if (isSubjectiveType(record.type)) {
    return record.altAnswers.map((a) => collapseDataImages(String(a), state.slots, state.nextFigId)).join("\n");
  }
  return record.altAnswers
    .map((indices) => indices.map((i) => choiceKey(i)).join(","))
    .join("\n");
}

function parseAltAnswersText(text, type) {
  const lines = String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return undefined;
  if (isSubjectiveType(type)) {
    return lines.map((l) => expandFigureTokens(l, state.slots));
  }
  return lines.map((line) => {
    const parts = line
      .split(/[\s,、/]+/)
      .map((p) => p.trim().toUpperCase())
      .filter(Boolean);
    return parts.map((token) => {
      if (/^\d+$/.test(token)) return Number.parseInt(token, 10);
      let idx = 0;
      for (let i = 0; i < token.length; i += 1) {
        const code = token.charCodeAt(i);
        if (code < 65 || code > 90) return Number.NaN;
        idx = idx * 26 + (code - 64);
      }
      return idx - 1;
    });
  });
}

function draftToCandidateObject(draft, opts = {}) {
  const keepSlots = Boolean(opts.keepSlots);
  const expand = keepSlots ? (v) => String(v ?? "") : (v) => expandFigureTokens(v, state.slots);
  const type = draft.type;
  const obj = {
    id: String(draft.id ?? "").trim(),
    type,
    question: expand(draft.question),
    category: String(draft.category ?? ""),
  };
  if (isSubjectiveType(type)) {
    obj.choices = [];
    obj.answer = expand(draft.answerSubj);
  } else if (type === "boolean") {
    obj.choices = ["正确", "错误"];
    obj.answer = Array.isArray(draft.answerObj) && draft.answerObj.length > 0 ? [draft.answerObj[0]] : [0];
  } else {
    obj.choices = (draft.choices || []).map(expand);
    obj.answer = Array.isArray(draft.answerObj) ? [...draft.answerObj].sort((a, b) => a - b) : [];
  }

  const hints = (draft.hints || []).map((h) => expand(h).trim()).filter(Boolean);
  if (hints.length > 0) obj.hints = hints;
  const exp = expand(draft.explanation).trim();
  if (exp) obj.explanation = exp;
  const rev = expand(draft.review).trim();
  if (rev) obj.review = rev;
  const src = String(draft.source ?? "").trim();
  if (src) obj.source = src;
  const tags = String(draft.tagsText ?? "")
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tags.length > 0) obj.tags = tags;
  if (String(draft.duplicates ?? "").trim() !== "") {
    obj.duplicates = Number(draft.duplicates);
  }
  if (draft.examOnly) obj.examOnly = true;
  const alt = parseAltAnswersText(draft.altAnswersText, type);
  if (alt !== undefined) obj.altAnswers = alt;
  return obj;
}

function validateEntry(entry, index, idCounts) {
  if (!entry.ok) {
    return { valid: false, errors: [entry.error || "JSON 解析失败"], record: null, jsonLine: entry.raw };
  }
  const candidate = draftToCandidateObject(entry.draft);
  const errors = [];
  let record = null;
  try {
    record = validateJsonlRecord(candidate, index + 1);
  } catch (err) {
    errors.push(err instanceof Error ? err.message : String(err));
  }
  const id = candidate.id;
  if (id && (idCounts.get(id) || 0) > 1) {
    errors.push(`id 重复: "${id}"（当前题库共有 ${idCounts.get(id)} 题使用此 id）`);
  }
  const jsonLine = JSON.stringify(record || candidate);
  return { valid: errors.length === 0, errors, record, jsonLine };
}

function computeIdCounts() {
  const counts = new Map();
  for (const e of state.entries) {
    if (!e.ok) continue;
    const id = String(e.draft.id ?? "").trim();
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return counts;
}

function nextAutoId() {
  let maxNum = 0;
  let prefix = "q-";
  for (const e of state.entries) {
    if (!e.ok) continue;
    const m = /^([A-Za-z0-9._-]*?)(\d+)$/.exec(String(e.draft.id ?? "").trim());
    if (m) {
      const n = Number.parseInt(m[2], 10);
      if (n >= maxNum) {
        maxNum = n;
        prefix = m[1];
      }
    }
  }
  return `${prefix}${String(maxNum + 1).padStart(4, "0")}`;
}

function createEmptyDraft() {
  return {
    id: nextAutoId(),
    type: "single",
    question: "",
    choices: ["选项 A", "选项 B", "选项 C", "选项 D"],
    answerObj: [0],
    answerSubj: "",
    category: "",
    hints: [],
    explanation: "",
    review: "",
    source: "",
    tagsText: "",
    duplicates: "",
    examOnly: false,
    altAnswersText: "",
  };
}

function getSelectedEntry() {
  return state.entries.find((e) => e.uid === state.selectedUid) || null;
}

function totalSlotBytes() {
  let sum = 0;
  const used = new Set();
  const scan = (s) => {
    for (const ref of extractFigureRefs(s)) {
      if (ref.isSlot) used.add(ref.src);
    }
  };
  for (const e of state.entries) {
    if (!e.ok) continue;
    const d = e.draft;
    scan(d.question);
    scan(d.answerSubj);
    scan(d.explanation);
    scan(d.review);
    for (const c of d.choices || []) scan(c);
    for (const h of d.hints || []) scan(h);
  }
  for (const id of used) {
    sum += state.slots.get(id)?.bytes || 0;
  }
  return sum;
}

/* --- Tolerant JSONL & ```qbank fence importer --- */

function stripQbankFence(rawText) {
  const s = String(rawText ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const fenceMatches = [];
  const re = /```qbank[^\n]*\n([\s\S]*?)```/gi;
  let m;
  while ((m = re.exec(s)) !== null) {
    fenceMatches.push(m[1]);
  }
  return fenceMatches.length > 0 ? fenceMatches.join("\n") : s;
}

function parseTolerantJsonl(rawText) {
  const unwrapped = stripQbankFence(rawText);
  const lines = unwrapped.split("\n");
  const out = [];
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      out.push({
        uid: state.nextUid++,
        ok: false,
        raw: trimmed,
        error: `第 ${i + 1} 行 JSON 语法错误: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    try {
      const record = validateJsonlRecord(parsed, i + 1);
      out.push({
        uid: state.nextUid++,
        ok: true,
        raw: trimmed,
        draft: collapseDraftFields(record),
      });
    } catch (err) {
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        out.push({
          uid: state.nextUid++,
          ok: true,
          raw: trimmed,
          draft: collapseDraftFields({
            id: typeof parsed.id === "string" ? parsed.id : nextAutoId(),
            type: VALID_TYPES.has(parsed.type) ? parsed.type : "single",
            question: typeof parsed.question === "string" ? parsed.question : "",
            choices: Array.isArray(parsed.choices) ? parsed.choices.map(String) : ["", ""],
            answer: parsed.answer,
            category: typeof parsed.category === "string" ? parsed.category : "",
            hints: Array.isArray(parsed.hints) ? parsed.hints.map(String) : undefined,
            explanation: typeof parsed.explanation === "string" ? parsed.explanation : undefined,
            review: typeof parsed.review === "string" ? parsed.review : undefined,
            source: typeof parsed.source === "string" ? parsed.source : undefined,
            tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : undefined,
            duplicates: parsed.duplicates,
            examOnly: parsed.examOnly,
            altAnswers: parsed.altAnswers,
          }),
        });
      } else {
        out.push({
          uid: state.nextUid++,
          ok: false,
          raw: trimmed,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }
  return out;
}

function importJsonlText(rawText, mode = "replace") {
  const incoming = parseTolerantJsonl(rawText);
  if (incoming.length === 0) {
    showToast("未识别到任何 JSONL 行", true);
    return;
  }
  if (mode === "replace") {
    state.entries = incoming;
    state.selectedUid = incoming[0].uid;
  } else {
    state.entries.push(...incoming);
    state.selectedUid = incoming[0].uid;
  }
  const brokenCount = incoming.filter((e) => !e.ok).length;
  renderAll();
  scheduleAutosave();
  showToast(
    brokenCount > 0
      ? `已导入 ${incoming.length} 条（其中 ${brokenCount} 条需修复原始行）`
      : `已导入 ${incoming.length} 题`,
    brokenCount > 0,
  );
}

/* --- Autosave (localStorage only, zero IndexedDB) --- */

function saveDraftNow() {
  const payload = {
    version: 1,
    savedAt: Date.now(),
    selectedIndex: Math.max(0, state.entries.findIndex((e) => e.uid === state.selectedUid)),
    items: state.entries.map((entry) => {
      if (!entry.ok) return { ok: false, raw: entry.raw, error: entry.error || "" };
      return { ok: true, obj: draftToCandidateObject(entry.draft) };
    }),
  };
  try {
    globalThis.localStorage?.setItem(DRAFT_KEY, JSON.stringify(payload));
    const timeStr = new Date(payload.savedAt).toTimeString().slice(0, 8);
    state.autosaveStatus = `已自动保存 ${timeStr}`;
  } catch {
    state.autosaveStatus = "⚠ 草稿超出 localStorage 容量，请及时下载 .jsonl";
  }
  updateStatusLine();
}

function scheduleAutosave() {
  clearTimeout(state.autosaveTimer);
  state.autosaveTimer = window.setTimeout(saveDraftNow, AUTOSAVE_DEBOUNCE_MS);
}

function loadInitialDraft() {
  try {
    const raw = globalThis.localStorage?.getItem(DRAFT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
        state.entries = parsed.items.map((it) => {
          if (!it.ok) {
            return {
              uid: state.nextUid++,
              ok: false,
              raw: String(it.raw ?? ""),
              error: String(it.error ?? "JSON 解析失败"),
            };
          }
          return {
            uid: state.nextUid++,
            ok: true,
            raw: "",
            draft: collapseDraftFields(it.obj || {}),
          };
        });
        const idx = Math.min(state.entries.length - 1, Math.max(0, Number(parsed.selectedIndex) || 0));
        state.selectedUid = state.entries[idx].uid;
        state.autosaveStatus = "已恢复本地草稿";
        return;
      }
    }
  } catch {
    // ignore corrupt draft
  }
  state.entries = parseTolerantJsonl(DEFAULT_SAMPLE_JSONL.join("\n"));
  state.selectedUid = state.entries[0]?.uid || 0;
  state.autosaveStatus = "示例题库（修改后自动保存）";
}

/* --- Rich toolbars & figure slot strips --- */

function insertAtCursor(ta, snippet, selectOffset = null) {
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  ta.value = `${ta.value.slice(0, start)}${snippet}${ta.value.slice(end)}`;
  if (Array.isArray(selectOffset)) {
    ta.setSelectionRange?.(start + selectOffset[0], start + selectOffset[1]);
  } else {
    const nextPos = start + snippet.length;
    ta.setSelectionRange?.(nextPos, nextPos);
  }
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  ta.focus?.();
}

function wrapSelection(ta, prefix, suffix, placeholder) {
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? start;
  const selected = ta.value.slice(start, end) || placeholder;
  const snippet = `${prefix}${selected}${suffix}`;
  insertAtCursor(ta, snippet, [prefix.length, prefix.length + selected.length]);
}

function buildRichToolbars() {
  const toolbars = document.querySelectorAll(".rich-toolbar[data-for]");
  for (const bar of toolbars) {
    const targetId = bar.getAttribute("data-for");
    const ta = document.getElementById(targetId);
    if (!ta) continue;
    const buttons = [
      { label: "🖼 图片", action: () => openImageDialog({ targetTextarea: ta }) },
      { label: "⊞ 表格", action: () => openTableDialog(ta, false) },
      {
        label: "✎ 编辑此表格",
        cls: "tb-btn tb-btn-edit-tbl",
        hidden: true,
        action: () => openTableDialog(ta, true),
      },
      { label: "$ 公式", action: () => wrapSelection(ta, "$", "$", "x^2") },
      { label: "$$ 块公式", action: () => wrapSelection(ta, "\n$$\n", "\n$$\n", "a^2 + b^2 = c^2") },
      { label: "[ ] 矩阵", action: () => openMatrixDialog(ta) },
      { label: "加粗", action: () => wrapSelection(ta, "**", "**", "重点") },
      { label: "代码", action: () => wrapSelection(ta, "`", "`", "code") },
    ];
    const frag = document.createDocumentFragment();
    for (const def of buttons) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = def.cls || "tb-btn";
      btn.textContent = def.label;
      if (def.hidden) btn.hidden = true;
      btn.addEventListener("click", def.action);
      frag.appendChild(btn);
    }
    bar.replaceChildren(frag);

    const syncTableBtn = () => {
      const editBtn = bar.querySelector(".tb-btn-edit-tbl");
      if (!editBtn) return;
      const hit = findTableAtCursor(ta.value, ta.selectionStart ?? 0);
      editBtn.hidden = !hit;
      editBtn.classList.toggle("tb-btn-highlight", Boolean(hit));
    };
    ta.addEventListener("click", syncTableBtn);
    ta.addEventListener("keyup", syncTableBtn);
    ta.addEventListener("focus", syncTableBtn);
    ta.addEventListener("input", syncTableBtn);

    // Direct Ctrl+V image paste inside any rich textarea
    ta.addEventListener("paste", (e) => {
      const file = extractPastedImageFile(e);
      if (!file) return;
      e.preventDefault();
      openImageDialog({ targetTextarea: ta, initialFile: file });
    });

    // Direct image drop onto textarea
    ta.addEventListener("dragover", (e) => {
      if (hasDraggedFiles(e)) {
        e.preventDefault();
        ta.classList.add("drop-active");
      }
    });
    ta.addEventListener("dragleave", () => ta.classList.remove("drop-active"));
    ta.addEventListener("drop", (e) => {
      ta.classList.remove("drop-active");
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      if (file.type.startsWith("image/") || /\.(png|jpe?g|webp|gif|svg)$/i.test(file.name)) {
        e.preventDefault();
        e.stopPropagation();
        openImageDialog({ targetTextarea: ta, initialFile: file });
      }
    });
  }
}

function renderSlotStripForTextarea(ta) {
  const strip = document.querySelector(`.fig-slot-strip[data-slots-for="${ta.id}"]`);
  if (!strip) return;
  const refs = extractFigureRefs(ta.value);
  if (refs.length === 0) {
    strip.replaceChildren();
    return;
  }
  const frag = document.createDocumentFragment();
  for (const ref of refs) {
    const slot = ref.isSlot ? state.slots.get(ref.src) : null;
    const chip = document.createElement("div");
    chip.className = "fig-slot-chip";
    const thumb = document.createElement("img");
    thumb.className = "fig-slot-thumb";
    thumb.src = safeImageUrl(slot ? slot.src : ref.src) || "";
    thumb.alt = ref.alt || "";
    chip.appendChild(thumb);

    const info = document.createElement("div");
    info.className = "fig-slot-info";
    const altEl = document.createElement("span");
    altEl.className = "fig-slot-alt";
    altEl.textContent = ref.alt || "（未填图注）";
    const metaEl = document.createElement("span");
    metaEl.className = "fig-slot-meta";
    const parts = [ref.standalone ? "独立" : "行内"];
    if (slot) {
      parts.push(slot.mime.replace("image/", ""), formatBytes(slot.bytes));
    } else {
      parts.push("外链");
    }
    metaEl.textContent = parts.join(" · ");
    info.appendChild(altEl);
    info.appendChild(metaEl);
    chip.appendChild(info);

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-sm";
    editBtn.textContent = "编辑";
    editBtn.addEventListener("click", () => {
      openImageDialog({ targetTextarea: ta, editRef: ref });
    });
    chip.appendChild(editBtn);
    frag.appendChild(chip);
  }
  strip.replaceChildren(frag);
}

function renderAllSlotStrips() {
  for (const ta of [els.fQuestion, els.fAnswer, els.fExplanation, els.fReview]) {
    renderSlotStripForTextarea(ta);
  }
}

/* --- Image dialog --- */

function extractPastedImageFile(e) {
  const items = e.clipboardData?.items;
  if (!items) return null;
  for (const item of items) {
    if (item.kind === "file" && item.type.startsWith("image/")) {
      return item.getAsFile();
    }
  }
  return null;
}

function hasDraggedFiles(e) {
  const types = e.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes("Files"));
}

function setImageDialogMode(mode) {
  imgDialogCtx.mode = mode;
  els.imgTabLocal.setAttribute("aria-pressed", String(mode === "local"));
  els.imgTabUrl.setAttribute("aria-pressed", String(mode === "url"));
  els.imgPanelLocal.hidden = mode !== "local";
  els.imgPanelUrl.hidden = mode !== "url";
  syncImageDialogPreview();
}

function setImageLayoutRadio(isBlock) {
  const radios = document.querySelectorAll('input[name="img-layout"]');
  for (const r of radios) {
    r.checked = r.value === (isBlock ? "block" : "inline");
  }
}

function getImageLayoutIsBlock() {
  const checked = document.querySelector('input[name="img-layout"]:checked');
  return !checked || checked.value === "block";
}

function syncImageDialogPreview() {
  let previewSrc = "";
  let metaText = "";
  let canApply = false;
  if (imgDialogCtx.mode === "url") {
    const raw = els.imgUrlInput.value.trim();
    const safe = safeImageUrl(raw);
    if (safe) {
      previewSrc = safe;
      metaText = `外链/相对路径：${raw}`;
      canApply = true;
    } else if (raw) {
      metaText = "⚠ 不安全的图片地址（仅支持相对路径 / http(s) / data:image）";
    }
  } else if (imgDialogCtx.encoded) {
    const enc = imgDialogCtx.encoded;
    previewSrc = enc.dataUrl;
    const saved =
      enc.originalBytes > 0
        ? `原图 ${formatBytes(enc.originalBytes)} → ${formatBytes(enc.bytes)}（${
            enc.bytes < enc.originalBytes
              ? `省 ${Math.round((1 - enc.bytes / enc.originalBytes) * 100)}%`
              : "未缩小"
          }）`
        : formatBytes(enc.bytes);
    const dim = enc.width && enc.height ? ` · ${enc.width}×${enc.height}` : "";
    metaText = `${saved}${dim} · ${enc.mime.replace("image/", "")}`;
    canApply = true;
  } else if (imgDialogCtx.existingSrc) {
    previewSrc = imgDialogCtx.existingSrc;
    const slot = imgDialogCtx.existingSlotId ? state.slots.get(imgDialogCtx.existingSlotId) : null;
    metaText = slot ? `当前配图：${slot.mime.replace("image/", "")} · ${formatBytes(slot.bytes)}` : "当前配图";
    canApply = true;
  }

  if (previewSrc) {
    els.imgPreviewEl.src = previewSrc;
    els.imgPreviewBox.hidden = false;
  } else {
    els.imgPreviewBox.hidden = true;
  }
  els.imgSizeMeta.textContent = metaText;
  els.imgApplyBtn.disabled = !canApply;
}

async function reencodeImageDialogFile() {
  if (!imgDialogCtx.file) return;
  try {
    const enc = await encodeImageFile(imgDialogCtx.file, {
      convertWebp: els.imgWebpToggle.checked,
      quality: Number(els.imgQuality.value) / 100,
      maxWidth: Number(els.imgMaxWidth.value),
    });
    imgDialogCtx.encoded = enc;
    syncImageDialogPreview();
  } catch (err) {
    showToast(`图片编码失败: ${err instanceof Error ? err.message : String(err)}`, true);
  }
}

function openImageDialog({ targetTextarea, editRef = null, initialFile = null }) {
  imgDialogCtx.targetTextarea = targetTextarea;
  imgDialogCtx.editRef = editRef;
  imgDialogCtx.file = null;
  imgDialogCtx.encoded = null;
  imgDialogCtx.existingSrc = "";
  imgDialogCtx.existingSlotId = "";

  els.imgDialogTitle.textContent = editRef ? "编辑配图" : "添加图片";
  els.imgApplyBtn.textContent = editRef ? "保存修改" : "插入图片";
  els.imgDeleteBtn.hidden = !editRef;
  els.imgUrlInput.value = "";
  els.imgAltInput.value = editRef ? editRef.alt : "";
  setImageLayoutRadio(editRef ? editRef.standalone : true);

  if (editRef) {
    if (editRef.isSlot) {
      const slot = state.slots.get(editRef.src);
      imgDialogCtx.existingSrc = slot ? slot.src : "";
      imgDialogCtx.existingSlotId = editRef.src;
      setImageDialogMode("local");
    } else {
      els.imgUrlInput.value = editRef.src;
      setImageDialogMode("url");
    }
  } else {
    setImageDialogMode("local");
  }

  openDialog(els.imgDialog);
  if (initialFile) {
    imgDialogCtx.file = initialFile;
    if (!els.imgAltInput.value && initialFile.name) {
      els.imgAltInput.value = sanitizeAltText(initialFile.name.replace(/\.[^.]+$/, ""));
    }
    void reencodeImageDialogFile();
  } else {
    syncImageDialogPreview();
  }
}

/* --- Visual Table Editor dialog --- */

function syncTableDialogPreview() {
  const md = serializeMarkdownTable(tblDialogCtx.model);
  els.tblPreviewHost.replaceChildren();
  appendRichBlock(els.tblPreviewHost, md, richOptsForEditor());
}

function renderTableGrid() {
  const model = tblDialogCtx.model;
  const table = document.createElement("table");
  table.className = "tbl-grid";

  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  const corner = document.createElement("th");
  corner.textContent = "操作";
  hr.appendChild(corner);

  model.headers.forEach((h, ci) => {
    const th = document.createElement("th");
    const ctrl = document.createElement("div");
    ctrl.className = "tbl-col-ctrl";

    const alignBtn = document.createElement("button");
    alignBtn.type = "button";
    alignBtn.className = "btn btn-sm";
    const alignLabel = model.aligns[ci] === "center" ? "中" : model.aligns[ci] === "right" ? "右" : "左";
    alignBtn.textContent = alignLabel;
    alignBtn.title = "切换列对齐";
    alignBtn.addEventListener("click", () => {
      const order = ["left", "center", "right"];
      model.aligns[ci] = order[(order.indexOf(model.aligns[ci]) + 1) % order.length];
      renderTableGrid();
      syncTableDialogPreview();
    });

    const leftBtn = document.createElement("button");
    leftBtn.type = "button";
    leftBtn.className = "btn btn-sm";
    leftBtn.textContent = "←";
    leftBtn.disabled = ci === 0;
    leftBtn.addEventListener("click", () => swapTableCols(ci, ci - 1));

    const rightBtn = document.createElement("button");
    rightBtn.type = "button";
    rightBtn.className = "btn btn-sm";
    rightBtn.textContent = "→";
    rightBtn.disabled = ci === model.headers.length - 1;
    rightBtn.addEventListener("click", () => swapTableCols(ci, ci + 1));

    const delColBtn = document.createElement("button");
    delColBtn.type = "button";
    delColBtn.className = "btn btn-sm btn-danger";
    delColBtn.textContent = "×";
    delColBtn.disabled = model.headers.length <= 1;
    delColBtn.addEventListener("click", () => {
      if (model.headers.length <= 1) return;
      model.headers.splice(ci, 1);
      model.aligns.splice(ci, 1);
      for (const row of model.rows) row.splice(ci, 1);
      renderTableGrid();
      syncTableDialogPreview();
    });

    ctrl.append(alignBtn, leftBtn, rightBtn, delColBtn);
    th.appendChild(ctrl);

    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "tbl-cell-input";
    inp.value = h;
    inp.placeholder = `表头 ${ci + 1}`;
    inp.addEventListener("input", () => {
      model.headers[ci] = inp.value;
      syncTableDialogPreview();
    });
    th.appendChild(inp);
    hr.appendChild(th);
  });
  thead.appendChild(hr);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  model.rows.forEach((row, ri) => {
    const tr = document.createElement("tr");
    const ctrlTd = document.createElement("td");
    const rowCtrl = document.createElement("div");
    rowCtrl.className = "tbl-row-ctrl";

    const up = document.createElement("button");
    up.type = "button";
    up.className = "btn btn-sm";
    up.textContent = "↑";
    up.disabled = ri === 0;
    up.addEventListener("click", () => swapTableRows(ri, ri - 1));

    const down = document.createElement("button");
    down.type = "button";
    down.className = "btn btn-sm";
    down.textContent = "↓";
    down.disabled = ri === model.rows.length - 1;
    down.addEventListener("click", () => swapTableRows(ri, ri + 1));

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn btn-sm btn-danger";
    del.textContent = "×";
    del.disabled = model.rows.length <= 1;
    del.addEventListener("click", () => {
      if (model.rows.length <= 1) return;
      model.rows.splice(ri, 1);
      renderTableGrid();
      syncTableDialogPreview();
    });
    rowCtrl.append(up, down, del);
    ctrlTd.appendChild(rowCtrl);
    tr.appendChild(ctrlTd);

    row.forEach((cell, ci) => {
      const td = document.createElement("td");
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "tbl-cell-input";
      inp.value = cell;
      inp.addEventListener("input", () => {
        model.rows[ri][ci] = inp.value;
        syncTableDialogPreview();
      });
      td.appendChild(inp);
      tr.appendChild(td);
    });
    tbody.appendChild(tr);
  });
  table.appendChild(tbody);
  els.tblGridHost.replaceChildren(table);
}

function swapTableCols(a, b) {
  const m = tblDialogCtx.model;
  [m.headers[a], m.headers[b]] = [m.headers[b], m.headers[a]];
  [m.aligns[a], m.aligns[b]] = [m.aligns[b], m.aligns[a]];
  for (const row of m.rows) [row[a], row[b]] = [row[b], row[a]];
  renderTableGrid();
  syncTableDialogPreview();
}

function swapTableRows(a, b) {
  const rows = tblDialogCtx.model.rows;
  [rows[a], rows[b]] = [rows[b], rows[a]];
  renderTableGrid();
  syncTableDialogPreview();
}

function openTableDialog(targetTextarea, editExisting) {
  tblDialogCtx.targetTextarea = targetTextarea;
  tblDialogCtx.replaceRange = null;
  els.tblPasteBox.hidden = true;
  els.tblPasteInput.value = "";

  if (editExisting) {
    const found = findTableAtCursor(targetTextarea.value, targetTextarea.selectionStart ?? 0);
    if (found) {
      tblDialogCtx.replaceRange = { start: found.start, end: found.end };
      tblDialogCtx.model = found.model;
      els.tblDialogTitle.textContent = "编辑现有表格";
      els.tblApplyBtn.textContent = "更新此表格";
    } else {
      tblDialogCtx.model = createEmptyTable(2, 3);
      els.tblDialogTitle.textContent = "可视化表格编辑器";
      els.tblApplyBtn.textContent = "插入表格";
    }
  } else {
    tblDialogCtx.model = createEmptyTable(2, 3);
    els.tblDialogTitle.textContent = "可视化表格编辑器";
    els.tblApplyBtn.textContent = "插入表格";
  }
  renderTableGrid();
  syncTableDialogPreview();
  openDialog(els.tblDialog);
}

/* --- Matrix generator dialog --- */

function syncMatrixCellsSize() {
  const r = Math.max(1, Math.min(8, Number.parseInt(els.matRows.value, 10) || 2));
  const c = Math.max(1, Math.min(8, Number.parseInt(els.matCols.value, 10) || 2));
  els.matRows.value = String(r);
  els.matCols.value = String(c);
  matDialogCtx.rows = r;
  matDialogCtx.cols = c;
  matDialogCtx.env = els.matEnv.value;
  matDialogCtx.cells = Array.from({ length: r }, (_, ri) =>
    Array.from({ length: c }, (_, ci) => matDialogCtx.cells[ri]?.[ci] ?? (ri === ci ? "1" : "0")),
  );
}

function renderMatrixGrid() {
  const table = document.createElement("table");
  table.className = "tbl-grid";
  const tbody = document.createElement("tbody");
  for (let r = 0; r < matDialogCtx.rows; r += 1) {
    const tr = document.createElement("tr");
    for (let c = 0; c < matDialogCtx.cols; c += 1) {
      const td = document.createElement("td");
      const inp = document.createElement("input");
      inp.type = "text";
      inp.className = "tbl-cell-input mono";
      inp.value = matDialogCtx.cells[r][c];
      inp.addEventListener("input", () => {
        matDialogCtx.cells[r][c] = inp.value;
        syncMatrixPreview();
      });
      td.appendChild(inp);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  els.matGridHost.replaceChildren(table);
}

function syncMatrixPreview() {
  const latex = buildMatrixLatex(matDialogCtx.rows, matDialogCtx.cols, matDialogCtx.env, matDialogCtx.cells);
  els.matPreviewHost.replaceChildren();
  appendRichBlock(els.matPreviewHost, latex, richOptsForEditor());
}

function openMatrixDialog(targetTextarea) {
  matDialogCtx.targetTextarea = targetTextarea;
  syncMatrixCellsSize();
  renderMatrixGrid();
  syncMatrixPreview();
  openDialog(els.matDialog);
}

/* --- Main rendering --- */

function updateStatusLine() {
  const idCounts = computeIdCounts();
  let okCount = 0;
  for (const e of state.entries) {
    if (validateEntry(e, 0, idCounts).valid) okCount += 1;
  }
  const errCount = state.entries.length - okCount;
  const imgBytes = totalSlotBytes();
  const parts = [`共 ${state.entries.length} 题`];
  if (errCount > 0) parts.push(`⚠ ${errCount} 条待修`);
  else if (state.entries.length > 0) parts.push("全部通过校验");
  if (imgBytes > 0) parts.push(`配图 ${formatBytes(imgBytes)}`);
  parts.push(state.autosaveStatus);
  els.status.textContent = parts.join(" · ");
}

function renderItemStrip() {
  const idCounts = computeIdCounts();
  const frag = document.createDocumentFragment();
  state.entries.forEach((entry, idx) => {
    const check = validateEntry(entry, idx, idCounts);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = entry.uid === state.selectedUid ? "strip-item active" : "strip-item";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(entry.uid === state.selectedUid));
    const dot = document.createElement("span");
    dot.className = !entry.ok ? "strip-dot err" : !check.valid ? "strip-dot warn" : "strip-dot";
    btn.appendChild(dot);
    const label = document.createElement("span");
    label.textContent = entry.ok ? entry.draft.id || `#${idx + 1}` : `坏行 #${idx + 1}`;
    btn.appendChild(label);
    btn.addEventListener("click", () => {
      selectEntryByUid(entry.uid);
    });
    frag.appendChild(btn);
  });
  els.itemStrip.replaceChildren(frag);
}

function renderChoicesEditor(draft) {
  const isBool = draft.type === "boolean";
  const isMulti = draft.type === "multi";
  els.booleanLockHint.hidden = !isBool;
  els.addChoiceBtn.hidden = isBool;
  if (isBool) draft.choices = ["正确", "错误"];

  const correctSet = new Set(draft.answerObj || []);
  const frag = document.createDocumentFragment();
  draft.choices.forEach((opt, idx) => {
    const row = document.createElement("div");
    row.className = correctSet.has(idx) ? "choice-row is-correct" : "choice-row";

    const pickLabel = document.createElement("label");
    pickLabel.className = "choice-pick";
    const picker = document.createElement("input");
    picker.type = isMulti ? "checkbox" : "radio";
    picker.name = "obj-correct-pick";
    picker.checked = correctSet.has(idx);
    picker.addEventListener("change", () => {
      if (isMulti) {
        if (picker.checked) correctSet.add(idx);
        else correctSet.delete(idx);
        draft.answerObj = [...correctSet].sort((a, b) => a - b);
      } else {
        draft.answerObj = [idx];
      }
      renderChoicesEditor(draft);
      renderPreviewAndValidation();
      renderItemStrip();
      scheduleAutosave();
    });
    pickLabel.appendChild(picker);
    const keySpan = document.createElement("span");
    keySpan.textContent = choiceKey(idx);
    pickLabel.appendChild(keySpan);
    row.appendChild(pickLabel);

    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "field-input";
    inp.value = opt;
    inp.disabled = isBool;
    inp.placeholder = `选项 ${choiceKey(idx)}（支持 $...$ 公式）`;
    inp.addEventListener("input", () => {
      draft.choices[idx] = inp.value;
      renderPreviewAndValidation();
      renderItemStrip();
      scheduleAutosave();
    });
    row.appendChild(inp);

    const actions = document.createElement("div");
    actions.className = "choice-row-actions";
    if (!isBool) {
      const imgBtn = document.createElement("button");
      imgBtn.type = "button";
      imgBtn.className = "btn btn-sm";
      imgBtn.textContent = "图";
      imgBtn.title = "为选项插入图片";
      imgBtn.addEventListener("click", () => openImageDialog({ targetTextarea: inp }));

      const delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "btn btn-sm btn-danger";
      delBtn.textContent = "×";
      delBtn.disabled = draft.choices.length <= 2;
      delBtn.addEventListener("click", () => {
        if (draft.choices.length <= 2) return;
        draft.choices.splice(idx, 1);
        draft.answerObj = (draft.answerObj || [])
          .filter((a) => a !== idx)
          .map((a) => (a > idx ? a - 1 : a));
        renderChoicesEditor(draft);
        renderPreviewAndValidation();
        scheduleAutosave();
      });
      actions.append(imgBtn, delBtn);
    }
    row.appendChild(actions);
    frag.appendChild(row);
  });
  els.choicesEditor.replaceChildren(frag);
}

function renderHintsEditor(draft) {
  const frag = document.createDocumentFragment();
  (draft.hints || []).forEach((h, idx) => {
    const row = document.createElement("div");
    row.className = "hint-row";
    const ta = document.createElement("textarea");
    ta.className = "field-textarea";
    ta.rows = 2;
    ta.value = h;
    ta.placeholder = `提示 ${idx + 1}（支持 $...$ 公式）`;
    ta.addEventListener("input", () => {
      draft.hints[idx] = ta.value;
      renderPreviewAndValidation();
      scheduleAutosave();
    });
    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-sm btn-danger";
    delBtn.textContent = "×";
    delBtn.addEventListener("click", () => {
      draft.hints.splice(idx, 1);
      renderHintsEditor(draft);
      renderPreviewAndValidation();
      scheduleAutosave();
    });
    row.append(ta, delBtn);
    frag.appendChild(row);
  });
  els.hintsEditor.replaceChildren(frag);
}

function renderFormFromSelected() {
  const entry = getSelectedEntry();
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  els.prevItemBtn.disabled = idx <= 0;
  els.nextItemBtn.disabled = idx === -1 || idx >= state.entries.length - 1;
  els.moveUpBtn.disabled = idx <= 0;
  els.moveDownBtn.disabled = idx === -1 || idx >= state.entries.length - 1;
  els.dupBtn.disabled = !entry || !entry.ok;
  els.delBtn.disabled = !entry;

  if (!entry) {
    els.activeLabel.textContent = "暂无题目";
    els.activeBadge.textContent = "空";
    els.brokenPanel.hidden = true;
    els.form.hidden = true;
    return;
  }

  if (!entry.ok) {
    els.activeLabel.textContent = `损坏行 #${idx + 1}`;
    els.activeBadge.textContent = "需修复";
    els.activeBadge.className = "badge badge-err";
    els.brokenPanel.hidden = false;
    els.form.hidden = true;
    els.brokenMsg.textContent = entry.error || "JSON 解析失败";
    els.brokenRawInput.value = entry.raw;
    return;
  }

  const d = entry.draft;
  els.brokenPanel.hidden = true;
  els.form.hidden = false;
  els.activeLabel.textContent = `编辑第 ${idx + 1} / ${state.entries.length} 题`;
  els.activeBadge.textContent = TYPE_LABELS[d.type] || d.type;
  els.activeBadge.className = "badge";

  els.fId.value = d.id;
  els.fType.value = d.type;
  els.fCategory.value = d.category;
  els.fQuestion.value = d.question;
  els.fAnswer.value = d.answerSubj;
  els.fExplanation.value = d.explanation;
  els.fReview.value = d.review;
  els.fAltAnswers.value = d.altAnswersText;
  els.fTags.value = d.tagsText;
  els.fSource.value = d.source;
  els.fDuplicates.value = d.duplicates;
  els.fExamOnly.checked = Boolean(d.examOnly);

  const subj = isSubjectiveType(d.type);
  els.choicesSection.hidden = subj;
  els.subjAnswerSection.hidden = !subj;
  els.altAnswersHint.textContent = subj
    ? "主观题：每行一个等价答案文本"
    : "客观题：每行一组选项字母（如 A 或 A,C）";

  renderChoicesEditor(d);
  renderHintsEditor(d);
  renderAllSlotStrips();
}

function makePreviewDisclosure(label, open, buildBody) {
  const det = document.createElement("details");
  det.className = "m3-disclosure";
  det.open = open;
  const sum = document.createElement("summary");
  sum.className = "m3-disclosure__summary";
  const ind = document.createElement("span");
  ind.className = "m3-disclosure__indicator";
  ind.setAttribute("aria-hidden", "true");
  const title = document.createElement("span");
  title.className = "m3-disclosure__title";
  title.textContent = label;
  sum.append(ind, title);
  const body = document.createElement("div");
  body.className = "m3-disclosure__content";
  buildBody(body);
  det.append(sum, body);
  return det;
}

function selectEntryByUid(uid) {
  state.selectedUid = uid;
  const idx = state.entries.findIndex((e) => e.uid === uid);
  els.prevItemBtn.disabled = idx <= 0;
  els.nextItemBtn.disabled = idx === -1 || idx >= state.entries.length - 1;
  if (state.editorMode === "jsonl") {
    const lineIdx = state.jsonlLineUids.indexOf(uid);
    if (lineIdx >= 0) jumpToJsonlLine(lineIdx);
    renderItemStrip();
    renderPreviewAndValidation();
  } else {
    renderAll();
  }
  scheduleAutosave();
}

function isKatexAvailable() {
  const api = globalThis.katex || (typeof window !== "undefined" ? window.katex : undefined);
  return Boolean(api && typeof api.render === "function");
}

function syncKatexBanner() {
  els.katexMissingBanner.hidden = isKatexAvailable();
}

function wirePreviewJumpEdit(node, targetTextarea, fieldLabel, openExtra = false) {
  if (!node || !targetTextarea) return;
  node.setAttribute("data-edit-target", targetTextarea.id || fieldLabel);
  node.setAttribute("title", `点击编辑「${fieldLabel}」（点表格直接打开表格编辑器，点图片编辑配图）`);
  node.addEventListener("click", (e) => {
    // Let image clicks open the image editor instead of stealing focus.
    if (e.target && typeof e.target.closest === "function") {
      if (e.target.closest("img")) return;
      if (e.target.closest(".qbank-table-wrap")) {
        const found = findTableAtCursor(targetTextarea.value, targetTextarea.selectionStart ?? 0) ||
          findFirstTableInText(targetTextarea.value);
        if (found) {
          e.stopPropagation();
          if (state.editorMode === "jsonl") switchEditorMode("visual", false);
          if (openExtra) els.extraFields.open = true;
          targetTextarea.setSelectionRange?.(found.start, found.start);
          openTableDialog(targetTextarea, true);
          return;
        }
      }
    }
    if (state.editorMode === "jsonl") switchEditorMode("visual", false);
    if (openExtra) els.extraFields.open = true;
    targetTextarea.scrollIntoView?.({ behavior: "smooth", block: "center" });
    targetTextarea.focus?.();
  });
}

function findFirstTableInText(text) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const hit = findTableAtCursor(raw, offset);
    if (hit) return hit;
    offset += lines[i].length + 1;
  }
  return null;
}

function renderPreviewAndValidation() {
  syncKatexBanner();
  const entry = getSelectedEntry();
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  if (!entry) {
    els.validationBadge.textContent = "空";
    els.validationBadge.className = "badge";
    els.validationBox.hidden = true;
    const empty = document.createElement("div");
    empty.className = "preview-empty";
    empty.textContent = "点击「新建题目」或导入 .jsonl 开始编辑。";
    els.previewHost.replaceChildren(empty);
    els.rawJsonlCode.textContent = "";
    els.rawBytesBadge.textContent = "0 B";
    updateStatusLine();
    return;
  }

  const idCounts = computeIdCounts();
  const result = validateEntry(entry, idx, idCounts);
  if (result.valid) {
    els.validationBadge.textContent = "✓ 校验通过";
    els.validationBadge.className = "badge badge-ok";
    els.validationBox.hidden = true;
  } else {
    els.validationBadge.textContent = "× 校验未通过";
    els.validationBadge.className = "badge badge-err";
    els.validationBox.hidden = false;
    els.validationBox.textContent = result.errors.join("；");
  }

  els.rawJsonlCode.textContent = result.jsonLine;
  els.rawBytesBadge.textContent = formatBytes(new Blob([result.jsonLine]).size);

  if (!entry.ok) {
    const broken = document.createElement("div");
    broken.className = "preview-empty";
    broken.textContent = "请先在左侧修复原始 JSONL 行并点击「重新解析」。";
    els.previewHost.replaceChildren(broken);
    updateStatusLine();
    return;
  }

  const d = entry.draft;
  const rOpts = richOptsForEditor();
  const card = document.createElement("article");
  card.className = els.pvAnswer.checked ? "card answer-revealed" : "card";

  const meta = document.createElement("div");
  meta.className = "card-meta";
  const qid = document.createElement("span");
  qid.className = "qid";
  qid.textContent = d.id || "(未填 id)";
  meta.appendChild(qid);
  const typeBadge = document.createElement("span");
  typeBadge.className = "badge badge-accent";
  typeBadge.textContent = TYPE_LABELS[d.type] || d.type;
  meta.appendChild(typeBadge);
  if (d.category) {
    const cb = document.createElement("span");
    cb.className = "badge";
    cb.textContent = d.category;
    meta.appendChild(cb);
  }
  const tags = String(d.tagsText ?? "")
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean);
  for (const tag of tags) {
    const tb = document.createElement("span");
    tb.className = "badge";
    tb.textContent = `#${tag}`;
    meta.appendChild(tb);
  }
  if (d.examOnly) {
    const eb = document.createElement("span");
    eb.className = "badge badge-warn";
    eb.textContent = "仅考试·待核";
    meta.appendChild(eb);
  }
  card.appendChild(meta);

  const stem = document.createElement("div");
  stem.className = "stem stem-rich";
  appendRichBlock(stem, d.question || "（题干预览）", rOpts);
  wirePreviewJumpEdit(stem, els.fQuestion, "题干");
  card.appendChild(stem);

  const subj = isSubjectiveType(d.type);
  if (!subj && d.type !== "boolean") {
    const correctSet = new Set(d.answerObj || []);
    const ul = document.createElement("ul");
    ul.className = "options";
    d.choices.forEach((opt, i) => {
      const hit = correctSet.has(i);
      const li = document.createElement("li");
      li.className = hit ? "option is-correct" : "option";
      li.setAttribute("data-edit-target", `choice-${i}`);
      li.setAttribute("title", `点击编辑选项 ${choiceKey(i)}`);
      li.addEventListener("click", (e) => {
        if (e.target && typeof e.target.closest === "function" && e.target.closest("img")) return;
        if (state.editorMode === "jsonl") switchEditorMode("visual", false);
        const inputs = els.choicesEditor.querySelectorAll?.('input[type="text"]');
        inputs?.[i]?.focus?.();
      });
      const mark = document.createElement("span");
      mark.className = "opt-mark";
      mark.textContent = hit && els.pvAnswer.checked ? `✓ ${choiceKey(i)}.` : `○ ${choiceKey(i)}.`;
      const body = document.createElement("span");
      body.className = "opt-body";
      appendInline(body, opt || "（空选项）", rOpts);
      li.append(mark, body);
      ul.appendChild(li);
    });
    card.appendChild(ul);
  }

  (d.hints || []).forEach((h, i) => {
    if (!h.trim()) return;
    card.appendChild(
      makePreviewDisclosure(d.hints.length === 1 ? "提示" : `提示 ${i + 1}`, els.pvHint.checked, (body) => {
        appendRichBlock(body, h, rOpts);
      }),
    );
  });

  card.appendChild(
    makePreviewDisclosure("答案", els.pvAnswer.checked, (body) => {
      const ansRow = document.createElement("div");
      ansRow.className = "qbank-answer-row";
      const rawAns = subj ? d.answerSubj : formatAnswerText(d.choices, d.answerObj, d.type);
      if (!subj && d.type !== "boolean" && (d.answerObj || []).length > 0) {
        const kb = document.createElement("span");
        kb.className = "badge badge-accent qbank-answer-key";
        kb.textContent = d.answerObj.map(choiceKey).join("");
        ansRow.appendChild(kb);
      }
      const ab = document.createElement("div");
      ab.className = "answer-body";
      appendRichBlock(ab, rawAns || "（未填答案）", rOpts);
      ansRow.appendChild(ab);
      if (subj) wirePreviewJumpEdit(ansRow, els.fAnswer, "参考答案");
      body.appendChild(ansRow);
    }),
  );

  if (d.explanation.trim()) {
    card.appendChild(
      makePreviewDisclosure("完整解答", els.pvSolution.checked, (body) => {
        appendRichBlock(body, d.explanation, rOpts);
        wirePreviewJumpEdit(body, els.fExplanation, "完整解答", true);
      }),
    );
  }

  if (d.review.trim()) {
    card.appendChild(
      makePreviewDisclosure("复盘", els.pvReview.checked, (body) => {
        appendRichBlock(body, d.review, rOpts);
        wirePreviewJumpEdit(body, els.fReview, "复盘", true);
      }),
    );
  }

  if (d.source.trim()) {
    const src = document.createElement("div");
    src.className = "qbank-source";
    src.textContent = `来源：${d.source.trim()}`;
    card.appendChild(src);
  }

  els.previewHost.replaceChildren(card);
  updateStatusLine();
}

function getCursorLineIndex(ta) {
  const pos = ta.selectionStart ?? 0;
  let line = 0;
  const val = ta.value;
  for (let i = 0; i < pos && i < val.length; i += 1) {
    if (val[i] === "\n") line += 1;
  }
  return line;
}

function jumpToJsonlLine(lineIndex) {
  const lines = els.jsonlTextarea.value.split("\n");
  const clamped = Math.max(0, Math.min(lines.length - 1, lineIndex));
  let offset = 0;
  for (let i = 0; i < clamped; i += 1) offset += lines[i].length + 1;
  els.jsonlTextarea.focus?.();
  els.jsonlTextarea.setSelectionRange?.(offset, offset + lines[clamped].length);
  const approxLineHeight = 20.6;
  els.jsonlTextarea.scrollTop = Math.max(0, clamped * approxLineHeight - 80);
  els.jsonlGutter.scrollTop = els.jsonlTextarea.scrollTop;
  renderJsonlGutterAndErrors();
}

function serializeEntriesToJsonl(foldFigs) {
  const lines = [];
  const lineUids = [];
  for (const entry of state.entries) {
    const line = entry.ok
      ? JSON.stringify(draftToCandidateObject(entry.draft, { keepSlots: foldFigs }))
      : entry.raw;
    lines.push(line);
    lineUids.push(entry.uid);
  }
  return { text: lines.join("\n"), lineUids };
}

function syncTextareaFromEntries(jumpToSelected = false) {
  const { text, lineUids } = serializeEntriesToJsonl(els.jsonlFoldFigs.checked);
  els.jsonlTextarea.value = text;
  state.jsonlLineUids = lineUids;
  renderJsonlGutterAndErrors();
  if (jumpToSelected) {
    const lineIdx = state.jsonlLineUids.indexOf(state.selectedUid);
    if (lineIdx >= 0) jumpToJsonlLine(lineIdx);
  }
}

function syncEntriesFromTextarea(foldDataUrls = false) {
  const raw = els.jsonlTextarea.value.replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  const nextEntries = [];
  const lineUids = [];
  const cursorLine = getCursorLineIndex(els.jsonlTextarea);
  let cursorUid = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      lineUids.push(null);
      continue;
    }
    const uid = state.nextUid++;
    lineUids.push(uid);
    if (i === cursorLine) cursorUid = uid;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      nextEntries.push({
        uid,
        ok: false,
        raw: trimmed,
        error: `第 ${i + 1} 行 JSON 语法错误: ${err instanceof Error ? err.message : String(err)}`,
      });
      continue;
    }
    try {
      const record = validateJsonlRecord(parsed, i + 1);
      const draft = foldDataUrls
        ? collapseDraftFields(record)
        : collapseDraftFieldsKeepingRaw(record);
      nextEntries.push({ uid, ok: true, raw: trimmed, draft });
    } catch (err) {
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const draftSource = {
          id: typeof parsed.id === "string" ? parsed.id : "",
          type: VALID_TYPES.has(parsed.type) ? parsed.type : "single",
          question: typeof parsed.question === "string" ? parsed.question : "",
          choices: Array.isArray(parsed.choices) ? parsed.choices.map(String) : ["", ""],
          answer: parsed.answer,
          category: typeof parsed.category === "string" ? parsed.category : "",
          hints: Array.isArray(parsed.hints) ? parsed.hints.map(String) : undefined,
          explanation: typeof parsed.explanation === "string" ? parsed.explanation : undefined,
          review: typeof parsed.review === "string" ? parsed.review : undefined,
          source: typeof parsed.source === "string" ? parsed.source : undefined,
          tags: Array.isArray(parsed.tags) ? parsed.tags.map(String) : undefined,
          duplicates: parsed.duplicates,
          examOnly: parsed.examOnly,
          altAnswers: parsed.altAnswers,
        };
        nextEntries.push({
          uid,
          ok: true,
          raw: trimmed,
          draft: foldDataUrls ? collapseDraftFields(draftSource) : collapseDraftFieldsKeepingRaw(draftSource),
        });
      } else {
        nextEntries.push({
          uid,
          ok: false,
          raw: trimmed,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  state.entries = nextEntries;
  state.jsonlLineUids = lineUids;
  if (cursorUid) {
    state.selectedUid = cursorUid;
  } else if (nextEntries.length > 0) {
    const nearest = lineUids.find((u) => u !== null);
    state.selectedUid = nearest ?? nextEntries[0].uid;
  } else {
    state.selectedUid = 0;
  }
}

function collapseDraftFieldsKeepingRaw(record) {
  return {
    id: record.id ?? "",
    type: record.type ?? "single",
    question: record.question ?? "",
    choices: Array.isArray(record.choices) ? [...record.choices] : [],
    answerObj: Array.isArray(record.answer) ? [...record.answer].sort((a, b) => a - b) : [0],
    answerSubj: typeof record.answer === "string" ? record.answer : "",
    category: record.category ?? "",
    hints: Array.isArray(record.hints) ? [...record.hints] : [],
    explanation: record.explanation ?? "",
    review: record.review ?? "",
    source: record.source ?? "",
    tagsText: Array.isArray(record.tags) ? record.tags.join(", ") : "",
    duplicates: record.duplicates !== undefined ? String(record.duplicates) : "",
    examOnly: Boolean(record.examOnly),
    altAnswersText: formatAltAnswersForEditRaw(record),
  };
}

function formatAltAnswersForEditRaw(record) {
  if (!Array.isArray(record.altAnswers) || record.altAnswers.length === 0) return "";
  if (isSubjectiveType(record.type)) return record.altAnswers.map(String).join("\n");
  return record.altAnswers.map((indices) => indices.map((i) => choiceKey(i)).join(",")).join("\n");
}

function renderJsonlGutterAndErrors() {
  const lines = els.jsonlTextarea.value.split("\n");
  const cursorLine = getCursorLineIndex(els.jsonlTextarea);
  const idCounts = computeIdCounts();
  const entryByUid = new Map(state.entries.map((e) => [e.uid, e]));
  const errItems = [];

  const gutterFrag = document.createDocumentFragment();
  let nonEmptyCount = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const uid = state.jsonlLineUids[i] ?? null;
    const entry = uid !== null ? entryByUid.get(uid) : null;
    let hasErr = false;
    if (entry) {
      nonEmptyCount += 1;
      const check = validateEntry(entry, nonEmptyCount - 1, idCounts);
      if (!check.valid) {
        hasErr = true;
        errItems.push({ lineIdx: i, msg: `第 ${i + 1} 行：${check.errors.join("；")}` });
      }
    }
    const ln = document.createElement("div");
    ln.className = "jsonl-gutter-line";
    if (i === cursorLine) ln.classList.add("is-active");
    if (hasErr) ln.classList.add("is-error");
    ln.textContent = hasErr ? `•${i + 1}` : String(i + 1);
    gutterFrag.appendChild(ln);
  }
  els.jsonlGutter.replaceChildren(gutterFrag);
  els.jsonlModeBadge.textContent =
    errItems.length > 0 ? `${nonEmptyCount} 题 · ${errItems.length} 处错误` : `${nonEmptyCount} 题`;
  els.jsonlModeBadge.className = errItems.length > 0 ? "badge badge-err" : "badge badge-ok";

  if (errItems.length === 0) {
    els.jsonlErrorList.hidden = true;
    els.jsonlErrorList.replaceChildren();
    return;
  }
  els.jsonlErrorList.hidden = false;
  const errFrag = document.createDocumentFragment();
  for (const item of errItems) {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "jsonl-error-item";
    btn.textContent = item.msg;
    btn.addEventListener("click", () => jumpToJsonlLine(item.lineIdx));
    li.appendChild(btn);
    errFrag.appendChild(li);
  }
  els.jsonlErrorList.replaceChildren(errFrag);
}

function applyEditorModeDom(nextMode) {
  if (nextMode === "jsonl") {
    state.editorMode = "jsonl";
    els.tabVisual.setAttribute("aria-selected", "false");
    els.tabVisual.tabIndex = -1;
    els.tabJsonl.setAttribute("aria-selected", "true");
    els.tabJsonl.tabIndex = 0;
    els.panelVisual.hidden = true;
    els.panelJsonl.hidden = false;
    syncTextareaFromEntries(true);
    renderItemStrip();
    renderPreviewAndValidation();
  } else {
    clearTimeout(state.jsonlSyncTimer);
    if (state.editorMode === "jsonl") {
      syncEntriesFromTextarea(true);
    }
    state.editorMode = "visual";
    els.tabJsonl.setAttribute("aria-selected", "false");
    els.tabJsonl.tabIndex = -1;
    els.tabVisual.setAttribute("aria-selected", "true");
    els.tabVisual.tabIndex = 0;
    els.panelJsonl.hidden = true;
    els.panelVisual.hidden = false;
    renderAll();
  }
}

function switchEditorMode(nextMode, routeFocus = true) {
  if (nextMode === state.editorMode) return;
  const focusTarget = () => {
    if (!routeFocus) return;
    if (nextMode === "jsonl") {
      els.jsonlTextarea.focus?.();
    } else {
      const entry = getSelectedEntry();
      if (entry && !entry.ok) els.brokenRawInput.focus?.();
      else els.fQuestion.focus?.();
    }
  };
  if (typeof document.startViewTransition === "function") {
    const t = document.startViewTransition(() => applyEditorModeDom(nextMode));
    t.finished.finally(focusTarget);
  } else {
    applyEditorModeDom(nextMode);
    focusTarget();
  }
}

function renderAll() {
  renderItemStrip();
  if (state.editorMode === "jsonl") {
    syncTextareaFromEntries(false);
  } else {
    renderFormFromSelected();
  }
  renderPreviewAndValidation();
}

/* --- Export helpers --- */

function buildExportJsonl(entries) {
  const idCounts = computeIdCounts();
  const lines = [];
  const errors = [];
  entries.forEach((entry, idx) => {
    const res = validateEntry(entry, idx, idCounts);
    if (!res.valid) {
      errors.push(`第 ${idx + 1} 题：${res.errors.join("；")}`);
    }
    lines.push(res.jsonLine);
  });
  return { content: `${lines.join("\n")}\n`, errors };
}

/* --- Event bindings --- */

function bindSimpleField(el, setter, eventName = "input") {
  el.addEventListener(eventName, () => {
    const entry = getSelectedEntry();
    if (!entry || !entry.ok) return;
    setter(entry.draft);
    if (el.tagName === "TEXTAREA") renderSlotStripForTextarea(el);
    renderPreviewAndValidation();
    renderItemStrip();
    scheduleAutosave();
  });
}

bindSimpleField(els.fId, (d) => { d.id = els.fId.value; });
bindSimpleField(els.fCategory, (d) => { d.category = els.fCategory.value; });
bindSimpleField(els.fQuestion, (d) => { d.question = els.fQuestion.value; });
bindSimpleField(els.fAnswer, (d) => { d.answerSubj = els.fAnswer.value; });
bindSimpleField(els.fExplanation, (d) => { d.explanation = els.fExplanation.value; });
bindSimpleField(els.fReview, (d) => { d.review = els.fReview.value; });
bindSimpleField(els.fAltAnswers, (d) => { d.altAnswersText = els.fAltAnswers.value; });
bindSimpleField(els.fTags, (d) => { d.tagsText = els.fTags.value; });
bindSimpleField(els.fSource, (d) => { d.source = els.fSource.value; });
bindSimpleField(els.fDuplicates, (d) => { d.duplicates = els.fDuplicates.value; });
bindSimpleField(els.fExamOnly, (d) => { d.examOnly = els.fExamOnly.checked; }, "change");

els.fType.addEventListener("change", () => {
  const entry = getSelectedEntry();
  if (!entry || !entry.ok) return;
  const d = entry.draft;
  const prevType = d.type;
  const nextType = els.fType.value;
  if (prevType === nextType) return;
  d.type = nextType;
  if (nextType === "boolean") {
    d.choices = ["正确", "错误"];
    d.answerObj = [d.answerObj?.[0] === 1 ? 1 : 0];
  } else if (!isSubjectiveType(nextType)) {
    if (!Array.isArray(d.choices) || d.choices.length < 2) {
      d.choices = ["选项 A", "选项 B", "选项 C", "选项 D"];
    }
    if (nextType === "single" && (d.answerObj || []).length > 1) {
      d.answerObj = [d.answerObj[0]];
    }
    if ((d.answerObj || []).length === 0) d.answerObj = [0];
  }
  renderFormFromSelected();
  renderPreviewAndValidation();
  renderItemStrip();
  scheduleAutosave();
});

els.genIdBtn.addEventListener("click", () => {
  const entry = getSelectedEntry();
  if (!entry || !entry.ok) return;
  entry.draft.id = nextAutoId();
  els.fId.value = entry.draft.id;
  renderPreviewAndValidation();
  renderItemStrip();
  scheduleAutosave();
});

els.addChoiceBtn.addEventListener("click", () => {
  const entry = getSelectedEntry();
  if (!entry || !entry.ok || isSubjectiveType(entry.draft.type) || entry.draft.type === "boolean") return;
  entry.draft.choices.push("");
  renderChoicesEditor(entry.draft);
  renderPreviewAndValidation();
  scheduleAutosave();
});

els.addHintBtn.addEventListener("click", () => {
  const entry = getSelectedEntry();
  if (!entry || !entry.ok) return;
  entry.draft.hints.push("");
  renderHintsEditor(entry.draft);
  scheduleAutosave();
});

for (const cb of [els.pvHint, els.pvAnswer, els.pvSolution, els.pvReview]) {
  cb.addEventListener("change", () => renderPreviewAndValidation());
}

els.newItemBtn.addEventListener("click", () => {
  const created = { uid: state.nextUid++, ok: true, raw: "", draft: createEmptyDraft() };
  state.entries.push(created);
  state.selectedUid = created.uid;
  renderAll();
  scheduleAutosave();
  els.fQuestion.focus();
});

els.dupBtn.addEventListener("click", () => {
  const entry = getSelectedEntry();
  if (!entry || !entry.ok) return;
  const copy = JSON.parse(JSON.stringify(entry.draft));
  copy.id = nextAutoId();
  const idx = state.entries.findIndex((e) => e.uid === entry.uid);
  const created = { uid: state.nextUid++, ok: true, raw: "", draft: copy };
  state.entries.splice(idx + 1, 0, created);
  state.selectedUid = created.uid;
  renderAll();
  scheduleAutosave();
  showToast("已创建副本");
});

els.delBtn.addEventListener("click", () => {
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  if (idx === -1) return;
  state.entries.splice(idx, 1);
  if (state.entries.length > 0) {
    state.selectedUid = state.entries[Math.min(idx, state.entries.length - 1)].uid;
  } else {
    state.selectedUid = 0;
  }
  renderAll();
  scheduleAutosave();
  showToast("已删除题目");
});

els.prevItemBtn.addEventListener("click", () => {
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  if (idx > 0) selectEntryByUid(state.entries[idx - 1].uid);
});

els.nextItemBtn.addEventListener("click", () => {
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  if (idx !== -1 && idx < state.entries.length - 1) selectEntryByUid(state.entries[idx + 1].uid);
});

els.moveUpBtn.addEventListener("click", () => {
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  if (idx <= 0) return;
  [state.entries[idx - 1], state.entries[idx]] = [state.entries[idx], state.entries[idx - 1]];
  renderAll();
  scheduleAutosave();
});

els.moveDownBtn.addEventListener("click", () => {
  const idx = state.entries.findIndex((e) => e.uid === state.selectedUid);
  if (idx === -1 || idx >= state.entries.length - 1) return;
  [state.entries[idx], state.entries[idx + 1]] = [state.entries[idx + 1], state.entries[idx]];
  renderAll();
  scheduleAutosave();
});

els.reparseBtn.addEventListener("click", () => {
  const entry = getSelectedEntry();
  if (!entry || entry.ok) return;
  const parsed = parseTolerantJsonl(els.brokenRawInput.value);
  if (parsed.length !== 1 || !parsed[0].ok) {
    els.brokenMsg.textContent = parsed[0]?.error || "请填入恰好一行合法 JSON 对象";
    showToast("仍有语法错误，请继续修正", true);
    return;
  }
  entry.ok = true;
  entry.raw = "";
  entry.error = undefined;
  entry.draft = parsed[0].draft;
  renderAll();
  scheduleAutosave();
  showToast("已恢复为表单编辑");
});

// Action menus (导入 ▾ / 输出 ▾): native <details> with click-outside, Escape, and arrow-key support
const actionMenus = [els.importMenu, els.outputMenu];

function closeActionMenus(except = null) {
  for (const menu of actionMenus) {
    if (menu !== except && menu.open) menu.open = false;
  }
}

function getMenuItems(menu) {
  return Array.from(menu.querySelectorAll?.('[role="menuitem"]') || []).filter((el) => !el.disabled);
}

for (const menu of actionMenus) {
  const trigger = menu.querySelector?.("summary");
  menu.addEventListener("toggle", () => {
    if (menu.open) closeActionMenus(menu);
  });
  trigger?.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!menu.open) {
        closeActionMenus(menu);
        menu.open = true;
      }
      getMenuItems(menu)[0]?.focus?.();
    } else if (e.key === "Escape" && menu.open) {
      e.preventDefault();
      menu.open = false;
    }
  });
  menu.addEventListener("keydown", (e) => {
    if (!menu.open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      menu.open = false;
      trigger?.focus?.();
      return;
    }
    const items = getMenuItems(menu);
    if (items.length === 0) return;
    const idx = items.indexOf(document.activeElement);
    if (e.key === "ArrowDown") {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus?.();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus?.();
    } else if (e.key === "Home") {
      e.preventDefault();
      items[0]?.focus?.();
    } else if (e.key === "End") {
      e.preventDefault();
      items[items.length - 1]?.focus?.();
    }
  });
}

if (typeof document.addEventListener === "function") {
  document.addEventListener("click", (e) => {
    for (const menu of actionMenus) {
      if (menu.open && !menu.contains?.(e.target)) {
        menu.open = false;
      }
    }
  });
}

// Import / Output menu buttons
els.importBtn.addEventListener("click", () => {
  closeActionMenus();
  els.fileInput.click();
});
els.fileInput.addEventListener("change", () => {
  const file = els.fileInput.files?.[0];
  els.fileInput.value = "";
  if (!file) return;
  if (file.size > MAX_IMPORT_BYTES) {
    showToast("文件超过 25 MB 上限", true);
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => showToast("读取文件失败", true);
  reader.onload = () => importJsonlText(String(reader.result ?? ""), "replace");
  reader.readAsText(file, "utf-8");
});

els.pasteBtn.addEventListener("click", () => {
  closeActionMenus();
  els.pasteInput.value = "";
  openDialog(els.pasteDialog);
  els.pasteInput.focus();
});
els.pasteDialogCancel.addEventListener("click", () => closeDialog(els.pasteDialog));
els.pasteAppendBtn.addEventListener("click", () => {
  importJsonlText(els.pasteInput.value, "append");
  closeDialog(els.pasteDialog);
});
els.pasteReplaceBtn.addEventListener("click", () => {
  importJsonlText(els.pasteInput.value, "replace");
  closeDialog(els.pasteDialog);
});

els.copyLineJsonlBtn.addEventListener("click", () => {
  closeActionMenus();
  const entry = getSelectedEntry();
  if (!entry) {
    showToast("当前没有可复制的题目", true);
    return;
  }
  const { jsonLine, valid } = validateEntry(entry, 0, computeIdCounts());
  if (!valid) showToast("注意：当前题仍有校验错误", true);
  void copyText(`${jsonLine}\n`, "该行 JSONL");
});

els.copyAllJsonlBtn.addEventListener("click", () => {
  closeActionMenus();
  if (state.entries.length === 0) {
    showToast("当前没有可复制的题目", true);
    return;
  }
  const { content, errors } = buildExportJsonl(state.entries);
  if (errors.length > 0) showToast(`注意：${errors.length} 题校验未通过`, true);
  void copyText(content, `全部 JSONL（${state.entries.length} 题）`);
});

els.exportBtn.addEventListener("click", () => {
  closeActionMenus();
  if (state.entries.length === 0) {
    showToast("当前没有可下载的题目", true);
    return;
  }
  const { content, errors } = buildExportJsonl(state.entries);
  if (errors.length > 0) {
    showToast(`存在 ${errors.length} 处校验错误，已仍下载供修复`, true);
  }
  downloadTextFile(content, "qbank-edited.jsonl");
});

els.copyMdBlockBtn.addEventListener("click", () => {
  closeActionMenus();
  if (state.entries.length === 0) {
    showToast("当前没有可复制的题目", true);
    return;
  }
  const { content, errors } = buildExportJsonl(state.entries);
  if (errors.length > 0) showToast(`注意：${errors.length} 题校验未通过`, true);
  void copyText(`\`\`\`qbank\n${content}\`\`\`\n`, `Markdown 代码块（${state.entries.length} 题）`);
});

els.clearDraftBtn.addEventListener("click", () => {
  if (typeof globalThis.confirm === "function" && !globalThis.confirm("确定清空当前草稿与配图？")) return;
  try {
    globalThis.localStorage?.removeItem(DRAFT_KEY);
  } catch {
    // ignore
  }
  state.slots.clear();
  state.nextFigId.value = 1;
  state.entries = [{ uid: state.nextUid++, ok: true, raw: "", draft: createEmptyDraft() }];
  state.selectedUid = state.entries[0].uid;
  state.autosaveStatus = "已清空草稿";
  renderAll();
  showToast("已清空草稿");
});

// Image dialog bindings
els.imgDialogCancel.addEventListener("click", () => closeDialog(els.imgDialog));
els.imgTabLocal.addEventListener("click", () => setImageDialogMode("local"));
els.imgTabUrl.addEventListener("click", () => setImageDialogMode("url"));
els.imgDropzone.addEventListener("click", () => els.imgFileInput.click());
els.imgFileInput.addEventListener("change", () => {
  const f = els.imgFileInput.files?.[0];
  els.imgFileInput.value = "";
  if (!f) return;
  imgDialogCtx.file = f;
  if (!els.imgAltInput.value && f.name) {
    els.imgAltInput.value = sanitizeAltText(f.name.replace(/\.[^.]+$/, ""));
  }
  void reencodeImageDialogFile();
});
els.imgDropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.imgDropzone.classList.add("drag-over");
});
els.imgDropzone.addEventListener("dragleave", () => els.imgDropzone.classList.remove("drag-over"));
els.imgDropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.imgDropzone.classList.remove("drag-over");
  const f = e.dataTransfer?.files?.[0];
  if (!f) return;
  imgDialogCtx.file = f;
  if (!els.imgAltInput.value && f.name) {
    els.imgAltInput.value = sanitizeAltText(f.name.replace(/\.[^.]+$/, ""));
  }
  void reencodeImageDialogFile();
});
els.imgDialog.addEventListener("paste", (e) => {
  const f = extractPastedImageFile(e);
  if (!f) return;
  e.preventDefault();
  setImageDialogMode("local");
  imgDialogCtx.file = f;
  void reencodeImageDialogFile();
});
els.imgWebpToggle.addEventListener("change", () => void reencodeImageDialogFile());
els.imgMaxWidth.addEventListener("change", () => void reencodeImageDialogFile());
els.imgQuality.addEventListener("input", () => {
  els.imgQualityVal.textContent = `${els.imgQuality.value}%`;
  void reencodeImageDialogFile();
});
els.imgUrlInput.addEventListener("input", () => syncImageDialogPreview());

els.imgApplyBtn.addEventListener("click", () => {
  const ta = imgDialogCtx.targetTextarea;
  if (!ta) return;
  let finalSrc = "";
  if (imgDialogCtx.mode === "url") {
    const safe = safeImageUrl(els.imgUrlInput.value);
    if (!safe) {
      showToast("请输入安全的图片地址", true);
      return;
    }
    finalSrc = safe;
  } else if (imgDialogCtx.encoded) {
    const enc = imgDialogCtx.encoded;
    finalSrc = registerImageSlot(state.slots, state.nextFigId, {
      src: enc.dataUrl,
      alt: els.imgAltInput.value,
      mime: enc.mime,
      bytes: enc.bytes,
      width: enc.width,
      height: enc.height,
      name: enc.name,
    });
  } else if (imgDialogCtx.existingSlotId) {
    finalSrc = imgDialogCtx.existingSlotId;
  } else {
    return;
  }

  const alt = sanitizeAltText(els.imgAltInput.value);
  const standalone = getImageLayoutIsBlock();
  if (imgDialogCtx.editRef) {
    ta.value = replaceFigureRef(ta.value, imgDialogCtx.editRef, alt, finalSrc, standalone);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
  } else {
    const start = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? start;
    const snippet = buildImageSnippet(alt, finalSrc, standalone, ta.value.slice(0, start), ta.value.slice(end));
    insertAtCursor(ta, snippet);
  }
  if (imgDialogCtx.existingSlotId && state.slots.has(imgDialogCtx.existingSlotId)) {
    state.slots.get(imgDialogCtx.existingSlotId).alt = alt;
  }
  closeDialog(els.imgDialog);
  showToast(imgDialogCtx.editRef ? "已更新配图" : "已插入配图");
});

els.imgDeleteBtn.addEventListener("click", () => {
  const ta = imgDialogCtx.targetTextarea;
  const ref = imgDialogCtx.editRef;
  if (!ta || !ref) return;
  ta.value = `${ta.value.slice(0, ref.start)}${ta.value.slice(ref.end)}`.replace(/\n{3,}/g, "\n\n");
  ta.dispatchEvent(new Event("input", { bubbles: true }));
  closeDialog(els.imgDialog);
  showToast("已移除配图引用");
});

// Visual table dialog bindings
els.tblDialogCancel.addEventListener("click", () => closeDialog(els.tblDialog));
els.tblAddRowBtn.addEventListener("click", () => {
  const cols = tblDialogCtx.model.headers.length;
  tblDialogCtx.model.rows.push(Array.from({ length: cols }, () => ""));
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblAddColBtn.addEventListener("click", () => {
  tblDialogCtx.model.headers.push(`列 ${tblDialogCtx.model.headers.length + 1}`);
  tblDialogCtx.model.aligns.push("left");
  for (const row of tblDialogCtx.model.rows) row.push("");
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblTransposeBtn.addEventListener("click", () => {
  tblDialogCtx.model = transposeTable(tblDialogCtx.model);
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblPasteToggleBtn.addEventListener("click", () => {
  els.tblPasteBox.hidden = !els.tblPasteBox.hidden;
  if (!els.tblPasteBox.hidden) els.tblPasteInput.focus();
});
els.tblPasteCancelBtn.addEventListener("click", () => {
  els.tblPasteBox.hidden = true;
});
els.tblPasteInput.addEventListener("paste", (e) => {
  const html = e.clipboardData?.getData("text/html") || "";
  const plain = e.clipboardData?.getData("text/plain") || "";
  if (html && /<table[\s>]/i.test(html)) {
    const parsed = parseClipboardTable(plain, html);
    if (parsed) {
      e.preventDefault();
      tblDialogCtx.model = parsed;
      els.tblPasteBox.hidden = true;
      renderTableGrid();
      syncTableDialogPreview();
      showToast("已从富文本表格解析");
    }
  }
});
els.tblPasteApplyBtn.addEventListener("click", () => {
  const parsed = parseClipboardTable(els.tblPasteInput.value);
  if (!parsed) {
    showToast("未识别到表格数据", true);
    return;
  }
  tblDialogCtx.model = parsed;
  els.tblPasteBox.hidden = true;
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblTplParamsBtn.addEventListener("click", () => {
  tblDialogCtx.model = {
    headers: ["参数", "符号", "数值"],
    aligns: ["left", "center", "right"],
    rows: [
      ["电压源", "$U_S$", "$12\\,\\text{V}$"],
      ["电阻", "$R_1$", "$2\\,\\Omega$"],
    ],
  };
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblTplTruthBtn.addEventListener("click", () => {
  tblDialogCtx.model = {
    headers: ["$A$", "$B$", "$A \\land B$"],
    aligns: ["center", "center", "center"],
    rows: [
      ["0", "0", "0"],
      ["0", "1", "0"],
      ["1", "0", "0"],
      ["1", "1", "1"],
    ],
  };
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblTplBlankBtn.addEventListener("click", () => {
  tblDialogCtx.model = createEmptyTable(2, 2);
  renderTableGrid();
  syncTableDialogPreview();
});
els.tblCopyMdBtn.addEventListener("click", () => {
  void copyText(`${serializeMarkdownTable(tblDialogCtx.model)}\n`, "Markdown 表格");
});
els.tblApplyBtn.addEventListener("click", () => {
  const ta = tblDialogCtx.targetTextarea;
  if (!ta) return;
  const md = serializeMarkdownTable(tblDialogCtx.model);
  if (tblDialogCtx.replaceRange) {
    const { start, end } = tblDialogCtx.replaceRange;
    ta.value = `${ta.value.slice(0, start)}${md}${ta.value.slice(end)}`;
    ta.setSelectionRange?.(start, start + md.length);
    ta.dispatchEvent(new Event("input", { bubbles: true }));
    showToast("已更新表格");
  } else {
    const start = ta.selectionStart ?? ta.value.length;
    const before = ta.value.slice(0, start);
    const after = ta.value.slice(ta.selectionEnd ?? start);
    const pre = before && !before.endsWith("\n") ? "\n\n" : "";
    const post = after && !after.startsWith("\n") ? "\n\n" : "";
    insertAtCursor(ta, `${pre}${md}${post}`);
    showToast("已插入表格");
  }
  closeDialog(els.tblDialog);
});

// Matrix dialog bindings
els.matDialogCancel.addEventListener("click", () => closeDialog(els.matDialog));
for (const ctrl of [els.matRows, els.matCols, els.matEnv]) {
  ctrl.addEventListener("change", () => {
    syncMatrixCellsSize();
    renderMatrixGrid();
    syncMatrixPreview();
  });
}
els.matApplyBtn.addEventListener("click", () => {
  if (!matDialogCtx.targetTextarea) return;
  const latex = buildMatrixLatex(matDialogCtx.rows, matDialogCtx.cols, matDialogCtx.env, matDialogCtx.cells);
  insertAtCursor(matDialogCtx.targetTextarea, latex);
  closeDialog(els.matDialog);
  showToast("已插入矩阵");
});

// Global drag-and-drop JSONL import
window.addEventListener("dragenter", (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  state.globalDragDepth += 1;
  els.globalDropOverlay.classList.add("show");
});
window.addEventListener("dragover", (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
});
window.addEventListener("dragleave", (e) => {
  if (state.globalDragDepth === 0) return;
  state.globalDragDepth = e.relatedTarget === null ? 0 : Math.max(0, state.globalDragDepth - 1);
  if (state.globalDragDepth === 0) els.globalDropOverlay.classList.remove("show");
});
window.addEventListener("blur", () => {
  state.globalDragDepth = 0;
  els.globalDropOverlay.classList.remove("show");
});
window.addEventListener("drop", (e) => {
  if (!hasDraggedFiles(e)) return;
  e.preventDefault();
  state.globalDragDepth = 0;
  els.globalDropOverlay.classList.remove("show");
  const file = e.dataTransfer?.files?.[0];
  if (!file) return;
  if (!/\.(jsonl|txt)$/i.test(file.name)) {
    if (file.type.startsWith("image/")) {
      openImageDialog({ targetTextarea: els.fQuestion, initialFile: file });
      return;
    }
    showToast("请拖入 .jsonl / .jsonl.txt 或图片文件", true);
    return;
  }
  const reader = new FileReader();
  reader.onerror = () => showToast("读取文件失败", true);
  reader.onload = () => importJsonlText(String(reader.result ?? ""), "replace");
  reader.readAsText(file, "utf-8");
});

// Mode tabs (Visual ⇄ JSONL source) + accessible arrow-key tab navigation
els.tabVisual.addEventListener("click", () => switchEditorMode("visual", true));
els.tabJsonl.addEventListener("click", () => switchEditorMode("jsonl", true));
for (const tab of [els.tabVisual, els.tabJsonl]) {
  tab.addEventListener("keydown", (e) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" || e.key === "Home" || e.key === "End") {
      e.preventDefault();
      const target =
        e.key === "Home"
          ? "visual"
          : e.key === "End"
            ? "jsonl"
            : state.editorMode === "visual"
              ? "jsonl"
              : "visual";
      switchEditorMode(target, false);
      (target === "visual" ? els.tabVisual : els.tabJsonl).focus?.();
    }
  });
}

els.jsonlFoldFigs.addEventListener("change", () => {
  if (state.editorMode !== "jsonl") return;
  syncEntriesFromTextarea(els.jsonlFoldFigs.checked);
  syncTextareaFromEntries(true);
  renderItemStrip();
  renderPreviewAndValidation();
});

els.jsonlLocateBtn.addEventListener("click", () => {
  const lineIdx = state.jsonlLineUids.indexOf(state.selectedUid);
  if (lineIdx >= 0) jumpToJsonlLine(lineIdx);
});

els.jsonlTextarea.addEventListener("scroll", () => {
  els.jsonlGutter.scrollTop = els.jsonlTextarea.scrollTop;
});

function syncCursorPreviewFromJsonl() {
  const lineIdx = getCursorLineIndex(els.jsonlTextarea);
  const uid = state.jsonlLineUids[lineIdx] ?? null;
  if (uid !== null && uid !== state.selectedUid) {
    state.selectedUid = uid;
    renderItemStrip();
    renderPreviewAndValidation();
  }
  renderJsonlGutterAndErrors();
}

els.jsonlTextarea.addEventListener("click", syncCursorPreviewFromJsonl);
els.jsonlTextarea.addEventListener("keyup", syncCursorPreviewFromJsonl);
els.jsonlTextarea.addEventListener("input", () => {
  clearTimeout(state.jsonlSyncTimer);
  state.jsonlSyncTimer = window.setTimeout(() => {
    syncEntriesFromTextarea(false);
    renderItemStrip();
    renderJsonlGutterAndErrors();
    renderPreviewAndValidation();
    scheduleAutosave();
  }, 120);
});

// Boot
buildRichToolbars();
loadInitialDraft();
renderAll();
// Re-render preview once page finishes loading if KaTeX arrived late (e.g. deferred/cached).
if (!isKatexAvailable() && typeof window !== "undefined") {
  window.addEventListener("load", () => {
    renderPreviewAndValidation();
  });
}
