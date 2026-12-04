"use strict";

const kit = require("../../orbit-collab-core/ui-kit");
const { t, language } = require("../../orbit-core/runtime/i18n");
const { pluginApi } = require("./ui");
const { itemRow, kindIcon, timeCell } = require("./rows");

const ENTRY_ICONS = Object.freeze({
  task: "list-checks", decision: "vote", page: "eye", document: "file-text",
  provided: "git-pull-request", mention: "at-sign", comment: "message-square", edit: "pencil-line",
});
const entryKey = e => `notify:${e.id}`;
const entrySig = e => JSON.stringify([e.id, e.kind, e.title, e.text, e.sender, e.at, language()]);

function notifyEntries(view, section, snapshot) {
  const api = pluginApi(view.app || view.plugin?.app, "orbit-notify");
  let counts = null;
  try { counts = api?.version === 1 && typeof api.sections === "function" ? api.sections() : null; } catch {}
  const list = counts?.actor === snapshot?.actor ? counts.entries?.[section] : null;
  return Array.isArray(list) ? list : null;
}

function joinWaiting(entries, items, keysOf) {
  const byKey = new Map();
  for (const item of items) for (const k of keysOf(item)) (byKey.get(k) || byKey.set(k, []).get(k)).push(item);
  const used = new Set(), rest = [];
  for (const e of entries) {
    let found = null;
    for (const k of e.keys || []) { if (found = (byKey.get(k) || []).find(i => !used.has(i))) break; }
    if (found) used.add(found); else rest.push(e);
  }
  return { items: items.filter(i => used.has(i)), entries: rest.sort((a, b) => (b.at || 0) - (a.at || 0) || String(a.id).localeCompare(String(b.id))) };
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
  const actions = kit.cell(node, "mod-actions orbit-board-cell is-actions orbit-board-hover-actions");
  const btn = kit.iconButton(actions, { icon: "external-link", label: t("Open item"), size: "small", onClick: () => openEntry(view, entry) });
  btn.dataset.focusKey = `${key}-open`;
  btn.dataset.action = "open";
  return node;
}

const renderEntryRow = (view, body, entry) => fillEntryRow(view, itemRow(body, { focusKey: entryKey(entry), className: "orbit-board-entry", onOpen: () => openEntry(view, entry) }), entry);

function withEntries(spec, entries, view) {
  if (!entries.length) return spec;
  const { items, rowKey, rowSig, renderRow } = spec;
  return {
    ...spec, count: (spec.count || 0) + entries.length, tail: null, tailSig: "",
    items: () => [...items(), ...entries.map(entry => ({ entry }))],
    rowKey: item => item.entry ? entryKey(item.entry) : rowKey(item),
    rowSig: item => item.entry ? entrySig(item.entry) : rowSig(item),
    renderRow: (body, item, ...rest) => item.entry ? renderEntryRow(view, body, item.entry) : renderRow(body, item, ...rest),
  };
}

function waitingSpec(view, { section, key, items, entries, rowKey, rowSig, renderRow, icon = "inbox", iconKey = `${section}:inbox`, ...rest }) {
  const lang = language();
  const base = {
    key,
    pageKey: key,
    datasetGroup: "@waiting",
    title: t("Waiting for me"),
    tip: t(require("../../orbit-collab-core/notify-sections").SECTION_INFO[section].describe),
    icon,
    iconKey,
    count: items.length,
    folded: false,
    items: () => items,
    rowKey,
    rowSig,
    renderRow,
    tail: items.length ? null : body => kit.el(body, "p", "orbit-board-group-note", t("Nothing waits for you here.")),
    tailSig: items.length ? "" : `nothing:${lang}`,
    ...rest,
  };
  return withEntries(base, entries, view);
}

module.exports = { notifyEntries, joinWaiting, withEntries, waitingSpec, renderEntryRow, fillEntryRow, entryKey, entrySig };
