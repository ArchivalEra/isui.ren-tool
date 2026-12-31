/**
 * Pure presentation module consuming structured results from `searchBank`.
 * Zero recomputation, zero CLI/TTY coupling.
 */

import { TYPE_LABELS, choiceKey, getCorrectOptionIndices, isSubjectiveType } from "./parser.ts";
import type {
  FormatOptions,
  HitCounts,
  MatchEvaluation,
  PreparedQuestion,
  SearchResultSet,
} from "./types.ts";

const VALID_FORMATS = new Set<string>(["full", "brief", "ids", "count", "raw"]);

const C_DIM = "\x1b[2m";
const C_HEAD = "\x1b[36m";
const C_ID = "\x1b[33m";
const C_OK = "\x1b[1;32m";
const C_OFF = "\x1b[0m";

function paint(text: string, code: string, color: boolean): string {
  return color ? `${code}${text}${C_OFF}` : text;
}

function formatStrengthTag(match: MatchEvaluation): string {
  if (match.matchKind === "exact") return "";
  if (match.matchKind === "cross-field") return ` cross-field ${match.strength}%`;
  if (match.matchKind === "field-segments") return ` segments ${match.strength}%`;
  return ` match ${match.strength}%`;
}

function formatBreakdown(counts: HitCounts, total: number): string {
  if (counts.question === total) return "";
  const parts: string[] = [];
  if (counts.question > 0) parts.push(`question ${counts.question}`);
  if (counts.answerOrChoice > 0) parts.push(`answer/choice ${counts.answerOrChoice}`);
  if (counts.category > 0) parts.push(`category only ${counts.category}`);
  if (counts.extra > 0) parts.push(`extra ${counts.extra}`);
  return parts.length > 0 ? ` (${parts.join(" · ")})` : "";
}

function formatChoices(item: PreparedQuestion, color: boolean): string {
  if (item.type === "boolean" || isSubjectiveType(item.type)) return "";
  const correctIndices = getCorrectOptionIndices(item);
  const cells = item.choices.map((opt, idx) => {
    const hit = correctIndices.has(idx);
    const label = `${hit ? "[✓]" : "[ ]"} ${choiceKey(idx)}. ${opt}`;
    return paint(label, hit ? C_OK : C_DIM, color);
  });
  return `    ${cells.join("   ")}`;
}

function serializeRecord(item: PreparedQuestion): string {
  const {
    id, type, question, choices, answer, category, tags,
    duplicates, hints, explanation, review, source, examOnly, altAnswers,
  } = item;
  return JSON.stringify({
    id,
    type,
    question,
    choices,
    answer,
    category,
    ...(tags !== undefined ? { tags } : {}),
    ...(duplicates !== undefined ? { duplicates } : {}),
    ...(hints !== undefined ? { hints } : {}),
    ...(explanation !== undefined ? { explanation } : {}),
    ...(review !== undefined ? { review } : {}),
    ...(source !== undefined ? { source } : {}),
    ...(examOnly !== undefined ? { examOnly } : {}),
    ...(altAnswers !== undefined ? { altAnswers } : {}),
  });
}

function formatMatchLines(match: MatchEvaluation, format: string, color: boolean): string[] {
  const { item } = match;
  if (format === "raw") {
    return [item.raw ?? serializeRecord(item)];
  }
  const flag = item.examOnly ? " [exam-only · verify]" : "";
  const weak = formatStrengthTag(match);
  if (format === "brief") {
    return [paint(`  ${item.id}  → ${item.answerText}${weak}${flag}`, C_OK, color)];
  }
  const cat = item.category || "Uncategorized";
  const onlyQuestion = match.hitFields.length === 1 && match.hitFields[0] === "question";
  const hitTag = onlyQuestion ? "" : ` · matched ${match.hitFields.join("/")}`;
  const typeLabel = TYPE_LABELS[item.type] ?? item.type;
  const meta = `${typeLabel} · ${cat}${hitTag}${weak}${flag}`;
  const header = color
    ? `  ${paint(item.id, C_ID, true)}  ${paint(meta, C_DIM, true)}`
    : `  ${item.id}  ${meta}`;
  const out = [header, `    ${item.question}`, paint(`  → ${item.answerText}`, C_OK, color)];
  const choiceLine = formatChoices(item, color);
  if (choiceLine) out.push(choiceLine);
  return out;
}

/**
 * Render a `searchBank()` result object to text.
 */
export function formatResults(
  resultSet: SearchResultSet,
  options: FormatOptions = {},
): string {
  const { format = "full", color = false } = options;
  if (!VALID_FORMATS.has(format)) {
    throw new RangeError(
      `Invalid format: ${format}. Expected full, brief, ids, count, or raw.`,
    );
  }
  const { query, total, shown, counts, results } = resultSet;
  if (format === "count") return `${query}\t${total}`;
  if (format === "ids") return results.map((m) => m.item.id).join("\n");
  if (total === 0) return paint(`▌ ${query}  -- no matches`, C_DIM, color);

  const summary = `${total} matches${shown < total ? `, showing ${shown}` : ""}${formatBreakdown(counts, total)}`;
  const lines = [
    color ? `${paint(`▌ ${query}`, C_HEAD, true)}  ${paint(summary, C_DIM, true)}` : `▌ ${query}  ${summary}`,
  ];
  for (const match of results) {
    lines.push(...formatMatchLines(match, format, color));
  }
  return lines.join("\n");
}
