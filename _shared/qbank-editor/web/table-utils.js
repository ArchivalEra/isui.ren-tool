/**
 * Pure bidirectional GFM pipe-table & LaTeX matrix helpers for qbank-editor.
 * Reuses `splitTableCells`, `isTableSeparatorRow`, `parseTableAlignments` from
 * `qbank-search/web/rich.js` so edited tables match preview & search parsing 1:1.
 */

import { isTableSeparatorRow, parseTableAlignments, splitTableCells } from "qbank-search/web/rich.js";

export function createEmptyTable(rows = 2, cols = 3) {
  const safeCols = Math.max(1, Math.min(12, Math.floor(cols) || 3));
  const safeRows = Math.max(1, Math.min(40, Math.floor(rows) || 2));
  return {
    headers: Array.from({ length: safeCols }, (_, i) => `Col ${i + 1}`),
    aligns: Array.from({ length: safeCols }, () => "left"),
    rows: Array.from({ length: safeRows }, () => Array.from({ length: safeCols }, () => "")),
  };
}

export function escapeTableCell(raw) {
  const s = String(raw ?? "").replace(/\r\n?/g, "\n").replace(/\n+/g, " ").trim();
  let out = "";
  let inCode = false;
  let inDollar = false;
  let inParenMath = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (ch === "\\" && i + 1 < s.length) {
      if (s[i + 1] === "(" && !inCode && !inDollar) inParenMath = true;
      else if (s[i + 1] === ")" && inParenMath) inParenMath = false;
      out += ch + s[i + 1];
      i += 1;
      continue;
    }
    if (ch === "`" && !inDollar && !inParenMath) {
      inCode = !inCode;
      out += ch;
      continue;
    }
    if (ch === "$" && !inCode && !inParenMath) {
      inDollar = !inDollar;
      out += ch;
      continue;
    }
    if (ch === "|" && !inCode && !inDollar && !inParenMath) {
      out += "\\|";
      continue;
    }
    out += ch;
  }
  return out;
}

function alignToSep(align) {
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  return "---";
}

function alignFromClass(cls) {
  if (cls === "align-center") return "center";
  if (cls === "align-right") return "right";
  return "left";
}

export function serializeMarkdownTable(model) {
  const colCount = Math.max(1, model.headers.length);
  const padRow = (cells) =>
    Array.from({ length: colCount }, (_, i) => escapeTableCell(cells[i] ?? ""));
  const headerLine = `| ${padRow(model.headers).join(" | ")} |`;
  const sepLine = `| ${Array.from({ length: colCount }, (_, i) => alignToSep(model.aligns[i])).join(" | ")} |`;
  const bodyLines = (model.rows || []).map((row) => `| ${padRow(row).join(" | ")} |`);
  return [headerLine, sepLine, ...bodyLines].join("\n");
}

export function parseMarkdownTableLines(lines) {
  if (!Array.isArray(lines) || lines.length < 2) return null;
  if (!lines[0].includes("|") || !lines[1].includes("|") || !isTableSeparatorRow(lines[1])) {
    return null;
  }
  const headers = splitTableCells(lines[0]);
  const aligns = parseTableAlignments(lines[1]).map(alignFromClass);
  const colCount = Math.max(1, headers.length, aligns.length);
  while (headers.length < colCount) headers.push(`Col ${headers.length + 1}`);
  while (aligns.length < colCount) aligns.push("left");
  const rows = lines.slice(2).map((line) => {
    const cells = splitTableCells(line);
    return Array.from({ length: colCount }, (_, i) => cells[i] ?? "");
  });
  return {
    headers: headers.slice(0, colCount),
    aligns: aligns.slice(0, colCount),
    rows: rows.length > 0 ? rows : [Array.from({ length: colCount }, () => "")],
  };
}

/**
 * Find the GFM pipe table covering `cursorPos` inside `text`, if any.
 * Returns `{ start, end, lines, model }` using character offsets suitable for direct replacement.
 */
export function findTableAtCursor(text, cursorPos) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!raw) return null;
  const lines = raw.split("\n");
  const offsets = [];
  let pos = 0;
  for (const ln of lines) {
    offsets.push([pos, pos + ln.length]);
    pos += ln.length + 1;
  }

  let i = 0;
  while (i < lines.length) {
    if (
      lines[i].includes("|") &&
      i + 1 < lines.length &&
      lines[i + 1].includes("|") &&
      isTableSeparatorRow(lines[i + 1])
    ) {
      const firstLine = i;
      let lastLine = i + 1;
      while (lastLine + 1 < lines.length && lines[lastLine + 1].trim() && lines[lastLine + 1].includes("|")) {
        lastLine += 1;
      }
      const start = offsets[firstLine][0];
      const end = offsets[lastLine][1];
      if (cursorPos >= start && cursorPos <= end) {
        const blockLines = lines.slice(firstLine, lastLine + 1);
        const model = parseMarkdownTableLines(blockLines);
        if (model) return { start, end, lines: blockLines, model };
      }
      i = lastLine + 1;
      continue;
    }
    i += 1;
  }
  return null;
}

/**
 * Parse clipboard content from Excel / Feishu / Google Sheets / Word (`text/html` table or TSV).
 */
export function parseClipboardTable(plainText, htmlText = "") {
  if (htmlText && typeof DOMParser === "function" && /<table[\s>]/i.test(htmlText)) {
    try {
      const doc = new DOMParser().parseFromString(htmlText, "text/html");
      const table = doc.querySelector("table");
      if (table) {
        const matrix = [];
        for (const tr of table.querySelectorAll("tr")) {
          const cells = [];
          for (const cell of tr.querySelectorAll("th, td")) {
            cells.push((cell.textContent ?? "").replace(/\s+/g, " ").trim());
          }
          if (cells.length > 0) matrix.push(cells);
        }
        if (matrix.length > 0) return matrixToTableModel(matrix);
      }
    } catch {
      // fall through to plain text parser
    }
  }

  const raw = String(plainText ?? "").replace(/\r\n?/g, "\n").trim();
  if (!raw) return null;
  const lines = raw.split("\n").filter((l) => l.length > 0);
  if (lines.length === 0) return null;

  // Already a markdown pipe table
  if (lines.length >= 2 && isTableSeparatorRow(lines[1])) {
    const parsed = parseMarkdownTableLines(lines);
    if (parsed) return parsed;
  }

  const delimiter = lines.some((l) => l.includes("\t")) ? "\t" : ",";
  const matrix = lines.map((ln) => ln.split(delimiter).map((c) => c.trim()));
  return matrixToTableModel(matrix);
}

function matrixToTableModel(matrix) {
  const colCount = matrix.reduce((m, row) => Math.max(m, row.length), 1);
  const pad = (row) => Array.from({ length: colCount }, (_, i) => row[i] ?? "");
  const headers = pad(matrix[0]).map((c, i) => c || `Col ${i + 1}`);
  const aligns = Array.from({ length: colCount }, () => "left");
  const rows = matrix.length > 1 ? matrix.slice(1).map(pad) : [Array.from({ length: colCount }, () => "")];
  return { headers, aligns, rows };
}

export function transposeTable(model) {
  const matrix = [model.headers, ...model.rows];
  const rowCount = matrix.length;
  const colCount = model.headers.length;
  const transposed = Array.from({ length: colCount }, (_, c) =>
    Array.from({ length: rowCount }, (_, r) => matrix[r]?.[c] ?? ""),
  );
  return {
    headers: transposed[0] ?? ["Col 1"],
    aligns: Array.from({ length: rowCount }, () => "left"),
    rows: transposed.length > 1 ? transposed.slice(1) : [Array.from({ length: rowCount }, () => "")],
  };
}

export function buildMatrixLatex(rows, cols, env = "pmatrix", cells = null) {
  const rCount = Math.max(1, Math.min(10, Math.floor(rows) || 2));
  const cCount = Math.max(1, Math.min(10, Math.floor(cols) || 2));
  const safeEnv = ["pmatrix", "bmatrix", "vmatrix", "Bmatrix", "Vmatrix", "matrix"].includes(env)
    ? env
    : "pmatrix";
  const body = Array.from({ length: rCount }, (_, r) =>
    Array.from({ length: cCount }, (_, c) => {
      const val = cells?.[r]?.[c];
      return typeof val === "string" && val.trim() ? val.trim() : `${r + 1}${c + 1}`;
    }).join(" & "),
  ).join(" \\\\ ");
  return `$$\\begin{${safeEnv}} ${body} \\end{${safeEnv}}$$`;
}
