/**
 * HTML renderer for isui.ren/tool/ powered directly by shirone-reader (MIT).
 * Zero cross-site navigation; zero external runtime requests.
 * All internal asset/tool paths are relative (./...).
 */

import { escapeHtml, renderToolShell } from "shirone-reader/shell";

export { escapeHtml };

export const CATEGORY_LABELS = {
  all: "全部",
  utility: "实用",
  dev: "开发",
  media: "媒体",
  math: "计算",
  network: "网络",
  other: "其他",
};

export const STATUS_LABELS = {
  ready: "ready",
  beta: "beta",
  wip: "wip",
};

export const SITE_URL = "https://isui.ren/tool/";
export const REPO_URL = "https://github.com/ArchivalEra/isui.ren-tool";

export function formatUtcTimestamp(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso ?? "");
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

function renderCard(tool, index) {
  const href = `./${tool.slug}/${tool.entry === "index.html" ? "" : tool.entry}`;
  const idx = String(index + 1).padStart(2, "0");
  const statusLabel = STATUS_LABELS[tool.status] || tool.status;
  const catLabel = CATEGORY_LABELS[tool.category] || tool.category;
  const route = `/tool/${tool.slug}/`;
  const searchHaystack = [
    tool.slug,
    tool.title,
    tool.summary,
    catLabel,
    statusLabel,
    ...(tool.tags || []),
    ...(tool.keywords || []),
  ]
    .join(" ")
    .toLowerCase();

  return `<a class="hub-card-link" href="${escapeHtml(href)}" data-category="${escapeHtml(
    tool.category,
  )}" data-status="${escapeHtml(tool.status)}" data-search="${escapeHtml(searchHaystack)}">
    <article class="hub-card">
      <div class="hub-card-head">
        <span>${idx} · ${escapeHtml(catLabel)}</span>
        <span class="hub-state${tool.status === "ready" ? " is-ready" : ""}">${escapeHtml(
          statusLabel,
        )}</span>
      </div>
      <h2>${escapeHtml(tool.title)}</h2>
      <p>${escapeHtml(tool.summary)}</p>
      <footer>
        <span>${escapeHtml(route)}</span>
        <span class="hub-arrow" aria-hidden="true">→</span>
      </footer>
    </article>
  </a>`;
}

function buildNav(tools, { homeHref = "./", homeActive = true } = {}) {
  const items = [{ label: "Tools 索引", href: homeHref, active: homeActive }];
  if (tools.length > 0) {
    items.push({
      label: "工具列表",
      expanded: true,
      children: tools.map((t) => ({
        label: t.title,
        href: `${homeHref === "./" ? "./" : homeHref}${t.slug}/${t.entry === "index.html" ? "" : t.entry}`,
      })),
    });
  }
  return items;
}

function renderFooter({ includeManifest = true } = {}) {
  const manifestPart = includeManifest
    ? `<span aria-hidden="true">·</span><a href="./manifest.json">manifest.json</a>`
    : "";
  return `<div class="hub-footer">
    <span>Site: AGPL-3.0-only (tools carry own LICENSE)</span>
    <span aria-hidden="true">·</span>
    <a href="${REPO_URL}" target="_blank" rel="noopener noreferrer">Corresponding Source</a>
    <span aria-hidden="true">·</span>
    <span>shirone-reader (MIT)</span>
    ${manifestPart}
  </div>`;
}

function buildFilterScript() {
  return `<script>
  (function () {
    var activeCat = "all";
    var cards = Array.prototype.slice.call(document.querySelectorAll(".hub-card-link"));
    var chips = Array.prototype.slice.call(document.querySelectorAll(".hub-chip"));
    var searchInput = document.getElementById("tool-search");
    var readyOnly = document.getElementById("ready-only");
    var emptyState = document.getElementById("empty-state");
    var resultStatus = document.getElementById("result-status");
    var announceTimer = null;

    function updateAnnouncement(visible) {
      if (!resultStatus) return;
      if (announceTimer) window.clearTimeout(announceTimer);
      announceTimer = window.setTimeout(function () {
        resultStatus.textContent = visible === cards.length
          ? cards.length + " 个工具"
          : "显示 " + visible + " / " + cards.length + " 个工具";
      }, 120);
    }

    function applyFilters() {
      var q = ((searchInput && searchInput.value) || "").trim().toLowerCase();
      var onlyReady = Boolean(readyOnly && readyOnly.checked);
      var visible = 0;

      for (var i = 0; i < cards.length; i++) {
        var card = cards[i];
        var catOk = activeCat === "all" || card.getAttribute("data-category") === activeCat;
        var statusOk = !onlyReady || card.getAttribute("data-status") === "ready";
        var hay = card.getAttribute("data-search") || "";
        var qOk = !q || hay.indexOf(q) !== -1;
        var show = catOk && statusOk && qOk;
        card.hidden = !show;
        if (show) visible++;
      }
      if (emptyState) emptyState.hidden = visible > 0;
      updateAnnouncement(visible);
    }

    for (var j = 0; j < chips.length; j++) {
      chips[j].addEventListener("click", function () {
        activeCat = this.getAttribute("data-cat") || "all";
        for (var k = 0; k < chips.length; k++) {
          chips[k].setAttribute("aria-pressed", chips[k] === this ? "true" : "false");
        }
        applyFilters();
      });
    }

    if (searchInput) {
      searchInput.addEventListener("input", applyFilters);
      searchInput.addEventListener("keydown", function (ev) {
        if (ev.isComposing) return;
        if (ev.key === "Escape") {
          if (searchInput.value) {
            searchInput.value = "";
            applyFilters();
          } else {
            searchInput.blur();
          }
        }
      });
      document.addEventListener("keydown", function (ev) {
        if (ev.isComposing) return;
        var tag = ((ev.target && ev.target.tagName) || "").toLowerCase();
        if (ev.key === "/" && !ev.ctrlKey && !ev.metaKey && !ev.altKey && tag !== "input" && tag !== "textarea") {
          ev.preventDefault();
          searchInput.focus();
        }
      });
    }
    if (readyOnly) readyOnly.addEventListener("change", applyFilters);
  })();
  </script>`;
}

export function renderToolPage({ tools, generatedAt }) {
  const readyCount = tools.filter((t) => t.status === "ready").length;
  const hasNonReady = tools.some((t) => t.status !== "ready");
  const categories = ["all", ...new Set(tools.map((t) => t.category))];
  const counts = new Map([["all", tools.length]]);
  for (const tool of tools) {
    counts.set(tool.category, (counts.get(tool.category) ?? 0) + 1);
  }

  const updatedLabel = formatUtcTimestamp(generatedAt);
  const statusSummary =
    tools.length > 0 ? `${readyCount}/${tools.length} ready · ${updatedLabel}` : `0 tools · ${updatedLabel}`;

  const chipsHtml = categories
    .map((key) => {
      const label = CATEGORY_LABELS[key] || key;
      const count = counts.get(key) ?? 0;
      const pressed = key === "all" ? "true" : "false";
      return `<button type="button" class="hub-chip" data-cat="${escapeHtml(
        key,
      )}" aria-pressed="${pressed}">${escapeHtml(label)} (${count})</button>`;
    })
    .join("");

  const bodySection =
    tools.length > 0
      ? `<section class="hub-controls" aria-label="工具筛选">
        <div class="hub-search-wrap">
          <label for="tool-search" class="sr-only">筛选工具</label>
          <input
            id="tool-search"
            class="hub-search-input"
            type="search"
            autocomplete="off"
            spellcheck="false"
            placeholder="搜索工具名、slug 或标签..."
          />
          <span class="hub-kbd" aria-hidden="true">/</span>
        </div>
        <div class="hub-filter-row">
          <div class="hub-chips" role="group" aria-label="按分类筛选">${chipsHtml}</div>
          ${
            hasNonReady
              ? `<label class="hub-toggle" for="ready-only">
            <input id="ready-only" type="checkbox" />
            <span>仅看 ready</span>
          </label>`
              : ""
          }
        </div>
      </section>
      <p id="result-status" class="hub-result-meta" aria-live="polite">${tools.length} 个工具</p>
      <div class="hub-grid" id="tool-grid">${tools.map(renderCard).join("\n")}</div>
      <div id="empty-state" class="hub-empty-state" hidden>没有匹配当前条件的工具。</div>`
      : `<section class="hub-empty-panel">
        <h2>工具目录为空</h2>
        <p>在仓库 <code>tools/&lt;slug&gt;/</code> 下添加 <code>tool.json</code> 与入口文件，推送 <code>main</code> 后自动发布。</p>
      </section>`;

  const contentHtml = `<div class="tool-hub">
    <div class="hub-header">
      <div>
        <h1 id="main-heading" tabindex="-1">Tools</h1>
        <p class="hub-subtitle">They always work.</p>
      </div>
      <span class="hub-status-pill">${escapeHtml(statusSummary)}</span>
    </div>
    ${bodySection}
  </div>`;

  return renderToolShell({
    lang: "zh-CN",
    title: "Tools · isui.ren/tool",
    description: "They always work. 静态自托管工具索引。",
    siteTitle: "isui.ren / tool",
    siteHomeHref: "./",
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: true,
    slashOwner: "tool",
    nav: buildNav(tools, { homeHref: "./", homeActive: true }),
    breadcrumbs: [{ label: "isui.ren / tool" }],
    stylesheets: ["./assets/shirone-reader/shirone-reader.css", "./hub.css"],
    headHtml: `<meta name="color-scheme" content="light dark">\n  <link rel="canonical" href="${SITE_URL}">\n  <link rel="icon" href="./favicon.svg" type="image/svg+xml">`,
    contentHtml,
    footerHtml: renderFooter({ includeManifest: true }),
    data: [{ id: "tool-manifest-meta", value: { schema: 1, generatedAt, count: tools.length, siteUrl: SITE_URL } }],
    scripts: ["./assets/shirone-reader/shirone-reader.js"],
    bodyHtml: tools.length > 0 ? buildFilterScript() : "",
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

  return renderToolShell({
    lang: "zh-CN",
    title: "404 · isui.ren/tool",
    siteTitle: "isui.ren / tool",
    siteHomeHref: SITE_URL,
    staleCheck: false,
    includeStaleIndicator: false,
    includePalette: false,
    slashOwner: "tool",
    nav: [{ label: "Tools 索引", href: SITE_URL }],
    breadcrumbs: [{ label: "isui.ren / tool", href: SITE_URL }, { label: "404" }],
    stylesheets: css ? [] : ["./assets/shirone-reader/shirone-reader.css", "./hub.css"],
    headHtml: headParts.join("\n  "),
    contentHtml: `<div class="tool-hub">
      <section class="hub-empty-panel">
        <h1>404 · 没有找到这个工具页面</h1>
        <p style="margin-bottom:14px">路径可能已变更，或对应工具尚未发布。</p>
        <a class="hub-btn" href="${SITE_URL}">← 返回 /tool/</a>
      </section>
    </div>`,
    footerHtml: renderFooter({ includeManifest: false }),
  });
}
