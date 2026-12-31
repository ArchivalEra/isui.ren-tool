/**
 * Pure, zero-dependency practice logic helpers for qbank-practice.
 * Directly importable in Node tests and concatenated into browser bundles.
 */

export const VALID_MODES = ["practice", "hidden", "collapsed", "expanded"];
export const SUBJECTIVE_TYPES = new Set(["fill", "short", "calc"]);
export const PUBLIC_KEYS = [
  "id",
  "type",
  "question",
  "choices",
  "answer",
  "category",
  "tags",
  "hints",
  "explanation",
  "review",
  "source",
  "duplicates",
  "examOnly",
  "altAnswers",
];

/**
 * FNV-1a 32-bit hex hash for compact per-bank progress storage keys.
 */
export function fnv1aHash(str) {
  let h = 2166136261;
  const s = String(str ?? "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

/**
 * Normalize a site-root path anchor (no trailing slash except root "/").
 */
export function normalizeSiteRoot(siteRoot) {
  const raw = String(siteRoot ?? "").trim().replace(/\\/g, "/");
  if (!raw || raw === "/") return "/";
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`;
  return withLeading.replace(/\/+$/g, "") || "/";
}

/**
 * Detect whether the current document is a standalone tool shell where
 * the course practice runtime must not auto-mount.
 */
export function isToolShell(doc) {
  if (!doc) return false;
  const html = doc.documentElement;
  const body = doc.body;
  for (const el of [html, body]) {
    if (!el || typeof el.getAttribute !== "function") continue;
    if (el.getAttribute("data-slash-owner") === "tool") return true;
    if (el.getAttribute("data-shell-mode") === "tool") return true;
  }
  return false;
}

/**
 * Read explicit `data-qbank-practice="on"|"off"` directive if present.
 * Prefers `qbank`'s own attribute over `shirone-reader`'s `data-slash-owner`.
 */
export function getPracticeDirective(doc) {
  if (!doc) return "";
  for (const el of [doc.body, doc.documentElement]) {
    if (!el || typeof el.getAttribute !== "function") continue;
    const raw = String(el.getAttribute("data-qbank-practice") || "").trim().toLowerCase();
    if (raw === "on" || raw === "off") return raw;
  }
  return "";
}

/**
 * Decide whether the practice runtime should mount on `doc`.
 * - Explicit `data-qbank-practice="off"` always skips.
 * - Explicit `data-qbank-practice="on"` always mounts.
 * - Pages hosting `.shirone-tool-qsearch` always mount (even under `data-slash-owner="tool"`).
 * - Other tool shells (`qbank-editor` / `qbank-stage` / generic tools) skip by default.
 */
export function shouldAutoMountPractice(doc) {
  if (!doc) return false;
  const directive = getPracticeDirective(doc);
  if (directive === "off") return false;
  if (directive === "on") return true;
  if (typeof doc.querySelector === "function" && doc.querySelector(".shirone-tool-qsearch")) {
    return true;
  }
  return !isToolShell(doc);
}

/**
 * Normalize a practice mode for the current page scope and legacy fallback state.
 */
export function normalizeMode(candidate, scope, isLegacyOnly) {
  const defaultForScope = scope === "qsearch" || isLegacyOnly ? "collapsed" : "practice";
  const mode = VALID_MODES.includes(candidate) ? candidate : defaultForScope;
  if (isLegacyOnly && mode === "practice") return "collapsed";
  return mode;
}

/**
 * Detect subscription catalog link entries (excluded from practice counts).
 */
export function isCatalogLink(rec) {
  const s = typeof rec?.answer === "string" ? rec.answer.trim() : "";
  return /^https?:\/\//i.test(s) && /\.(?:jsonl|jsonl\.txt|txt)(?:[?#]|$)/i.test(s);
}

/**
 * Return a clean canonical qbank JSONL object without internal index fields.
 */
export function stripIndexFields(rec) {
  const out = {};
  if (!rec || typeof rec !== "object") return out;
  for (const k of PUBLIC_KEYS) {
    if (Object.prototype.hasOwnProperty.call(rec, k) && rec[k] !== undefined) {
      out[k] = rec[k];
    }
  }
  return out;
}

/**
 * Strict order-independent integer index-set comparison.
 */
export function sameIndexSet(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b)) return false;
  const sa = [...a].sort((x, y) => x - y);
  const sb = [...b].sort((x, y) => x - y);
  return sa.length === sb.length && sa.every((v, i) => v === sb[i]);
}

/**
 * Check an objective answer pick against `record.answer` and optional `record.altAnswers`.
 */
export function isObjectiveCorrect(rec, picked) {
  if (!rec) return false;
  if (sameIndexSet(picked, rec.answer)) return true;
  if (Array.isArray(rec.altAnswers)) {
    return rec.altAnswers.some((alt) => sameIndexSet(picked, alt));
  }
  return false;
}

export function isSubjectiveRecord(rec) {
  return Boolean(rec && SUBJECTIVE_TYPES.has(rec.type));
}

export function computeStats(orderedIds, progress) {
  let done = 0;
  let correct = 0;
  let wrong = 0;
  for (const id of orderedIds) {
    const r = progress?.[id]?.result;
    if (r === "correct") {
      done += 1;
      correct += 1;
    } else if (r === "wrong") {
      done += 1;
      wrong += 1;
    }
  }
  const total = orderedIds.length;
  return { total, done, correct, wrong, left: Math.max(0, total - done) };
}

export function buildJsonl(ids, recordsMap) {
  const lines = [];
  for (const id of ids) {
    const rec = recordsMap.get(id);
    if (rec) lines.push(JSON.stringify(stripIndexFields(rec)));
  }
  return lines.join("\n");
}

export function buildProgressKey({ siteRoot, scope, pathKey, bankName, orderedIds }) {
  const root = normalizeSiteRoot(siteRoot);
  if (scope === "qsearch") {
    const sig = `${bankName || ""}:${orderedIds.length}:${orderedIds[0] || ""}`;
    return `qbank-progress:v1:${root}:qsearch:${fnv1aHash(sig)}`;
  }
  const normPath = String(pathKey || "/").replace(/\/+$/g, "") || "/";
  return `qbank-progress:v1:${root}:page:${fnv1aHash(normPath)}`;
}

export function buildModeKey({ siteRoot, scope }) {
  const root = normalizeSiteRoot(siteRoot);
  return scope === "qsearch"
    ? `qbank-practice:mode:v1:${root}:qsearch`
    : `qbank-practice:mode:v1:${root}:article`;
}

export function createProgressStore(key, storage) {
  const store = storage !== undefined ? storage : globalThis.localStorage ?? null;
  function load() {
    if (!store || typeof store.getItem !== "function") return {};
    try {
      const raw = JSON.parse(store.getItem(key) || "{}");
      return raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  }
  function save(prog) {
    if (!store || typeof store.setItem !== "function") return false;
    try {
      store.setItem(key, JSON.stringify(prog));
      return true;
    } catch {
      return false;
    }
  }
  return { key, load, save };
}
