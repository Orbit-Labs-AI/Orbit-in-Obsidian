"use strict";

const { archivedIn, call, edition, excludedIn, hiddenIn, storeFoldersOf, useEdition } = require("../runtime/comment-edition");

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
  "outside": "Comments are not available for this note.",
  "delete-missing": "Comments cannot be deleted here.",
});
const DEFAULT_EVENTS = Object.freeze({
  thread: Object.freeze(["orbit-comments:changed"]),
  sidebar: Object.freeze(["orbit-comments:changed"]),
  posted: Object.freeze(["orbit-comments:changed"]),
});

const loadedCatalogs = new WeakMap();

const serviceOf = (app, ad = edition()) => (typeof ad?.service === "function" ? call(() => ad.service(app) || null, null) : null);
const allows = (action, record, actor, ad = edition()) => (typeof ad?.can === "function"
  ? call(() => ad.can(action, record, actor) === true, false)
  : Boolean(actor && record && !Object.keys(record.conflicts || {}).length));
const wordingOf = (key, ad = edition()) => {
  const v = typeof ad?.text === "function" ? call(() => ad.text(key), null) : null;
  return typeof v === "string" ? v : (Object.hasOwn(DEFAULT_TEXTS, key) ? DEFAULT_TEXTS[key] : "");
};
const eventsOf = (view, ad = edition()) => (Array.isArray(ad?.events?.[view]) ? ad.events[view] : DEFAULT_EVENTS[view] || []);
const hostOf = (ad = edition()) => (typeof ad?.host === "string" ? ad.host : "");
const catalogsOf = (ad = edition()) => (Array.isArray(ad?.catalogs) ? ad.catalogs : []);

function knownMessage(msg, ad = edition()) {
  if (!ad || typeof msg !== "string") return false;
  let list = loadedCatalogs.get(ad);
  if (!list) loadedCatalogs.set(ad, (list = catalogsOf(ad).map(s => call(() => (typeof s === "function" ? s() : s), null)).filter(c => c && typeof c === "object")));
  return list.some(c => Object.hasOwn(c, msg));
}

module.exports = {
  DEFAULT_TEXTS, useEdition, edition, serviceOf, allows, wordingOf, eventsOf,
  hostOf, catalogsOf, knownMessage, storeFoldersOf, excludedIn, archivedIn, hiddenIn,
};
