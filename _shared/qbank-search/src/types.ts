/**
 * Shared domain types for qbank-search (JSONL / TXT schema).
 * Uses erasable TypeScript syntax only (runs natively in Node 22.6+/24+/26+).
 */

export type ObjectiveQuestionType = "single" | "multi" | "boolean";
export type SubjectiveQuestionType = "fill" | "short" | "calc";
export type QuestionType = ObjectiveQuestionType | SubjectiveQuestionType;
export type SearchMode = "all" | "question" | "answer";
export type OutputFormat = "full" | "brief" | "ids" | "count" | "raw";
export type MatchKind = "exact" | "field-segments" | "cross-field" | "partial";
export type HitFieldLabel =
  | "id"
  | "question"
  | "answer"
  | "choices"
  | "category"
  | "hints"
  | "explanation"
  | "review"
  | "source"
  | "tags";

export interface ParsedQuery {
  raw: string;
  norm: string;
  parts: string[];
  segments: string[];
}

export interface NormalizedWithMap {
  norm: string;
  charMap: Array<[number, number]>;
}

/**
 * Canonical JSONL question record (one object per line).
 * Supports objective (`single`, `multi`, `boolean`) and subjective (`fill`, `short`, `calc`)
 * questions with rich Markdown, LaTeX math, images/circuit SVGs, hints, explanation, and review.
 */
export interface JsonlQuestionRecord {
  id: string;
  type: QuestionType;
  question: string;
  choices: string[];
  /** Objective: sorted unique 0-based indices into `choices`. Subjective: non-empty string. */
  answer: number[] | string;
  category: string;
  duplicates?: number;
  examOnly?: boolean;
  altAnswers?: number[][] | string[];
  hints?: string[];
  explanation?: string;
  review?: string;
  source?: string;
  tags?: string[];
}

export interface PreparedQuestion extends JsonlQuestionRecord {
  lineno?: number;
  raw?: string;
  answerText: string;
  _id: string;
  _question: string;
  _answer: string;
  _category: string;
  _choices: string[];
  _hints?: string;
  _explanation?: string;
  _review?: string;
  _source?: string;
  _tags?: string;
  _all: string;
  _allNoCategory?: string;
}

export interface ParseBankResult {
  items: PreparedQuestion[];
}

export interface SearchOptions {
  mode?: SearchMode;
  types?: Iterable<QuestionType> | null;
  limit?: number;
  /** Override uniform-category suppression (`true` always searches category, `false` never searches category). */
  searchCategory?: boolean;
}

export interface MatchEvaluation {
  item: PreparedQuestion;
  rank: number;
  strength: number;
  coverRatio: number;
  hitRatio: number;
  hitLen: number;
  matchKind: MatchKind;
  hitFields: HitFieldLabel[];
  hitSegments: string[];
}

export interface HitCounts {
  question: number;
  answerOrChoice: number;
  category: number;
  extra: number;
}

export interface SearchResultSet {
  query: string;
  mode: SearchMode;
  total: number;
  shown: number;
  counts: HitCounts;
  shownCounts: HitCounts;
  categoryIgnored?: boolean;
  results: MatchEvaluation[];
}

export interface FormatOptions {
  format?: OutputFormat;
  color?: boolean;
}
