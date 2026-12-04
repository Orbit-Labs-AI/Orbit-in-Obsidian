"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t } = require("../../orbit-core/runtime/i18n");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");

const THREAD = ".orbit-board-discussion-slot";

function rowList(parent, { cols, compact = false, className = "" } = {}) {
  const list = kit.rows(parent, { cols });
  list.classList.add("orbit-board-rows", ...String(className || "").split(/\s+/).filter(Boolean));
  list.classList.toggle("mod-compact", compact);
  return list;
}

function shownRow(node) {
  if (node.hidden) return false;
  const group = node.closest?.(".orbit-ui-group");
  return !group || group.classList.contains("is-open");
}

function itemRow(list, { onOpen, focusKey = "", className = "" } = {}) {
  const row = kit.row(list, { onOpen: onOpen ? e => { if (!e?.target?.closest?.(THREAD)) onOpen(e); } : undefined });
  row.classList.add("orbit-board-row", ...String(className || "").split(/\s+/).filter(Boolean));
  if (focusKey) row.dataset.focusKey = focusKey;
  row.addEventListener("keydown", e => {
    if (e.target !== row || e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    const rows = [...(row.closest(".orbit-board-columns") || list).querySelectorAll(".orbit-board-row")].filter(shownRow);
    rows[rows.indexOf(row) + (e.key === "ArrowUp" ? -1 : 1)]?.focus();
  });
  return row;
}

function kindIcon(parent, icon, label = "", tone = "") {
  const box = kit.el(parent, "span", "orbit-board-kind");
  if (typeof icon === "string") setIcon(box, icon); else if (icon) box.appendChild(icon);
  if (label) { box.setAttribute("aria-label", label); box.setAttribute("role", "img"); }
  if (tone) box.dataset.tone = tone;
  return box;
}

function timeCell(row, at, className = "") {
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  const valid = Number.isFinite(ms) && ms > 0;
  const cell = kit.cell(row, `mod-num orbit-board-cell is-time${className ? ` ${className}` : ""}`, valid ? kit.relativeTime(ms) : "");
  if (valid) cell.title = new Date(ms).toLocaleString();
  return cell;
}

function rowAction(parent, focusKey, { icon, label, action = "", disabled = false, title = "", hasPopup = "", onClick }) {
  const ctrl = kit.iconButton(parent, { icon, label, size: "small", onClick });
  ctrl.dataset.focusKey = focusKey;
  if (action) ctrl.dataset.action = action;
  if (disabled) ctrl.disabled = true;
  if (title) ctrl.title = title;
  if (hasPopup) ctrl.setAttribute("aria-haspopup", hasPopup);
  return ctrl;
}

function threadLast(row) {
  for (const slot of [...row.children].filter(n => n.classList.contains("orbit-board-discussion-slot"))) row.appendChild(slot);
}

function updateGroupHeader(entry, spec) {
  entry.handle.setCount(spec.count);
  const title = entry.header.querySelector(".orbit-ui-group-title");
  if (title && title.textContent !== spec.title) title.textContent = spec.title;
  if (spec.tip) entry.header.title = spec.tip; else entry.header.removeAttribute("title");
  const folder = spec.folder || "";
  if (folder) {
    if (!entry.folderEl) {
      entry.folderEl = entry.header.ownerDocument.createElement("span");
      entry.folderEl.className = "orbit-board-group-folder";
      entry.header.querySelector(".orbit-ui-count")?.before(entry.folderEl);
    }
    if (entry.folderEl.textContent !== folder) entry.folderEl.textContent = folder;
  } else if (entry.folderEl) { entry.folderEl.remove(); entry.folderEl = null; }
  entry.el.dataset.group = spec.datasetGroup ?? spec.key;
}

function fillPanelGroup(view, entry, bodyEl = entry.body) {
  const g = entry.spec, body = entry.body ||= bodyEl;
  if (!body) return;
  entry.builtOnce = true; entry.stale = false;
  if (!entry.end) {
    entry.end = sentinel(body, {
      root: view.board,
      more: () => {
        const cur = entry.resolvedItems ||= typeof entry.spec.items === "function" ? entry.spec.items() : entry.spec.items;
        entry.drawn = nextCount(entry.drawn, cur.length);
        fillPanelGroup(view, entry);
      },
      label: left => t("Show {count} more", { count: left }),
    });
  }
  const items = entry.resolvedItems ||= typeof g.items === "function" ? g.items() : g.items;
  const targets = view.focusTargets || [];
  const wanted = targets.length ? items.findIndex(item => {
    const id = String(g.rowKey(item) || "");
    return id && targets.some(target => target.startsWith(id) || target.includes(id));
  }) : -1;
  const count = Math.min(items.length, Math.max(PAGE, entry.drawn || 0, view.pages?.get(g.pageKey) || 0, wanted + 1));
  entry.drawn = count;
  if (view.pages) count > PAGE ? view.pages.set(g.pageKey, count) : view.pages.delete(g.pageKey);
  const shown = items.slice(0, count), keep = new Set(shown.map(item => String(g.rowKey(item))));
  for (const [id, node] of entry.rows) if (!keep.has(id)) { node.remove(); entry.rows.delete(id); }
  let index = 0;
  for (const item of shown) {
    const id = String(g.rowKey(item)), sig = String(g.rowSig(item));
    let node = entry.rows.get(id);
    if (!node || node.dataset.sig !== sig) {
      const fresh = g.renderRow(body, item);
      fresh.dataset.sig = sig;
      if (node) node.replaceWith(fresh);
      entry.rows.set(id, node = fresh);
    }
    if (body.children[index] !== node) body.insertBefore(node, body.children[index] || entry.end.el);
    index++;
  }
  if (entry.end.el.parentNode !== body || entry.end.el !== body.children[index]) body.insertBefore(entry.end.el, entry.tailEl || null);
  entry.end.update(items.length - count);
  const tailSig = g.tailSig ? String(g.tailSig) : "";
  if (!g.tail) { entry.tailEl?.remove(); entry.tailEl = null; entry.tailSig = ""; }
  else if (!entry.tailEl || entry.tailEl.parentNode !== body || entry.tailSig !== tailSig) {
    entry.tailEl?.remove(); entry.tailEl = g.tail(body); entry.tailSig = tailSig;
  } else if (entry.tailEl !== body.lastChild) body.appendChild(entry.tailEl);
}

function syncPanelGroups(view, { mode, cols, compact = false, className = "", detailCol = "", groups = [], empty = null, older = null }) {
  const board = view.board;
  let state = view.panelLists?.get(mode) || view.panelList;
  if (!state || state.mode !== mode || state.el !== board) {
    if (state?.mode === mode) state.dispose?.();
    state = {
      mode, el: board, list: null, listSig: "", groups: new Map(), empty: null, emptySig: "", olderHost: null, olderSig: "",
      disposeGroups() { for (const e of this.groups.values()) { e.end?.disconnect(); e.el.remove(); } this.groups.clear(); },
      dispose() {
        this.disposeGroups();
        this.list?.remove(); this.list = null; this.listSig = "";
        this.empty?.remove(); this.empty = null; this.emptySig = "";
        this.olderHost?.remove(); this.olderHost = null; this.olderSig = "";
      },
    };
    view.panelLists?.set(mode, state);
  }
  view.panelList = state;
  if (groups.length) {
    state.empty?.remove(); state.empty = null; state.emptySig = "";
    const listSig = JSON.stringify([cols, Boolean(compact), className, detailCol]);
    if (!state.list || state.listSig !== listSig) {
      state.disposeGroups(); state.list?.remove();
      state.list = rowList(board, { cols, compact, className });
      if (detailCol) state.list.style.setProperty("--orbit-ui-detail-col", detailCol);
      state.listSig = listSig;
    } else {
      if (state.list.parentNode !== board) board.appendChild(state.list);
      state.list.classList.toggle("mod-compact", Boolean(compact));
    }
    if (state.olderHost?.parentNode === board && state.list.nextSibling !== state.olderHost) board.insertBefore(state.list, state.olderHost);
    const wanted = new Set(groups.map(g => g.key));
    for (const [k, entry] of state.groups) if (!wanted.has(k)) { entry.end?.disconnect(); entry.el.remove(); state.groups.delete(k); }
    let anchor = state.list.firstChild;
    for (const g of groups) {
      const staticKey = JSON.stringify([g.iconKey || (typeof g.icon === "string" ? g.icon : ""), (g.actions || []).map(a => [a.icon, a.label])]);
      let entry = state.groups.get(g.key);
      if (entry && entry.staticKey !== staticKey) { entry.end?.disconnect(); entry.el.remove(); state.groups.delete(g.key); entry = null; }
      if (!entry) {
        entry = {
          key: g.key, staticKey, spec: g, resolvedItems: null, rows: new Map(), end: null, tailEl: null, tailSig: "",
          folderEl: null, drawn: Math.max(PAGE, view.pages?.get(g.pageKey) || 0), builtOnce: false, stale: true, folded: true,
        };
        const actions = (g.actions || []).map((a, i) => ({ icon: a.icon, label: a.label, onClick: (...args) => entry.spec.actions?.[i]?.onClick?.(...args) }));
        entry.handle = view.tabGroup(state.list, {
          key: g.key, title: g.title, icon: g.icon, count: g.count, folded: g.folded, actions,
          onOpen: body => { entry.folded = false; if (entry.stale || !entry.builtOnce) fillPanelGroup(view, entry, body); },
        });
        entry.el = entry.handle.el; entry.header = entry.handle.header; entry.body = entry.handle.body;
        entry.folded = view.isFolded(g.key, mode, g.folded);
        updateGroupHeader(entry, g);
        state.groups.set(g.key, entry);
      } else {
        entry.spec = g; entry.resolvedItems = null;
        const open = !view.isFolded(g.key, mode, g.folded);
        entry.folded = !open; entry.handle.setOpen(open); updateGroupHeader(entry, g);
        if (open) fillPanelGroup(view, entry); else entry.stale = true;
      }
      if (entry.el !== anchor) state.list.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
    }
  } else {
    state.disposeGroups(); state.list?.remove(); state.list = null; state.listSig = "";
    const emptySig = empty ? JSON.stringify([empty.icon, empty.text]) : "";
    if (!empty) { state.empty?.remove(); state.empty = null; state.emptySig = ""; }
    else if (!state.empty || state.emptySig !== emptySig) {
      state.empty?.remove(); state.empty = kit.empty(board, empty); state.emptySig = emptySig;
    } else if (state.empty.parentNode !== board) board.appendChild(state.empty);
    if (state.empty && state.olderHost?.parentNode === board && state.empty.nextSibling !== state.olderHost) board.insertBefore(state.empty, state.olderHost);
  }
  const olderSig = older ? String(older.sig ?? older.key ?? "") : "";
  if (!older) { state.olderHost?.remove(); state.olderHost = null; state.olderSig = ""; }
  else if (!state.olderHost || state.olderSig !== olderSig) {
    state.olderHost?.remove();
    const host = state.olderHost = board.ownerDocument.createElement("div");
    host.className = "orbit-board-older-row"; board.appendChild(host); older.render(host); state.olderSig = olderSig;
  } else if (board.lastChild !== state.olderHost) board.appendChild(state.olderHost);
  return state;
}

module.exports = { itemRow, kindIcon, timeCell, rowAction, threadLast, syncPanelGroups };
