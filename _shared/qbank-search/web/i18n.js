/**
 * Zero-dependency BCP 47 / POSIX + strict flat JSON locale runtime for qbank-search.
 * Single source of truth: base en-US messages come from locales/en-US.json (injected at build time
 * as globalThis.__QBANK_SEARCH_BASE_EN_US__, or passed via options.baseMessages).
 */

const QSEARCH_DEFAULT_LOCALE = "en-US";
const QSEARCH_PRIMARY_DEFAULTS = { en: "en-US", zh: "zh-CN" };
const QSEARCH_BCP47_RE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?(?:-[a-z0-9]{2,8})*$/i;
const QSEARCH_PLURAL_CATEGORIES = new Set(["zero", "one", "two", "few", "many", "other"]);
const QSEARCH_CJK_RE = /[\u4e00-\u9fff]/;

export function normalizeSearchLocale(lang, fallback = QSEARCH_DEFAULT_LOCALE) {
  const cleaned = String(lang || "")
    .trim()
    .replace(/[.@].*$/, "")
    .replace(/_/g, "-");
  if (!cleaned) return fallback;
  const lower = cleaned.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(QSEARCH_PRIMARY_DEFAULTS, lower)) {
    return QSEARCH_PRIMARY_DEFAULTS[lower];
  }
  const m = QSEARCH_BCP47_RE.exec(cleaned);
  if (m) {
    const base = m[1].toLowerCase();
    const script = m[2] ? `${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : "";
    const region = m[3] ? m[3].toUpperCase() : "";
    if (!script && !region && Object.prototype.hasOwnProperty.call(QSEARCH_PRIMARY_DEFAULTS, base)) {
      return QSEARCH_PRIMARY_DEFAULTS[base];
    }
    return [base, script, region].filter(Boolean).join("-");
  }
  const primary = lower.split("-", 1)[0];
  if (Object.prototype.hasOwnProperty.call(QSEARCH_PRIMARY_DEFAULTS, primary)) {
    return QSEARCH_PRIMARY_DEFAULTS[primary];
  }
  return fallback;
}

export function getSearchFallbackChain(lang) {
  const normalized = normalizeSearchLocale(lang);
  if (normalized === QSEARCH_DEFAULT_LOCALE) return [QSEARCH_DEFAULT_LOCALE];
  const parts = normalized.split("-");
  const chain = [];
  for (let i = parts.length; i >= 1; i -= 1) {
    const candidate = parts.slice(0, i).join("-");
    if (!chain.includes(candidate)) chain.push(candidate);
  }
  const primaryDefault = Object.prototype.hasOwnProperty.call(QSEARCH_PRIMARY_DEFAULTS, parts[0])
    ? QSEARCH_PRIMARY_DEFAULTS[parts[0]]
    : "";
  if (primaryDefault && !chain.includes(primaryDefault)) {
    chain.push(primaryDefault);
  }
  if (!chain.includes(QSEARCH_DEFAULT_LOCALE)) {
    chain.push(QSEARCH_DEFAULT_LOCALE);
  }
  return chain;
}

function getPluralRulesSafe(lang) {
  try {
    return new Intl.PluralRules(normalizeSearchLocale(lang));
  } catch {
    return new Intl.PluralRules(QSEARCH_DEFAULT_LOCALE);
  }
}

function splitPluralKey(key) {
  const dot = key.lastIndexOf(".");
  if (dot > 0) {
    const category = key.slice(dot + 1);
    if (QSEARCH_PLURAL_CATEGORIES.has(category)) {
      return { stem: key.slice(0, dot), category };
    }
  }
  return null;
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

export function parseSearchLocaleJson(text, label = "locale.json", warn = (msg) => console.warn(msg)) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "");
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new SyntaxError(`[i18n:qbank-search:${label}] invalid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError(`[i18n:qbank-search:${label}] expected a flat JSON object mapping keys to strings`);
  }
  const warnings = [];
  const entries = scanTopLevelJsonEntries(raw) ?? Object.entries(parsed);
  const messages = Object.create(null);
  for (const [rawKey, value] of entries) {
    if (typeof rawKey !== "string" || !rawKey.trim()) {
      throw new TypeError(`[i18n:qbank-search:${label}] empty key is not allowed`);
    }
    const key = rawKey.trim();
    if (typeof value !== "string") {
      throw new TypeError(`[i18n:qbank-search:${label}] key "${key}" must map to a string`);
    }
    if (Object.prototype.hasOwnProperty.call(messages, key)) {
      const msg = `[i18n:qbank-search:${label}] duplicate key "${key}" (last value wins)`;
      warnings.push(msg);
      if (typeof warn === "function") warn(msg);
    }
    messages[key] = value;
  }
  return { messages, warnings };
}

export function checkSearchLocaleCoverage(baseMessages, targetMessages, label = "locale") {
  const baseKeys = Object.keys(baseMessages || {});
  const baseNonPluralKeys = [];
  const baseNonPluralSet = new Set();
  const basePluralStems = new Set();

  for (const key of baseKeys) {
    const split = splitPluralKey(key);
    if (split) {
      basePluralStems.add(split.stem);
    } else {
      baseNonPluralKeys.push(key);
      baseNonPluralSet.add(key);
    }
  }

  const targetCategories = getPluralRulesSafe(label).resolvedOptions().pluralCategories;
  const targetCatSet = new Set(targetCategories);
  const requiredKeys = [...baseNonPluralKeys];
  for (const stem of basePluralStems) {
    for (const cat of targetCategories) {
      requiredKeys.push(`${stem}.${cat}`);
    }
  }

  const target = targetMessages || {};
  const missing = [];
  const extra = [];
  const warnings = [];

  for (const key of requiredKeys) {
    if (!Object.prototype.hasOwnProperty.call(target, key) || typeof target[key] !== "string") {
      missing.push(key);
      warnings.push(`[i18n:qbank-search:${label}] missing key "${key}" (falling back to ${QSEARCH_DEFAULT_LOCALE})`);
    }
  }

  for (const key of Object.keys(target)) {
    if (baseNonPluralSet.has(key)) continue;
    const split = splitPluralKey(key);
    if (split && basePluralStems.has(split.stem) && targetCatSet.has(split.category)) continue;
    extra.push(key);
    warnings.push(`[i18n:qbank-search:${label}] unknown key "${key}"`);
  }

  return { missing, extra, warnings };
}

export function applySearchI18n(root, t) {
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

function lookupMessage(table, key, pluralCat) {
  if (pluralCat !== null) {
    const catKey = `${key}.${pluralCat}`;
    if (Object.prototype.hasOwnProperty.call(table, catKey)) return table[catKey];
    const otherKey = `${key}.other`;
    if (Object.prototype.hasOwnProperty.call(table, otherKey)) return table[otherKey];
  }
  if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
  return undefined;
}

export function createSearchI18n(options = {}) {
  const rootEl = typeof document !== "undefined" ? document.querySelector?.(".shirone-tool-qsearch") : null;
  const docLang = typeof document !== "undefined" ? document.documentElement?.lang : "";
  const cfg = globalThis.QBANK_SEARCH_LOCALE && typeof globalThis.QBANK_SEARCH_LOCALE === "object"
    ? globalThis.QBANK_SEARCH_LOCALE
    : {};
  const warn = typeof options.warn === "function" ? options.warn : (msg) => console.warn(msg);
  const lang = normalizeSearchLocale(options.lang || rootEl?.dataset?.lang || cfg.lang || docLang || QSEARCH_DEFAULT_LOCALE);
  const base = options.baseMessages || globalThis.__QBANK_SEARCH_BASE_EN_US__ || {};
  const warnings = [];
  const collectWarn = (msg) => {
    warnings.push(msg);
    warn(msg);
  };
  const pack = Object.create(null);
  let check = false;

  if (typeof cfg.localeJson === "string" && cfg.localeJson.trim()) {
    const parsed = parseSearchLocaleJson(cfg.localeJson, lang, collectWarn);
    Object.assign(pack, parsed.messages);
    check = true;
  }
  if (cfg.messages && typeof cfg.messages === "object") {
    for (const [k, v] of Object.entries(cfg.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
    if (Object.keys(cfg.messages).length > 0 && lang !== QSEARCH_DEFAULT_LOCALE) check = true;
  }
  if (typeof options.localeJson === "string" && options.localeJson.trim()) {
    const parsed = parseSearchLocaleJson(options.localeJson, lang, collectWarn);
    Object.assign(pack, parsed.messages);
    check = true;
  }
  if (options.messages && typeof options.messages === "object") {
    for (const [k, v] of Object.entries(options.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
    if (Object.keys(options.messages).length > 0 && lang !== QSEARCH_DEFAULT_LOCALE) check = true;
  }
  if (check && Object.keys(base).length > 0) {
    const cov = checkSearchLocaleCoverage(base, pack, lang);
    for (const msg of cov.warnings) collectWarn(msg);
  }

  const messages = Object.assign({}, base, pack);
  const pluralRules = getPluralRulesSafe(lang);
  const basePluralRules = getPluralRulesSafe(QSEARCH_DEFAULT_LOCALE);

  const t = (key, vars) => {
    const countVal = vars && typeof vars === "object"
      ? (typeof vars.count === "number" && Number.isFinite(vars.count)
          ? vars.count
          : (typeof vars.n === "number" && Number.isFinite(vars.n) ? vars.n : null))
      : null;
    const packCat = countVal !== null ? pluralRules.select(countVal) : null;
    const baseCat = countVal !== null ? basePluralRules.select(countVal) : null;
    let text = lookupMessage(pack, key, packCat);
    if (text === undefined) text = lookupMessage(base, key, baseCat);
    if (text === undefined) text = key;
    if (vars && typeof vars === "object") {
      text = text.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
        Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
          ? String(vars[name])
          : match,
      );
    }
    return text;
  };

  const markTextLang = (el, text) => {
    if (!el || typeof el.setAttribute !== "function" || lang.toLowerCase().startsWith("zh")) return;
    if (QSEARCH_CJK_RE.test(String(text || ""))) {
      el.setAttribute("lang", "zh-CN");
    }
  };

  return { lang, messages, warnings, t, markTextLang };
}
