"use strict";

const { setIcon } = require("obsidian");
const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { PAGE, nextCount, sentinel } = require("../../orbit-collab-core/windowed-list");
const { pluginApi, errorText, kitLoading, friendly, stripMd, fileName, inlineMark, openMenu } = require("./ui");

const THREAD = ".orbit-board-discussion-slot";
const ENTRY_ICONS = Object.freeze({
  task: "list-checks", decision: "vote", page: "eye", document: "file-text",
  provided: "git-pull-request", mention: "at-sign", comment: "message-square", edit: "pencil-line",
});
const thawsByApi = new WeakMap();
const thawsOf = api => thawsByApi.get(api) || thawsByApi.set(api, new Map()).get(api);
const splitClasses = cls => String(cls || "").split(/\s+/).filter(Boolean);
const shownRow = n => !n.hidden && (!n.closest?.(".orbit-ui-group") || n.closest(".orbit-ui-group").classList.contains("is-open"));
const entryKey = e => `notify:${e.id}`;
const entrySig = e => JSON.stringify([e.id, e.kind, e.title, e.text, e.sender, e.at, language()]);

const notifySections = () => require("../../orbit-collab-core/notify-sections");

const PANEL_CFG = {
  mentions: { cols: "20px minmax(0, 1fr) 64px 76px", detailCol: "2 / -1" },
  reviews: { cols: "20px minmax(0, 1fr) 144px 64px 76px", detailCol: "2 / -1" },
  posts: { cols: "20px minmax(0, 1fr) 64px 76px", detailCol: "2 / -1" },
  decisions: { cols: "20px minmax(0, 1fr) 188px 52px 64px", detailCol: "" },
  notices: { cols: "20px minmax(0, 1fr) 76px", detailCol: "2 / -1" },
};

const appOf = v => v.app || v.plugin.app;
const runView = (v, label, fn, ctrl = null) => void v.plugin.run(label, fn, ctrl, v);

const plain = s => stripMd(s).replace(/^#+\s*/, "").replace(/\s+/g, " ").trim();
const folderOf = p => { const f = String(p || "").split("/").slice(0, -1).join("/"); return f ? friendly(f) : ""; };

function openDetailOf(view, kind, id, opts) {
  if (typeof view.openDetail === "function") {
    if (!view.openDetail(kind, id, opts)) return false;
    const snap = view.plugin.snapshot();
    return (kind === "decision" ? snap.decisions : snap.tasks).some(record => record.id === id);
  }
  return kind === "decision" ? view.plugin.openDecision(id, opts) : view.plugin.openTask(id, opts);
}

function syncPanel(view, mode, { groups = [], empty = null, older = null } = {}) {
  const cfg = PANEL_CFG[mode];
  return syncPanelGroups(view, {
    mode, cols: cfg.cols, detailCol: cfg.detailCol, className: `is-${mode}`,
    compact: view.opt("density", mode) === "compact", groups, empty, older,
  });
}

function groupSpec(prefix, id, title, items, opts = {}) {
  const key = `${prefix}:${id}`;
  const { iconFn, ...rest } = opts;
  const spec = {
    key, pageKey: key, datasetGroup: id, title,
    count: Array.isArray(items) ? items.length : (opts.count ?? 0),
    folded: true, items: typeof items === "function" ? items : () => items, ...rest,
  };
  if (iconFn) Object.defineProperty(spec, "icon", { get: iconFn, enumerable: true });
  return spec;
}

function panelRow(view, body, {
  focusKey, className, onOpen, kind, trail, title, titleTip,
  unread, meta, metaTip, num, numLabel, people, waiting, peopleLabel, snapshot, time,
}) {
  const row = itemRow(body, { focusKey, className, onOpen });
  if (kind) kindIcon(kit.cell(row, "mod-icon orbit-board-cell is-kind"), kind.icon, kind.label || "", kind.tone || "");
  const titleCell = kit.cell(row, "mod-title orbit-board-cell is-title");
  if (trail) kit.el(titleCell, "span", "orbit-board-trail", trail);
  const titleEl = kit.el(titleCell, "span", "orbit-board-title", title);
  if (titleTip) titleEl.title = titleTip;
  const marks = kit.el(titleCell, "span", "orbit-board-marks");
  if (unread) {
    row.classList.add("is-unread");
    inlineMark(marks, { text: t("Unread"), tone: "accent" });
  }
  if (meta !== undefined) {
    const cls = typeof meta === "object" ? meta.cls : "is-folder";
    const text = typeof meta === "object" ? meta.text : meta;
    const cell = kit.cell(row, `mod-meta orbit-board-cell ${cls}`, text);
    if (metaTip) cell.title = metaTip;
  }
  if (num !== undefined) {
    const cls = typeof num === "object" ? num.cls : "";
    const text = typeof num === "object" ? num.text : num;
    const cell = kit.cell(row, `mod-num orbit-board-cell${cls ? ` ${cls}` : ""}`, text);
    if (numLabel !== undefined) cell.setAttribute("aria-label", numLabel);
  }
  if (people !== undefined) {
    const cell = kit.cell(row, "mod-icon orbit-board-cell is-people");
    if (people) view.renderPeople(cell, people, snapshot, { max: 3, waiting });
    if (peopleLabel) cell.setAttribute("aria-label", peopleLabel);
  }
  if (time !== undefined) timeCell(row, time);
  const actions = kit.cell(row, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
  return { row, titleCell, marks, actions };
}

function wireMenu(view, row, actions, key, getEntries, { button = true, context = true } = {}) {
  if (button) {
    const more = rowAction(actions, `${key}-more`, {
      icon: "more-horizontal", label: t("More actions"), action: "more", hasPopup: "menu",
      onClick: e => openMenu(view.plugin, getEntries(), e, more, view),
    });
  }
  if (context) {
    row.addEventListener("contextmenu", e => {
      e.preventDefault();
      openMenu(view.plugin, getEntries(), e, row, view);
    });
  }
}

const headingTrail = rec => (Array.isArray(rec.source?.headings) ? rec.source.headings : [])
  .map(i => plain(typeof i === "string" ? i : i?.text ?? i?.title ?? "")).filter(Boolean);

function breadcrumb(rec) {
  const trail = headingTrail(rec);
  const name = plain(fileName(rec.source?.path || rec.values?.note)).toLocaleLowerCase();
  return trail.length && trail[0].toLocaleLowerCase() === name ? trail.slice(1) : trail;
}

function itemRow(list, { onOpen, focusKey = "", className = "" } = {}) {
  const row = kit.row(list, { onOpen: onOpen ? e => { if (!e?.target?.closest?.(THREAD)) onOpen(e); } : undefined });
  row.classList.add("orbit-board-row", ...splitClasses(className));
  if (focusKey) row.dataset.focusKey = focusKey;
  row.addEventListener("keydown", e => {
    if (e.target !== row || e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const rows = [...(row.closest(".orbit-board-columns") || list).querySelectorAll(".orbit-board-row")].filter(shownRow);
    rows[rows.indexOf(row) + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
  });
  return row;
}

function kindIcon(parent, icon, label = "", tone = "") {
  const box = kit.el(parent, "span", "orbit-board-kind");
  if (typeof icon === "string") setIcon(box, icon);
  else if (icon) box.appendChild(icon);
  if (label) {
    box.setAttribute("aria-label", label);
    box.setAttribute("role", "img");
  }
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
  for (const s of [...row.children].filter(n => n.classList.contains("orbit-board-discussion-slot"))) row.appendChild(s);
}

function updateGroupHeader(entry, spec) {
  entry.handle.setCount(spec.count);
  const title = entry.header.querySelector(".orbit-ui-group-title");
  if (title && title.textContent !== spec.title) title.textContent = spec.title;
  if (spec.tip) entry.header.title = spec.tip;
  else entry.header.removeAttribute("title");
  const folder = spec.folder || "";
  if (folder) {
    if (!entry.folderEl) {
      entry.folderEl = entry.header.ownerDocument.createElement("span");
      entry.folderEl.className = "orbit-board-group-folder";
      entry.header.querySelector(".orbit-ui-count")?.before(entry.folderEl);
    }
    if (entry.folderEl.textContent !== folder) entry.folderEl.textContent = folder;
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
  entry.stale = false;
  entry.end ||= sentinel(body, {
    root: view.board,
    more: () => {
      const cur = entry.resolvedItems ||= typeof entry.spec.items === "function" ? entry.spec.items() : entry.spec.items;
      entry.drawn = nextCount(entry.drawn, cur.length);
      fillPanelGroup(view, entry);
    },
    label: left => t("Show {count} more", { count: left }),
  });
  const items = entry.resolvedItems ||= typeof g.items === "function" ? g.items() : g.items;
  const targets = view.focusTargets || [];
  const wanted = targets.length ? items.findIndex(item => {
    const id = String(g.rowKey(item) || "");
    return id && targets.some(tgt => tgt.startsWith(id) || tgt.includes(id));
  }) : -1;
  const count = Math.min(items.length, Math.max(PAGE, entry.drawn || 0, view.pages?.get(g.pageKey) || 0, wanted + 1));
  entry.drawn = count;
  if (view.pages) count > PAGE ? view.pages.set(g.pageKey, count) : view.pages.delete(g.pageKey);
  const shown = items.slice(0, count);
  const keep = new Set(shown.map(item => String(g.rowKey(item))));
  for (const [id, node] of entry.rows) if (!keep.has(id)) { node.remove(); entry.rows.delete(id); }
  shown.forEach((item, index) => {
    const id = String(g.rowKey(item)), sig = String(g.rowSig(item));
    let node = entry.rows.get(id);
    if (!node || node.dataset.sig !== sig) {
      const last = body.lastChild;
      let fresh;
      try { fresh = g.renderRow(body, item); }
      catch (error) { while (body.lastChild && body.lastChild !== last) body.lastChild.remove(); throw error; }
      fresh.dataset.sig = sig;
      if (node) node.replaceWith(fresh);
      entry.rows.set(id, node = fresh);
    }
    if (body.children[index] !== node) body.insertBefore(node, body.children[index] || entry.end.el);
  });
  if (entry.end.el.parentNode !== body || entry.end.el !== body.children[shown.length]) body.insertBefore(entry.end.el, entry.tailEl || null);
  entry.end.update(items.length - count);
  const tailSig = g.tailSig ? String(g.tailSig) : "";
  if (!g.tail) { entry.tailEl?.remove(); entry.tailEl = null; entry.tailSig = ""; }
  else if (!entry.tailEl || entry.tailEl.parentNode !== body || entry.tailSig !== tailSig) {
    entry.tailEl?.remove();
    entry.tailEl = g.tail(body);
    entry.tailSig = tailSig;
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
        for (const [k, s] of [["list", "listSig"], ["empty", "emptySig"], ["olderHost", "olderSig"]]) {
          this[k]?.remove(); this[k] = null; this[s] = "";
        }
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
      const list = state.list = kit.rows(board, { cols });
      list.classList.add("orbit-board-rows", ...splitClasses(className));
      list.classList.toggle("mod-compact", Boolean(compact));
      if (detailCol) list.style.setProperty("--orbit-ui-detail-col", detailCol);
      state.listSig = listSig;
    } else {
      if (state.list.parentNode !== board) board.appendChild(state.list);
      state.list.classList.toggle("mod-compact", Boolean(compact));
    }
    if (state.olderHost?.parentNode === board && state.list.nextSibling !== state.olderHost) board.insertBefore(state.list, state.olderHost);
    const wanted = new Set(groups.map(g => g.key));
    for (const [k, e] of state.groups) if (!wanted.has(k)) { e.end?.disconnect(); e.el.remove(); state.groups.delete(k); }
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
        Object.assign(entry, { el: entry.handle.el, header: entry.handle.header, body: entry.handle.body, folded: view.isFolded(g.key, mode, g.folded) });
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
    else if (!state.empty || state.emptySig !== emptySig) { state.empty?.remove(); state.empty = kit.empty(board, empty); state.emptySig = emptySig; }
    else if (state.empty.parentNode !== board) board.appendChild(state.empty);
    if (state.empty && state.olderHost?.parentNode === board && state.empty.nextSibling !== state.olderHost) board.insertBefore(state.empty, state.olderHost);
  }
  const olderSig = older ? String(older.sig ?? older.key ?? "") : "";
  if (!older) { state.olderHost?.remove(); state.olderHost = null; state.olderSig = ""; }
  else if (!state.olderHost || state.olderSig !== olderSig) {
    state.olderHost?.remove();
    const host = state.olderHost = board.ownerDocument.createElement("div");
    host.className = "orbit-board-older-row";
    board.appendChild(host);
    older.render(host);
    state.olderSig = olderSig;
  } else if (board.lastChild !== state.olderHost) board.appendChild(state.olderHost);
  return state;
}

function notifyEntries(view, section, snapshot) {
  try {
    const api = pluginApi(view.app || view.plugin?.app, "orbit-notify");
    const counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null;
    const list = counts?.actor === snapshot?.actor ? counts.entries?.[section] : null;
    return Array.isArray(list) ? list : null;
  } catch { return null; }
}

function joinWaiting(entries, items, keysOf) {
  const byKey = new Map();
  for (const item of items) for (const k of keysOf(item)) (byKey.get(k) || byKey.set(k, []).get(k)).push(item);
  const used = new Set(), rest = [];
  for (const e of entries) {
    let found = null;
    for (const k of e.keys || []) if (found = (byKey.get(k) || []).find(i => !used.has(i))) break;
    if (found) used.add(found); else rest.push(e);
  }
  return { items: items.filter(i => used.has(i)), entries: rest.sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.id).localeCompare(String(b.id))) };
}

function splitWaiting(view, section, snapshot, items, keysOf) {
  const entries = notifyEntries(view, section, snapshot);
  return entries ? joinWaiting(entries, items, keysOf) : { items, entries: [] };
}

function openEntry(view, entry) {
  const app = view.app || view.plugin.app;
  void view.plugin.run("Open item", () => {
    const api = pluginApi(app, "orbit-notify");
    return typeof api?.openItem === "function" ? api.openItem(entry.id) : api?.open?.();
  }, null, view);
}

function fillEntryRow(view, node, entry) {
  const key = entryKey(entry);
  node.replaceChildren();
  node.dataset.entry = entry.id;
  node.dataset.sig = entrySig(entry);
  kindIcon(kit.cell(node, "mod-icon orbit-board-cell is-kind"), ENTRY_ICONS[entry.kind] || "bell", t("Orbit notifications"), "accent");
  const title = kit.cell(node, "mod-title orbit-board-cell is-title");
  kit.el(title, "span", "orbit-board-title", entry.title || t("Untitled"));
  if (entry.text) kit.el(title, "span", "orbit-board-entry-text", entry.text);
  timeCell(node, entry.at);
  rowAction(kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions"), `${key}-open`, {
    icon: "external-link", label: t("Open item"), action: "open", onClick: () => openEntry(view, entry),
  });
  return node;
}

const renderEntryRow = (view, body, entry) => fillEntryRow(view, itemRow(body, { focusKey: entryKey(entry), className: "orbit-board-entry", onOpen: () => openEntry(view, entry) }), entry);

function waitingSpec(view, { section, key, items, entries = [], rowKey, rowSig, renderRow, icon = "inbox", iconKey = `${section}:inbox`, ...rest }) {
  return {
    key, pageKey: key, datasetGroup: "@waiting", title: t("Waiting for me"),
    tip: t(require("../../orbit-collab-core/notify-sections").SECTION_INFO[section].describe),
    icon, iconKey, count: items.length + entries.length, folded: false,
    items: () => entries.length ? [...items, ...entries.map(entry => ({ entry }))] : items,
    rowKey: item => item.entry ? entryKey(item.entry) : rowKey(item),
    rowSig: item => item.entry ? entrySig(item.entry) : rowSig(item),
    renderRow: (body, item, ...args) => item.entry ? renderEntryRow(view, body, item.entry) : renderRow(body, item, ...args),
    tail: !entries.length && !items.length ? body => kit.el(body, "p", "orbit-board-group-note", t("Nothing waits for you here.")) : null,
    tailSig: !entries.length && !items.length ? `nothing:${language()}` : "",
    ...rest,
  };
}

function coldRecord(plugin, kind, id) {
  const api = plugin.provider(), key = `${kind}/${id}`;
  if (!id || typeof api?.isCold !== "function" || (typeof api.thaw !== "function" && typeof api.warming !== "function")) return null;
  const thaws = thawsOf(api), known = thaws.get(key);
  if (known) return known;
  try { if (!api.isCold(kind, id)) return null; } catch { return null; }
  const state = { loading: true, error: "" };
  thaws.set(key, state);
  const { LOAD_DEADLINE_MS, loadTimeoutError } = require("../../orbit-core/ui/load-state");
  let started, timer = null;
  const run = () => typeof api.warming === "function" ? ((() => { try { api.get?.(kind, id); } catch {} })(), api.warming([key])) : api.thaw({ keys: [key] });
  try { started = Promise.resolve(run()); } catch (err) { started = Promise.reject(err); }
  state.promise = Promise.race([started, new Promise((_, rej) => { timer = setTimeout(() => rej(loadTimeoutError(LOAD_DEADLINE_MS)), LOAD_DEADLINE_MS); })])
    .finally(() => clearTimeout(timer))
    .then(() => { state.loading = false; }, err => { state.loading = false; state.error = errorText(err); throw err; })
    .finally(() => plugin.notify());
  state.promise.catch(() => {});
  return state;
}

const retryCold = (plugin, kind, id) => { const api = plugin.provider(); if (api) thawsOf(api).delete(`${kind}/${id}`); plugin.notify(); };
async function warmRecord(plugin, kind, id) {
  const api = plugin.provider(), key = `${kind}/${id}`;
  if (api && thawsOf(api).get(key)?.loading === false) thawsOf(api).delete(key);
  await coldRecord(plugin, kind, id)?.promise;
}
function coldTopics(plugin, spec) {
  const api = plugin.provider();
  if (typeof api?.coldTopics !== "function" || typeof api.thaw !== "function") return [];
  try { return api.coldTopics(spec)?.topics || []; } catch { return []; }
}
async function thawTopics(plugin, specs) {
  const api = plugin.provider();
  if (typeof api?.thaw !== "function") throw new Error("Enable Orbit Identity v1 in Settings → Community plugins, then retry.");
  for (const spec of specs) await api.thaw(spec);
}

function olderRow(view, parent, { key, label, countLabel, count, items, near = "", narrowed, thaw }) {
  const { runBusy } = kitLoading(), loading = view.olderLoading ||= new Map();
  const row = kit.button(parent, {
    label: count ? t(countLabel, { count }) : t(label), icon: "history", variant: "quiet",
    onClick: () => {
      if (loading.has(key)) return;
      const doc = row.ownerDocument, focused = doc.activeElement === row;
      const before = new Set([...view.board.querySelectorAll(items)].map(n => n.dataset.focusKey));
      const work = runBusy(row, () => thaw()), settled = () => { if (loading.get(key) === work) loading.delete(key); };
      loading.set(key, work);
      work.then(settled, settled);
      void view.plugin.run(label, async () => {
        await work;
        if (view.renderDeferred || view.holdsDrag()) return;
        view.refreshSafely?.(true);
        const shown = n => !n.disabled && (typeof n.getClientRects !== "function" || n.getClientRects().length > 0);
        const listed = [...view.board.querySelectorAll(items)], added = listed.filter(n => !before.has(n.dataset.focusKey));
        if (!added.length && narrowed) view.showStatus?.(t("Older items loaded. None match the current filters."), "info");
        if (focused && (!doc.activeElement || doc.activeElement === doc.body)) {
          ((near && added.find(n => n.closest?.(near) && shown(n))) || added.find(shown) || listed.filter(shown).at(-1))?.focus?.();
        }
      }, null, view);
    },
  });
  row.classList.add("orbit-board-older");
  row.dataset.focusKey = `older:${key}`;
  row.dataset.action = "show-older";
  const running = loading.get(key);
  if (running) runBusy(row, () => running).catch(() => {});
  return row;
}

module.exports = {
  appOf, runView, notifySections, plain, folderOf, headingTrail, breadcrumb,
  openDetailOf, syncPanel, groupSpec, panelRow, wireMenu,
  itemRow, kindIcon, timeCell, rowAction, threadLast, syncPanelGroups,
  notifyEntries, joinWaiting, splitWaiting, waitingSpec, renderEntryRow, fillEntryRow, entryKey, entrySig,
  coldRecord, retryCold, warmRecord, coldTopics, thawTopics, olderRow,
};
