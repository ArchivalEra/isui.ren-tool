/**
 * Pure, framework-free multi-segment ranking search engine for question banks.
 * Includes exact single-token ID lookup (rank 0, strength 100) aligned with S26-1.
 */

import { normalizeText, parseQuery } from "./normalize.ts";
import { ID_RE, VALID_TYPES, prepareItem, stripImageUrls } from "./parser.ts";
import type {
  HitCounts,
  HitFieldLabel,
  JsonlQuestionRecord,
  MatchEvaluation,
  MatchKind,
  ParsedQuery,
  PreparedQuestion,
  QuestionType,
  SearchMode,
  SearchOptions,
  SearchResultSet,
} from "./types.ts";

const VALID_MODES = new Set<string>(["all", "question", "answer"]);

interface CandidateFields {
  id: string;
  question: string;
  answer: string;
  choices: string[];
  category: string;
  hints: string;
  explanation: string;
  review: string;
  source: string;
  tags: string;
  hay: string;
}

function isPrepared(item: JsonlQuestionRecord | PreparedQuestion): item is PreparedQuestion {
  const candidate = item as Partial<PreparedQuestion>;
  return (
    typeof candidate._question === "string" &&
    typeof candidate._answer === "string" &&
    typeof candidate._category === "string" &&
    Array.isArray(candidate._choices) &&
    typeof candidate._all === "string"
  );
}

function detectUniformCategory(items: PreparedQuestion[]): boolean {
  if (items.length < 2) return false;
  const first = items[0]._category;
  if (!first) return false;
  for (let i = 1; i < items.length; i += 1) {
    if (items[i]._category !== first) return false;
  }
  return true;
}

function shouldAllowCategory(
  mode: SearchMode,
  uniformCategory: boolean,
  searchCategory: boolean | undefined,
): boolean {
  if (mode !== "all") return false;
  if (typeof searchCategory === "boolean") return searchCategory;
  return !uniformCategory;
}

function candidateFieldsForMode(
  item: PreparedQuestion,
  mode: SearchMode,
  allowCategory: boolean,
): CandidateFields {
  if (mode === "question") {
    return {
      id: "",
      question: item._question,
      answer: "",
      choices: [],
      category: "",
      hints: "",
      explanation: "",
      review: "",
      source: "",
      tags: "",
      hay: item._question,
    };
  }
  if (mode === "answer") {
    return {
      id: "",
      question: "",
      answer: item._answer,
      choices: [],
      category: "",
      hints: "",
      explanation: "",
      review: "",
      source: "",
      tags: "",
      hay: item._answer,
    };
  }
  const id = typeof item._id === "string" ? item._id : normalizeText(item.id);
  const category = allowCategory ? item._category : "";
  const hints =
    typeof item._hints === "string"
      ? item._hints
      : Array.isArray(item.hints)
        ? normalizeText(stripImageUrls(item.hints.join(" ")))
        : "";
  const explanation =
    typeof item._explanation === "string"
      ? item._explanation
      : item.explanation
        ? normalizeText(stripImageUrls(item.explanation))
        : "";
  const review =
    typeof item._review === "string"
      ? item._review
      : item.review
        ? normalizeText(stripImageUrls(item.review))
        : "";
  const source =
    typeof item._source === "string"
      ? item._source
      : item.source
        ? normalizeText(item.source)
        : "";
  const tags =
    typeof item._tags === "string"
      ? item._tags
      : Array.isArray(item.tags)
        ? normalizeText(item.tags.join(" "))
        : "";
  const hay = allowCategory
    ? item._all
    : typeof item._allNoCategory === "string"
      ? item._allNoCategory
      : [id, item._question, item._answer, ...item._choices, hints, explanation, review, source, tags].join("\x00");
  return {
    id,
    question: item._question,
    answer: item._answer,
    choices: item._choices,
    category,
    hints,
    explanation,
    review,
    source,
    tags,
    hay,
  };
}

function anyIncludes(list: string[], needle: string): boolean {
  return list.some((s) => s.includes(needle));
}

function anyIncludesSome(list: string[], needles: string[]): boolean {
  return needles.some((n) => anyIncludes(list, n));
}

function primaryHasExact(fields: CandidateFields, qNorm: string): boolean {
  return Boolean(
    (fields.id && fields.id.includes(qNorm)) ||
      (fields.question && fields.question.includes(qNorm)) ||
      (fields.answer && fields.answer.includes(qNorm)) ||
      anyIncludes(fields.choices, qNorm),
  );
}

function categoryHasExact(fields: CandidateFields, qNorm: string): boolean {
  return Boolean(fields.category && fields.category.includes(qNorm));
}

function computeRank(fields: CandidateFields, qNorm: string, segments: string[]): number {
  if (fields.id && fields.id.includes(qNorm)) return 0;
  if (fields.question && fields.question.includes(qNorm)) return 0;
  if (fields.answer && fields.answer.includes(qNorm)) return 1;
  if (anyIncludes(fields.choices, qNorm)) return 1;
  if (categoryHasExact(fields, qNorm)) return 1.5;
  if (fields.id && segments.some((s) => fields.id.includes(s))) return 2;
  if (fields.question && segments.some((s) => fields.question.includes(s))) return 2;
  if (fields.answer && segments.some((s) => fields.answer.includes(s))) return 3;
  if (anyIncludesSome(fields.choices, segments)) return 3;
  return 3.5;
}

function computeHitFields(fields: CandidateFields, segments: string[]): HitFieldLabel[] {
  const hit: HitFieldLabel[] = [];
  if (fields.id && segments.some((s) => fields.id.includes(s))) hit.push("id");
  if (fields.question && segments.some((s) => fields.question.includes(s))) hit.push("question");
  if (fields.answer && segments.some((s) => fields.answer.includes(s))) hit.push("answer");
  if (anyIncludesSome(fields.choices, segments)) hit.push("choices");
  if (fields.category && segments.some((s) => fields.category.includes(s))) hit.push("category");
  if (fields.hints && segments.some((s) => fields.hints.includes(s))) hit.push("hints");
  if (fields.explanation && segments.some((s) => fields.explanation.includes(s))) hit.push("explanation");
  if (fields.review && segments.some((s) => fields.review.includes(s))) hit.push("review");
  if (fields.source && segments.some((s) => fields.source.includes(s))) hit.push("source");
  if (fields.tags && segments.some((s) => fields.tags.includes(s))) hit.push("tags");
  return hit;
}

function dropSubsumed(segments: string[]): string[] {
  const sorted = [...new Set(segments)].sort((a, b) => b.length - a.length);
  const kept: string[] = [];
  for (const seg of sorted) {
    if (!kept.some((longer) => longer.includes(seg))) kept.push(seg);
  }
  return kept;
}

function mergedCoverageLength(field: string, needles: string[]): number {
  const ranges: Array<[number, number]> = [];
  for (const needle of needles) {
    if (!needle) continue;
    let from = 0;
    while (from < field.length) {
      const idx = field.indexOf(needle, from);
      if (idx === -1) break;
      ranges.push([idx, idx + needle.length]);
      from = idx + 1;
    }
  }
  if (ranges.length === 0) return 0;
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  let total = 0;
  let [curStart, curEnd] = ranges[0];
  for (let i = 1; i < ranges.length; i += 1) {
    const [nextStart, nextEnd] = ranges[i];
    if (nextStart <= curEnd) {
      if (nextEnd > curEnd) curEnd = nextEnd;
    } else {
      total += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  return total + (curEnd - curStart);
}

function fieldCover(field: string, qNorm: string, segments: string[]): number {
  if (!field) return 0;
  const effective = segments.length > 0 ? segments : [qNorm];
  return Math.min(1, mergedCoverageLength(field, effective) / qNorm.length);
}

function computeCoverRatio(
  fields: CandidateFields,
  qNorm: string,
  segments: string[],
  isCategoryOnly: boolean,
): number {
  if (!qNorm) return 0;
  if (isCategoryOnly) return fieldCover(fields.category, qNorm, segments);
  const pool = [fields.id, fields.question, fields.answer, ...fields.choices];
  let best = 0;
  for (const field of pool) {
    const ratio = fieldCover(field, qNorm, segments);
    if (ratio > best) best = ratio;
  }
  return best;
}

function allSegmentsInOneField(fields: CandidateFields, segments: string[]): boolean {
  const pool = [
    fields.id,
    fields.question,
    fields.answer,
    ...fields.choices,
    fields.category,
    fields.hints,
    fields.explanation,
    fields.review,
    fields.source,
    fields.tags,
  ];
  return pool.some((f) => Boolean(f) && segments.every((s) => f.includes(s)));
}

function classifyMatch(
  fields: CandidateFields,
  qNorm: string,
  effectiveSegments: string[],
  hitEffective: string[],
  isCategoryOnly: boolean,
  hitRatio: number,
): { matchKind: MatchKind; strength: number } {
  if (primaryHasExact(fields, qNorm) || (isCategoryOnly && categoryHasExact(fields, qNorm))) {
    return { matchKind: "exact", strength: 100 };
  }
  if (hitEffective.length === effectiveSegments.length) {
    const sameField = allSegmentsInOneField(fields, effectiveSegments);
    return {
      matchKind: sameField ? "field-segments" : "cross-field",
      strength: sameField ? 90 : 80,
    };
  }
  return { matchKind: "partial", strength: Math.round(hitRatio * 75) };
}

function evaluateCandidate(
  item: PreparedQuestion,
  parsedQuery: ParsedQuery,
  effectiveSegments: string[],
  mode: SearchMode,
  allowCategory: boolean,
): MatchEvaluation | null {
  const qNorm = parsedQuery.norm;
  const fields = candidateFieldsForMode(item, mode, allowCategory);
  const matchedSegments = parsedQuery.segments.filter((s) => fields.hay.includes(s));
  const hitEffective = effectiveSegments.filter((s) => fields.hay.includes(s));
  if (hitEffective.length === 0 && !fields.hay.includes(qNorm)) return null;

  const hitLen = hitEffective.reduce((sum, s) => sum + s.length, 0);
  const effLen = effectiveSegments.reduce((sum, s) => sum + s.length, 0) || qNorm.length;
  const hitRatio = Math.min(1, hitLen / effLen);
  const rank = computeRank(fields, qNorm, parsedQuery.segments);
  const hitFields = computeHitFields(fields, parsedQuery.segments);
  const isCategoryOnly = hitFields.length === 1 && hitFields[0] === "category";
  const coverRatio = computeCoverRatio(fields, qNorm, effectiveSegments, isCategoryOnly);
  const { matchKind, strength } = classifyMatch(
    fields,
    qNorm,
    effectiveSegments,
    hitEffective,
    isCategoryOnly,
    hitRatio,
  );

  return {
    item,
    rank,
    strength,
    coverRatio,
    hitRatio,
    hitLen,
    matchKind,
    hitFields,
    hitSegments: matchedSegments,
  };
}

function tallyHits(matches: MatchEvaluation[]): HitCounts {
  let question = 0;
  let answerOrChoice = 0;
  let category = 0;
  let extra = 0;
  for (const m of matches) {
    if (m.hitFields.includes("id") || m.hitFields.includes("question")) question += 1;
    else if (m.hitFields.includes("answer") || m.hitFields.includes("choices")) answerOrChoice += 1;
    else if (m.hitFields.includes("category")) category += 1;
    else extra += 1;
  }
  return { question, answerOrChoice, category, extra };
}

function compareMatches(a: MatchEvaluation, b: MatchEvaluation): number {
  return (
    b.strength - a.strength ||
    b.coverRatio - a.coverRatio ||
    a.rank - b.rank ||
    b.hitRatio - a.hitRatio ||
    b.hitLen - a.hitLen ||
    (a.item.lineno ?? 0) - (b.item.lineno ?? 0) ||
    a.item.id.localeCompare(b.item.id)
  );
}

function validateSearchArgs(
  items: Array<JsonlQuestionRecord | PreparedQuestion>,
  mode: SearchMode,
  limit: number,
): void {
  if (!Array.isArray(items)) throw new TypeError("items must be an array");
  if (!VALID_MODES.has(mode)) {
    throw new RangeError(`Invalid search mode: ${mode}. Expected "all", "question", or "answer".`);
  }
  if (!Number.isInteger(limit) || limit < 0) {
    throw new RangeError(`Invalid limit: ${limit}. Expected a non-negative integer.`);
  }
}

function emptyResult(query: string, mode: SearchMode): SearchResultSet {
  const counts: HitCounts = { question: 0, answerOrChoice: 0, category: 0, extra: 0 };
  return {
    query,
    mode,
    total: 0,
    shown: 0,
    counts,
    shownCounts: { ...counts },
    results: [],
  };
}

function passesTypeFilter(typeSet: Set<QuestionType> | null, type: QuestionType): boolean {
  if (!typeSet) return true;
  if (!VALID_TYPES.has(type)) return false;
  return typeSet.has(type);
}

/**
 * Search question bank items with multi-segment ranking and exact ID lookup.
 */
export function searchBank(
  items: Array<JsonlQuestionRecord | PreparedQuestion>,
  query: string,
  options: SearchOptions = {},
): SearchResultSet {
  const { mode = "all", types = null, limit = 0, searchCategory } = options;
  validateSearchArgs(items, mode, limit);

  const parsed = parseQuery(query);
  if (!parsed.norm) return emptyResult(parsed.raw, mode);

  const prepared = items.map((rawItem) => (isPrepared(rawItem) ? rawItem : prepareItem(rawItem)));
  const uniformCategory = mode === "all" && detectUniformCategory(prepared);
  const allowCategory = shouldAllowCategory(mode, uniformCategory, searchCategory);
  const effectiveSegments = dropSubsumed(parsed.segments);
  const typeSet = types ? new Set(types) : null;
  const matched: MatchEvaluation[] = [];

  const trimmedRaw = parsed.raw.trim();
  const looksLikeSingleId =
    mode === "all" && /^\S+$/.test(trimmedRaw) && ID_RE.test(trimmedRaw);
  const exactIdMatches = looksLikeSingleId
    ? prepared.filter(
        (item) =>
          passesTypeFilter(typeSet, item.type) &&
          item.id.toLowerCase() === trimmedRaw.toLowerCase(),
      )
    : [];

  if (exactIdMatches.length > 0) {
    for (const item of exactIdMatches) {
      matched.push({
        item,
        rank: 0,
        strength: 100,
        coverRatio: 1,
        hitRatio: 1,
        hitLen: parsed.norm.length,
        matchKind: "exact",
        hitFields: ["id"],
        hitSegments: parsed.segments,
      });
    }
  } else {
    for (const item of prepared) {
      if (!passesTypeFilter(typeSet, item.type)) continue;
      const evaluation = evaluateCandidate(item, parsed, effectiveSegments, mode, allowCategory);
      if (evaluation) matched.push(evaluation);
    }
  }

  matched.sort(compareMatches);
  const results = limit > 0 ? matched.slice(0, limit) : matched;
  return {
    query: parsed.raw,
    mode,
    total: matched.length,
    shown: results.length,
    counts: tallyHits(matched),
    shownCounts: tallyHits(results),
    ...(uniformCategory && !allowCategory ? { categoryIgnored: true } : {}),
    results,
  };
}
