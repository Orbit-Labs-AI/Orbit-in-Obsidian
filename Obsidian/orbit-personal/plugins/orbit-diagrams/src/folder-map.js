"use strict";
const { place, inStore } = require("../../../core/store-layout");
const LABELS = Object.freeze({
  en: { upper: "Pinned", middle: "Folders", store: "Orbit Store", empty: "No folders found." },
  zh: { upper: "置顶区", middle: "文件夹", store: "Orbit 存储", empty: "未找到文件夹。" },
});
function parseFolderOptions(source) {
  const opts = { title: "", showStore: true };
  for (const raw of String(source || "").split(/\r?\n/)) {
    const m = /^([a-zA-Z]+)\s*[:=]\s*(.+)$/.exec(raw.trim());
    if (m && m[1].toLowerCase() === "title") opts.title = m[2].trim();
    else if (m && /^(store|showstore)$/i.test(m[1])) opts.showStore = m[2].trim().toLowerCase() !== "false";
  }
  return opts;
}
function countChildren(folder) {
  let n = 0;
  for (const c of folder?.children || []) n += Array.isArray(c.children) ? countChildren(c) : 1;
  return n;
}
function collectFolderMap(app, source = "") {
  const opts = parseFolderOptions(source), storeRoot = place("root");
  const panes = app?.plugins?.plugins?.["orbit-split-explorer"]?.api?.paneFolders?.() || null;
  const lookup = p => app?.vault?.getAbstractFileByPath?.(p) || null;
  const entry = p => {
    const f = lookup(p);
    return {
      path: p, name: p.split("/").pop() || p, count: f ? countChildren(f) : 0, isStore: inStore(p) };
      };
  if (panes && (Array.isArray(panes.upper) || Array.isArray(panes.middle) || Array.isArray(panes.agent))) {
    const store = (panes.agent || []).filter(p => inStore(p) || p === storeRoot);
    if (!store.length && lookup(storeRoot)) store.push(storeRoot);
    const groups = [["upper", panes.upper], ["middle", panes.middle], ["store", opts.showStore ? store : []]].filter(([, l]) => l?.length).map(([kind,
      l]) => ({ kind, items: l.map(entry) }));
    return { source: "split-explorer", title: opts.title, storeRoot, groups };
  }
  const storeItems = [], mainItems = [];
  for (const c of (app?.vault?.getRoot?.()?.children || []).filter(x => Array.isArray(x?.children) && !String(x.path || "").split("/").some(s => s.startsWith(".")))) {
    const item = { path: c.path, name: c.name || c.path, count: countChildren(c), isStore: inStore(c.path) };
    if (item.isStore) storeItems.push(item); else if (!/^archive$/i.test(item.name)) mainItems.push(item);
  }
  const byPath = (a, b) => a.path.localeCompare(b.path), groups = [];
  if (mainItems.length) groups.push({ kind: "middle", items: mainItems.sort(byPath) });
  if (opts.showStore && storeItems.length) groups.push({ kind: "store", items: storeItems.sort(byPath) });
  return { source: "vault", title: opts.title, storeRoot, groups };
}
function renderFolderMap(container, app, source, lang = "zh") {
  const dict = LABELS[lang === "en" ? "en" : "zh"], map = collectFolderMap(app, source), doc = container.ownerDocument || globalThis.document;
  const mk = (parent, tag, cls, text) => {
    const e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    parent.appendChild(e);
    return e;
    };
  container.textContent = "";
  const frame = mk(container, "div", "orbit-diagrams-frame orbit-folder-map-wrap");
  if (map.title) mk(frame, "div", "orbit-folder-map__title", map.title);
  const grid = mk(frame, "div", "orbit-folder-map");
  if (!map.groups.length) mk(grid, "div", "orbit-folder-map__title", dict.empty);
  for (const group of map.groups) {
    const card = mk(grid, "div", `orbit-folder-map__group orbit-folder-map__group--${group.kind}`);
    mk(card, "div", "orbit-folder-map__title", dict[group.kind] || group.kind);
    const list = mk(card, "div", "orbit-folder-map__list");
    for (const item of group.items) {
      const row = mk(list, "div", "orbit-folder-map__item");
      row.setAttribute("data-path", item.path);
      mk(row, "span", "", item.name);
      mk(row, "span", "orbit-folder-map__count", String(item.count));
      }
  }
  return map;
}
module.exports = { parseFolderOptions, collectFolderMap, renderFolderMap };
