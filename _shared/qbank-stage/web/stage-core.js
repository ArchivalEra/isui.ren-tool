/**
 * Pure site-root anchored JSONL staging store & validator for qbank-stage.
 * Reuses qbank-search's validateJsonlRecord — never maintains a second schema validator.
 */

import { validateJsonlRecord } from "qbank-search";
import { createStageI18n } from "./i18n.js";

export const STAGING_KEY_PREFIX = "qbank-staging:v1:";

/**
 * Normalize a site-root path anchor so trailing slashes never fork storage keys.
 * Examples:
 *   "" | "/" | "///"         -> "/"
 *   "/S26-1_202703/"         -> "/S26-1_202703"
 *   "repo/S26-1_202703///"   -> "/repo/S26-1_202703"
 */
export function normalizeSiteRoot(siteRoot) {
  const raw = String(siteRoot ?? "").trim().replace(/\\/g, "/");
  if (!raw || raw === "/") return "/";
  const withLeading = raw.startsWith("/") ? raw : `/${raw}`;
  const stripped = withLeading.replace(/\/+$/g, "");
  return stripped || "/";
}

/**
 * Compute the exact localStorage key scoped to one site root.
 */
export function stagingStorageKey(siteRoot) {
  return `${STAGING_KEY_PREFIX}${normalizeSiteRoot(siteRoot)}`;
}

/**
 * Unwrap ```qbank fenced blocks while preserving 1-based line numbers
 * from the user's pasted input so validation errors point at the real line.
 * When no ```qbank fence is present, returns normalized plain text unchanged.
 */
export function stripQbankFence(rawText) {
  const normalized = String(rawText ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  let hasFence = false;
  let inFence = false;
  const out = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!inFence && /^```qbank(?:\s|$)/i.test(trimmed)) {
      hasFence = true;
      inFence = true;
      out.push("");
      continue;
    }
    if (inFence && /^```$/.test(trimmed)) {
      inFence = false;
      out.push("");
      continue;
    }
    out.push(inFence ? line : "");
  }

  return hasFence ? out.join("\n") : normalized;
}

/**
 * Strictly parse & validate single/multi-line JSONL (downward-compatible with ```qbank fences).
 * Reports every failing line with its 1-based line number and never drops invalid lines silently.
 *
 * @param {string} rawText
 * @returns {{ ok: boolean, records: object[], errors: Array<{ lineno: number, message: string, raw: string }> }}
 */
export function parseAndValidateJsonl(rawText, i18n) {
  const t = (i18n && typeof i18n.t === "function" ? i18n : createStageI18n()).t;
  const unwrapped = stripQbankFence(rawText);
  const lines = unwrapped.split("\n");
  const records = [];
  const errors = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    const lineno = i + 1;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      errors.push({
        lineno,
        message: t("core.jsonSyntaxError", { lineno, error: err instanceof Error ? err.message : String(err) }),
        raw: trimmed,
      });
      continue;
    }
    try {
      records.push(validateJsonlRecord(parsed, lineno));
    } catch (err) {
      errors.push({
        lineno,
        message: err instanceof Error ? err.message : String(err),
        raw: trimmed,
      });
    }
  }

  if (records.length === 0 && errors.length === 0) {
    errors.push({
      lineno: 1,
      message: t("core.emptyInput"),
      raw: "",
    });
  }

  return {
    ok: errors.length === 0 && records.length > 0,
    records: errors.length === 0 ? records : [],
    errors,
  };
}

function cloneEntry(entry) {
  return {
    record: JSON.parse(JSON.stringify(entry.record)),
    from: entry.from,
    savedAt: entry.savedAt,
  };
}

/**
 * Pure storage-backed staging store isolated by siteRoot.
 *
 * @param {{ siteRoot?: string, storage?: Storage | null, onChange?: (entries: any[], meta: object) => void }} [options]
 */
export function createStagingStore(options = {}) {
  const i18n = options.i18n && typeof options.i18n.t === "function" ? options.i18n : createStageI18n(options);
  const t = i18n.t;
  const siteRoot = normalizeSiteRoot(options.siteRoot);
  const key = stagingStorageKey(siteRoot);
  const storage = options.storage !== undefined ? options.storage : globalThis.localStorage ?? null;
  const listeners = new Set();
  if (typeof options.onChange === "function") listeners.add(options.onChange);

  function loadRaw() {
    if (!storage || typeof storage.getItem !== "function") return [];
    try {
      const raw = storage.getItem(key);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(
        (item) => item && typeof item === "object" && item.record && typeof item.record.id === "string" && item.record.id.length > 0,
      );
    } catch {
      return [];
    }
  }

  function saveRaw(entries) {
    if (!storage || typeof storage.setItem !== "function") {
      return { ok: false, error: t("core.noStorage") };
    }
    try {
      storage.setItem(key, JSON.stringify(entries));
      return { ok: true, error: "" };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  function notify(entries, meta) {
    const snapshot = entries.map(cloneEntry);
    for (const cb of listeners) {
      try {
        cb(snapshot, meta);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  function list() {
    return loadRaw().map(cloneEntry);
  }

  function stage(newRecords, sourceLabel = "") {
    if (!Array.isArray(newRecords) || newRecords.length === 0) {
      const cur = loadRaw();
      return { added: 0, updated: 0, total: cur.length };
    }
    // Validate every record BEFORE touching stored data so bad inputs never pollute the store.
    const validated = newRecords.map((rec, idx) => validateJsonlRecord(rec, idx + 1));

    const entries = loadRaw();
    const indexById = new Map(entries.map((e, idx) => [e.record.id, idx]));
    const now = new Date().toISOString();
    const from = String(sourceLabel || "").trim();
    let added = 0;
    let updated = 0;

    for (const rec of validated) {
      const nextEntry = {
        record: rec,
        from: from || t("core.manualPaste"),
        savedAt: now,
      };
      const existingIdx = indexById.get(rec.id);
      if (existingIdx !== undefined) {
        entries[existingIdx] = nextEntry;
        updated += 1;
      } else {
        indexById.set(rec.id, entries.length);
        entries.push(nextEntry);
        added += 1;
      }
    }

    const saved = saveRaw(entries);
    if (!saved.ok) {
      throw new Error(t("core.stageFailed", { error: saved.error }));
    }
    const result = { added, updated, total: entries.length };
    notify(entries, { reason: "stage", ...result });
    return result;
  }

  function remove(id) {
    const target = String(id ?? "");
    const entries = loadRaw();
    const next = entries.filter((e) => e.record.id !== target);
    const removed = next.length !== entries.length;
    if (!removed) return { removed: false, total: entries.length };
    const saved = saveRaw(next);
    if (!saved.ok) {
      throw new Error(t("core.removeFailed", { error: saved.error }));
    }
    notify(next, { reason: "remove", id: target, total: next.length });
    return { removed: true, total: next.length };
  }

  function clear() {
    const saved = saveRaw([]);
    if (!saved.ok) {
      throw new Error(t("core.clearFailed", { error: saved.error }));
    }
    notify([], { reason: "clear", total: 0 });
    return { total: 0 };
  }

  function toJsonl() {
    return loadRaw()
      .map((e) => JSON.stringify(e.record))
      .join("\n");
  }

  function subscribe(cb) {
    if (typeof cb !== "function") return () => {};
    listeners.add(cb);
    return () => listeners.delete(cb);
  }

  function handleStorageEvent(event) {
    if (!event) return false;
    if (event.key !== key && event.key !== null) return false;
    const entries = loadRaw();
    notify(entries, { reason: "storage", total: entries.length });
    return true;
  }

  return {
    siteRoot,
    key,
    list,
    stage,
    remove,
    clear,
    toJsonl,
    parseAndValidate: (raw) => parseAndValidateJsonl(raw, i18n),
    subscribe,
    handleStorageEvent,
  };
}
