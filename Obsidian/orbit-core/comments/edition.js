"use strict";

const DEFAULT_TEXTS = Object.freeze({
  "owner-only-edit": "This comment cannot be edited here.",
  "owner-only-delete": "This comment cannot be deleted here.",
  "deleter-only-restore": "These items cannot be restored here.",
  "purge-one": "It will not be shown any more.",
  "purge-many": "They will not be shown any more.",
  "admin-resolve": "",
  "replying-to": "↳ {name}",
  "history-unseen": "Edit history of this note (new changes)",
  "service-missing": "Comments are not available yet.",
  "attention": "Comments need attention. Review the diagnostics.",
  "range-denied": "The range of this comment cannot be changed here.",
});
const DEFAULT_EVENTS = Object.freeze({ thread: Object.freeze(["orbit-comments:changed"]), sidebar: Object.freeze(["orbit-comments:changed"]), posted: Object.freeze(["orbit-comments:changed"]) });
const holds = new Map();
const loadedCatalogs = new WeakMap();
let current = null;

function useEdition(adapter) {
  if (!adapter || typeof adapter !== "object") return () => {};
  current = adapter;
  holds.set(adapter, (holds.get(adapter) || 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const count = (holds.get(adapter) || 1) - 1;
    if (count > 0) { holds.set(adapter, count); return; }
    holds.delete(adapter);
    if (current === adapter) current = holds.size ? [...holds.keys()].pop() : null;
  };
}
function edition() { return current; }
function serviceOf(app, adapter = current) {
  if (typeof adapter?.service !== "function") return null;
  try { return adapter.service(app) || null; } catch { return null; }
}
function allows(action, record, actor, adapter = current) {
  if (typeof adapter?.can === "function") {
    try { return adapter.can(action, record, actor) === true; } catch { return false; }
  }
  return Boolean(actor && record && !Object.keys(record.conflicts || {}).length);
}
function wordingOf(key, adapter = current) {
  if (typeof adapter?.text === "function") {
    try { const value = adapter.text(key); if (typeof value === "string") return value; } catch {}
  }
  return Object.hasOwn(DEFAULT_TEXTS, key) ? DEFAULT_TEXTS[key] : "";
}
function eventsOf(view, adapter = current) {
  const list = adapter?.events?.[view];
  return Array.isArray(list) ? list : DEFAULT_EVENTS[view] || [];
}
function hostOf(adapter = current) { return typeof adapter?.host === "string" ? adapter.host : ""; }
function catalogsOf(adapter = current) { return Array.isArray(adapter?.catalogs) ? adapter.catalogs : []; }
function knownMessage(message, adapter = current) {
  if (!adapter || typeof message !== "string") return false;
  let list = loadedCatalogs.get(adapter);
  if (!list) {
    list = catalogsOf(adapter).map(source => { try { return typeof source === "function" ? source() : source; } catch { return null; } }).filter(catalog => catalog && typeof catalog === "object");
    loadedCatalogs.set(adapter, list);
  }
  return list.some(catalog => Object.hasOwn(catalog, message));
}
function storeFoldersOf(adapter = current) {
  const store = adapter?.store;
  return (Array.isArray(store) ? store : [store]).filter(folder => typeof folder === "string" && folder);
}
function excludedIn(path, adapter = current) {
  if (typeof path !== "string" || !path) return false;
  if (typeof adapter?.excluded === "function") {
    try { return Boolean(adapter.excluded(path)); } catch { return true; }
  }
  return storeFoldersOf(adapter).some(folder => path === folder || path.startsWith(folder + "/"));
}
function archivedIn(path, app, adapter = current) {
  try { return Boolean(adapter?.archived?.(path, app)); } catch { return false; }
}
function hiddenIn(path, adapter = current) {
  try { return Boolean(adapter?.hidden?.(path)); } catch { return false; }
}

module.exports = { DEFAULT_TEXTS, useEdition, edition, serviceOf, allows, wordingOf, eventsOf, hostOf, catalogsOf, knownMessage, storeFoldersOf, excludedIn, archivedIn, hiddenIn };
