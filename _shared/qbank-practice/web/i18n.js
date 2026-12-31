/**
 * Zero-dependency BCP 47 / POSIX + strict flat JSON locale runtime for qbank-practice.
 * Single source of truth: base en-US messages come from locales/en-US.json (injected at build time
 * as globalThis.__QBANK_PRACTICE_BASE_EN_US__, or passed via options.baseMessages).
 */

const QPRACTICE_DEFAULT_LOCALE = "en-US";
const QPRACTICE_PRIMARY_DEFAULTS = { en: "en-US", zh: "zh-CN" };
const QPRACTICE_BCP47_RE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?(?:-[a-z0-9]{2,8})*$/i;
const QPRACTICE_PLURAL_SUFFIXES = new Set(["zero", "one", "two", "few", "many", "other"]);

function splitPracticePluralKey(key) {
  const dot = key.lastIndexOf(".");
  if (dot <= 0) return null;
  const form = key.slice(dot + 1);
  if (!QPRACTICE_PLURAL_SUFFIXES.has(form)) return null;
  return { base: key.slice(0, dot), form };
}

function getPracticePluralCategories(lang) {
  const normalized = normalizePracticeLocale(lang);
  try {
    return new Set(new Intl.PluralRules(normalized).resolvedOptions().pluralCategories);
  } catch {
    return new Set(["other"]);
  }
}

export function normalizePracticeLocale(lang, fallback = QPRACTICE_DEFAULT_LOCALE) {
  const cleaned = String(lang || "")
    .trim()
    .replace(/[.@].*$/, "")
    .replace(/_/g, "-");
  if (!cleaned) return fallback;
  const lower = cleaned.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(QPRACTICE_PRIMARY_DEFAULTS, lower)) {
    return QPRACTICE_PRIMARY_DEFAULTS[lower];
  }
  const m = QPRACTICE_BCP47_RE.exec(cleaned);
  if (m) {
    const base = m[1].toLowerCase();
    const script = m[2] ? `${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : "";
    const region = m[3] ? m[3].toUpperCase() : "";
    if (!script && !region && Object.prototype.hasOwnProperty.call(QPRACTICE_PRIMARY_DEFAULTS, base)) {
      return QPRACTICE_PRIMARY_DEFAULTS[base];
    }
    return [base, script, region].filter(Boolean).join("-");
  }
  const primary = lower.split("-", 1)[0];
  if (Object.prototype.hasOwnProperty.call(QPRACTICE_PRIMARY_DEFAULTS, primary)) {
    return QPRACTICE_PRIMARY_DEFAULTS[primary];
  }
  return fallback;
}

export function getPracticeFallbackChain(lang) {
  const normalized = normalizePracticeLocale(lang);
  if (normalized === QPRACTICE_DEFAULT_LOCALE) return [QPRACTICE_DEFAULT_LOCALE];
  const parts = normalized.split("-");
  const chain = [];
  for (let i = parts.length; i >= 1; i -= 1) {
    const candidate = parts.slice(0, i).join("-");
    if (!chain.includes(candidate)) chain.push(candidate);
  }
  const primary = parts[0];
  if (Object.prototype.hasOwnProperty.call(QPRACTICE_PRIMARY_DEFAULTS, primary)) {
    const primaryDefault = QPRACTICE_PRIMARY_DEFAULTS[primary];
    if (!chain.includes(primaryDefault)) chain.push(primaryDefault);
  }
  if (!chain.includes(QPRACTICE_DEFAULT_LOCALE)) chain.push(QPRACTICE_DEFAULT_LOCALE);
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

export function parsePracticeLocaleJson(text, label = "locale.json", warn = (msg) => console.warn(msg)) {
  const clean = String(text ?? "").replace(/^\uFEFF/, "");
  let obj;
  try {
    obj = JSON.parse(clean);
  } catch (err) {
    throw new SyntaxError(`[i18n:qbank-practice:${label}] invalid JSON (${err instanceof Error ? err.message : String(err)})`);
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new TypeError(`[i18n:qbank-practice:${label}] expected a flat JSON object { "key": "text" }`);
  }

  const warnings = [];
  const entries = scanTopLevelJsonEntries(clean) ?? Object.entries(obj);
  const messages = Object.create(null);
  for (const [rawKey, value] of entries) {
    const key = rawKey.trim();
    if (!key) {
      throw new TypeError(`[i18n:qbank-practice:${label}] empty key is not allowed`);
    }
    if (typeof value !== "string") {
      throw new TypeError(`[i18n:qbank-practice:${label}] value for key "${key}" must be a string`);
    }
    if (Object.prototype.hasOwnProperty.call(messages, key)) {
      const msg = `[i18n:qbank-practice:${label}] duplicate key "${key}" (last value wins)`;
      warnings.push(msg);
      if (typeof warn === "function") warn(msg);
    }
    messages[key] = value;
  }
  return { messages, warnings };
}

export function checkPracticeLocaleCoverage(baseMessages, targetMessages, label = "locale") {
  const base = baseMessages || {};
  const target = targetMessages || {};
  const baseKeys = Object.keys(base);
  const targetCats = getPracticePluralCategories(label);
  const basePlainKeys = [];
  const basePluralBases = new Set();

  for (const key of baseKeys) {
    const sp = splitPracticePluralKey(key);
    if (sp) basePluralBases.add(sp.base);
    else basePlainKeys.push(key);
  }

  const missing = [];
  const extra = [];
  const warnings = [];

  for (const key of basePlainKeys) {
    if (!Object.prototype.hasOwnProperty.call(target, key) || typeof target[key] !== "string") {
      missing.push(key);
      warnings.push(`[i18n:qbank-practice:${label}] missing key "${key}" (falling back to ${QPRACTICE_DEFAULT_LOCALE})`);
    }
  }
  for (const pluralBase of basePluralBases) {
    for (const cat of targetCats) {
      const pk = `${pluralBase}.${cat}`;
      if (!Object.prototype.hasOwnProperty.call(target, pk) || typeof target[pk] !== "string") {
        missing.push(pk);
        warnings.push(`[i18n:qbank-practice:${label}] missing key "${pk}" (falling back to ${QPRACTICE_DEFAULT_LOCALE})`);
      }
    }
  }

  for (const key of Object.keys(target)) {
    if (Object.prototype.hasOwnProperty.call(base, key)) continue;
    const sp = splitPracticePluralKey(key);
    if (sp && basePluralBases.has(sp.base) && targetCats.has(sp.form)) continue;
    extra.push(key);
    warnings.push(`[i18n:qbank-practice:${label}] unknown key "${key}"`);
  }

  return { missing, extra, warnings };
}

export function applyPracticeI18n(root, t) {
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

export function createPracticeI18n(options = {}) {
  const docLang = typeof document !== "undefined" ? document.documentElement?.lang : "";
  const cfg = globalThis.QBANK_PRACTICE_LOCALE && typeof globalThis.QBANK_PRACTICE_LOCALE === "object"
    ? globalThis.QBANK_PRACTICE_LOCALE
    : {};
  const warn = typeof options.warn === "function" ? options.warn : (msg) => console.warn(msg);
  const lang = normalizePracticeLocale(options.lang || cfg.lang || docLang || QPRACTICE_DEFAULT_LOCALE);
  const fallbackChain = getPracticeFallbackChain(lang);
  const base = options.baseMessages || globalThis.__QBANK_PRACTICE_BASE_EN_US__ || {};
  const warnings = [];
  const collectWarn = (msg) => {
    warnings.push(msg);
    warn(msg);
  };
  const pack = Object.create(null);
  let check = false;

  if (typeof cfg.localeJson === "string" && cfg.localeJson.trim()) {
    const parsed = parsePracticeLocaleJson(cfg.localeJson, lang, collectWarn);
    Object.assign(pack, parsed.messages);
    check = true;
  }
  if (cfg.messages && typeof cfg.messages === "object") {
    for (const [k, v] of Object.entries(cfg.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
    if (Object.keys(cfg.messages).length > 0 && lang !== QPRACTICE_DEFAULT_LOCALE) check = true;
  }
  if (typeof options.localeJson === "string" && options.localeJson.trim()) {
    const parsed = parsePracticeLocaleJson(options.localeJson, lang, collectWarn);
    Object.assign(pack, parsed.messages);
    check = true;
  }
  if (options.messages && typeof options.messages === "object") {
    for (const [k, v] of Object.entries(options.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
    if (Object.keys(options.messages).length > 0 && lang !== QPRACTICE_DEFAULT_LOCALE) check = true;
  }
  if (check && Object.keys(base).length > 0) {
    const cov = checkPracticeLocaleCoverage(base, pack, lang);
    for (const msg of cov.warnings) collectWarn(msg);
  }

  let pluralRules = null;
  try {
    pluralRules = new Intl.PluralRules(lang);
  } catch {
    pluralRules = null;
  }
  let enPluralRules = null;
  try {
    enPluralRules = lang === QPRACTICE_DEFAULT_LOCALE ? pluralRules : new Intl.PluralRules(QPRACTICE_DEFAULT_LOCALE);
  } catch {
    enPluralRules = null;
  }

  const messages = Object.assign({}, base, pack);
  const hasOwn = (obj, k) => Object.prototype.hasOwnProperty.call(obj, k);

  const selectPluralCategory = (rules, n) => {
    if (rules) {
      try {
        return rules.select(n);
      } catch {
        return n === 1 ? "one" : "other";
      }
    }
    return n === 1 ? "one" : "other";
  };

  const resolvePlural = (dict, key, rules, n) => {
    const cat = selectPluralCategory(rules, n);
    const pluralKey = `${key}.${cat}`;
    if (hasOwn(dict, pluralKey)) return dict[pluralKey];
    const otherKey = `${key}.other`;
    if (hasOwn(dict, otherKey)) return dict[otherKey];
    if (hasOwn(dict, key)) return dict[key];
    return undefined;
  };

  const t = (key, vars) => {
    const countVal = vars && typeof vars === "object"
      ? (typeof vars.count === "number" && Number.isFinite(vars.count)
          ? vars.count
          : (typeof vars.n === "number" && Number.isFinite(vars.n) ? vars.n : undefined))
      : undefined;

    let text;
    if (countVal !== undefined) {
      text = resolvePlural(pack, key, pluralRules, countVal);
      if (text === undefined) text = resolvePlural(base, key, enPluralRules, countVal);
      if (text === undefined) text = key;
    } else {
      text = hasOwn(pack, key) ? pack[key] : (hasOwn(base, key) ? base[key] : key);
    }

    if (vars && typeof vars === "object") {
      text = text.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) =>
        hasOwn(vars, name) && vars[name] !== undefined && vars[name] !== null
          ? String(vars[name])
          : match,
      );
    }
    return text;
  };

  return { lang, fallbackChain, messages, warnings, t };
}
