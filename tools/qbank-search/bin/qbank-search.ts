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

const HELP = `题库检索（零依赖 TypeScript / Node.js CLI，仅支持 JSONL 题库）

用法:
  qbank-search [选项] <关键词...>
  qbank-search --query-stdin [选项] < queries.txt

选项:
  --bank <path>       JSONL 题库路径（默认 ./data/labor-bank.jsonl；仅接受 .jsonl）
  --query-stdin       从标准输入逐行读取查询（忽略空行和 # 注释）
  --in <mode>         搜索范围: all（题干+答案+选项+类别，默认）| question | answer
  --type <type>       按题型过滤，可重复指定: single | multi | boolean
  --limit <n>         每个查询最多显示条数（非负整数；0=全部，默认）
  --brief             只输出编号与答案（与以下格式选项互斥）
  --ids               只输出编号（多查询自动去重）
  --count             只输出每个查询的命中数
  --raw               输出原始 JSONL 行
  --json              输出结构化 JSON 结果
  --no-color          禁用 ANSI 颜色
  -h, --help          显示帮助

示例:
  qbank-search --type single "劳动教育"
  qbank-search --ids "N+1" "经济补偿"
  qbank-search --json --in question "光盘行动"

真源与产物:
  题库契约: ./data/labor-bank.schema.json（Draft 2020-12）
  默认题库: ./data/labor-bank.jsonl
  构建命令: npm run build（输出 dist-node/* 与 dist/tool/；无独立 HTML）
  退出码:   0 正常 | 1 参数/题库/IO 错误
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
    process.stderr.write("（逐行输入题干，Ctrl-D 结束）\n");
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
  return path.resolve(process.cwd(), "data/labor-bank.jsonl");
}

function loadBankFile(bankPath: string): ParseBankResult {
  if (!bankPath.toLowerCase().endsWith(".jsonl")) {
    throw new Error(`仅支持 .jsonl 题库文件: ${bankPath}`);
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
    exitWith(`参数错误: ${msg}\n使用 --help 查看用法。`);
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
    exitWith(`输出选项互斥，不能同时指定: ${formats.map((k) => `--${k}`).join(", ")}`);
  }
  return formats[0] ?? "full";
}

function parseTypes(rawTypes: string[]): QuestionType[] | null {
  if (rawTypes.length === 0) return null;
  for (const t of rawTypes) {
    if (!VALID_TYPES.has(t as QuestionType)) {
      exitWith(`无效的 --type 参数: ${t}（仅允许 single | multi | boolean）`);
    }
  }
  return rawTypes as QuestionType[];
}

function parseCliConfig(): CliConfig {
  const { values, positionals } = parseRawArgs();
  if (values.help) return idleHelpConfig();
  const mode = values.in as SearchMode;
  if (mode !== "all" && mode !== "question" && mode !== "answer") {
    exitWith(`无效的 --in 参数: ${String(values.in)}（可选 all | question | answer）`);
  }
  if (!/^\d+$/.test(values.limit)) {
    exitWith(`无效的 --limit 参数: ${values.limit}（需要非负整数）`);
  }
  const types = parseTypes(values.type);
  const selected = validateFormatFlags(values);
  const bankPath = values.bank ? path.resolve(values.bank) : resolveDefaultBank();
  if (!fs.existsSync(bankPath)) exitWith(`找不到题库: ${bankPath}（用 --bank 指定）`);
  const queries = collectQueries(positionals, values["query-stdin"]);
  if (queries.length === 0) exitWith("没有查询。用位置参数或 --query-stdin 传入。");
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
    exitWith(`读取题库失败: ${err instanceof Error ? err.message : String(err)}`);
  }
  const resultSets = config.queries.map((q) =>
    searchBank(bank.items, q, { mode: config.mode, types: config.types, limit: config.limit }),
  );
  process.stdout.write(renderResults(resultSets, config));
}

main();
