"use strict";

/**
 * Synchronous, side-effect-free document lifecycle and link helpers split from notifications (`V2-ARCH-02`).
 * Readers use these to hide or archive discussions and decisions tied to deleted pages without pulling Journal or Notify state.
 */

const { validLogin } = require("../runtime/login");

// Lifecycle hints: Identity computes them in memory; everything here is a view over what Identity reports.
// A page that exists in the vault is never deleted, whatever the record says.
const LIFECYCLE_EVENTS = new Set(["created", "moved", "archived", "deleted", "restored"]);

function identityApi(app) {
  try { return app?.plugins?.plugins?.["orbit-identity"]?.api || null; } catch { return null; }
}

function documentLifecycle(app) {
  let api = null;
  try { api = identityApi(app)?.documentLifecycle || null; } catch { api = null; }
  return api && api.version === 1 && typeof api.status === "function" ? api : null;
}

const exists = (app, path) => {
  try { return Boolean(app?.vault?.getAbstractFileByPath?.(path)); } catch { return false; }
};

// `{path, at, by, commit}` of a deleted page (`at` in ms, `by` a login or ""), or null.
function deletedDocument(app, path, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof path !== "string" || !path) return null;
  try {
    let current = path, status = null;
    for (let hop = 0; hop < 4; hop++) {
      if (exists(app, current)) return null;
      status = lifecycle.status(current);
      if (status?.state !== "moved" || typeof status.path !== "string" || !status.path || status.path === current) break;
      current = status.path;
    }
    if (status?.state !== "deleted" || exists(app, current)) return null;
    const at = Number(status.at);
    return { path: current, at: Number.isFinite(at) && at > 0 ? at : 0, by: validLogin(status.by) ? status.by : "", commit: typeof status.commit === "string" ? status.commit : "" };
  } catch { return null; }
}

// The page's lifecycle entries, oldest first: `{event, path, to, at, by, commit}` (`at` in ms); [] without the API.
function documentEvents(app, path, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof lifecycle.history !== "function" || typeof path !== "string" || !path) return [];
  try {
    const list = lifecycle.history(path);
    return (Array.isArray(list) ? list : [])
      .filter(entry => entry && LIFECYCLE_EVENTS.has(entry.event) && Number.isFinite(Number(entry.at)))
      .map(entry => ({
        event: entry.event,
        path: typeof entry.path === "string" ? entry.path : path,
        to: typeof entry.to === "string" ? entry.to : "",
        at: Number(entry.at),
        by: validLogin(entry.by) ? entry.by : "",
        commit: typeof entry.commit === "string" ? entry.commit : "",
      }))
      .sort((a, b) => a.at - b.at);
  } catch { return []; }
}

// The page a review decision reviews: the decision has the review shape (title "审阅：…", options approve and revise in
// this order) and its rationale links the page (`审阅 [[path|title]]`, written by the review service). "" otherwise.
const REVIEW_SHAPE = ["approve", "revise"].join(",");
function reviewPagePath(values) {
  if (!values || !String(values.title || "").startsWith("审阅：")) return "";
  if ((Array.isArray(values.options) ? values.options : []).map(option => option?.id).join(",") !== REVIEW_SHAPE) return "";
  const match = /\[\[([^\]|#^]+)(?:[|#^][^\]]*)?\]\]/.exec(String(values.rationale || ""));
  const target = match ? match[1].trim() : "";
  return !target ? "" : /\.md$/i.test(target) ? target : `${target}.md`;
}

// A document-bound decision of a deleted page: `{path, at, by, commit, reason}` or null.
function boundDecision(app, record, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || !record || typeof record.id !== "string" || !record.values) return null;
  const page = reviewPagePath(record.values);
  if (page) { const gone = deletedDocument(app, page, lifecycle); return gone ? { ...gone, reason: "review" } : null; }
  let found = null;
  try {
    const api = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    found = api?.version === 1 && typeof api.documentBound === "function" ? api.documentBound(record.id) : null;
  } catch { found = null; }
  if (!found || typeof found.path !== "string" || !found.path) return null;
  const at = Number(found.at);
  return { path: found.path, at: Number.isFinite(at) && at > 0 ? at : 0, by: validLogin(found.by) ? found.by : "", commit: typeof found.commit === "string" ? found.commit : "", reason: "block" };
}

// A document-bound decision of a deleted page counts as archived without writing anything.
function documentArchived(record, bound) {
  if (!record || !bound || record.archived) return record;
  return { ...record, archived: { actor: bound.by || "", at: bound.at ? new Date(bound.at).toISOString() : "", derived: "document-deleted", path: bound.path } };
}

// A document comment thread whose page is deleted.
function deletedThread(app, id, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof id !== "string" || !id) return null;
  let location = null;
  try { location = identityApi(app)?.comments?.location?.(id) || null; } catch { location = null; }
  if (location?.status === "deleted") {
    const at = Number(location.at), path = typeof location.path === "string" ? location.path : "";
    if (path && exists(app, path)) return null;
    const known = path ? deletedDocument(app, path, lifecycle) : null;
    return known || { path, at: Number.isFinite(at) && at > 0 ? at : Number.isFinite(Date.parse(location.at)) ? Date.parse(location.at) : 0, by: validLogin(location.by) ? location.by : "", commit: "" };
  }
  return typeof location?.path === "string" && location.path ? deletedDocument(app, location.path, lifecycle) : null;
}

module.exports = {
  documentLifecycle,
  deletedDocument,
  documentEvents,
  reviewPagePath,
  boundDecision,
  documentArchived,
  deletedThread,
};
