/**
 * Text normalization, source-offset mapping, and connector-preserving query tokenization.
 * Pure, zero-dependency, works identically in Node.js and browsers.
 */

import type { NormalizedWithMap, ParsedQuery } from "./types.ts";

const DASH_RE = /[–—－]/g;
const TILDE_RE = /～/g;
const MICRO_RE = /\u00b5/g;
const FRACTION_SLASH_RE = /[\u2044\u2215]/g;
const KEEP_CHAR_RE = /[\p{L}\p{N}%±×^]/u;
const CONN_CHAR_RE = /[./:\-~]/;
const ASCII_DIGIT_RE = /^\d$/;
const ALNUM_RE = /[\p{L}\p{N}]/u;
const COMBINING_RE = /\p{M}/u;
const HANGUL_JAMO_RE = /[\u1100-\u11FF\u3130-\u318F\uA960-\uA97F\uD7B0-\uD7FF]/u;
const CASE_SENSITIVE_RUN_RE = /[\p{L}\p{M}]/u;

interface MappedChar {
  ch: string;
  start: number;
  end: number;
}

/**
 * Apply canonical Unicode folding rules to any string.
 * Maps Unicode fraction slashes (`\u2044`/`\u2215`) to `/` BEFORE separator stripping
 * so `½` becomes `1/2` instead of colliding with `12`.
 */
export function foldText(input: unknown): string {
  return String(input ?? "")
    .replaceAll("\x00", " ")
    .normalize("NFKC")
    .replace(FRACTION_SLASH_RE, "/")
    .replace(MICRO_RE, "μ")
    .replace(DASH_RE, "-")
    .replace(TILDE_RE, "~")
    .toLowerCase();
}

function foldPiece(piece: string): string {
  return piece
    .replaceAll("\x00", " ")
    .normalize("NFKC")
    .replace(FRACTION_SLASH_RE, "/")
    .replace(MICRO_RE, "μ")
    .replace(DASH_RE, "-")
    .replace(TILDE_RE, "~");
}

function readSourceUnits(raw: string): Array<{ text: string; start: number; end: number }> {
  const cps: Array<{ ch: string; start: number; end: number }> = [];
  let offset = 0;
  for (const ch of raw) {
    const end = offset + ch.length;
    cps.push({ ch, start: offset, end });
    offset = end;
  }

  const units: Array<{ text: string; start: number; end: number }> = [];
  let i = 0;
  while (i < cps.length) {
    const cur = cps[i];
    let text = cur.ch;
    let end = cur.end;
    const isJamo = HANGUL_JAMO_RE.test(cur.ch);
    i += 1;
    while (i < cps.length) {
      const next = cps[i];
      if (COMBINING_RE.test(next.ch) || (isJamo && HANGUL_JAMO_RE.test(next.ch))) {
        text += next.ch;
        end = next.end;
        i += 1;
      } else {
        break;
      }
    }
    units.push({ text, start: cur.start, end });
  }
  return units;
}

function mapFoldedUnits(raw: string): MappedChar[] {
  const units = readSourceUnits(raw);
  const folded: MappedChar[] = [];
  let i = 0;

  while (i < units.length) {
    const isLetterRun = CASE_SENSITIVE_RUN_RE.test(units[i].text);
    if (!isLetterRun) {
      for (const ch of foldText(units[i].text)) {
        folded.push({ ch, start: units[i].start, end: units[i].end });
      }
      i += 1;
      continue;
    }

    // Fold contiguous letter+combining runs together so contextual casing (e.g. Greek final Σ → ς)
    // matches `foldText(raw)` identically.
    let runEnd = i + 1;
    while (runEnd < units.length && CASE_SENSITIVE_RUN_RE.test(units[runEnd].text)) {
      runEnd += 1;
    }
    const perUnit = units.slice(i, runEnd).map((u) => ({
      start: u.start,
      end: u.end,
      text: foldPiece(u.text),
    }));
    const lowerRun = perUnit.map((u) => u.text).join("").toLowerCase();
    const runFirst = units[i].start;
    const runLast = units[runEnd - 1].end;
    let pos = 0;
    const unitChars = perUnit.flatMap((u) =>
      [...u.text].map((ch) => ({ ch, start: u.start, end: u.end })),
    );
    const lowerChars = [...lowerRun];
    if (lowerChars.length === unitChars.length) {
      for (const lc of lowerChars) {
        folded.push({ ch: lc, start: unitChars[pos].start, end: unitChars[pos].end });
        pos += 1;
      }
    } else {
      for (const lc of lowerChars) {
        folded.push({ ch: lc, start: runFirst, end: runLast });
      }
    }
    i = runEnd;
  }

  return folded;
}

function isKeptPlus(chars: MappedChar[], idx: number): boolean {
  const prev = idx > 0 ? chars[idx - 1].ch : "";
  const next = idx + 1 < chars.length ? chars[idx + 1].ch : "";
  // Preserve `N+1`, `1+2`, `C++`, `a+b`, while dropping isolated spaced ` ＋ ` separators.
  if (ALNUM_RE.test(prev) && (ALNUM_RE.test(next) || next === "+")) return true;
  if (prev === "+") {
    const prev2 = idx > 1 ? chars[idx - 2].ch : "";
    return ALNUM_RE.test(prev2) || prev2 === "+" || ALNUM_RE.test(next);
  }
  return false;
}

function isKeptChar(chars: MappedChar[], idx: number): boolean {
  const ch = chars[idx].ch;
  if (KEEP_CHAR_RE.test(ch)) return true;
  if (ch === "+") return isKeptPlus(chars, idx);
  if (CONN_CHAR_RE.test(ch)) {
    const prev = idx > 0 ? chars[idx - 1].ch : "";
    const next = idx + 1 < chars.length ? chars[idx + 1].ch : "";
    return ASCII_DIGIT_RE.test(prev) && ASCII_DIGIT_RE.test(next);
  }
  return false;
}

/**
 * Single source of truth for normalization and character-span mapping.
 * Guarantees: normalizeWithMap(s).norm === splitSegments(s).join("") === normalizeText(s).
 */
export function normalizeWithMap(input: unknown): NormalizedWithMap {
  const raw = String(input ?? "");
  if (!raw) return { norm: "", charMap: [] };
  const chars = mapFoldedUnits(raw);
  let norm = "";
  const charMap: Array<[number, number]> = [];
  for (let i = 0; i < chars.length; i += 1) {
    if (!isKeptChar(chars, i)) continue;
    norm += chars[i].ch;
    charMap.push([chars[i].start, chars[i].end]);
  }
  return { norm, charMap };
}

/**
 * Split text into normalized non-empty segments.
 * Preserves numeric connectors (1.5, 1/2, 1:5000, 2-3, 200~500) and `+` terms (N+1, C++).
 */
export function splitSegments(input: unknown): string[] {
  const raw = String(input ?? "");
  if (!raw) return [];
  const chars = mapFoldedUnits(raw);
  const segments: string[] = [];
  let cur = "";
  for (let i = 0; i < chars.length; i += 1) {
    if (isKeptChar(chars, i)) {
      cur += chars[i].ch;
    } else if (cur) {
      segments.push(cur);
      cur = "";
    }
  }
  if (cur) segments.push(cur);
  return segments;
}

/**
 * Normalize text for contiguous substring matching.
 * Guaranteed invariant: normalizeText(s) === splitSegments(s).join("").
 */
export function normalizeText(input: unknown): string {
  return splitSegments(input).join("");
}

/**
 * Parse a raw query string once into its normalized contiguous form,
 * raw segment sequence (`parts`), and deduplicated segment list (`segments`).
 * When repeated tokens collapse to a single unique segment (e.g. "劳动 劳动"),
 * `norm` uses that single segment so exact-match ranking stays accurate.
 */
export function parseQuery(rawQuery: unknown): ParsedQuery {
  const raw = String(rawQuery ?? "");
  const parts = splitSegments(raw);
  const seen = new Set<string>();
  const segments: string[] = [];
  for (const seg of parts) {
    if (!seen.has(seg)) {
      seen.add(seg);
      segments.push(seg);
    }
  }
  const norm = segments.length === 1 ? segments[0] : parts.join("");
  return { raw, norm, parts, segments };
}
