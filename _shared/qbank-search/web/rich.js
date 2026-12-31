/**
 * Pure, zero-dependency rich-content renderer shared by qbank-search and qbank-editor.
 * Uses DOM APIs only (zero HTML string sinks, zero inline style writes, zero globals).
 * Supports KaTeX math (`$...$`, `$$...$$`, `\(...\)`, `\[...\]`), GFM pipe tables,
 * fenced code blocks, bold, inline code, and safe standalone/inline images.
 *
 * Optional `opts` hooks:
 * - `highlight(parent, text)`: append plain text with custom search highlighting.
 * - `isHit(tex)`: return true if a math formula matches an active query.
 * - `onImageClick(safeSrc, alt, rawSrc)`: handle image clicks (e.g. lightbox / edit).
 * - `resolveImageSrc(rawSrc)`: map editor placeholders (e.g. `fig:1`) before validation.
 * - `t(key, vars)`: optional localizer for `card.blockedImage`, `card.blockedImageAlt`, and `card.tableAria`.
 */

export const DATA_IMG_RE =
  /^data:image\/(?:webp|png|jpeg|jpg|gif|svg\+xml);(?:base64,[A-Za-z0-9+/=\s]+|charset=utf-8,[^#]+)$/i;

export const STANDALONE_IMG_RE = /^!\[([^\]]*)\]\(([^)\s]+)\)$/;

export function encodeSvgDataUrl(svgText) {
  const encoded = encodeURIComponent(String(svgText ?? ""))
    .replace(/\(/g, "%28")
    .replace(/\)/g, "%29");
  return `data:image/svg+xml;charset=utf-8,${encoded}`;
}

export function safeImageUrl(rawUrl) {
  const url = String(rawUrl ?? "").trim();
  if (!url || /[\x00-\x1f\x7f]/.test(url)) return null;
  if (url.startsWith("data:")) {
    return DATA_IMG_RE.test(url) ? url : null;
  }
  if (url.startsWith("//")) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) {
    return /^https?:\/\//i.test(url) ? url : null;
  }
  return url;
}

function appendPlain(parent, text, opts) {
  const raw = String(text ?? "");
  if (!raw) return;
  if (opts && typeof opts.highlight === "function") {
    opts.highlight(parent, raw);
  } else {
    parent.appendChild(document.createTextNode(raw));
  }
}

function resolveImageUrl(rawUrl, opts) {
  const mapped =
    opts && typeof opts.resolveImageSrc === "function" ? opts.resolveImageSrc(rawUrl) : rawUrl;
  return safeImageUrl(mapped);
}

export function renderMathNode(tex, displayMode, opts) {
  const wrap = document.createElement(displayMode ? "div" : "span");
  wrap.className = displayMode
    ? "math-display katex-scroll-container qbank-math-display"
    : "qbank-math-inline";
  if (opts && typeof opts.isHit === "function" && opts.isHit(tex)) {
    wrap.classList.add("qbank-math-hit");
  }
  const katexApi =
    globalThis.katex || (typeof window !== "undefined" ? window.katex : undefined);
  if (katexApi && typeof katexApi.render === "function") {
    try {
      katexApi.render(tex, wrap, {
        displayMode,
        throwOnError: false,
        trust: false,
        strict: "ignore",
      });
      return wrap;
    } catch (err) {
      console.warn("KaTeX render failed:", tex, err);
    }
  }
  const fallback = document.createElement("code");
  fallback.className = "qbank-math-fallback";
  fallback.textContent = displayMode ? `$$${tex}$$` : `$${tex}$`;
  wrap.appendChild(fallback);
  return wrap;
}

function richLabel(opts, key, vars, fallback) {
  if (opts && typeof opts.t === "function") {
    const val = opts.t(key, vars);
    if (typeof val === "string" && val && val !== key) return val;
  }
  return fallback;
}

export function makeImageEl(src, alt, isInline, opts) {
  const safe = resolveImageUrl(src, opts);
  if (!safe) {
    const blocked = document.createElement("span");
    blocked.className = "qbank-img-blocked";
    blocked.textContent = alt
      ? richLabel(opts, "card.blockedImageAlt", { alt }, `[Blocked unsafe image: ${alt}]`)
      : richLabel(opts, "card.blockedImage", undefined, "[Blocked unsafe image]");
    return blocked;
  }
  const img = document.createElement("img");
  img.src = safe;
  img.alt = alt || "";
  img.loading = "lazy";
  img.decoding = "async";
  if (isInline) img.className = "qbank-inline-img";
  if (opts && typeof opts.onImageClick === "function") {
    img.addEventListener("click", () => opts.onImageClick(safe, alt, src));
  }
  return img;
}

export function makeFigureEl(src, alt, opts) {
  const safe = resolveImageUrl(src, opts);
  if (!safe) {
    return makeImageEl(src, alt, true, opts);
  }
  const fig = document.createElement("figure");
  fig.className = "qbank-figure";
  fig.appendChild(makeImageEl(src, alt, false, opts));
  if (alt) {
    const cap = document.createElement("figcaption");
    cap.textContent = alt;
    fig.appendChild(cap);
  }
  return fig;
}

function findInlineDollarClose(text, start) {
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "$") {
      if (i === start) return -1;
      if (/\s/.test(text[i - 1])) continue;
      if (i + 1 < text.length && /\d/.test(text[i + 1])) continue;
      return i;
    }
  }
  return -1;
}

function findDelimClose(text, closeToken, start) {
  let i = start;
  while (i < text.length) {
    if (text[i] === "\\" && closeToken !== "\\)" && closeToken !== "\\]") {
      i += 2;
      continue;
    }
    if (text.startsWith(closeToken, i)) return i;
    i += 1;
  }
  return -1;
}

export function appendInline(parent, text, opts) {
  const s = String(text ?? "");
  let i = 0;
  let buf = "";

  const flush = () => {
    if (buf) {
      appendPlain(parent, buf, opts);
      buf = "";
    }
  };

  while (i < s.length) {
    // Escaped markdown/math punctuation
    if (
      s[i] === "\\" &&
      i + 1 < s.length &&
      (s[i + 1] === "$" || s[i + 1] === "`" || s[i + 1] === "*")
    ) {
      buf += s[i + 1];
      i += 2;
      continue;
    }

    // Inline code `...`
    if (s[i] === "`") {
      const end = s.indexOf("`", i + 1);
      if (end !== -1) {
        flush();
        const code = document.createElement("code");
        code.className = "qbank-inline-code";
        appendPlain(code, s.slice(i + 1, end), opts);
        parent.appendChild(code);
        i = end + 1;
        continue;
      }
    }

    // Inline image ![alt](src)
    if (s[i] === "!" && s[i + 1] === "[") {
      const altEnd = s.indexOf("]", i + 2);
      if (altEnd !== -1 && s[altEnd + 1] === "(") {
        const urlEnd = s.indexOf(")", altEnd + 2);
        if (urlEnd !== -1) {
          flush();
          parent.appendChild(
            makeImageEl(s.slice(altEnd + 2, urlEnd), s.slice(i + 2, altEnd), true, opts),
          );
          i = urlEnd + 1;
          continue;
        }
      }
    }

    // Display math $$...$$ or \[...\]
    if (s.startsWith("$$", i)) {
      const end = findDelimClose(s, "$$", i + 2);
      if (end !== -1) {
        flush();
        parent.appendChild(renderMathNode(s.slice(i + 2, end).trim(), true, opts));
        i = end + 2;
        continue;
      }
    }
    if (s.startsWith("\\[", i)) {
      const end = findDelimClose(s, "\\]", i + 2);
      if (end !== -1) {
        flush();
        parent.appendChild(renderMathNode(s.slice(i + 2, end).trim(), true, opts));
        i = end + 2;
        continue;
      }
    }

    // Inline math \(...\)
    if (s.startsWith("\\(", i)) {
      const end = findDelimClose(s, "\\)", i + 2);
      if (end !== -1) {
        flush();
        parent.appendChild(renderMathNode(s.slice(i + 2, end).trim(), false, opts));
        i = end + 2;
        continue;
      }
    }

    // Inline math $...$ (Pandoc-style guard against currency like "$5 and $10")
    if (s[i] === "$" && s[i + 1] !== "$" && i + 1 < s.length && !/\s/.test(s[i + 1])) {
      const prev = i > 0 ? s[i - 1] : "";
      if (!/\d/.test(prev)) {
        const end = findInlineDollarClose(s, i + 1);
        if (end !== -1) {
          flush();
          parent.appendChild(renderMathNode(s.slice(i + 1, end).trim(), false, opts));
          i = end + 1;
          continue;
        }
      }
    }

    // Bold **...**
    if (s.startsWith("**", i)) {
      const end = s.indexOf("**", i + 2);
      if (end !== -1 && end > i + 2) {
        flush();
        const strong = document.createElement("strong");
        appendInline(strong, s.slice(i + 2, end), opts);
        parent.appendChild(strong);
        i = end + 2;
        continue;
      }
    }

    buf += s[i];
    i += 1;
  }

  flush();
}

export function splitTableCells(line) {
  let trimmed = String(line ?? "").trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) trimmed = trimmed.slice(0, -1);

  const cells = [];
  let cur = "";
  let inCode = false;
  let inDollar = false;
  let inParenMath = false;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length) {
      if (trimmed[i + 1] === "|" && !inCode && !inDollar && !inParenMath) {
        cur += "|";
        i += 1;
        continue;
      }
      if (trimmed[i + 1] === "(" && !inCode && !inDollar) inParenMath = true;
      else if (trimmed[i + 1] === ")" && inParenMath) inParenMath = false;
      cur += ch + trimmed[i + 1];
      i += 1;
      continue;
    }
    if (ch === "`" && !inDollar && !inParenMath) {
      inCode = !inCode;
      cur += ch;
      continue;
    }
    if (ch === "$" && !inCode && !inParenMath) {
      inDollar = !inDollar;
      cur += ch;
      continue;
    }
    if (ch === "|" && !inCode && !inDollar && !inParenMath) {
      cells.push(cur.trim());
      cur = "";
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

export function isTableSeparatorRow(line) {
  const cells = splitTableCells(line);
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export function parseTableAlignments(line) {
  return splitTableCells(line).map((c) => {
    if (c.startsWith(":") && c.endsWith(":")) return "align-center";
    if (c.endsWith(":")) return "align-right";
    return "align-left";
  });
}

export function buildTableEl(headerLine, sepLine, bodyLines, opts) {
  const wrap = document.createElement("div");
  wrap.className = "table-scroll-container t-matrix qbank-table-wrap";
  wrap.setAttribute("role", "region");
  wrap.setAttribute("aria-label", richLabel(opts, "card.tableAria", undefined, "Question table"));
  wrap.setAttribute("tabindex", "0");
  const table = document.createElement("table");
  table.className = "qbank-table";

  const aligns = parseTableAlignments(sepLine);
  const thead = document.createElement("thead");
  const hrow = document.createElement("tr");
  splitTableCells(headerLine).forEach((cell, idx) => {
    const th = document.createElement("th");
    th.className = aligns[idx] || "align-left";
    appendInline(th, cell, opts);
    hrow.appendChild(th);
  });
  thead.appendChild(hrow);
  table.appendChild(thead);

  const tbody = document.createElement("tbody");
  for (const line of bodyLines) {
    const tr = document.createElement("tr");
    const cells = splitTableCells(line);
    for (let idx = 0; idx < aligns.length; idx += 1) {
      const td = document.createElement("td");
      td.className = aligns[idx] || "align-left";
      appendInline(td, cells[idx] ?? "", opts);
      tr.appendChild(td);
    }
    tbody.appendChild(tr);
  }
  table.appendChild(tbody);
  wrap.appendChild(table);
  return wrap;
}

export function appendRichBlock(parent, text, opts) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  if (!raw) return;

  const container = document.createElement("div");
  container.className = "qbank-rich";

  const lines = raw.split("\n");
  let i = 0;
  let paraLines = [];

  const flushPara = () => {
    if (paraLines.length === 0) return;
    const p = document.createElement("p");
    p.className = "qbank-rich-p";
    paraLines.forEach((ln, idx) => {
      if (idx > 0) p.appendChild(document.createElement("br"));
      appendInline(p, ln, opts);
    });
    container.appendChild(p);
    paraLines = [];
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      flushPara();
      i += 1;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^```([^\s`]*)\s*$/.exec(trimmed);
    if (fenceMatch) {
      flushPara();
      const lang = fenceMatch[1] || "";
      const codeLines = [];
      i += 1;
      while (i < lines.length && !/^```\s*$/.test(lines[i].trim())) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const pre = document.createElement("pre");
      pre.className = "qbank-code";
      const code = document.createElement("code");
      if (lang) code.setAttribute("data-lang", lang);
      appendPlain(code, codeLines.join("\n"), opts);
      pre.appendChild(code);
      container.appendChild(pre);
      continue;
    }

    // Standalone display math block $$...$$ or \[...\]
    if (trimmed.startsWith("$$")) {
      const sameLineEnd = trimmed.indexOf("$$", 2);
      if (sameLineEnd !== -1 && sameLineEnd === trimmed.length - 2) {
        flushPara();
        container.appendChild(renderMathNode(trimmed.slice(2, sameLineEnd).trim(), true, opts));
        i += 1;
        continue;
      }
      if (trimmed === "$$") {
        flushPara();
        const mathLines = [];
        i += 1;
        while (i < lines.length && lines[i].trim() !== "$$") {
          mathLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        container.appendChild(renderMathNode(mathLines.join("\n").trim(), true, opts));
        continue;
      }
    }
    if (trimmed.startsWith("\\[")) {
      if (trimmed.endsWith("\\]") && trimmed.length >= 4) {
        flushPara();
        container.appendChild(renderMathNode(trimmed.slice(2, -2).trim(), true, opts));
        i += 1;
        continue;
      }
      if (trimmed === "\\[") {
        flushPara();
        const mathLines = [];
        i += 1;
        while (i < lines.length && lines[i].trim() !== "\\]") {
          mathLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        container.appendChild(renderMathNode(mathLines.join("\n").trim(), true, opts));
        continue;
      }
    }

    // Markdown pipe table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      lines[i + 1].includes("|") &&
      isTableSeparatorRow(lines[i + 1])
    ) {
      flushPara();
      const headerLine = line;
      const sepLine = lines[i + 1];
      const bodyLines = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        bodyLines.push(lines[i]);
        i += 1;
      }
      container.appendChild(buildTableEl(headerLine, sepLine, bodyLines, opts));
      continue;
    }

    // Standalone image / circuit diagram
    const imgMatch = STANDALONE_IMG_RE.exec(trimmed);
    if (imgMatch) {
      flushPara();
      container.appendChild(makeFigureEl(imgMatch[2], imgMatch[1], opts));
      i += 1;
      continue;
    }

    paraLines.push(line);
    i += 1;
  }

  flushPara();
  parent.appendChild(container);
}
