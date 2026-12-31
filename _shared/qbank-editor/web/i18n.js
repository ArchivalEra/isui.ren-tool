/**
 * Zero-dependency BCP 47 / POSIX + strict flat JSON locale runtime for qbank-editor.
 * Single source of truth: base en-US messages come from locales/en-US.json (injected at build time
 * as globalThis.__QBANK_EDITOR_BASE_EN_US__, or passed via options.baseMessages).
 */

const QEDITOR_DEFAULT_LOCALE = "en-US";
const QEDITOR_PRIMARY_DEFAULTS = { en: "en-US", zh: "zh-CN" };
const QEDITOR_BCP47_RE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?(?:-[a-z0-9]{2,8})*$/i;
const QEDITOR_PLURAL_SUFFIX_RE = /^(.+)\.(zero|one|two|few|many|other)$/;

export function normalizeEditorLocale(lang, fallback = QEDITOR_DEFAULT_LOCALE) {
  const cleaned = String(lang || "")
    .trim()
    .replace(/[.@].*$/, "")
    .replace(/_/g, "-");
  if (!cleaned) return fallback;
  const lower = cleaned.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(QEDITOR_PRIMARY_DEFAULTS, lower)) {
    return QEDITOR_PRIMARY_DEFAULTS[lower];
  }
  const m = QEDITOR_BCP47_RE.exec(cleaned);
  if (m) {
    const base = m[1].toLowerCase();
    const script = m[2] ? `${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : "";
    const region = m[3] ? m[3].toUpperCase() : "";
    if (!script && !region && Object.prototype.hasOwnProperty.call(QEDITOR_PRIMARY_DEFAULTS, base)) {
      return QEDITOR_PRIMARY_DEFAULTS[base];
    }
    return [base, script, region].filter(Boolean).join("-");
  }
  const primary = lower.split("-", 1)[0];
  if (Object.prototype.hasOwnProperty.call(QEDITOR_PRIMARY_DEFAULTS, primary)) {
    return QEDITOR_PRIMARY_DEFAULTS[primary];
  }
  return fallback;
}

export function getEditorFallbackChain(lang) {
  const normalized = normalizeEditorLocale(lang);
  if (normalized === QEDITOR_DEFAULT_LOCALE) return [QEDITOR_DEFAULT_LOCALE];
  const parts = normalized.split("-");
  const chain = [];
  for (let i = parts.length; i >= 1; i -= 1) {
    const tag = parts.slice(0, i).join("-");
    if (!chain.includes(tag)) chain.push(tag);
  }
  const primary = parts[0];
  if (Object.prototype.hasOwnProperty.call(QEDITOR_PRIMARY_DEFAULTS, primary)) {
    const primaryDefault = QEDITOR_PRIMARY_DEFAULTS[primary];
    if (!chain.includes(primaryDefault)) chain.push(primaryDefault);
  }
  if (!chain.includes(QEDITOR_DEFAULT_LOCALE)) {
    chain.push(QEDITOR_DEFAULT_LOCALE);
  }
  return chain;
}

function findJsonValueEnd(src, start) {
  const ch = src[start];
  if (ch === '"') {
    let j = start + 1;
    while (j < src.length) {
      if (src[j] === "\\") j += 2;
      else if (src[j] === '"') return j + 1;
      else j += 1;
    }
    return src.length;
  }
  if (ch === "{" || ch === "[") {
    let depth = 1;
    let j = start + 1;
    while (j < src.length && depth > 0) {
      const c = src[j];
      if (c === '"') {
        j = findJsonValueEnd(src, j);
        continue;
      }
      if (c === "{" || c === "[") depth += 1;
      else if (c === "}" || c === "]") depth -= 1;
      j += 1;
    }
    return j;
  }
  let j = start;
  while (j < src.length && src[j] !== "," && src[j] !== "}" && !/\s/.test(src[j])) j += 1;
  return j;
}

function scanTopLevelJsonEntries(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const len = src.length;
  const skipWs = (idx) => {
    while (idx < len && /\s/.test(src[idx])) idx += 1;
    return idx;
  };
  let i = skipWs(0);
  if (i >= len || src[i] !== "{") return null;
  i = skipWs(i + 1);
  const entries = [];
  while (i < len && src[i] !== "}") {
    if (src[i] !== '"') break;
    const keyEnd = findJsonValueEnd(src, i);
    if (keyEnd <= i || src[keyEnd - 1] !== '"') break;
    let rawKey;
    try {
      rawKey = JSON.parse(src.slice(i, keyEnd));
    } catch {
      break;
    }
    i = skipWs(keyEnd);
    if (src[i] !== ":") break;
    i = skipWs(i + 1);
    const valEnd = findJsonValueEnd(src, i);
    let value;
    try {
      value = JSON.parse(src.slice(i, valEnd));
    } catch {
      break;
    }
    entries.push([rawKey, value]);
    i = skipWs(valEnd);
    if (src[i] === ",") {
      i = skipWs(i + 1);
      continue;
    }
    break;
  }
  return entries;
}

export function findDuplicateJsonKeys(text) {
  const entries = scanTopLevelJsonEntries(text);
  if (!entries) return [];
  const seen = new Set();
  const duplicates = [];
  for (const [rawKey] of entries) {
    const key = rawKey.trim();
    if (!key) continue;
    if (seen.has(key)) duplicates.push(key);
    else seen.add(key);
  }
  return duplicates;
}

export function parseEditorLocaleJson(text, label = "locale.json", warn = (msg) => console.warn(msg)) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "");
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch (err) {
    throw new SyntaxError(
      `[i18n:qbank-editor:${label}] invalid JSON (${err instanceof Error ? err.message : String(err)})`,
    );
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new TypeError(`[i18n:qbank-editor:${label}] expected a flat JSON object mapping keys to strings`);
  }
  const warnings = [];
  const entries = scanTopLevelJsonEntries(raw) ?? Object.entries(obj);
  const messages = Object.create(null);
  for (const [rawKey, value] of entries) {
    const key = rawKey.trim();
    if (!key) {
      throw new TypeError(`[i18n:qbank-editor:${label}] empty key is not allowed`);
    }
    if (typeof value !== "string") {
      throw new TypeError(`[i18n:qbank-editor:${label}] expected string value for key "${key}"`);
    }
    if (Object.prototype.hasOwnProperty.call(messages, key)) {
      const msg = `[i18n:qbank-editor:${label}] duplicate key "${key}" (last value wins)`;
      warnings.push(msg);
      if (typeof warn === "function") warn(msg);
    }
    messages[key] = value;
  }
  return { messages, warnings };
}

function getPluralCategoriesForLocale(label) {
  try {
    const norm = normalizeEditorLocale(label);
    return new Intl.PluralRules(norm).resolvedOptions().pluralCategories;
  } catch {
    return ["one", "other"];
  }
}

export function checkEditorLocaleCoverage(baseMessages, targetMessages, label = "locale") {
  const base = baseMessages || {};
  const target = targetMessages || {};
  const baseKeys = Object.keys(base);
  const baseSet = new Set(baseKeys);
  const basePluralStems = new Set();
  const basePlainKeys = [];

  for (const key of baseKeys) {
    const pm = QEDITOR_PLURAL_SUFFIX_RE.exec(key);
    if (pm) {
      basePluralStems.add(pm[1]);
    } else {
      basePlainKeys.push(key);
    }
  }

  const requiredCats = getPluralCategoriesForLocale(label);
  const targetCats = new Set(requiredCats);
  const missing = [];
  const extra = [];
  const warnings = [];

  for (const key of basePlainKeys) {
    if (!Object.prototype.hasOwnProperty.call(target, key) || typeof target[key] !== "string") {
      missing.push(key);
      warnings.push(`[i18n:qbank-editor:${label}] missing key "${key}" (falling back to ${QEDITOR_DEFAULT_LOCALE})`);
    }
  }

  for (const stem of basePluralStems) {
    for (const cat of requiredCats) {
      const fullKey = `${stem}.${cat}`;
      if (!Object.prototype.hasOwnProperty.call(target, fullKey) || typeof target[fullKey] !== "string") {
        missing.push(fullKey);
        warnings.push(`[i18n:qbank-editor:${label}] missing plural key "${fullKey}" (falling back to ${QEDITOR_DEFAULT_LOCALE})`);
      }
    }
  }

  for (const key of Object.keys(target)) {
    if (baseSet.has(key)) continue;
    const pm = QEDITOR_PLURAL_SUFFIX_RE.exec(key);
    if (pm && targetCats.has(pm[2]) && basePluralStems.has(pm[1])) continue;
    extra.push(key);
    warnings.push(`[i18n:qbank-editor:${label}] unknown key "${key}"`);
  }

  return { missing, extra, warnings };
}

export function applyEditorI18n(root, t) {
  if (!root || typeof root.querySelectorAll !== "function" || typeof t !== "function") return;
  for (const el of root.querySelectorAll("[data-i18n]")) {
    const key = el.getAttribute("data-i18n");
    if (key) el.textContent = t(key);
  }
  for (const el of root.querySelectorAll("[data-i18n-html]")) {
    const key = el.getAttribute("data-i18n-html");
    if (key) el.innerHTML = t(key);
  }
  for (const [attr, target] of [
    ["data-i18n-placeholder", "placeholder"],
    ["data-i18n-aria-label", "aria-label"],
    ["data-i18n-title", "title"],
  ]) {
    for (const el of root.querySelectorAll(`[${attr}]`)) {
      const key = el.getAttribute(attr);
      if (key) el.setAttribute(target, t(key));
    }
  }
}

export function createEditorI18n(options = {}) {
  const rootEl = typeof document !== "undefined" ? document.querySelector?.(".shirone-tool-qeditor") : null;
  const docLang = typeof document !== "undefined" ? document.documentElement?.lang : "";
  const cfg = globalThis.QBANK_EDITOR_LOCALE && typeof globalThis.QBANK_EDITOR_LOCALE === "object"
    ? globalThis.QBANK_EDITOR_LOCALE
    : {};
  const warn = typeof options.warn === "function" ? options.warn : (msg) => console.warn(msg);
  const lang = normalizeEditorLocale(options.lang || rootEl?.dataset?.lang || cfg.lang || docLang || QEDITOR_DEFAULT_LOCALE);
  const fallbackChain = getEditorFallbackChain(lang);
  const base = options.baseMessages || globalThis.__QBANK_EDITOR_BASE_EN_US__ || {};
  const warnings = [];
  const collectWarn = (msg) => {
    warnings.push(msg);
    warn(msg);
  };
  const pack = Object.create(null);
  let check = false;
  if (typeof cfg.localeJson === "string" && cfg.localeJson.trim()) {
    const parsed = parseEditorLocaleJson(cfg.localeJson, lang, collectWarn);
    Object.assign(pack, parsed.messages);
    check = true;
  }
  if (cfg.messages && typeof cfg.messages === "object") {
    for (const [k, v] of Object.entries(cfg.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
    if (Object.keys(cfg.messages).length > 0 && lang !== QEDITOR_DEFAULT_LOCALE) check = true;
  }
  if (typeof options.localeJson === "string" && options.localeJson.trim()) {
    const parsed = parseEditorLocaleJson(options.localeJson, lang, collectWarn);
    Object.assign(pack, parsed.messages);
    check = true;
  }
  if (options.messages && typeof options.messages === "object") {
    for (const [k, v] of Object.entries(options.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
    if (Object.keys(options.messages).length > 0 && lang !== QEDITOR_DEFAULT_LOCALE) check = true;
  }
  if (check && Object.keys(base).length > 0) {
    const cov = checkEditorLocaleCoverage(base, pack, lang);
    for (const msg of cov.warnings) collectWarn(msg);
  }
  const messages = Object.assign({}, base, pack);
  let pluralRules;
  try {
    pluralRules = new Intl.PluralRules(lang);
  } catch {
    pluralRules = new Intl.PluralRules(QEDITOR_DEFAULT_LOCALE);
  }
  const basePluralRules = new Intl.PluralRules(QEDITOR_DEFAULT_LOCALE);

  const resolveTemplate = (key, vars) => {
    if (vars && typeof vars === "object") {
      const countVal =
        typeof vars.count === "number" && Number.isFinite(vars.count)
          ? vars.count
          : typeof vars.n === "number" && Number.isFinite(vars.n)
            ? vars.n
            : undefined;
      if (countVal !== undefined) {
        const cat = pluralRules.select(countVal);
        const catKey = `${key}.${cat}`;
        const otherKey = `${key}.other`;
        if (Object.prototype.hasOwnProperty.call(pack, catKey)) return pack[catKey];
        if (Object.prototype.hasOwnProperty.call(pack, otherKey)) return pack[otherKey];
        const baseCat = basePluralRules.select(countVal);
        const baseCatKey = `${key}.${baseCat}`;
        if (Object.prototype.hasOwnProperty.call(base, baseCatKey)) return base[baseCatKey];
        if (Object.prototype.hasOwnProperty.call(base, otherKey)) return base[otherKey];
      }
    }
    if (Object.prototype.hasOwnProperty.call(messages, key)) return messages[key];
    return key;
  };

  const t = (key, vars) => {
    const template = resolveTemplate(key, vars);
    if (!vars || typeof vars !== "object") return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
      Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
        ? String(vars[name])
        : match,
    );
  };
  return { lang, fallbackChain, messages, warnings, t };
}
