"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { itemRow, kindIcon, timeCell } = require("./rows");

const ENTRY_ICONS = Object.freeze({ task: "list-checks", decision: "vote", page: "eye", document: "file-text", provided: "git-pull-request", mention: "at-sign", comment: "message-square", edit: "pencil-line" });

function notifyEntries(view, section, snapshot) {
  const api = (view.app || view.plugin?.app)?.plugins?.plugins?.["orbit-notify"]?.api;
  let counts = null;
  try { counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch { counts = null; }
  const list = counts && counts.actor === snapshot?.actor ? counts.entries?.[section] : null;
  return Array.isArray(list) ? list : null;
}

function joinWaiting(entries, items, keysOf) {
  const byKey = new Map();
  for (const item of items) for (const key of keysOf(item)) { const list = byKey.get(key); if (list) list.push(item); else byKey.set(key, [item]); }
  const used = new Set(), rest = [];
  for (const entry of entries) {
    let found = null;
    for (const key of entry.keys || []) { found = (byKey.get(key) || []).find(item => !used.has(item)) || null; if (found) break; }
    if (found) used.add(found); else rest.push(entry);
  }
  return { items: items.filter(item => used.has(item)), entries: rest.sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.id).localeCompare(String(b.id))) };
}

const entryKey = entry => `notify:${entry.id}`;
const entrySig = entry => JSON.stringify([entry.id, entry.kind, entry.title, entry.text, entry.sender, entry.at, language()]);

function openEntry(view, entry) {
  const app = view.app || view.plugin.app;
  void view.plugin.run("Open item", () => { const api = app?.plugins?.plugins?.["orbit-notify"]?.api; return typeof api?.openItem === "function" ? api.openItem(entry.id) : api?.open?.(); }, null, view);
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
  const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
  const button = kit.iconButton(actions, { icon: "external-link", label: t("Open item"), size: "small", onClick: () => openEntry(view, entry) });
  button.dataset.focusKey = `${key}-open`; button.dataset.action = "open";
  return node;
}

function renderEntryRow(view, body, entry) {
  const node = itemRow(body, { focusKey: entryKey(entry), className: "orbit-board-entry", onOpen: () => openEntry(view, entry) });
  return fillEntryRow(view, node, entry);
}

function withEntries(spec, entries, view) {
  if (!entries.length) return spec;
  const items = spec.items, rowKey = spec.rowKey, rowSig = spec.rowSig, renderRow = spec.renderRow;
  return { ...spec, count: (spec.count || 0) + entries.length, tail: null, tailSig: "",
    items: () => [...items(), ...entries.map(entry => ({ entry }))],
    rowKey: item => (item.entry ? entryKey(item.entry) : rowKey(item)),
    rowSig: item => (item.entry ? entrySig(item.entry) : rowSig(item)),
    renderRow: (body, item, ...rest) => (item.entry ? renderEntryRow(view, body, item.entry) : renderRow(body, item, ...rest)) };
}

module.exports = { notifyEntries, joinWaiting, withEntries, renderEntryRow, fillEntryRow, entryKey, entrySig };
