"use strict";

const { validLogin } = require("../runtime/login");

const LIFECYCLE_EVENTS = new Set(["created", "moved", "archived", "deleted", "restored"]);
const REVIEW_SHAPE = "approve,revise";

const identityApi = app => { try { return app?.plugins?.plugins?.["orbit-identity"]?.api || null; } catch { return null; } };
const exists = (app, path) => { try { return Boolean(app?.vault?.getAbstractFileByPath?.(path)); } catch { return false; } };
const posTime = v => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; };
const normMeta = (src, path) => ({
  path, at: posTime(src.at), by: validLogin(src.by) ? src.by : "",
  commit: typeof src.commit === "string" ? src.commit : "",
});

function documentLifecycle(app) {
  let api = null;
  try { api = identityApi(app)?.documentLifecycle || null; } catch { api = null; }
  return api && api.version === 1 && typeof api.status === "function" ? api : null;
}

function followMoves(app, path, lifecycle) {
  let current = path, status = null;
  for (let hop = 0; hop < 4; hop++) {
    if (exists(app, current)) return { current, status, live: true };
    status = lifecycle.status(current);
    if (status?.state !== "moved" || typeof status.path !== "string" || !status.path || status.path === current) break;
    current = status.path;
  }
  return { current, status, live: exists(app, current) };
}

function deletedDocument(app, path, lifecycle = documentLifecycle(app), written = null) {
  if (!lifecycle || typeof path !== "string" || !path) return null;
  try {
    const page = written && lifecycle.status(path, written);
    if (page) return page.state === "deleted" ? normMeta(page, page.path) : null;
    const { current, status, live } = followMoves(app, path, lifecycle);
    return !live && status?.state === "deleted" ? normMeta(status, current) : null;
  } catch { return null; }
}

function awaitedPage(app, path, lifecycle = documentLifecycle(app)) {
  try {
    const { status, live } = followMoves(app, path, lifecycle);
    return !live && status?.awaited === true;
  } catch { return false; }
}

function standingPage(app, path, lifecycle = documentLifecycle(app)) {
  if (!lifecycle) return exists(app, path) ? path : "";
  try {
    const { current, status, live } = followMoves(app, path, lifecycle);
    return live ? current : status?.state === "archived" && exists(app, status.path) ? status.path : "";
  } catch { return ""; }
}

function documentEvents(app, path, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof lifecycle.history !== "function" || typeof path !== "string" || !path) return [];
  try {
    const list = lifecycle.history(path);
    return (Array.isArray(list) ? list : [])
      .filter(e => e && LIFECYCLE_EVENTS.has(e.event) && Number.isFinite(Number(e.at)))
      .map(e => ({
        event: e.event, path: typeof e.path === "string" ? e.path : path,
        to: typeof e.to === "string" ? e.to : "", at: Number(e.at),
        by: validLogin(e.by) ? e.by : "", commit: typeof e.commit === "string" ? e.commit : "",
      }))
      .sort((a, b) => a.at - b.at);
  } catch { return []; }
}

function reviewPagePath(values) {
  if (!values || !String(values.title || "").startsWith("审阅：")) return "";
  if ((Array.isArray(values.options) ? values.options : []).map(o => o?.id).join(",") !== REVIEW_SHAPE) return "";
  const target = /\[\[([^\]|#^]+)(?:[|#^][^\]]*)?\]\]/.exec(String(values.rationale || ""))?.[1]?.trim() || "";
  return !target ? "" : /\.md$/i.test(target) ? target : `${target}.md`;
}

function reviewHookPage(app, id) {
  let p = "";
  try { const api = identityApi(app)?.reviews; p = id && api?.version === 1 && typeof api.pageOf === "function" ? api.pageOf(id) : ""; } catch {}
  return typeof p === "string" && p && exists(app, p) ? p : "";
}

function reviewEnd(app, id) {
  try { return identityApi(app)?.reviews?.endOf?.(id) || null; } catch { return null; }
}

function reviewPage(app, record) {
  const page = reviewPagePath(record?.values);
  return page ? reviewHookPage(app, record?.id) || page : "";
}

function fateUnread(app) {
  try { return identityApi(app)?.references?.ready?.() === false; } catch { return false; }
}

function fateOf(app, kind, id) {
  try { return identityApi(app)?.references?.recordState?.(kind, id) || null; } catch { return null; }
}

const mayBeKept = (app, id) => fateUnread(app) || fateOf(app, "decision", id)?.state === "kept";

function taskWithPage(app, task) {
  const fate = task && !fateUnread(app) ? fateOf(app, "task", task.id) : null;
  if (fate?.state === "deleted") return null;
  if (fate?.state !== "archived") return task;
  const lifecycle = Object.freeze({ state: "archived", at: typeof fate.at === "string" ? fate.at : "", by: typeof fate.actor === "string" ? fate.actor : "" });
  return { ...task, values: { ...task.values, archived: true }, lifecycle };
}

function tasksWithPages(app, tasks) {
  const shown = tasks.map(task => taskWithPage(app, task));
  return shown.some((task, i) => task !== tasks[i]) ? shown.filter(Boolean) : tasks;
}

function boundDecision(app, record, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || !record || typeof record.id !== "string" || !record.values) return null;
  const page = reviewPagePath(record.values);
  if (page) {
    if (reviewHookPage(app, record.id)) return null;
    const gone = deletedDocument(app, page, lifecycle) || reviewEnd(app, record.id);
    return gone ? { ...normMeta(gone, gone.path), reason: "review" } : null;
  }
  let found = null;
  try {
    const api = app?.plugins?.plugins?.["orbit-decisions"]?.api;
    found = api?.version === 1 && typeof api.documentBound === "function" ? api.documentBound(record.id) : null;
  } catch { found = null; }
  return found && typeof found.path === "string" && found.path && !mayBeKept(app, record.id) ? { ...normMeta(found, found.path), reason: "block" } : null;
}

const decisionDiscussionHidden = (app, record, lifecycle) => Boolean(record && !record.archived && boundDecision(app, record, lifecycle));
const decisionFrozen = (app, record) => Boolean(record?.archived || decisionDiscussionHidden(app, record));

function documentArchived(record, bound) {
  if (!record || !bound || record.archived) return record;
  return { ...record, archived: { actor: bound.by || "", at: bound.at ? new Date(bound.at).toISOString() : "", derived: "document-deleted", path: bound.path } };
}

function deletedThread(app, id, lifecycle = documentLifecycle(app)) {
  if (!lifecycle || typeof id !== "string" || !id) return null;
  let location = null;
  try { location = identityApi(app)?.comments?.location?.(id) || null; } catch { location = null; }
  if (location?.status === "deleted") {
    const path = typeof location.path === "string" ? location.path : "";
    if (path) {
      try {
        const res = followMoves(app, path, lifecycle);
        if (res.live) return null;
        if (res.status?.state === "deleted") return normMeta(res.status, res.current);
      } catch {}
    }
    const parsed = Date.parse(location.at);
    return { path, at: posTime(location.at) || (Number.isFinite(parsed) ? parsed : 0), by: validLogin(location.by) ? location.by : "", commit: "" };
  }
  return typeof location?.path === "string" && location.path ? deletedDocument(app, location.path, lifecycle) : null;
}

module.exports = { documentLifecycle, deletedDocument, awaitedPage, standingPage, documentEvents, reviewPagePath, reviewPage, fateUnread, taskWithPage, tasksWithPages, boundDecision, decisionDiscussionHidden, decisionFrozen, documentArchived, deletedThread };
