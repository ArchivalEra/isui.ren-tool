/**
 * Pure image slot & offline WebP/SVG encoding helpers for qbank-editor.
 * `fig:N` placeholders exist ONLY in editor memory so base64 payloads never freeze `<textarea>`.
 * Exported JSONL always expands `fig:N` back to canonical `data:image/...` or URL strings.
 */

import { encodeSvgDataUrl } from "qbank-search/web/rich.js";

const FIG_TOKEN_RE = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
const FIG_REF_RE = /^fig:(\d+)$/;

export function sanitizeAltText(raw) {
  return String(raw ?? "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\]/g, "）")
    .trim();
}

export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

export function estimateDataUrlBytes(dataUrl) {
  const s = String(dataUrl ?? "");
  const comma = s.indexOf(",");
  if (comma === -1) return s.length;
  const meta = s.slice(0, comma);
  const body = s.slice(comma + 1);
  if (/;base64/i.test(meta)) {
    const clean = body.replace(/\s+/g, "");
    const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
    return Math.max(0, Math.floor((clean.length * 3) / 4) - pad);
  }
  try {
    return decodeURIComponent(body).length;
  } catch {
    return body.length;
  }
}

export function inferDataUrlMime(dataUrl) {
  const m = /^data:([^;,]+)/i.exec(String(dataUrl ?? ""));
  return m ? m[1].toLowerCase() : "application/octet-stream";
}

export function isFigToken(rawSrc) {
  return FIG_REF_RE.test(String(rawSrc ?? "").trim());
}

export function registerImageSlot(slotMap, nextIdRef, entry) {
  const src = String(entry.src ?? "").trim();
  for (const [id, existing] of slotMap) {
    if (existing.src === src) return id;
  }
  const num = nextIdRef.value;
  nextIdRef.value += 1;
  const id = `fig:${num}`;
  slotMap.set(id, {
    id,
    src,
    alt: sanitizeAltText(entry.alt),
    mime: entry.mime || inferDataUrlMime(src),
    bytes: typeof entry.bytes === "number" ? entry.bytes : estimateDataUrlBytes(src),
    width: entry.width ?? null,
    height: entry.height ?? null,
    name: entry.name || "",
  });
  return id;
}

export function collapseDataImages(text, slotMap, nextIdRef) {
  const raw = String(text ?? "");
  if (!raw || !raw.includes("data:image/")) return raw;
  return raw.replace(FIG_TOKEN_RE, (full, alt, src) => {
    if (!String(src).startsWith("data:image/")) return full;
    const figId = registerImageSlot(slotMap, nextIdRef, { src, alt });
    return `![${alt}](${figId})`;
  });
}

export function expandFigureTokens(text, slotMap) {
  const raw = String(text ?? "");
  if (!raw || !raw.includes("fig:")) return raw;
  return raw.replace(FIG_TOKEN_RE, (full, alt, src) => {
    if (!isFigToken(src)) return full;
    const slot = slotMap.get(String(src).trim());
    if (!slot) return full;
    return `![${alt}](${slot.src})`;
  });
}

export function extractFigureRefs(text) {
  const refs = [];
  const raw = String(text ?? "");
  if (!raw) return refs;
  const re = new RegExp(FIG_TOKEN_RE.source, "g");
  let m;
  while ((m = re.exec(raw)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    const lineStart = raw.lastIndexOf("\n", start - 1) + 1;
    const nextNl = raw.indexOf("\n", end);
    const lineEnd = nextNl === -1 ? raw.length : nextNl;
    const fullLine = raw.slice(lineStart, lineEnd).trim();
    const standalone = fullLine === m[0].trim();
    refs.push({
      alt: m[1],
      src: m[2],
      start,
      end,
      standalone,
      isSlot: isFigToken(m[2]),
    });
  }
  return refs;
}

export function replaceFigureRef(text, ref, nextAlt, nextSrc, standalone) {
  const raw = String(text ?? "");
  const cleanAlt = sanitizeAltText(nextAlt);
  const cleanSrc = String(nextSrc ?? "").trim();
  const token = `![${cleanAlt}](${cleanSrc})`;
  const before = raw.slice(0, ref.start);
  const after = raw.slice(ref.end);
  if (standalone) {
    const pre = before && !before.endsWith("\n") ? "\n" : "";
    const post = after && !after.startsWith("\n") ? "\n" : "";
    return `${before}${pre}${token}${post}${after}`;
  }
  return `${before}${token}${after}`;
}

export function buildImageSnippet(alt, src, standalone, beforeText = "", afterText = "") {
  const cleanAlt = sanitizeAltText(alt);
  const cleanSrc = String(src ?? "").trim();
  const token = `![${cleanAlt}](${cleanSrc})`;
  if (!standalone) return token;
  const pre = beforeText && !beforeText.endsWith("\n") ? "\n" : "";
  const post = afterText && !afterText.startsWith("\n") ? "\n" : "";
  return `${pre}${token}${post}`;
}

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsText(file, "utf-8");
  });
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read image file"));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

function loadHtmlImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Failed to decode image"));
    img.src = src;
  });
}

/**
 * Convert an image `File` to an offline data URL.
 * - SVGs stay vector (`data:image/svg+xml;charset=utf-8,...` with `(` and `)` percent-encoded).
 * - Raster images default to WebP compression via `<canvas>` with configurable quality & max width.
 */
export async function encodeImageFile(file, opts = {}) {
  const { convertWebp = true, quality = 0.82, maxWidth = 960 } = opts;
  const originalBytes = file.size || 0;
  const name = file.name || "image";
  const isSvg = file.type === "image/svg+xml" || /\.svg$/i.test(name);

  if (isSvg) {
    const svgText = await readFileAsText(file);
    const dataUrl = encodeSvgDataUrl(svgText);
    return {
      dataUrl,
      mime: "image/svg+xml",
      originalBytes,
      bytes: estimateDataUrlBytes(dataUrl),
      width: null,
      height: null,
      name,
    };
  }

  const origDataUrl = await readFileAsDataUrl(file);
  if (!convertWebp || typeof document === "undefined") {
    return {
      dataUrl: origDataUrl,
      mime: inferDataUrlMime(origDataUrl),
      originalBytes,
      bytes: estimateDataUrlBytes(origDataUrl),
      width: null,
      height: null,
      name,
    };
  }

  const img = await loadHtmlImage(origDataUrl);
  const srcW = img.naturalWidth || img.width || 1;
  const srcH = img.naturalHeight || img.height || 1;
  const scale = maxWidth > 0 && srcW > maxWidth ? maxWidth / srcW : 1;
  const outW = Math.max(1, Math.round(srcW * scale));
  const outH = Math.max(1, Math.round(srcH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return {
      dataUrl: origDataUrl,
      mime: inferDataUrlMime(origDataUrl),
      originalBytes,
      bytes: estimateDataUrlBytes(origDataUrl),
      width: srcW,
      height: srcH,
      name,
    };
  }
  ctx.drawImage(img, 0, 0, outW, outH);
  const q = Math.min(0.98, Math.max(0.3, Number(quality) || 0.82));
  let webpUrl = "";
  try {
    webpUrl = canvas.toDataURL("image/webp", q);
  } catch {
    webpUrl = "";
  }
  const useWebp = webpUrl.startsWith("data:image/webp;");
  const finalUrl = useWebp ? webpUrl : origDataUrl;
  return {
    dataUrl: finalUrl,
    mime: inferDataUrlMime(finalUrl),
    originalBytes,
    bytes: estimateDataUrlBytes(finalUrl),
    width: useWebp ? outW : srcW,
    height: useWebp ? outH : srcH,
    name,
  };
}
