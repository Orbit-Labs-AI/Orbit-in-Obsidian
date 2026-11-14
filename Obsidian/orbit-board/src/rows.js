"use strict";

// Rows of the Mentions, Reviews, Decisions and Posts tabs (round Feature 12): the kit's rows on one grid, a row that
// opens on click and Enter, its kind mark, its time and its inline thread. The Tasks tab builds its rows in
// tasks-panel.js, where cells are edited in place.
const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t } = require("../../orbit-core/runtime/i18n");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");

// The rows of a tab on one grid (`cols`), compact when the tab's density says so.
function rowList(parent, { cols, compact = false, className = "" } = {}) {
  const list = kit.rows(parent, { cols });
  list.classList.add("orbit-board-rows");
  if (className) list.classList.add(className);
  list.classList.toggle("mod-compact", compact);
  return list;
}
// One row that opens on click and Enter (kit.row); ↑ and ↓ move to the previous and next row of the Board. A click in
// the row's inline thread (comment text, its links and controls) belongs to the thread and never opens the row.
const THREAD = ".orbit-board-discussion-slot";
function itemRow(list, { onOpen, focusKey = "", className = "" } = {}) {
  const open = onOpen ? event => { if (!event?.target?.closest?.(THREAD)) onOpen(event); } : undefined;
  const row = kit.row(list, { onOpen: open });
  row.classList.add("orbit-board-row");
  if (className) for (const name of className.split(" ")) row.classList.add(name);
  if (focusKey) row.dataset.focusKey = focusKey;
  row.addEventListener("keydown", event => {
    if (event.target !== row || event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    const rows = [...(row.closest(".orbit-board-columns") || list).querySelectorAll(".orbit-board-row")].filter(node => node.getClientRects?.().length !== 0);
    rows[rows.indexOf(row) + (event.key === 'ArrowUp' ? -1 : 1)]?.focus();
  });
  return row;
}
// What a row is: an icon (a Lucide name or an element) named for assistive technology and the tooltip.
function kindIcon(parent, icon, label = "", tone = "") {
  const box = kit.el(parent, "span", "orbit-board-kind");
  if (typeof icon === "string") setIcon(box, icon); else if (icon) box.appendChild(icon);
  if (label) { box.setAttribute("aria-label", label); box.setAttribute("role", "img"); }
  if (tone) box.dataset.tone = tone;
  return box;
}
// When: a relative time (the kit's words) with the full time as the tooltip.
function timeCell(row, at, className = "") {
  const ms = typeof at === "number" ? at : Date.parse(at || "");
  const cell = kit.cell(row, `mod-num orbit-board-cell is-time${className ? ` ${className}` : ""}`, Number.isFinite(ms) && ms > 0 ? kit.relativeTime(ms) : "");
  if (Number.isFinite(ms) && ms > 0) cell.title = new Date(ms).toLocaleString();
  return cell;
}
// A row's inline thread spans the row's grid below its cells, so it goes last.
function threadLast(row) {
  for (const slot of [...row.children].filter(node => node.classList.contains("orbit-board-discussion-slot"))) row.appendChild(slot);
}

function updateGroupHeader(entry, spec) {
  const doc = entry.header.ownerDocument;
  entry.handle.setCount(spec.count);
  const title = entry.header.querySelector(".orbit-ui-group-title");
  if (title && title.textContent !== spec.title) title.textContent = spec.title;
  const folderText = spec.folder || "";
  if (folderText) {
    if (!entry.folderEl) {
      entry.folderEl = doc.createElement("span");
      entry.folderEl.className = "orbit-board-group-folder";
      entry.header.querySelector(".orbit-ui-count")?.before(entry.folderEl);
    }
    if (entry.folderEl.textContent !== folderText) entry.folderEl.textContent = folderText;
  } else if (entry.folderEl) {
    entry.folderEl.remove();
    entry.folderEl = null;
  }
  entry.el.dataset.group = spec.datasetGroup ?? spec.key;
}

function fillPanelGroup(view, entry, bodyEl = entry.body) {
  const g = entry.spec;
  const body = entry.body ||= bodyEl;
  if (!body) return;
  entry.builtOnce = true;
  entry.dirty = false;
  if (!entry.end) {
    entry.end = sentinel(body, {
      root: view.board,
      more: () => {
        const current = entry.resolvedItems ||= typeof entry.spec.items === "function" ? entry.spec.items() : entry.spec.items;
        entry.drawn = nextCount(entry.drawn, current.length);
        fillPanelGroup(view, entry);
      },
      label: left => t("Show {count} more", { count: left }),
    });
  }
  const items = entry.resolvedItems ||= typeof g.items === "function" ? g.items() : g.items;
  const targets = view.focusTargets || [];
  const wanted = targets.length
    ? items.findIndex(item => {
        const id = String(g.rowKey(item) || "");
        return id && targets.some(target => target.startsWith(id) || target.includes(id));
      })
    : -1;
  const count = Math.min(items.length, Math.max(PAGE, entry.drawn || 0, view.pages?.get(g.pageKey) || 0, wanted + 1));
  entry.drawn = count;
  if (view.pages) {
    if (count > PAGE) view.pages.set(g.pageKey, count);
    else view.pages.delete(g.pageKey);
  }
  const shown = items.slice(0, count);
  const keep = new Set(shown.map(item => String(g.rowKey(item))));
  for (const [id, node] of entry.rows) {
    if (!keep.has(id)) {
      node.remove();
      entry.rows.delete(id);
    }
  }
  let index = 0;
  for (const item of shown) {
    const id = String(g.rowKey(item));
    const sig = String(g.rowSig(item));
    let node = entry.rows.get(id);
    if (!node) {
      node = g.renderRow(body, item);
      node.dataset.sig = sig;
      entry.rows.set(id, node);
    } else if (node.dataset.sig !== sig) {
      const fresh = g.renderRow(body, item);
      fresh.dataset.sig = sig;
      node.replaceWith(fresh);
      node = fresh;
      entry.rows.set(id, node);
    }
    const at = body.children[index];
    if (at !== node) body.insertBefore(node, at || entry.end.el);
    index++;
  }
  if (entry.end.el.parentNode !== body || entry.end.el !== body.children[index]) body.insertBefore(entry.end.el, entry.tailEl || null);
  entry.end.update(items.length - count);
  const nextTailSig = g.tailSig ? String(g.tailSig) : "";
  if (!g.tail) {
    entry.tailEl?.remove();
    entry.tailEl = null;
    entry.tailSig = "";
  } else if (!entry.tailEl || entry.tailEl.parentNode !== body || entry.tailSig !== nextTailSig) {
    entry.tailEl?.remove();
    entry.tailEl = g.tail(body);
    entry.tailSig = nextTailSig;
  } else if (entry.tailEl !== body.lastChild) {
    body.appendChild(entry.tailEl);
  }
  g.afterFill?.(entry);
}

// Reconciles grouped row lists across redraws of the same mode, keeping unchanged rows/discussions and skipping
// DOM work inside collapsed groups until they are opened (`PERF-10`).
function syncPanelGroups(view, { mode, cols, compact = false, className = "", detailCol = "", groups = [], empty = null, older = null }) {
  const board = view.board;
  let state = view.panelLists?.get(mode) || view.panelList;
  if (!state || state.mode !== mode || state.el !== board) {
    if (state && state.mode === mode) state.dispose?.();
    state = {
      mode,
      el: board,
      list: null,
      listSig: "",
      groups: new Map(),
      empty: null,
      emptySig: "",
      olderHost: null,
      olderSig: "",
      disposeGroups() {
        for (const entry of this.groups.values()) { entry.end?.disconnect(); entry.el.remove(); }
        this.groups.clear();
      },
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
  const olderSig = older ? String(older.sig ?? older.key ?? "") : "";
  if (groups.length) {
    state.empty?.remove(); state.empty = null; state.emptySig = "";
    const listSig = JSON.stringify([cols, Boolean(compact), className, detailCol]);
    if (!state.list || state.listSig !== listSig) {
      state.disposeGroups();
      state.list?.remove();
      state.list = rowList(board, { cols, compact, className });
      if (detailCol) state.list.style.setProperty("--orbit-ui-detail-col", detailCol);
      state.listSig = listSig;
    } else {
      if (state.list.parentNode !== board) board.appendChild(state.list);
      state.list.classList.toggle("mod-compact", Boolean(compact));
    }
    if (state.olderHost && state.olderHost.parentNode === board && state.list.nextSibling !== state.olderHost) board.insertBefore(state.list, state.olderHost);
    const wanted = new Set(groups.map(g => g.key));
    for (const [k, entry] of state.groups) {
      if (!wanted.has(k)) { entry.end?.disconnect(); entry.el.remove(); state.groups.delete(k); }
    }
    let anchor = state.list.firstChild;
    for (const g of groups) {
      const staticKey = JSON.stringify([g.iconKey || (typeof g.icon === "string" ? g.icon : ""), (g.actions || []).map(a => [a.icon, a.label])]);
      let entry = state.groups.get(g.key);
      if (entry && entry.staticKey !== staticKey) {
        entry.end?.disconnect(); entry.el.remove(); state.groups.delete(g.key); entry = null;
      }
      if (!entry) {
        entry = {
          key: g.key, staticKey, spec: g, resolvedItems: null, rows: new Map(),
          end: null, tailEl: null, tailSig: "", folderEl: null,
          drawn: Math.max(PAGE, view.pages?.get(g.pageKey) || 0),
          builtOnce: false, dirty: true, folded: true,
        };
        const actions = (g.actions || []).map((action, index) => ({
          icon: action.icon, label: action.label,
          onClick: (...args) => entry.spec.actions?.[index]?.onClick?.(...args),
        }));
        entry.handle = view.tabGroup(state.list, {
          key: g.key, title: g.title, icon: g.icon, count: g.count, folded: g.folded, actions,
          onOpen: body => {
            entry.folded = false;
            if (entry.dirty || !entry.builtOnce) fillPanelGroup(view, entry, body);
          },
        });
        entry.el = entry.handle.el; entry.header = entry.handle.header; entry.body = entry.handle.body;
        entry.folded = view.isFolded(g.key, mode, g.folded);
        updateGroupHeader(entry, g);
        state.groups.set(g.key, entry);
      } else {
        entry.spec = g;
        entry.resolvedItems = null;
        const open = !view.isFolded(g.key, mode, g.folded);
        entry.folded = !open;
        entry.handle.setOpen(open);
        updateGroupHeader(entry, g);
        if (open) fillPanelGroup(view, entry);
        else entry.dirty = true;
      }
      if (entry.el !== anchor) state.list.insertBefore(entry.el, anchor || null);
      anchor = entry.el.nextSibling;
    }
  } else {
    state.disposeGroups();
    state.list?.remove(); state.list = null; state.listSig = "";
    if (empty) {
      const emptySig = JSON.stringify([empty.icon, empty.text]);
      if (!state.empty || state.emptySig !== emptySig) {
        state.empty?.remove();
        state.empty = kit.empty(board, empty);
        state.emptySig = emptySig;
      } else if (state.empty.parentNode !== board) {
        board.appendChild(state.empty);
      }
      if (state.olderHost && state.olderHost.parentNode === board && state.empty.nextSibling !== state.olderHost) board.insertBefore(state.empty, state.olderHost);
    } else {
      state.empty?.remove(); state.empty = null; state.emptySig = "";
    }
  }
  if (!older) {
    state.olderHost?.remove(); state.olderHost = null; state.olderSig = "";
  } else if (!state.olderHost || state.olderSig !== olderSig) {
    state.olderHost?.remove();
    const host = state.olderHost = board.ownerDocument.createElement("div");
    host.className = "orbit-board-older-row";
    board.appendChild(host);
    older.render(host);
    state.olderSig = olderSig;
  } else if (board.lastChild !== state.olderHost) {
    board.appendChild(state.olderHost);
  }
  return state;
}

module.exports = { rowList, itemRow, kindIcon, timeCell, threadLast, syncPanelGroups };
