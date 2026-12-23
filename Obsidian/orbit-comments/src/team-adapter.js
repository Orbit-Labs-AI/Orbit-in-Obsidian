"use strict";

const HOST = "orbit-identity";
const TEXTS = Object.freeze({
  "owner-only-edit": "Only the comment owner can edit it.",
  "owner-only-delete": "Only the comment owner can delete it.",
  "deleter-only-restore": "Only the member who deleted these items can restore them.",
  "purge-one": "No member will see it any more. The record stays in Git, and an agent can restore it.",
  "purge-many": "No member will see them any more. The record stays in Git, and an agent can restore it.",
  "admin-resolve": "As an admin, you can resolve or reopen {member}'s thread.",
  "replying-to": "Replying to {member}",
  "history-unseen": "Edit history of this note (new changes by other members)",
  "service-missing": "Enable matching Orbit Identity before using document comments.",
  "attention": "Comments need attention. Refresh Identity and review diagnostics.",
  "range-denied": "Only members who may edit the document can change a comment's range.",
  "outside": "Comments are not available for this note: it is outside the shared workspace.",
  "delete-missing": "Update Orbit Identity to delete comments.",
});
const COMMENT_RECORD_KEY = /^(?:comments?|reactions?|members?)[/:]/;
const KIND_SEPARATOR = /[/:]/;
const COMMENT_STORE_PLACES = Object.freeze(["admin", "purged", "flags"]);
const LEGACY_PAYLOAD_FIELDS = Object.freeze({
  "orbit-workspace:changed": Object.freeze(["recordsRevision", "documentsRevision", "records", "documents"]),
  "orbit-collab:changed": Object.freeze(["keys", "kinds", "places"]),
});
function touchesComments(detail) {
  const keys = detail?.keys, places = detail?.places;
  if (!Array.isArray(keys)) return true;
  if (keys.some(key => COMMENT_RECORD_KEY.test(String(key)) || !KIND_SEPARATOR.test(String(key)))) return true;
  return Array.isArray(places) && places.some(place => COMMENT_STORE_PLACES.includes(place));
}
function carriesPayload(event, detail) {
  const fields = LEGACY_PAYLOAD_FIELDS[event];
  return Boolean(fields && detail && typeof detail === "object" && fields.some(field => Object.hasOwn(detail, field)));
}
const TEAM_ADAPTER = Object.freeze({
  edition: "team",
  host: HOST,
  after: Object.freeze(["identity:journal"]),
  service(app) { const api = app?.plugins?.plugins?.[HOST]?.api; return api?.version === 1 ? api : null; },
  can(_action, record, actor) { return require("../../orbit-collab-core/permissions").canEdit(record, actor) === true; },
  text(key) { return Object.hasOwn(TEXTS, key) ? TEXTS[key] : ""; },
  get catalogs() { return require("../../orbit-core/collab/thread-catalogs").THREAD_CATALOGS; },
  events: Object.freeze({
    thread: Object.freeze(["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-comments:changed"]),
    sidebar: Object.freeze(["orbit-comments:changed", "orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed", "orbit-moves:changed"]),
    service: Object.freeze(["orbit-identity:loaded", "orbit-identity:changed"]),
    legacy: Object.freeze(["orbit-collab:changed", "orbit-identity:changed", "orbit-workspace:changed"]),
    posted: Object.freeze(["orbit-comments:changed", "orbit-collab:changed"]),
  }),
  followPath: (app, path) => require("../../orbit-core/collab/changes").followPath(app, path),
  touches: touchesComments,
  carriesPayload,
  warming(app) { return typeof app?.plugins?.plugins?.[HOST]?.api?.warming === "function"; },
  excluded: path => require("../../orbit-core/storage/vault-paths").excludedFolderPath(path),
  archived: (path, app) => require("../../orbit-core/storage/vault-paths").archivedPath(path, app),
  hidden: path => require("../../orbit-core/storage/vault-paths").hiddenPath(path),
});

module.exports = { TEAM_ADAPTER };
