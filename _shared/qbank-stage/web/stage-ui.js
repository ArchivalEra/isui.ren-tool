/**
 * Zero-framework, pure-DOM UI controller for qbank-stage.
 * Supports both standalone inline rendering and a site-wide modal <dialog closedby="any">
 * triggered by a compact inbox icon button with count badge.
 */

import { applyStageI18n, createStageI18n } from "./i18n.js";
import { createStagingStore } from "./stage-core.js";

let nextInstanceId = 1;

function summarizeStem(text, maxLen = 140) {
  const flat = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= maxLen) return flat;
  return `${flat.slice(0, maxLen - 1)}…`;
}

function makeButton(label, cls, onClick) {
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = cls;
  btn.textContent = label;
  if (typeof onClick === "function") btn.addEventListener("click", onClick);
  return btn;
}

function createInboxIconSvg() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", "18");
  svg.setAttribute("height", "18");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");

  const p1 = document.createElementNS(ns, "path");
  p1.setAttribute("d", "M22 12h-6l-2 3h-4l-2-3H2");
  const p2 = document.createElementNS(ns, "path");
  p2.setAttribute(
    "d",
    "M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z",
  );
  svg.append(p1, p2);
  return svg;
}

async function defaultCopyText(text) {
  if (globalThis.navigator?.clipboard && typeof globalThis.navigator.clipboard.writeText === "function") {
    try {
      await globalThis.navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fall through
    }
  }
  if (typeof document === "undefined") return false;
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  document.body?.appendChild(ta);
  ta.select?.();
  try {
    return typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    ta.remove?.();
  }
}

function defaultDownloadText(content, filename) {
  if (typeof Blob !== "function" || typeof URL?.createObjectURL !== "function") return false;
  const blob = new Blob([content], { type: "application/x-ndjson;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body?.appendChild(a);
  a.click?.();
  a.remove?.();
  globalThis.setTimeout?.(() => URL.revokeObjectURL(url), 1000);
  return true;
}

/**
 * Create a self-contained qbank-stage instance bound to one normalized site root.
 *
 * @param {{
 *   siteRoot?: string,
 *   editorUrl?: string,
 *   searchUrl?: string,
 *   downloadName?: string,
 *   storage?: Storage | null,
 *   inlineMount?: Element | null,
 *   headerMount?: Element | null,
 *   copyFn?: (text: string) => Promise<boolean> | boolean,
 *   downloadFn?: (content: string, filename: string) => boolean,
 * }} [options]
 */
export function createQbankStage(options = {}) {
  const doc = globalThis.document;
  const instanceId = nextInstanceId++;
  const i18n = createStageI18n(options);
  const t = i18n.t;
  const hasRuntimeLocale = Boolean(
    (globalThis.QBANK_STAGE_LOCALE && typeof globalThis.QBANK_STAGE_LOCALE === "object") ||
    options.localeJson ||
    options.messages,
  );
  if (hasRuntimeLocale && doc) {
    applyStageI18n(doc, t);
  }
  const rawSiteRoot =
    options.siteRoot !== undefined
      ? options.siteRoot
      : doc?.body?.getAttribute?.("data-site-root") || "/";
  const editorUrl = String(options.editorUrl ?? "").trim();
  const searchUrl = String(options.searchUrl ?? "").trim();
  const downloadName = String(options.downloadName || "qbank-staging.jsonl").trim() || "qbank-staging.jsonl";
  const copyFn = typeof options.copyFn === "function" ? options.copyFn : defaultCopyText;
  const downloadFn = typeof options.downloadFn === "function" ? options.downloadFn : defaultDownloadText;

  const store = createStagingStore({
    siteRoot: rawSiteRoot,
    storage: options.storage,
    i18n,
  });

  const titleId = `qbank-stage-title-${instanceId}`;
  const pasteId = `qbank-stage-paste-${instanceId}`;
  const dialogId = `qbank-stage-dialog-${instanceId}`;

  const createdNodes = [];
  const triggerButtons = [];
  let toastTimer = 0;
  let clearArmTimer = 0;
  let clearArmed = false;

  // Shared live region + toast (pure DOM, zero innerHTML)
  const liveEl = doc.createElement("div");
  liveEl.className = "qbank-stage-live";
  liveEl.setAttribute("aria-live", "polite");

  const toastEl = doc.createElement("div");
  toastEl.className = "qbank-stage-toast";
  toastEl.setAttribute("role", "status");
  toastEl.hidden = true;

  function announce(msg) {
    liveEl.textContent = "";
    const raf = globalThis.requestAnimationFrame;
    if (typeof raf === "function") {
      raf(() => {
        liveEl.textContent = msg;
      });
    } else {
      liveEl.textContent = msg;
    }
  }

  function showToast(msg, isError = false) {
    announce(msg);
    toastEl.classList.toggle("is-error", isError);
    toastEl.textContent = msg;
    toastEl.hidden = false;
    globalThis.clearTimeout?.(toastTimer);
    toastTimer = globalThis.setTimeout?.(() => {
      toastEl.hidden = true;
    }, isError ? 3000 : 2200) || 0;
  }

  function buildPanelDom({ isDialog }) {
    const root = doc.createElement("div");
    root.className = isDialog ? "qbank-stage-surface" : "qbank-stage-surface qbank-stage-inline";

    const head = doc.createElement("div");
    head.className = "qbank-stage-head";
    const headMain = doc.createElement("div");
    const titleEl = doc.createElement(isDialog ? "h2" : "h2");
    titleEl.id = titleId;
    titleEl.className = "qbank-stage-title";
    const countSpan = doc.createElement("span");
    countSpan.setAttribute("data-qbank-stage-count", "");
    countSpan.textContent = "0";
    titleEl.appendChild(countSpan);

    const anchorEl = doc.createElement("div");
    anchorEl.className = "qbank-stage-anchor";
    anchorEl.textContent = t("ui.anchor", { key: store.key });
    headMain.append(titleEl, anchorEl);
    head.appendChild(headMain);

    if (isDialog) {
      const closeBtn = makeButton(t("ui.close"), "qbank-stage-btn", () => close());
      closeBtn.setAttribute("aria-label", t("ui.closeAria"));
      head.appendChild(closeBtn);
    }

    const body = doc.createElement("div");
    body.className = "qbank-stage-body";

    // Paste section
    const pasteBox = doc.createElement("div");
    pasteBox.className = "qbank-stage-paste-box";
    const pasteLabel = doc.createElement("label");
    pasteLabel.className = "qbank-stage-paste-label";
    pasteLabel.setAttribute("for", pasteId);
    pasteLabel.textContent = t("ui.pasteLabel");
    const pasteInput = doc.createElement("textarea");
    pasteInput.id = pasteId;
    pasteInput.className = "qbank-stage-textarea";
    pasteInput.setAttribute("rows", "4");
    pasteInput.setAttribute("spellcheck", "false");
    pasteInput.placeholder = t("ui.pastePlaceholder");

    const pasteRow = doc.createElement("div");
    pasteRow.className = "qbank-stage-paste-row";
    const errorBox = doc.createElement("div");
    errorBox.className = "qbank-stage-error";
    errorBox.setAttribute("role", "alert");
    errorBox.hidden = true;
    const addBtn = makeButton(t("ui.addBtn"), "qbank-stage-btn qbank-stage-btn-primary", () => {
      const parsed = store.parseAndValidate(pasteInput.value);
      if (!parsed.ok) {
        errorBox.textContent = parsed.errors.map((e) => e.message).join("\n");
        errorBox.hidden = false;
        announce(t("ui.validateFailed", { error: parsed.errors[0]?.message || t("ui.invalidLines") }));
        return;
      }
      errorBox.textContent = "";
      errorBox.hidden = true;
      try {
        const res = store.stage(parsed.records, t("core.manualPaste"));
        pasteInput.value = "";
        showToast(t("ui.stagedToast", { added: res.added, updated: res.updated, total: res.total }));
      } catch (err) {
        errorBox.textContent = err instanceof Error ? err.message : String(err);
        errorBox.hidden = false;
        showToast(errorBox.textContent, true);
      }
    });
    pasteRow.append(errorBox, addBtn);
    pasteBox.append(pasteLabel, pasteInput, pasteRow);

    const listMount = doc.createElement("div");
    listMount.className = "qbank-stage-list";
    listMount.setAttribute("role", "list");

    body.append(pasteBox, listMount);

    // Footer actions
    const foot = doc.createElement("div");
    foot.className = "qbank-stage-foot";
    const footGroup = doc.createElement("div");
    footGroup.className = "qbank-stage-foot-group";

    const copyAllBtn = makeButton(t("ui.copyAll"), "qbank-stage-btn qbank-stage-btn-primary", async () => {
      const jsonl = store.toJsonl();
      if (!jsonl) {
        showToast(t("ui.empty"), true);
        return;
      }
      const ok = await copyFn(jsonl);
      const count = store.list().length;
      showToast(ok ? t("ui.copiedAll", { count }) : t("ui.copyFailed"), !ok);
    });
    const dlBtn = makeButton(t("ui.download"), "qbank-stage-btn", () => {
      const jsonl = store.toJsonl();
      if (!jsonl) {
        showToast(t("ui.empty"), true);
        return;
      }
      const count = store.list().length;
      const ok = downloadFn(`${jsonl}\n`, downloadName);
      showToast(ok ? t("ui.downloaded", { count, name: downloadName }) : t("ui.downloadFailed"), !ok);
    });
    footGroup.append(copyAllBtn, dlBtn);

    if (editorUrl) {
      const openEditorBtn = makeButton(t("ui.copyAndOpenEditor"), "qbank-stage-btn", async () => {
        const jsonl = store.toJsonl();
        const count = store.list().length;
        if (jsonl) {
          await copyFn(jsonl);
          showToast(t("ui.copiedOpeningEditor", { count }));
        }
        globalThis.open?.(editorUrl, "_blank", "noopener,noreferrer");
      });
      footGroup.appendChild(openEditorBtn);
    }

    if (searchUrl) {
      const searchLink = doc.createElement("a");
      searchLink.className = "qbank-stage-btn qbank-stage-link";
      searchLink.href = searchUrl;
      searchLink.target = "_blank";
      searchLink.rel = "noopener noreferrer";
      searchLink.textContent = t("ui.openSearch");
      footGroup.appendChild(searchLink);
    }

    const clearBtn = makeButton(t("ui.clear"), "qbank-stage-btn qbank-stage-btn-danger", () => {
      const count = store.list().length;
      if (count === 0) return;
      if (!clearArmed) {
        clearArmed = true;
        clearBtn.textContent = t("ui.clearConfirm");
        globalThis.clearTimeout?.(clearArmTimer);
        clearArmTimer = globalThis.setTimeout?.(() => {
          clearArmed = false;
          clearBtn.textContent = t("ui.clear");
        }, 3000) || 0;
        announce(t("ui.clearConfirmAria"));
        return;
      }
      clearArmed = false;
      globalThis.clearTimeout?.(clearArmTimer);
      clearBtn.textContent = t("ui.clear");
      try {
        store.clear();
        showToast(t("ui.cleared"));
      } catch (err) {
        showToast(err instanceof Error ? err.message : String(err), true);
      }
    });

    foot.append(footGroup, clearBtn);
    root.append(head, body, foot);

    return { root, titleEl, countSpan, errorBox, pasteInput, listMount, clearBtn };
  }

  const isInline = Boolean(options.inlineMount);
  let dialogEl = null;
  let panel = null;

  if (isInline) {
    panel = buildPanelDom({ isDialog: false });
    options.inlineMount.replaceChildren(panel.root);
  } else {
    dialogEl = doc.createElement("dialog");
    dialogEl.id = dialogId;
    dialogEl.className = "qbank-stage-dialog";
    dialogEl.setAttribute("closedby", "any");
    dialogEl.setAttribute("aria-labelledby", titleId);
    panel = buildPanelDom({ isDialog: true });
    dialogEl.appendChild(panel.root);

    // Safari light-dismiss fallback when <dialog closedby="any"> is unsupported
    const hasClosedBy =
      typeof globalThis.HTMLDialogElement === "function" &&
      "closedBy" in globalThis.HTMLDialogElement.prototype;
    if (!hasClosedBy) {
      const isOutside = (e) => {
        if (typeof dialogEl.getBoundingClientRect !== "function") return false;
        const r = dialogEl.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      dialogEl.addEventListener("pointerdown", (e) => {
        pressedOutside = isOutside(e);
      });
      dialogEl.addEventListener("pointerup", (e) => {
        if (pressedOutside && isOutside(e)) close();
      });
    }
    dialogEl.addEventListener("close", () => {
      dialogEl.returnValue = "";
    });
    doc.body?.appendChild(dialogEl);
    createdNodes.push(dialogEl);
  }

  doc.body?.appendChild(liveEl);
  doc.body?.appendChild(toastEl);
  createdNodes.push(liveEl, toastEl);

  function renderEntries(entries) {
    const count = entries.length;
    if (panel) {
      const titleText = t("ui.panelTitle", { count });
      const countStr = String(count);
      panel.countSpan.textContent = countStr;
      const idx = titleText.indexOf(countStr);
      if (idx >= 0) {
        panel.titleEl.replaceChildren(
          doc.createTextNode(titleText.slice(0, idx)),
          panel.countSpan,
          doc.createTextNode(titleText.slice(idx + countStr.length)),
        );
      } else {
        panel.titleEl.textContent = titleText;
      }
      panel.clearBtn.disabled = count === 0;
    }

    for (const ref of triggerButtons) {
      const label = t("ui.triggerLabel", { count });
      ref.button.setAttribute("aria-label", label);
      ref.button.title = label;
      ref.badge.textContent = String(count);
      ref.badge.hidden = count === 0;
    }

    if (!panel) return;
    if (count === 0) {
      const empty = doc.createElement("div");
      empty.className = "qbank-stage-empty";
      empty.textContent = t("ui.emptyList");
      panel.listMount.replaceChildren(empty);
      return;
    }

    const rows = entries.map((entry) => {
      const r = entry.record;
      const row = doc.createElement("div");
      row.className = "qbank-stage-item";
      row.setAttribute("role", "listitem");

      const info = doc.createElement("div");
      info.className = "qbank-stage-item-main";

      const meta = doc.createElement("div");
      meta.className = "qbank-stage-item-meta";
      const idEl = doc.createElement("strong");
      idEl.className = "qbank-stage-item-id";
      idEl.textContent = r.id;

      const typeChip = doc.createElement("span");
      typeChip.className = "qbank-stage-chip qbank-stage-chip-accent";
      typeChip.textContent = t(`type.${r.type}`) !== `type.${r.type}` ? t(`type.${r.type}`) : r.type;

      const fromChip = doc.createElement("span");
      fromChip.className = "qbank-stage-chip";
      fromChip.textContent = entry.from || t("core.manualPaste");
      meta.append(idEl, typeChip, fromChip);

      const qEl = doc.createElement("div");
      qEl.className = "qbank-stage-item-q";
      qEl.textContent = summarizeStem(r.question);
      info.append(meta, qEl);

      const actions = doc.createElement("div");
      actions.className = "qbank-stage-item-actions";
      const cpBtn = makeButton(t("ui.copyLine"), "qbank-stage-btn qbank-stage-btn-sm", async () => {
        const ok = await copyFn(JSON.stringify(r));
        showToast(ok ? t("ui.copiedLine", { id: r.id }) : t("ui.copyFailed"), !ok);
      });
      cpBtn.setAttribute("aria-label", t("ui.copyLineAria", { id: r.id }));
      const delBtn = makeButton(t("ui.remove"), "qbank-stage-btn qbank-stage-btn-sm qbank-stage-btn-danger", () => {
        try {
          const res = store.remove(r.id);
          if (res.removed) announce(t("ui.removed", { id: r.id, total: res.total }));
        } catch (err) {
          showToast(err instanceof Error ? err.message : String(err), true);
        }
      });
      delBtn.setAttribute("aria-label", t("ui.removeAria", { id: r.id }));
      actions.append(cpBtn, delBtn);

      row.append(info, actions);
      return row;
    });
    panel.listMount.replaceChildren(...rows);
  }

  function open() {
    renderEntries(store.list());
    if (panel) {
      panel.errorBox.textContent = "";
      panel.errorBox.hidden = true;
    }
    if (dialogEl && !dialogEl.open) {
      if (typeof dialogEl.showModal === "function") dialogEl.showModal();
      else dialogEl.setAttribute("open", "");
    } else if (isInline && panel) {
      panel.pasteInput.focus?.();
    }
  }

  function close() {
    if (!dialogEl) return;
    if (typeof dialogEl.close === "function") dialogEl.close();
    else dialogEl.removeAttribute("open");
  }

  function createTriggerButton() {
    const count = store.list().length;
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "m3-icon-btn qbank-stage-trigger";
    btn.setAttribute("aria-haspopup", "dialog");
    if (dialogEl) btn.setAttribute("aria-controls", dialogId);
    const label = t("ui.triggerLabel", { count });
    btn.setAttribute("aria-label", label);
    btn.title = label;

    const badge = doc.createElement("span");
    badge.className = "qbank-stage-badge";
    badge.textContent = String(count);
    badge.hidden = count === 0;

    btn.append(createInboxIconSvg(), badge);
    btn.addEventListener("click", open);
    triggerButtons.push({ button: btn, badge });
    return btn;
  }

  const unsubRender = store.subscribe((entries) => renderEntries(entries));
  const onStorage = (e) => store.handleStorageEvent(e);
  if (typeof globalThis.window?.addEventListener === "function") {
    globalThis.window.addEventListener("storage", onStorage);
  }

  if (options.headerMount && typeof options.headerMount.appendChild === "function") {
    const btn = createTriggerButton();
    options.headerMount.appendChild(btn);
    createdNodes.push(btn);
  }

  renderEntries(store.list());

  function stageWithToast(records, sourceLabel) {
    const res = store.stage(records, sourceLabel);
    showToast(t("ui.stagedToast", { added: res.added, updated: res.updated, total: res.total }));
    return res;
  }

  function destroy() {
    unsubRender();
    globalThis.clearTimeout?.(toastTimer);
    globalThis.clearTimeout?.(clearArmTimer);
    if (typeof globalThis.window?.removeEventListener === "function") {
      globalThis.window.removeEventListener("storage", onStorage);
    }
    for (const node of createdNodes) node.remove?.();
    createdNodes.length = 0;
    triggerButtons.length = 0;
  }

  return {
    siteRoot: store.siteRoot,
    key: store.key,
    list: store.list,
    stage: stageWithToast,
    remove: store.remove,
    clear: store.clear,
    toJsonl: store.toJsonl,
    parseAndValidate: store.parseAndValidate,
    open,
    close,
    subscribe: store.subscribe,
    createTriggerButton,
    destroy,
  };
}
