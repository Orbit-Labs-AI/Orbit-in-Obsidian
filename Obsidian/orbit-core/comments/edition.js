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
const DEFAULT_EVENTS = Object.freeze({
  thread: Object.freeze(["orbit-comments:changed"]),
  sidebar: Object.freeze(["orbit-comments:changed"]),
  posted: Object.freeze(["orbit-comments:changed"]),
});
const holds = new Map(), loadedCatalogs = new WeakMap();
let current = null;
const call = (fn, fb) => { try { return fn(); } catch { return fb; } };

function useEdition(adapter) {
  if (!adapter || typeof adapter !== "object") return () => {};
  current = adapter;
  holds.set(adapter, (holds.get(adapter) || 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    const n = (holds.get(adapter) || 1) - 1;
    if (n > 0) { holds.set(adapter, n); return; }
    holds.delete(adapter);
    if (current === adapter) current = holds.size ? [...holds.keys()].pop() : null;
  };
}

const edition = () => current;
const serviceOf = (app, ad = current) => (typeof ad?.service === "function" ? call(() => ad.service(app) || null, null) : null);
const allows = (action, record, actor, ad = current) => (typeof ad?.can === "function"
  ? call(() => ad.can(action, record, actor) === true, false)
  : Boolean(actor && record && !Object.keys(record.conflicts || {}).length));
const wordingOf = (key, ad = current) => {
  const v = typeof ad?.text === "function" ? call(() => ad.text(key), null) : null;
  return typeof v === "string" ? v : (Object.hasOwn(DEFAULT_TEXTS, key) ? DEFAULT_TEXTS[key] : "");
};
const eventsOf = (view, ad = current) => (Array.isArray(ad?.events?.[view]) ? ad.events[view] : DEFAULT_EVENTS[view] || []);
const hostOf = (ad = current) => (typeof ad?.host === "string" ? ad.host : "");
const catalogsOf = (ad = current) => (Array.isArray(ad?.catalogs) ? ad.catalogs : []);
const storeFoldersOf = (ad = current) => (Array.isArray(ad?.store) ? ad.store : [ad?.store]).filter(s => typeof s === "string" && s);
const archivedIn = (path, app, ad = current) => call(() => Boolean(ad?.archived?.(path, app)), false);
const hiddenIn = (path, ad = current) => call(() => Boolean(ad?.hidden?.(path)), false);

function knownMessage(msg, ad = current) {
  if (!ad || typeof msg !== "string") return false;
  let list = loadedCatalogs.get(ad);
  if (!list) loadedCatalogs.set(ad, (list = catalogsOf(ad).map(s => call(() => (typeof s === "function" ? s() : s), null)).filter(c => c && typeof c === "object")));
  return list.some(c => Object.hasOwn(c, msg));
}

function excludedIn(path, ad = current) {
  if (typeof path !== "string" || !path) return false;
  if (typeof ad?.excluded === "function") return call(() => Boolean(ad.excluded(path)), true);
  return storeFoldersOf(ad).some(f => path === f || path.startsWith(`${f}/`));
}

module.exports = {
  DEFAULT_TEXTS, useEdition, edition, serviceOf, allows, wordingOf, eventsOf,
  hostOf, catalogsOf, knownMessage, storeFoldersOf, excludedIn, archivedIn, hiddenIn,
};
