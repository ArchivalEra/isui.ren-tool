/**
 * Single source of truth for sidebar shape, breadcrumbs, and URL space (isui.ren/tool/).
 * Adapted directly from ArchivalEra/S26-1_202609/站点/plugins/nav-structure.mjs.
 *
 * Zero DOM: runs identically in Node.js builds and derives the browser runtime
 * (`DRAWER_SYNC_JS`) directly from the real pure functions via `.toString()`.
 *
 * Canonical URL space (trailing slash for directories, empty string for hub root):
 *   Hub /tool/             -> ""
 *   Page /tool/<route>/    -> "<route>/"
 *   Custom entry file      -> "<route>/<entry>"
 */

export const SITE_URL = "https://isui.ren/tool/";
export const SITE_TITLE = "isui.ren-tool";
export const ROOT_LABEL = "Tools";

export const CATEGORY_LABELS = {
  all: "All",
  utility: "Utility",
  dev: "Dev",
  media: "Media",
  math: "Math",
  network: "Network",
  other: "Other",
};

/** Normalize a route/slug + entry into canonical sitePath (no leading slash). */
export function sitePathOf(routeOrSlug, entry = "index.html") {
  if (!routeOrSlug) return "";
  const cleanRoute = String(routeOrSlug).replace(/^\/+|\/+$/g, "");
  const cleanEntry = String(entry || "index.html").replace(/^\/+/, "");
  if (!cleanRoute) return "";
  if (cleanEntry !== "index.html" && cleanRoute.endsWith(`/${cleanEntry}`)) return cleanRoute;
  return cleanEntry === "index.html" ? `${cleanRoute}/` : `${cleanRoute}/${cleanEntry}`;
}

/** Return URL path segments for canonical sitePath (`qbank-search/` -> `["qbank-search"]`). */
export function urlSegmentsOf(sitePath) {
  const clean = String(sitePath || "").replace(/^\/+|\/+$/g, "");
  if (!clean) return [];
  const parts = clean.split("/").filter(Boolean);
  if (parts.length > 0 && parts[parts.length - 1].endsWith(".html")) {
    const last = parts[parts.length - 1];
    parts[parts.length - 1] = last.slice(0, -5);
  }
  return parts;
}

/** Build the canonical absolute URL for any sitePath. */
export function canonicalUrlOf(sitePath) {
  return `${SITE_URL}${sitePath || ""}`;
}

/** Relative path back to hub root from a given sitePath (`"./"` or `"../"`...). */
export function rootRelOf(sitePath) {
  const clean = String(sitePath || "").replace(/^\/+/, "");
  if (!clean) return "./";
  const slashes = (clean.match(/\//g) || []).length;
  return slashes > 0 ? "../".repeat(slashes) : "./";
}

/** Exact-match active predicate in canonical URL space. */
export function isActive(node, target) {
  if (!node || typeof target !== "string") return false;
  return typeof node.href === "string" && node.href === target;
}

/** Expanded predicate: true iff this group or any descendant matches `target`. */
export function isExpanded(node, target) {
  if (!node || !Array.isArray(node.children) || node.children.length === 0) return false;
  if (isActive(node, target)) return true;
  return node.children.some((child) => isActive(child, target) || isExpanded(child, target));
}

/** Compute `{ activeIds, expandedIds }` for a normalized node tree and target URL path. */
export function collectActive(nodes, target) {
  const activeIds = [];
  const expandedIds = [];
  function walk(list) {
    let branchHit = false;
    for (let i = 0; i < list.length; i++) {
      const n = list[i];
      const selfHit = typeof n.href === "string" && n.href === target;
      const childHit = Array.isArray(n.children) && n.children.length > 0 ? walk(n.children) : false;
      if (selfHit) activeIds.push(n.id);
      if (Array.isArray(n.children) && n.children.length > 0 && (selfHit || childHit)) {
        expandedIds.push(n.id);
      }
      if (selfHit || childHit) branchHit = true;
    }
    return branchHit;
  }
  walk(nodes || []);
  return { activeIds, expandedIds };
}

/**
 * Build the normalized site navigation tree strictly matching declared `sitePath`s.
 * Flat routes (`qbank-search/`) produce leaf items; nested routes (`工具包/自定义题库/`)
 * automatically create page-less group nodes so label trails always equal URL segments.
 */
export function buildNavModel(pages, currentSitePath = null) {
  const safePages = Array.isArray(pages) ? pages : [];
  const nodes = [];
  const groupMap = new Map();

  for (const page of safePages) {
    const route = page.route || page.slug;
    const href = sitePathOf(route, page.entry || "index.html");
    const segs = urlSegmentsOf(href);
    const leafLabel = page.label || segs[segs.length - 1] || page.slug;
    if (segs.length <= 1) {
      nodes.push({
        id: `page:${segs[0] || page.slug}`,
        label: leafLabel,
        href,
      });
      continue;
    }

    let list = nodes;
    let prefix = "";
    for (let i = 0; i < segs.length - 1; i++) {
      const seg = segs[i];
      prefix = prefix ? `${prefix}/${seg}` : seg;
      let group = groupMap.get(prefix);
      if (!group) {
        group = { id: `group:${prefix}`, label: seg, children: [] };
        groupMap.set(prefix, group);
        list.push(group);
      }
      list = group.children;
    }
    list.push({
      id: `page:${segs.join("/")}`,
      label: leafLabel,
      href,
    });
  }

  const state =
    currentSitePath !== null ? collectActive(nodes, currentSitePath) : { activeIds: [], expandedIds: [] };
  return { nodes, ...state };
}

/** Find ancestor trail `[group?, leaf]` for `target` in normalized tree. */
export function findTrail(nodes, target) {
  const trail = [];
  function walk(list) {
    for (const n of list) {
      if (typeof n.href === "string" && n.href === target) {
        trail.push(n);
        return true;
      }
      if (Array.isArray(n.children) && n.children.length > 0) {
        trail.push(n);
        if (walk(n.children)) return true;
        trail.pop();
      }
    }
    return false;
  }
  walk(nodes || []);
  return trail;
}

/**
 * Derive breadcrumbs strictly from the URL/nav tree (1:1 with sidebar & URL).
 * Hub root `""` returns `[]` (matching S26 root: brand header IS the root link).
 * Tool `"qbank-search/"` returns `[{ label: "qbank-search", dataPath: "qbank-search/" }]`.
 */
export function buildBreadcrumbs(nodes, sitePath, rootRel = "./", fallbackLabel = "") {
  const cleanTarget = String(sitePath || "");
  if (cleanTarget === "") {
    return [];
  }
  const trail = findTrail(nodes, cleanTarget);
  if (trail.length === 0) {
    return fallbackLabel ? [{ label: fallbackLabel }] : [];
  }
  const crumbs = [];
  for (let i = 0; i < trail.length; i++) {
    const node = trail[i];
    const isLast = i === trail.length - 1;
    if (isLast) {
      crumbs.push({ label: node.label, dataPath: node.href || cleanTarget });
    } else if (typeof node.href === "string") {
      crumbs.push({ label: node.label, href: `${rootRel}${node.href}`, dataPath: node.href });
    } else {
      crumbs.push({ label: node.label, href: "#" });
    }
  }
  return crumbs;
}

function escHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Render S26-compatible sidebar HTML with `data-node-id` & `data-path`. */
export function renderNavHtml(nodes, currentSitePath, rootRel = "./") {
  function renderList(list) {
    let out = '<ul class="drawer-nav-list">';
    for (const node of list) {
      const hasChildren = Array.isArray(node.children) && node.children.length > 0;
      const active = isActive(node, currentSitePath);
      const expanded = hasChildren && (isExpanded(node, currentSitePath) || currentSitePath === "");
      if (hasChildren) {
        const titleHtml =
          typeof node.href === "string"
            ? `<a href="${escHtml(rootRel + node.href)}" data-path="${escHtml(node.href)}" class="drawer-nav-link"><span>${escHtml(node.label)}</span></a>`
            : `<span class="drawer-section-title-text">${escHtml(node.label)}</span>`;
        out +=
          `<li class="drawer-nav-group${active ? " active" : ""} ${expanded ? "expanded" : "collapsed"}" data-node-id="${escHtml(node.id)}">` +
          `<div class="nav-group-header${typeof node.href === "string" ? "" : " nav-header-clickable"}">` +
          titleHtml +
          `<button class="nav-collapse-btn" type="button" aria-label="Toggle ${escHtml(node.label)}">` +
          `<svg class="chevron-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 18l6-6-6-6"/></svg>` +
          `</button></div>` +
          `<div class="nav-nested-wrapper"><div class="nav-nested">${renderList(node.children)}</div></div></li>`;
      } else if (typeof node.href === "string") {
        const href = node.href === "" ? rootRel : `${rootRel}${node.href}`;
        out +=
          `<li class="drawer-nav-item${active ? " active" : ""}" data-node-id="${escHtml(node.id)}">` +
          `<a href="${escHtml(href)}" data-path="${escHtml(node.href)}" class="drawer-nav-link">` +
          `<span>${escHtml(node.label)}</span></a></li>`;
      } else {
        out += `<li class="drawer-section-title" data-node-id="${escHtml(node.id)}">${escHtml(node.label)}</li>`;
      }
    }
    return `${out}</ul>`;
  }
  return renderList(nodes || []);
}

/**
 * Synchronous pre-paint boot script (exact S26 pattern + sidebar width).
 * MUST sit in <head> BEFORE the first <link rel="stylesheet"> so dark mode,
 * hue, font size, and sidebar width apply before first paint (zero FOUC flash).
 */
export const THEME_BOOT_SCRIPT = `<script>(function(){try{var r=document.documentElement,m=localStorage.getItem("theme")||(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");r.setAttribute("data-theme",m==="dark"?"dark":"light");var h=localStorage.getItem("theme-hue");if(h!==null&&/^\\d+$/.test(h)){r.style.setProperty("--hue",h);r.style.setProperty("--primary-h",h);}var f=localStorage.getItem("site-font-size");if(f!==null&&/^\\d+$/.test(f)){var fn=Math.max(14,Math.min(25,parseInt(f,10)));r.style.fontSize=fn+"px";r.style.setProperty("--base-font-size",fn+"px");}var w=localStorage.getItem("shirone-sidebar-width");if(w!==null&&/^\\d+$/.test(w)&&window.innerWidth>860){var wn=parseInt(w,10);if(wn>=240&&wn<=580)r.style.setProperty("--sidebar-width",wn+"px");}}catch(e){}})();</script>`;

/** Insert `THEME_BOOT_SCRIPT` before the first stylesheet/style tag (or before `</head>`). */
export function stampThemeBoot(html) {
  if (html.includes('localStorage.getItem("theme")')) return html;
  if (/<(?:link\b[^>]*\brel="stylesheet"|style\b)/i.test(html)) {
    return html.replace(/(<(?:link\b[^>]*\brel="stylesheet"|style\b))/i, `${THEME_BOOT_SCRIPT}\n  $1`);
  }
  return html.replace(/<\/head>/i, `  ${THEME_BOOT_SCRIPT}\n</head>`);
}

/** Upgrade shirone-reader plain-text buttons (☰ / × / Aa) to S26 SVGs at build time (zero flash). */
export function stampChromeButtons(html) {
  let out = html.replace(
    /<button id="drawer-toggle"[^>]*>☰<\/button>/,
    '<button id="drawer-toggle" class="m3-icon-btn" type="button" aria-label="Toggle sidebar"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 12h18M3 6h18M3 18h18"/></svg></button>',
  );
  out = out.replace(
    /<button id="drawer-collapse-btn"[^>]*>×<\/button>/,
    '<button id="drawer-collapse-btn" class="m3-icon-btn drawer-collapse-btn" type="button" aria-label="Collapse sidebar"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>',
  );
  out = out.replace(
    /<button id="palette-toggle"[^>]*>Aa<\/button>/,
    '<button id="palette-toggle" class="m3-icon-btn" type="button" aria-label="Theme settings" aria-expanded="false" aria-controls="palette-popover"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg></button>',
  );
  return out;
}

/**
 * Animated pixel brand icon beside the sidebar title (S26 pattern: 96px source shown at 48px).
 * `prefers-reduced-motion: reduce` swaps in a single still frame.
 */
export function renderBrandIconHtml(rootRel = "./") {
  const base = `${escHtml(rootRel)}assets/favicon/`;
  return (
    `<picture style="display:contents">` +
    `<source srcset="${base}brand-static.webp" media="(prefers-reduced-motion: reduce)">` +
    `<img class="site-title-icon" src="${base}brand.webp" alt="" width="48" height="48" aria-hidden="true" style="image-rendering:pixelated">` +
    `</picture>`
  );
}

/** Insert the brand icon into `.sidebar-brand` once (idempotent). */
export function stampBrandIcon(html, rootRel = "./") {
  if (html.includes('class="site-title-icon"')) return html;
  return html.replace(
    /(<a\b[^>]*\bclass="sidebar-brand"[^>]*>)/i,
    (m) => `${m}${renderBrandIconHtml(rootRel)}`,
  );
}

/** Render S26-compatible top-bar breadcrumbs with `data-path` & `aria-current="page"`. */
export function renderBreadcrumbsHtml(breadcrumbs) {
  const list = Array.isArray(breadcrumbs) ? breadcrumbs : [];
  const last = list.length - 1;
  return list
    .map((b, i) => {
      const isLast = i === last;
      const sep = isLast ? "" : '<span class="m3-breadcrumb-sep" aria-hidden="true">/</span>';
      if (isLast || !b.href || b.href === "#") {
        const cls = isLast ? "current-crumb" : "m3-breadcrumb-plain";
        const cur = isLast ? ' aria-current="page"' : "";
        return `<span class="${cls}"${cur}>${escHtml(b.label)}</span>${sep}`;
      }
      const dp = typeof b.dataPath === "string" ? ` data-path="${escHtml(b.dataPath)}"` : "";
      return `<a href="${escHtml(b.href)}"${dp}>${escHtml(b.label)}</a>${sep}`;
    })
    .join("");
}

/**
 * Browser-side drawer-sync script derived directly from `collectActive.toString()`
 * so browser active/expanded matching uses the exact same function tested in Node.
 * Also upgrades shirone-reader/shell's plain-text chrome buttons to S26's crisp SVG icons
 * and keeps every tool page's sidebar synchronized from `<rootRel>assets/nav-structure.json`.
 */
export const DRAWER_SYNC_JS = `/* Generated from scripts/nav-structure.mjs (single source of truth). */
(function () {
"use strict";
if (typeof window === "undefined" || window.__isuiDrawerSync) return;
window.__isuiDrawerSync = true;

${collectActive.toString()}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function renderList(nodes, target, rootRel, activeSet, expandedSet) {
  var out = '<ul class="drawer-nav-list">';
  for (var i = 0; i < nodes.length; i++) {
    var n = nodes[i];
    var hasKids = Array.isArray(n.children) && n.children.length > 0;
    var act = !!activeSet[n.id];
    var exp = hasKids && (!!expandedSet[n.id] || target === "");
    if (hasKids) {
      var title = typeof n.href === "string"
        ? '<a href="' + esc(rootRel + n.href) + '" data-path="' + esc(n.href) + '" class="drawer-nav-link"><span>' + esc(n.label) + '</span></a>'
        : '<span class="drawer-section-title-text">' + esc(n.label) + '</span>';
      out += '<li class="drawer-nav-group' + (act ? ' active' : '') + ' ' + (exp ? 'expanded' : 'collapsed') + '" data-node-id="' + esc(n.id) + '">'
        + '<div class="nav-group-header' + (typeof n.href === "string" ? '' : ' nav-header-clickable') + '">'
        + title
        + '<button class="nav-collapse-btn" type="button" aria-label="Toggle ' + esc(n.label) + '">'
        + '<svg class="chevron-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M9 18l6-6-6-6"/></svg>'
        + '</button></div>'
        + '<div class="nav-nested-wrapper"><div class="nav-nested">'
        + renderList(n.children, target, rootRel, activeSet, expandedSet)
        + '</div></div></li>';
    } else if (typeof n.href === "string") {
      var href = n.href === "" ? rootRel : rootRel + n.href;
      out += '<li class="drawer-nav-item' + (act ? ' active' : '') + '" data-node-id="' + esc(n.id) + '">'
        + '<a href="' + esc(href) + '" data-path="' + esc(n.href) + '" class="drawer-nav-link">'
        + '<span>' + esc(n.label) + '</span></a></li>';
    } else {
      out += '<li class="drawer-section-title" data-node-id="' + esc(n.id) + '">' + esc(n.label) + '</li>';
    }
  }
  return out + '</ul>';
}

function upgradeChromeIcons(rootRel) {
  var brand = document.querySelector(".sidebar-brand");
  if (brand && !brand.querySelector(".site-title-icon")) {
    var img = document.createElement("img");
    img.className = "site-title-icon";
    var still = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    img.src = rootRel + "assets/favicon/" + (still ? "brand-static.webp" : "brand.webp");
    img.alt = "";
    img.width = 48;
    img.height = 48;
    img.style.imageRendering = "pixelated";
    img.setAttribute("aria-hidden", "true");
    brand.insertBefore(img, brand.firstChild);
  }
  var toggle = document.getElementById("drawer-toggle");
  if (toggle && !toggle.querySelector("svg")) {
    toggle.setAttribute("aria-label", "Toggle sidebar");
    toggle.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M3 12h18M3 6h18M3 18h18"/></svg>';
  }
  var collapse = document.getElementById("drawer-collapse-btn");
  if (collapse && !collapse.querySelector("svg")) {
    collapse.setAttribute("aria-label", "Collapse sidebar");
    collapse.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
  }
  var palette = document.getElementById("palette-toggle");
  if (palette && !palette.querySelector("svg")) {
    palette.setAttribute("aria-label", "Theme settings");
    palette.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
      + '<circle cx="13.5" cy="6.5" r=".5" fill="currentColor"/>'
      + '<circle cx="17.5" cy="10.5" r=".5" fill="currentColor"/>'
      + '<circle cx="8.5" cy="7.5" r=".5" fill="currentColor"/>'
      + '<circle cx="6.5" cy="12.5" r=".5" fill="currentColor"/>'
      + '<path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.926 0 1.648-.746 1.648-1.688 0-.437-.18-.835-.437-1.125-.29-.289-.438-.652-.438-1.125a1.64 1.64 0 0 1 1.668-1.668h1.996c3.051 0 5.555-2.503 5.555-5.554C21.965 6.012 17.461 2 12 2z"/></svg>';
  }
  var crumbs = document.querySelector(".top-bar-breadcrumbs");
  if (crumbs) crumbs.setAttribute("aria-label", "Breadcrumb");
  syncToggleAllText();
}

function syncToggleAllText() {
  var toolbar = document.querySelector(".drawer-header-toolbar");
  var groups = document.querySelectorAll(".drawer-nav-group");
  if (toolbar) {
    toolbar.style.display = groups.length > 0 ? "" : "none";
  }
  if (groups.length === 0) return;
  if (toolbar && !toolbar.querySelector(".drawer-section-title")) {
    var lbl = document.createElement("span");
    lbl.className = "drawer-section-title";
    lbl.textContent = "Directory";
    toolbar.insertBefore(lbl, toolbar.firstChild);
  }
  var toggleAll = document.getElementById("toggle-all-text");
  if (!toggleAll) return;
  var hasExpanded = !!document.querySelector(".drawer-nav-group.expanded");
  toggleAll.textContent = hasExpanded ? "Collapse all" : "Expand all";
}

function applyNav(nodes, rootRel) {
  var target = (document.body && document.body.getAttribute("data-site-path")) || "";
  var area = document.querySelector(".drawer-nav-scroll-area");
  if (!area || !Array.isArray(nodes)) return;
  var st = collectActive(nodes, target);
  var activeSet = {}, expandedSet = {};
  for (var i = 0; i < st.activeIds.length; i++) activeSet[st.activeIds[i]] = 1;
  for (var j = 0; j < st.expandedIds.length; j++) expandedSet[st.expandedIds[j]] = 1;

  if (area.querySelector("li[data-node-id]")) {
    var lis = area.querySelectorAll("li[data-node-id]");
    for (var k = 0; k < lis.length; k++) {
      var li = lis[k];
      var id = li.getAttribute("data-node-id");
      li.classList.toggle("active", !!activeSet[id]);
      if (li.classList.contains("drawer-nav-group")) {
        var exp = !!expandedSet[id] || target === "";
        li.classList.toggle("expanded", exp);
        li.classList.toggle("collapsed", !exp);
      }
    }
  } else {
    area.innerHTML = renderList(nodes, target, rootRel, activeSet, expandedSet);
  }
  syncToggleAllText();
}

function init() {
  var rootRel = (document.documentElement && document.documentElement.getAttribute("data-root")) || "./";
  upgradeChromeIcons(rootRel);
  if (typeof fetch !== "function") return;
  fetch(rootRel + "assets/nav-structure.json")
    .then(function (r) { return r.ok ? r.json() : null; })
    .then(function (data) { if (data && data.nodes) applyNav(data.nodes, rootRel); })
    .catch(function () {});
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
})();
`;
