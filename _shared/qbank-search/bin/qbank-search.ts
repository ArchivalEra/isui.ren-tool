#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseArgs } from "node:util";
import {
  VALID_TYPES,
  formatResults,
  parseBankJsonl,
  searchBank,
} from "../src/index.ts";
import type {
  OutputFormat,
  ParseBankResult,
  QuestionType,
  SearchMode,
  SearchResultSet,
} from "../src/types.ts";

const HELP = `qbank-search (zero-dependency TypeScript / Node.js CLI for strict JSONL banks)

Usage:
  qbank-search [options] <query...>
  qbank-search --query-stdin [options] < queries.txt

Options:
  --bank <path>       Path to JSONL bank file (default ./bank.jsonl; .jsonl only)
  --query-stdin       Read queries line-by-line from stdin (ignores blank lines & # comments)
  --in <mode>         Search scope: all (default) | question | answer
  --type <type>       Filter by type (repeatable): single | multi | boolean | fill | short | calc
  --limit <n>         Max results per query (non-negative integer; 0 = all)
  --brief             Print IDs and answers only
  --ids               Print unique matching IDs only
  --count             Print query and hit count only
  --raw               Print raw JSONL lines
  --json              Print structured JSON results
  --no-color          Disable ANSI colors
  -h, --help          Show this help

Examples:
  qbank-search --bank ./bank.jsonl --type single "matrix"
  qbank-search --bank ./bank.jsonl --ids "q-0001" "ohm"
  qbank-search --bank ./bank.jsonl --json --in question "determinant"

Exit codes:
  0  ok
  1  argument, bank schema, or I/O error
`;

interface CliConfig {
  help: boolean;
  mode: SearchMode;
  limit: number;
  selected: OutputFormat | "json";
  bankPath: string;
  queries: string[];
  types: QuestionType[] | null;
  color: boolean;
}

function exitWith(message: string, code = 1): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

function readStdinLines(): string[] {
  if (process.stdin.isTTY) {
    process.stderr.write("(Enter queries one per line; press Ctrl-D to finish)\n");
  }
  return fs
    .readFileSync(0, "utf8")
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function resolveDefaultBank(): string {
  return path.resolve(process.cwd(), "bank.jsonl");
}

function loadBankFile(bankPath: string): ParseBankResult {
  if (!bankPath.toLowerCase().endsWith(".jsonl")) {
    throw new Error(`Only .jsonl bank files are supported: ${bankPath}`);
  }
  const raw = fs.readFileSync(bankPath, "utf8");
  return parseBankJsonl(raw);
}

function parseRawArgs() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        bank: { type: "string" },
        "query-stdin": { type: "boolean", default: false },
        in: { type: "string", default: "all" },
        type: { type: "string", multiple: true, default: [] },
        limit: { type: "string", default: "0" },
        brief: { type: "boolean", default: false },
        ids: { type: "boolean", default: false },
        count: { type: "boolean", default: false },
        raw: { type: "boolean", default: false },
        json: { type: "boolean", default: false },
        "no-color": { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    exitWith(`Invalid arguments: ${msg}\nRun with --help for usage.`);
  }
}

function collectQueries(positionals: string[], useStdin: boolean): string[] {
  const rawQueries = useStdin ? [...positionals, ...readStdinLines()] : [...positionals];
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const q of rawQueries) {
    const trimmed = q.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      unique.push(trimmed);
    }
  }
  return unique;
}

function idleHelpConfig(): CliConfig {
  return {
    help: true, mode: "all", limit: 0, selected: "full",
    bankPath: "", queries: [], types: null, color: false,
  };
}

function validateFormatFlags(values: Record<string, unknown>): OutputFormat | "json" {
  const formats = (["brief", "ids", "count", "raw", "json"] as const).filter((k) => Boolean(values[k]));
  if (formats.length > 1) {
    exitWith(`Output format flags are mutually exclusive: ${formats.map((k) => `--${k}`).join(", ")}`);
  }
  return formats[0] ?? "full";
}

function parseTypes(rawTypes: string[]): QuestionType[] | null {
  if (rawTypes.length === 0) return null;
  for (const t of rawTypes) {
    if (!VALID_TYPES.has(t as QuestionType)) {
      exitWith(`Invalid --type value: ${t} (expected single | multi | boolean | fill | short | calc)`);
    }
  }
  return rawTypes as QuestionType[];
}

function parseCliConfig(): CliConfig {
  const { values, positionals } = parseRawArgs();
  if (values.help) return idleHelpConfig();
  const mode = values.in as SearchMode;
  if (mode !== "all" && mode !== "question" && mode !== "answer") {
    exitWith(`Invalid --in value: ${String(values.in)} (expected all | question | answer)`);
  }
  if (!/^\d+$/.test(values.limit)) {
    exitWith(`Invalid --limit value: ${values.limit} (expected a non-negative integer)`);
  }
  const types = parseTypes(values.type);
  const selected = validateFormatFlags(values);
  const bankPath = values.bank ? path.resolve(values.bank) : resolveDefaultBank();
  if (!fs.existsSync(bankPath)) exitWith(`Bank file not found: ${bankPath} (specify with --bank)`);
  const queries = collectQueries(positionals, values["query-stdin"]);
  if (queries.length === 0) exitWith("No queries provided. Pass positional terms or --query-stdin.");
  return {
    help: false, mode, limit: Number.parseInt(values.limit, 10), selected,
    bankPath, queries, types,
    color: Boolean(process.stdout.isTTY) && !values["no-color"],
  };
}

function renderResults(resultSets: SearchResultSet[], config: CliConfig): string {
  if (config.selected === "json") {
    const payload = resultSets.map((rs) => ({
      ...rs,
      results: rs.results.map(({ item, ...meta }) => ({
        ...meta,
        item: {
          id: item.id,
          type: item.type,
          question: item.question,
          choices: item.choices,
          answer: item.answer,
          category: item.category,
          tags: item.tags,
          ...(item.duplicates !== undefined ? { duplicates: item.duplicates } : {}),
          ...(item.context !== undefined ? { context: item.context } : {}),
          ...(item.explanation !== undefined ? { explanation: item.explanation } : {}),
          ...(item.source !== undefined ? { source: item.source } : {}),
          ...(item.examOnly !== undefined ? { examOnly: item.examOnly } : {}),
          ...(item.altAnswers !== undefined ? { altAnswers: item.altAnswers } : {}),
        },
      })),
    }));
    return `${JSON.stringify(payload, null, 2)}\n`;
  }
  if (config.selected === "ids") {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const rs of resultSets) {
      for (const m of rs.results) {
        if (m.item.id && !seen.has(m.item.id)) {
          seen.add(m.item.id);
          ids.push(m.item.id);
        }
      }
    }
    return ids.length > 0 ? `${ids.join("\n")}\n` : "";
  }
  const blocks = resultSets.map((rs) =>
    formatResults(rs, { format: config.selected as OutputFormat, color: config.color }),
  );
  return `${blocks.join(config.selected === "count" ? "\n" : "\n\n")}\n`;
}

function main(): void {
  const config = parseCliConfig();
  if (config.help) {
    process.stdout.write(HELP);
    return;
  }
  let bank: ParseBankResult;
  try {
    bank = loadBankFile(config.bankPath);
  } catch (err) {
    exitWith(`Failed to load bank: ${err instanceof Error ? err.message : String(err)}`);
  }
  const resultSets = config.queries.map((q) =>
    searchBank(bank.items, q, { mode: config.mode, types: config.types, limit: config.limit }),
  );
  process.stdout.write(renderResults(resultSets, config));
}

main();
