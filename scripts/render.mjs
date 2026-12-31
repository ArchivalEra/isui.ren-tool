/**
 * HTML renderer for isui.ren/tool/ powered by shirone-reader (MIT)
 * and the single-source-of-truth nav-structure.mjs model (S26-1 pattern).
 * Zero cross-site navigation; zero external runtime requests.
 */

import { escapeHtml, renderToolShell } from "../_shared/shirone-reader/src/shell.mjs";
import {
  CATEGORY_LABELS,
  SITE_TITLE,
  SITE_URL,
  buildBreadcrumbs,
  buildNavModel,
  canonicalUrlOf,
  renderBreadcrumbsHtml,
  renderNavHtml,
  rootRelOf,
  sitePathOf,
  stampBrandIcon,
  stampChromeButtons,
  stampThemeBoot,
} from "./nav-structure.mjs";

export { CATEGORY_LABELS, SITE_TITLE, SITE_URL, escapeHtml };

export const STATUS_LABELS = {
  ready: "ready",
  beta: "beta",
  wip: "wip",
};

export const REPO_URL = "https://github.com/ArchivalEra/isui.ren-tool";

export function formatUtcTimestamp(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso ?? "");
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function safeHref(raw) {
  const trimmed = String(raw || "").trim();
  if (/^(?:javascript|vbscript|data):/i.test(trimmed)) return "#";
  return escapeHtml(trimmed);
}

function renderInline(raw) {
  const tokens = [];
  const stash = (html) => {
    const key = `\u0000T${tokens.length}\u0000`;
    tokens.push(html);
    return key;
  };
  let s = String(raw ?? "");
  s = s.replace(/`([^`\n]+)`/g, (_, code) => stash(`<code>${escapeHtml(code)}</code>`));
  s = escapeHtml(s);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, href) => `<a href="${safeHref(href)}">${label}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  return s.replace(/\u0000T(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

function slugify(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/<[^>]+>/g, "")
    .replace(/[^\w\u4e00-\u9fa5-]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function renderCodeBlock(lang, lines) {
  const code = escapeHtml(lines.join("\n"));
  const cls = lang ? ` class="language-${escapeHtml(lang)}"` : "";
  const label = lang ? `<span class="code-lang">${escapeHtml(lang)}</span>` : "";
  return `<div class="code-fence-wrapper"><div class="code-fence-header">${label}<button class="copy-btn" type="button">Copy</button></div><pre><code${cls}>${code}</code></pre></div>`;
}

/** Minimal zero-dependency Markdown renderer (headings, quotes, nested lists, fenced code, inline). */
export function renderMarkdown(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }

    const fence = /^```([^\s`]*)\s*$/.exec(line);
    if (fence) {
      const lang = fence[1];
      const buf = [];
      i++;
      while (i < lines.length && !/^```\s*$/.test(lines[i])) {
        buf.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      out.push(renderCodeBlock(lang, buf));
      continue;
    }

    const heading = /^(#{1,6})\s+(.+?)\s*$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const id = slugify(heading[2]);
      const idAttr = id ? ` id="${escapeHtml(id)}"` : "";
      out.push(`<h${level}${idAttr}>${renderInline(heading[2])}</h${level}>`);
      i++;
      continue;
    }

    if (/^>\s?/.test(line)) {
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      out.push(`<blockquote>${renderMarkdown(buf.join("\n"))}</blockquote>`);
      continue;
    }

    if (/^(\s*)[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && lines[i].trim()) {
        const liMatch = /^(\s*)[-*]\s+(.*)$/.exec(lines[i]);
        if (liMatch) {
          const indent = liMatch[1].length;
          items.push({ indent, blocks: [liMatch[2]] });
          i++;
          continue;
        }
        const fenceInList = /^(\s*)```([^\s`]*)\s*$/.exec(lines[i]);
        if (fenceInList && items.length > 0) {
          const lang = fenceInList[2];
          const buf = [];
          i++;
          while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
            buf.push(lines[i].replace(new RegExp(`^ {0,${fenceInList[1].length}}`), ""));
            i++;
          }
          if (i < lines.length) i++;
          items[items.length - 1].blocks.push(renderCodeBlock(lang, buf));
          continue;
        }
        break;
      }
      let html = "<ul>";
      let prevIndent = items[0].indent;
      for (let k = 0; k < items.length; k++) {
        const item = items[k];
        if (item.indent > prevIndent) {
          html += "<ul>";
        } else if (item.indent < prevIndent) {
          html += "</li></ul></li>";
        } else if (k > 0) {
          html += "</li>";
        }
        const body = renderInline(item.blocks[0]) + item.blocks.slice(1).join("");
        html += `<li>${body}`;
        prevIndent = item.indent;
      }
      while (prevIndent > items[0].indent) {
        html += "</li></ul>";
        prevIndent -= 2;
      }
      html += "</li></ul>";
      out.push(html);
      continue;
    }

    if (/^---+\s*$/.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    const p = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^(?:#{1,6}\s|```|>\s?|[-*]\s+|---+\s*$)/.test(lines[i])
    ) {
      p.push(lines[i].trim());
      i++;
    }
    out.push(`<p>${renderInline(p.join(" "))}</p>`);
  }

  return out.join("\n");
}

function renderFooter({ includeManifest = true } = {}) {
  const manifestPart = includeManifest
    ? ` · <a href="./manifest.json">manifest.json</a>`
    : "";
  return `<p class="site-footer__legal">
      Site: <a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="license noopener">AGPL-3.0-only</a> ·
      Per-package licenses apply ·
      <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">Corresponding Source</a> ·
      shirone-reader (MIT)${manifestPart}
    </p>
    <p class="site-footer__disclaimer">
      All tools run locally in your browser; imported files are never uploaded.
    </p>`;
}

function stampUnifiedChrome(html, { rootRel, breadcrumbsHtml, hasGroups = false }) {
  let out = html.replace(/<html(\s[^>]*)?>/i, (tag, attrs = "") => {
    if (/\bdata-root=/.test(attrs)) return tag;
    return `<html${attrs} data-root="${escapeHtml(rootRel)}">`;
  });
  out = out.replace(
    /<nav class="top-bar-breadcrumbs"[^>]*>[\s\S]*?<\/nav>/i,
    `<nav class="top-bar-breadcrumbs" aria-label="Breadcrumb">${breadcrumbsHtml}</nav>`,
  );
  if (!hasGroups) {
    out = out.replace(
      /<div class="drawer-header-toolbar">/,
      '<div class="drawer-header-toolbar" style="display:none">',
    );
  }
  return stampThemeBoot(stampChromeButtons(stampBrandIcon(out, rootRel)));
}

export function renderToolPage({ tools, generatedAt, readme = "" }) {
  const sitePath = "";
  const rootRel = rootRelOf(sitePath);
  const navModel = buildNavModel(tools, sitePath);
  const breadcrumbs = buildBreadcrumbs(navModel.nodes, sitePath, rootRel);
  const navHtml = renderNavHtml(navModel.nodes, sitePath, rootRel);
  const hasGroups = navModel.nodes.some((n) => Array.isArray(n.children) && n.children.length > 0);

  const contentHtml = readme.trim()
    ? renderMarkdown(readme)
    : tools.length > 0
      ? `<h1>${escapeHtml(SITE_TITLE)}</h1>\n<ul>${tools
          .map((t) => {
            const href = sitePathOf(t.route || t.slug, t.entry);
            const label = t.label || t.slug;
            return `<li><a href="./${escapeHtml(href)}">${escapeHtml(label)}</a> — ${escapeHtml(t.summary)}</li>`;
          })
          .join("\n")}</ul>`
      : `<section class="hub-empty-panel">
        <h1>${escapeHtml(SITE_TITLE)}</h1>
        <h2>No pages listed</h2>
        <p>Keep packages under <code>_shared/&lt;pkg&gt;/</code> and register served routes in <code>site/pages.json</code>.</p>
      </section>`;

  const rawHtml = renderToolShell({
    lang: "en-US",
    title: SITE_TITLE,
    description: "Self-hosted static browser tools. Files stay local in the browser.",
    siteTitle: SITE_TITLE,
    siteHomeHref: rootRel,
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": sitePath },
    navHtml,
    breadcrumbs,
    stylesheets: [`${rootRel}assets/shirone-reader/shirone-reader.css`, `${rootRel}hub.css`],
    headHtml: `<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="${canonicalUrlOf(sitePath)}">\n  <link rel="icon" href="${rootRel}favicon.svg" type="image/svg+xml">`,
    contentHtml,
    footerHtml: renderFooter({ includeManifest: true }),
    data: [{ id: "tool-manifest-meta", value: { schema: 1, generatedAt, count: tools.length, siteUrl: SITE_URL } }],
    scripts: [`${rootRel}assets/shirone-reader/shirone-reader.js`, `${rootRel}assets/drawer-sync.js`],
  });

  return stampUnifiedChrome(rawHtml, {
    rootRel,
    breadcrumbsHtml: renderBreadcrumbsHtml(breadcrumbs),
    hasGroups,
  });
}

export function renderNotFoundPage({ css = "", faviconDataUri = "" } = {}) {
  const headParts = [
    '<meta name="color-scheme" content="light dark">',
    '<meta name="robots" content="noindex">',
    faviconDataUri
      ? `<link rel="icon" href="${escapeHtml(faviconDataUri)}" type="image/svg+xml">`
      : '<link rel="icon" href="./favicon.svg" type="image/svg+xml">',
  ];
  if (css) {
    headParts.push(`<style>${css.replace(/<\/style/gi, "<\\/style")}</style>`);
  }
  const breadcrumbs = [{ label: "404" }];
  const navNodes = [];

  const rawHtml = renderToolShell({
    lang: "en-US",
    title: `404 · ${SITE_TITLE}`,
    siteTitle: SITE_TITLE,
    siteHomeHref: SITE_URL,
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: false,
    slashOwner: "tool",
    bodyAttrs: { "data-site-path": "404.html" },
    navHtml: renderNavHtml(navNodes, "404.html", SITE_URL),
    breadcrumbs,
    stylesheets: css ? [] : ["./assets/shirone-reader/shirone-reader.css", "./hub.css"],
    headHtml: headParts.join("\n  "),
    contentHtml: `<div class="tool-hub">
      <section class="hub-empty-panel">
        <h1>404 · Page not found</h1>
        <p style="margin-bottom:14px">This path may have moved or the page is not published yet.</p>
        <a class="hub-btn" href="${SITE_URL}">← Back to /tool/</a>
      </section>
    </div>`,
    footerHtml: renderFooter({ includeManifest: false }),
  });

  return stampUnifiedChrome(rawHtml, {
    rootRel: SITE_URL,
    breadcrumbsHtml: renderBreadcrumbsHtml(breadcrumbs),
  });
}
