/**
 * Strict JSONL question-bank parser and validator.
 * Note: `.txt` / `.jsonl.txt` inputs must still contain strict UTF-8 JSONL (one JSON object per non-empty line);
 * arbitrary free-form plain-text question banks are NOT parsed.
 * Supports objective (`single` | `multi` | `boolean`) and subjective (`fill` | `short` | `calc`),
 * plus rich content metadata (`hints`, `explanation`, `review`, `source`, `tags`).
 */

import { normalizeText } from "./normalize.ts";
import type {
  JsonlQuestionRecord,
  ParseBankResult,
  PreparedQuestion,
  QuestionType,
} from "./types.ts";

export const VALID_TYPES = new Set<string>(["single", "multi", "boolean", "fill", "short", "calc"]);
export const SUBJECTIVE_TYPES = new Set<string>(["fill", "short", "calc"]);

export const TYPE_LABELS: Record<QuestionType, string> = {
  single: "Single",
  multi: "Multi",
  boolean: "True/False",
  fill: "Fill",
  short: "Short",
  calc: "Calc",
};

export const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const BOOLEAN_CHOICES = ["正确", "错误"] as const;
const FIELD_JOIN = "\x00";
const ALLOWED_KEYS = new Set<string>([
  "id",
  "type",
  "question",
  "choices",
  "answer",
  "category",
  "duplicates",
  "examOnly",
  "altAnswers",
  "hints",
  "explanation",
  "review",
  "source",
  "tags",
]);

export function isSubjectiveType(qtype: QuestionType | string): boolean {
  return SUBJECTIVE_TYPES.has(qtype);
}

/**
 * Strip markdown image URLs (preserving alt text) so base64-encoded circuit diagrams
 * never pollute search indexing or slow down matching.
 */
export function stripImageUrls(input: unknown): string {
  return String(input ?? "").replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ");
}

function fail(lineno: number, msg: string): never {
  throw new Error(`Invalid line ${lineno}: ${msg}`);
}

/**
 * Convert a 0-based choice index to its display key (`A`..`Z`, then `AA`..).
 */
export function choiceKey(index: number): string {
  let n = index;
  let out = "";
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

/**
 * Resolve answer text joined cleanly for display and full-text indexing.
 */
export function formatAnswerText(
  choices: string[],
  answer: number[] | string,
  type: QuestionType,
): string {
  if (isSubjectiveType(type)) return typeof answer === "string" ? answer : "";
  if (!Array.isArray(answer)) return "";
  if (type === "boolean") return choices[answer[0]] ?? "";
  return answer
    .map((idx) => choices[idx])
    .filter(Boolean)
    .join(" / ");
}

/**
 * Return the set of correct choice indices directly from the canonical 0-based array.
 */
export function getCorrectOptionIndices(item: Pick<JsonlQuestionRecord, "answer">): Set<number> {
  return new Set(Array.isArray(item.answer) ? item.answer : []);
}

function validateAnswerArray(
  value: unknown,
  choiceCount: number,
  qtype: QuestionType,
  lineno: number,
  label: string,
): number[] {
  if (!Array.isArray(value) || value.length === 0) {
    fail(lineno, `${label} must be a non-empty integer array`);
  }
  const seen = new Set<number>();
  for (const idx of value) {
    if (typeof idx !== "number" || !Number.isInteger(idx) || idx < 0 || idx >= choiceCount) {
      fail(lineno, `${label} index out of range or non-integer: ${String(idx)} (choices length ${choiceCount})`);
    }
    if (seen.has(idx)) {
      fail(lineno, `${label} contains duplicate index: ${idx}`);
    }
    seen.add(idx);
  }
  if ((qtype === "single" || qtype === "boolean") && value.length !== 1) {
    fail(lineno, `${qtype} ${label} must have length 1 (got ${value.length})`);
  }
  return [...value].sort((a, b) => a - b);
}

function validateOptionalFields(
  obj: Record<string, unknown>,
  choiceCount: number,
  qtype: QuestionType,
  lineno: number,
  out: JsonlQuestionRecord,
): void {
  if (obj.duplicates !== undefined) {
    if (
      typeof obj.duplicates !== "number" ||
      !Number.isInteger(obj.duplicates) ||
      obj.duplicates < 1
    ) {
      fail(lineno, "duplicates must be an integer >= 1");
    }
    out.duplicates = obj.duplicates;
  }
  if (obj.examOnly !== undefined) {
    if (typeof obj.examOnly !== "boolean") fail(lineno, "examOnly must be a boolean");
    out.examOnly = obj.examOnly;
  }
  if (obj.altAnswers !== undefined) {
    if (!Array.isArray(obj.altAnswers)) fail(lineno, "altAnswers must be an array");
    if (isSubjectiveType(qtype)) {
      out.altAnswers = obj.altAnswers.map((alt) => {
        if (typeof alt !== "string" || !alt.trim()) {
          fail(lineno, "subjective altAnswers items must be non-empty strings");
        }
        return alt.trim();
      });
    } else {
      out.altAnswers = obj.altAnswers.map((alt) =>
        validateAnswerArray(alt, choiceCount, qtype, lineno, "altAnswers"),
      );
    }
  }
  if (obj.hints !== undefined) {
    if (!Array.isArray(obj.hints) || obj.hints.some((h) => typeof h !== "string" || !h.trim())) {
      fail(lineno, "hints must be an array of non-empty strings");
    }
    const hints = (obj.hints as string[]).map((h) => h.trim()).filter(Boolean);
    if (hints.length > 0) out.hints = hints;
  }
  if (obj.explanation !== undefined) {
    if (typeof obj.explanation !== "string") fail(lineno, "explanation must be a string");
    if (obj.explanation.trim()) out.explanation = obj.explanation.trim();
  }
  if (obj.review !== undefined) {
    if (typeof obj.review !== "string") fail(lineno, "review must be a string");
    if (obj.review.trim()) out.review = obj.review.trim();
  }
  if (obj.source !== undefined) {
    if (typeof obj.source !== "string") fail(lineno, "source must be a string");
    if (obj.source.trim()) out.source = obj.source.trim();
  }
  if (obj.tags !== undefined) {
    if (!Array.isArray(obj.tags) || obj.tags.some((t) => typeof t !== "string")) {
      fail(lineno, "tags must be an array of strings");
    }
    out.tags = (obj.tags as string[]).map((t) => t.trim()).filter(Boolean);
  }
}

/**
 * Validate a single parsed JSON value against the canonical JSONL record contract.
 * `lineno` defaults to `1` so external builders validating standalone records can call `validateJsonlRecord(obj)`.
 */
export function validateJsonlRecord(raw: unknown, lineno = 1): JsonlQuestionRecord {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    fail(lineno, "each line must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_KEYS.has(key)) fail(lineno, `unknown field "${key}"`);
  }

  if (typeof obj.id !== "string" || !ID_RE.test(obj.id)) {
    fail(lineno, `invalid id: ${String(obj.id)}`);
  }
  if (typeof obj.type !== "string" || !VALID_TYPES.has(obj.type)) {
    fail(
      lineno,
      `invalid type: ${String(obj.type)} (expected single | multi | boolean | fill | short | calc)`,
    );
  }
  const qtype = obj.type as QuestionType;
  if (typeof obj.question !== "string" || !obj.question.trim()) {
    fail(lineno, "question must be a non-empty string");
  }

  let choices: string[] = [];
  let answer: number[] | string;
  if (isSubjectiveType(qtype)) {
    if (obj.choices !== undefined) {
      if (!Array.isArray(obj.choices)) fail(lineno, "choices must be an array of strings");
      choices = obj.choices.map((c) => {
        if (typeof c !== "string" || !c.trim()) fail(lineno, "each choice must be a non-empty string");
        return c.trim();
      });
    }
    if (typeof obj.answer !== "string" || !obj.answer.trim()) {
      fail(lineno, `${qtype} answer must be a non-empty string`);
    }
    answer = obj.answer.trim();
  } else {
    if (!Array.isArray(obj.choices) || obj.choices.length < 2) {
      fail(lineno, "choices must be an array with at least 2 strings");
    }
    choices = obj.choices.map((c) => {
      if (typeof c !== "string" || !c.trim()) fail(lineno, "each choice must be a non-empty string");
      return c.trim();
    });
    if (
      qtype === "boolean" &&
      (choices.length !== 2 ||
        choices[0] !== BOOLEAN_CHOICES[0] ||
        choices[1] !== BOOLEAN_CHOICES[1])
    ) {
      fail(lineno, 'boolean choices must be ["正确", "错误"]');
    }
    answer = validateAnswerArray(obj.answer, choices.length, qtype, lineno, "answer");
  }

  if (typeof obj.category !== "string") {
    fail(lineno, "category must be a string");
  }

  const record: JsonlQuestionRecord = {
    id: obj.id,
    type: qtype,
    question: obj.question.trim(),
    choices,
    answer,
    category: obj.category.trim(),
  };
  validateOptionalFields(obj, choices.length, qtype, lineno, record);
  return record;
}

/**
 * Build an indexed item ready for fast searching.
 */
export function prepareItem(
  record: JsonlQuestionRecord,
  meta?: { lineno?: number; raw?: string },
): PreparedQuestion {
  const answerText = formatAnswerText(record.choices, record.answer, record.type);
  const _id = normalizeText(record.id);
  const _question = normalizeText(stripImageUrls(record.question));
  const _answer = normalizeText(stripImageUrls(answerText));
  const _category = normalizeText(record.category);
  const _choices = record.choices.map((c) => normalizeText(stripImageUrls(c)));
  const _hints = Array.isArray(record.hints)
    ? normalizeText(stripImageUrls(record.hints.join(" ")))
    : "";
  const _explanation = record.explanation ? normalizeText(stripImageUrls(record.explanation)) : "";
  const _review = record.review ? normalizeText(stripImageUrls(record.review)) : "";
  const _source = record.source ? normalizeText(record.source) : "";
  const _tags = Array.isArray(record.tags) ? normalizeText(record.tags.join(" ")) : "";
  const richFields = [..._choices, _hints, _explanation, _review, _source, _tags];
  const item: PreparedQuestion = {
    ...record,
    answerText,
    _id,
    _question,
    _answer,
    _category,
    _choices,
    _hints,
    _explanation,
    _review,
    _source,
    _tags,
    _all: [_id, _question, _answer, _category, ...richFields].join(FIELD_JOIN),
    _allNoCategory: [_id, _question, _answer, ...richFields].join(FIELD_JOIN),
  };
  if (meta?.lineno !== undefined) item.lineno = meta.lineno;
  if (meta?.raw !== undefined) item.raw = meta.raw;
  return item;
}

/**
 * Validate and normalize an array of canonical JSONL question records.
 */
export function normalizeItems(records: unknown[]): PreparedQuestion[] {
  if (!Array.isArray(records)) {
    throw new TypeError("records must be an array");
  }
  const seenIds = new Set<string>();
  return records.map((rec, idx) => {
    const validated = validateJsonlRecord(rec, idx + 1);
    if (seenIds.has(validated.id)) {
      fail(idx + 1, `duplicate id: ${validated.id}`);
    }
    seenIds.add(validated.id);
    return prepareItem(validated, { lineno: idx + 1 });
  });
}

/**
 * Parse a strict JSONL question bank (one JSON object per non-empty line).
 * Rejects malformed JSON, invalid schema fields, and duplicate IDs.
 */
export function parseBankJsonl(input: string | string[]): ParseBankResult {
  const lines =
    typeof input === "string"
      ? input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").split("\n")
      : input;

  const items: PreparedQuestion[] = [];
  const seenIds = new Set<string>();
  let lineno = 0;

  for (const rawInput of lines) {
    lineno += 1;
    const raw = String(rawInput ?? "").replace(/\r?\n$/, "");
    const trimmed = raw.trim();
    if (!trimmed) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      fail(lineno, `JSON syntax error (${err instanceof Error ? err.message : String(err)})`);
    }
    const record = validateJsonlRecord(parsed, lineno);
    if (seenIds.has(record.id)) {
      fail(lineno, `duplicate id: ${record.id}`);
    }
    seenIds.add(record.id);
    items.push(prepareItem(record, { lineno, raw: trimmed }));
  }

  return { items };
}
