"use strict";

const { t } = require("../runtime/i18n");
const { chip } = require("../ui/controls");
const archivedNote = (path, app) => require("./comment-anchor").archivedNote(path, app);
const { documentLifecycle, deletedDocument, documentEvents } = require("./notification-links");

const RESTORED_SHOWN_MS = 7 * 86400000;
const CLOCK_SKEW_MS = 60000;
const MOVE_HOPS = 4;
const STATE_CLASS = "orbit-document-state";
const DOCUMENT_STATE_LOOKS = Object.freeze({
  archived: Object.freeze({ text: "Archive", tone: "gray", icon: "archive", label: "Page archived" }),
  deleted: Object.freeze({ text: "Deleted", tone: "red", icon: "trash-2", label: "Page deleted" }),
  restored: Object.freeze({ text: "Restored", tone: "green", icon: "archive-restore", label: "Page restored" }),
});
const RANK = Object.freeze({ live: 0, restored: 1, archived: 2, deleted: 3 });
const UNKNOWN = Object.freeze({ state: "unknown", path: "" });

function referencesOf(app) {
  try {
    const api = app?.plugins?.plugins?.["orbit-identity"]?.api?.references;
    return api?.version === 1 ? api : null;
  } catch { return null; }
}

const nfc = path => (typeof path === "string" ? path.normalize("NFC") : "");
const exists = (app, path) => { try { return Boolean(app?.vault?.getAbstractFileByPath?.(path)); } catch { return false; } };
const leftArchive = (app, entry) => entry.event === "restored" || (entry.event === "moved" && archivedNote(entry.path, app) && !archivedNote(entry.to || "", app));

function restoreIndex(references) {
  const index = new Map();
  let list = [];
  try { list = references?.operations?.() || []; } catch { list = []; }
  for (const op of Array.isArray(list) ? list : []) {
    if (op?.action !== "restore" || !["applied", "partial"].includes(op.state)) continue;
    const at = Date.parse(op.at);
    if (!Number.isFinite(at)) continue;
    for (const doc of Array.isArray(op.documents) ? op.documents : []) {
      const key = nfc(doc?.path);
      if (key && !(index.get(key)?.at >= at)) index.set(key, { at, by: typeof op.actor === "string" ? op.actor : "" });
    }
  }
  return index;
}

function combine(list) {
  const known = list.filter(info => Object.hasOwn(RANK, info.state));
  if (!known.length) return list[0] || UNKNOWN;
  return known.reduce((best, info) => (RANK[info.state] < RANK[best.state] ? info : best));
}

function documentStates(app, { now = Date.now() } = {}) {
  const references = referencesOf(app), lifecycle = documentLifecycle(app), cache = new Map();
  let restores = null;
  const restoredAt = path => {
    restores ||= restoreIndex(references);
    let newest = restores.get(nfc(path)) || null;
    for (const entry of documentEvents(app, path, lifecycle)) if (leftArchive(app, entry) && !(newest && newest.at >= entry.at)) newest = { at: entry.at, by: entry.by };
    return newest && newest.at > 0 && now - newest.at <= RESTORED_SHOWN_MS && newest.at <= now + CLOCK_SKEW_MS ? newest : null;
  };
  const resolve = (path, hops) => {
    if (exists(app, path)) {
      if (archivedNote(path, app)) return { state: "archived", path };
      const back = restoredAt(path);
      return back ? { state: "restored", path, at: back.at, by: back.by } : { state: "live", path };
    }
    let linked = "live", status = null;
    try { linked = references?.linkState?.(path, "") || "live"; } catch { linked = "live"; }
    try { status = lifecycle?.status?.(path) || null; } catch { status = null; }
    if (status?.state === "moved" && typeof status.path === "string" && status.path && status.path !== path && hops < MOVE_HOPS) return resolve(status.path, hops + 1);
    if (linked === "archived" || status?.state === "archived") return { state: "archived", path: status?.state === "archived" && status.path ? status.path : path };
    const gone = deletedDocument(app, path, lifecycle);
    if (linked === "deleted" || gone) return { state: "deleted", path: gone?.path || path, at: gone?.at || 0, by: gone?.by || "" };
    return { state: "unknown", path };
  };
  const stateOf = path => {
    if (typeof path !== "string" || !path) return UNKNOWN;
    if (!cache.has(path)) {
      let info;
      try { info = resolve(path, 0); } catch { info = { state: "unknown", path }; }
      cache.set(path, Object.freeze(info));
    }
    return cache.get(path);
  };
  return Object.freeze({ stateOf, of: paths => combine((Array.isArray(paths) ? paths : []).map(stateOf)) });
}

function documentStateLabel(info) {
  const look = DOCUMENT_STATE_LOOKS[info?.state];
  if (!look) return "";
  return info.path ? t("{state}: {path}", { state: t(look.label), path: info.path }) : t(look.label);
}

function documentStateChip(parent, info, { size = "s" } = {}) {
  const look = DOCUMENT_STATE_LOOKS[info?.state];
  if (!look || !parent?.ownerDocument) return null;
  const label = documentStateLabel(info);
  const element = chip(parent, { text: t(look.text), tone: look.tone, icon: look.icon, size, title: label });
  element.classList.add(STATE_CLASS);
  element.dataset.documentState = info.state;
  element.setAttribute("role", "img");
  element.setAttribute("aria-label", label);
  return element;
}

const documentStateKey = info => (DOCUMENT_STATE_LOOKS[info?.state] ? `${info.state}:${info.path}` : "");

module.exports = { DOCUMENT_STATE_LOOKS, RESTORED_SHOWN_MS, STATE_CLASS, documentStates, documentStateLabel, documentStateChip, documentStateKey };
