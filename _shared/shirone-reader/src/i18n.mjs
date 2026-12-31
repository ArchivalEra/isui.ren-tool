// Zero-dependency BCP 47 (xx-XX) + flat JSON locale pack utilities for shirone-reader (MIT).
// Schema: flat JSON object {"key":"text"} with optional CLDR plural suffixes (.zero/.one/.two/.few/.many/.other).

export const DEFAULT_LOCALE = "en-US";

const PRIMARY_DEFAULTS = {
  en: "en-US",
  zh: "zh-CN",
};

const BCP47_TAG_RE = /^([a-z]{2,3})(?:-([a-z]{4}))?(?:-([a-z]{2}|\d{3}))?(?:-[a-z0-9]{2,8})*$/i;
const PLURAL_KEY_RE = /^(.+)\.(zero|one|two|few|many|other)$/;
const WS_RE = /\s/;

/**
 * Normalize a BCP 47 or POSIX language tag (e.g. "zh_CN.UTF-8@hans", "en", "zh-hant-tw")
 * to canonical BCP 47 form with short-tag defaults ("en" -> "en-US", "zh" -> "zh-CN").
 */
export function normalizeLocaleTag(lang, fallback = DEFAULT_LOCALE) {
  const cleaned = String(lang || "")
    .trim()
    .replace(/[.@].*$/, "")
    .replace(/_/g, "-");
  if (!cleaned) return fallback;
  const lower = cleaned.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(PRIMARY_DEFAULTS, lower)) {
    return PRIMARY_DEFAULTS[lower];
  }
  const m = BCP47_TAG_RE.exec(cleaned);
  if (m) {
    const base = m[1].toLowerCase();
    const script = m[2] ? `${m[2][0].toUpperCase()}${m[2].slice(1).toLowerCase()}` : "";
    const region = m[3] ? m[3].toUpperCase() : "";
    if (!script && !region && Object.prototype.hasOwnProperty.call(PRIMARY_DEFAULTS, base)) {
      return PRIMARY_DEFAULTS[base];
    }
    return [base, script, region].filter(Boolean).join("-");
  }
  const primary = lower.split("-", 1)[0];
  if (Object.prototype.hasOwnProperty.call(PRIMARY_DEFAULTS, primary)) {
    return PRIMARY_DEFAULTS[primary];
  }
  return fallback;
}

/** Return ordered fallback chain, e.g. "zh-Hant-TW" -> ["zh-Hant-TW", "zh-Hant", "zh", "zh-CN", "en-US"]. */
export function getLocaleFallbackChain(lang) {
  const norm = normalizeLocaleTag(lang, DEFAULT_LOCALE);
  if (norm === DEFAULT_LOCALE) return [DEFAULT_LOCALE];
  const parts = norm.split("-");
  const chain = [];
  const push = (tag) => {
    if (tag && !chain.includes(tag)) chain.push(tag);
  };
  for (let len = parts.length; len >= 1; len -= 1) {
    push(parts.slice(0, len).join("-"));
  }
  const primary = parts[0].toLowerCase();
  if (Object.prototype.hasOwnProperty.call(PRIMARY_DEFAULTS, primary)) {
    push(PRIMARY_DEFAULTS[primary]);
  }
  push(DEFAULT_LOCALE);
  return chain;
}

/** Return CLDR plural categories used by Intl.PluralRules for `lang`. */
export function getPluralCategories(lang) {
  const norm = normalizeLocaleTag(lang, DEFAULT_LOCALE);
  try {
    return new Set(new Intl.PluralRules(norm).resolvedOptions().pluralCategories);
  } catch {
    return new Set(new Intl.PluralRules(DEFAULT_LOCALE).resolvedOptions().pluralCategories);
  }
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
  while (j < src.length && src[j] !== "," && src[j] !== "}" && !WS_RE.test(src[j])) j += 1;
  return j;
}

function scanTopLevelJsonEntries(text) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const len = src.length;
  const skipWs = (idx) => {
    while (idx < len && WS_RE.test(src[idx])) idx += 1;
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

/**
 * Zero-dependency scanner for duplicate top-level keys in a JSON object text.
 * Normalizes keys via trim() and preserves source order so every collision maps 1:1 to a warning.
 */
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

/** Parse and strictly validate a UTF-8 flat JSON locale pack (`{"key":"text"}`) in true source order. */
export function parseLocaleJson(text, sourceLabel = "locale.json", warn) {
  const cleaned = String(text ?? "").replace(/^\uFEFF/, "");
  let obj;
  try {
    obj = JSON.parse(cleaned);
  } catch (err) {
    throw new SyntaxError(`[i18n:${sourceLabel}] invalid JSON (${err.message})`);
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw new TypeError(`[i18n:${sourceLabel}] expected flat JSON object {"key":"text"}`);
  }

  const emitWarn = warn === undefined ? (msg) => console.warn(msg) : (typeof warn === "function" ? warn : () => {});
  const entries = scanTopLevelJsonEntries(cleaned) ?? Object.entries(obj);
  const warnings = [];
  const messages = Object.create(null);
  for (const [rawKey, value] of entries) {
    const key = rawKey.trim();
    if (!key) {
      throw new TypeError(`[i18n:${sourceLabel}] empty key is not allowed`);
    }
    if (typeof value !== "string") {
      throw new TypeError(`[i18n:${sourceLabel}] expected string value for key "${key}"`);
    }
    if (Object.prototype.hasOwnProperty.call(messages, key)) {
      const msg = `[i18n:${sourceLabel}] duplicate key "${key}" (last value wins)`;
      warnings.push(msg);
      emitWarn(msg);
    }
    messages[key] = value;
  }
  return { messages, warnings };
}

/**
 * Compare a target message map against the canonical en-US key set.
 * Uses `Intl.PluralRules(normalizeLocaleTag(lang, DEFAULT_LOCALE)).resolvedOptions().pluralCategories`
 * for keys ending in `.zero`/`.one`/`.two`/`.few`/`.many`/`.other` (e.g. `zh-CN` only needs `.other`;
 * Arabic allows `.zero`/`.two`/`.few`/`.many` for plural stems present in `baseMessages`).
 * Always warns on missing required keys, invalid plural suffixes, and unknown/extra keys.
 */
export function checkLocaleCoverage(baseMessages, targetMessages, label = "locale", lang = label) {
  const baseKeys = Object.keys(baseMessages || {});
  const target = targetMessages || {};
  const baseSet = new Set(baseKeys);
  const basePluralStems = new Set();
  for (const key of baseKeys) {
    const plural = PLURAL_KEY_RE.exec(key);
    if (plural) basePluralStems.add(plural[1]);
  }
  const targetCats = getPluralCategories(lang);
  const missing = [];
  const extra = [];
  const warnings = [];

  for (const key of baseKeys) {
    const plural = PLURAL_KEY_RE.exec(key);
    if (plural && !targetCats.has(plural[2])) {
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(target, key) || typeof target[key] !== "string") {
      missing.push(key);
      warnings.push(`[i18n:${label}] missing key "${key}" (falling back to ${DEFAULT_LOCALE})`);
    }
  }
  for (const key of Object.keys(target)) {
    const plural = PLURAL_KEY_RE.exec(key);
    if (plural && basePluralStems.has(plural[1])) {
      if (targetCats.has(plural[2])) continue;
      extra.push(key);
      warnings.push(`[i18n:${label}] unknown key "${key}"`);
      continue;
    }
    if (!baseSet.has(key)) {
      extra.push(key);
      warnings.push(`[i18n:${label}] unknown key "${key}"`);
    }
  }
  return { missing, extra, warnings };
}

function selectPluralCategory(lang, num) {
  try {
    return new Intl.PluralRules(lang).select(num);
  } catch {
    return new Intl.PluralRules(DEFAULT_LOCALE).select(num);
  }
}

function lookupMessageTemplate(dict, lang, key, hasNum, num) {
  if (!dict || typeof dict !== "object") return null;
  if (hasNum) {
    const cat = selectPluralCategory(lang, num);
    const pluralKey = `${key}.${cat}`;
    if (Object.prototype.hasOwnProperty.call(dict, pluralKey) && typeof dict[pluralKey] === "string") {
      return dict[pluralKey];
    }
    if (Object.prototype.hasOwnProperty.call(dict, `${key}.other`) && typeof dict[`${key}.other`] === "string") {
      return dict[`${key}.other`];
    }
  }
  if (Object.prototype.hasOwnProperty.call(dict, key) && typeof dict[key] === "string") {
    return dict[key];
  }
  return null;
}

/**
 * Format a localized message with optional two-tier CLDR plural selection (`vars.count` or `vars.n`)
 * and `{varName}` placeholder substitution.
 * Tier 1 (`messages` with `lang`): `${key}.${select(lang, n)}` -> `${key}.other` -> `${key}`.
 * Tier 2 (`fallbackMessages` with `en-US`): `${key}.${select("en-US", n)}` -> `${key}.other` -> `${key}`.
 */
export function formatMessage(messages, lang, key, vars, fallbackMessages) {
  const normLang = normalizeLocaleTag(lang, DEFAULT_LOCALE);
  const hasCount = vars && typeof vars === "object" && typeof vars.count === "number" && Number.isFinite(vars.count);
  const hasN = vars && typeof vars === "object" && typeof vars.n === "number" && Number.isFinite(vars.n);
  const hasNum = hasCount || hasN;
  const num = hasCount ? vars.count : vars?.n;

  let template = lookupMessageTemplate(messages, normLang, key, hasNum, num);
  if (template === null && fallbackMessages && typeof fallbackMessages === "object") {
    template = lookupMessageTemplate(fallbackMessages, DEFAULT_LOCALE, key, hasNum, num);
  }
  if (template === null) {
    template = key;
  }
  if (!vars || typeof vars !== "object") return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => (
    Object.prototype.hasOwnProperty.call(vars, name) && vars[name] !== undefined && vars[name] !== null
      ? String(vars[name])
      : match
  ));
}

/** Create a locale-bound translator function `(key, vars) => string`. */
export function createTranslator(messages, lang = DEFAULT_LOCALE, fallbackMessages) {
  const normLang = normalizeLocaleTag(lang, DEFAULT_LOCALE);
  return (key, vars) => formatMessage(messages, normLang, key, vars, fallbackMessages);
}

/**
 * Resolve final message dictionary against `baseMessages` (`en-US`).
 * Layers: `baseMessages` <- `builtinMessages` <- `localeJson` <- `messages` overrides.
 * Emits warnings for missing/extra/duplicate keys when a non-default pack is supplied.
 */
export function resolveLocaleMessages(baseMessages, options = {}) {
  const lang = normalizeLocaleTag(options.lang, DEFAULT_LOCALE);
  const label = options.label || lang;
  const warn = typeof options.warn === "function" ? options.warn : (msg) => console.warn(msg);
  const warnings = [];
  const pack = Object.create(null);
  let hasExternalPack = false;

  if (options.builtinMessages && typeof options.builtinMessages === "object") {
    for (const [k, v] of Object.entries(options.builtinMessages)) {
      if (typeof v === "string") pack[k] = v;
    }
    hasExternalPack = true;
  }
  if (typeof options.localeJson === "string" && options.localeJson.trim()) {
    const parsed = parseLocaleJson(options.localeJson, label, () => {});
    Object.assign(pack, parsed.messages);
    warnings.push(...parsed.warnings);
    hasExternalPack = true;
  }
  if (options.messages && typeof options.messages === "object") {
    for (const [k, v] of Object.entries(options.messages)) {
      if (typeof v === "string") pack[k] = v;
    }
  }
  if (hasExternalPack || (options.checkMissing === true && lang !== DEFAULT_LOCALE)) {
    const cov = checkLocaleCoverage(baseMessages, pack, label, lang);
    warnings.push(...cov.warnings);
  }
  for (const w of warnings) warn(w);

  const resolved = { ...baseMessages };
  for (const [k, v] of Object.entries(pack)) {
    if (typeof v === "string") resolved[k] = v;
  }
  return { lang, messages: resolved, pack, warnings };
}
