"use strict";

const { archivedPath, protectedPath } = require("./markdown");
const { t } = require("../orbit-core/runtime/i18n");
const { CALLOUT: REVIEW_CALLOUT } = require("./review-state");
const { revealInNote, lineKey, blockKey } = require("./reveal");
const { place } = require("./store-layout");
const { parseFenceOpen, isFenceClose } = require("../orbit-core/markdown/fences");
const taskPlace = record => require("./relevance").taskPlace(record);
let _router = null;
const routerOf = app => (_router ||= require("../orbit-core/runtime/router")).getRouter(app);

const CANDIDATE_CATEGORIES = new Set(["mention-candidate", "decision-request-candidate"]);
const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const OPEN = {
  "orbit-board": ["openTask", "board.openTask", "Enable Orbit Board to open this task."],
  "orbit-decisions": ["openDecision", "decisions.openDecision", "Enable Orbit Decisions to open this decision."],
};

function findVaultFile(app, filePath) {
  const get = app?.vault?.getAbstractFileByPath;
  if (typeof get !== "function" || typeof filePath !== "string" || !filePath) return null;
  const direct = get.call(app.vault, filePath);
  if (direct) return direct;
  for (const form of ["NFC", "NFD"]) {
    const alt = filePath.normalize(form);
    if (alt !== filePath) { const hit = get.call(app.vault, alt); if (hit) return hit; }
  }
  return null;
}

async function openDetails(app, id, targetId, options) {
  const [method, route, missing] = OPEN[id];
  const r = app ? routerOf(app) : null;
  if (r?.has?.(route)) return r.open(route, { id: targetId, ...(options || {}) });
  const api = pluginApi(app, id);
  if (typeof api?.[method] !== "function") throw new Error(t(missing));
  return api[method](targetId, options);
}

function findReviewCalloutLine(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    if (fence) { if (isFenceClose(lines[i], fence)) fence = null; continue; }
    const opened = parseFenceOpen(lines[i]);
    if (opened) { fence = opened; continue; }
    if (REVIEW_CALLOUT.test(lines[i])) return i;
  }
  return undefined;
}

async function revealPage(app, path, options) {
  const file = findVaultFile(app, path);
  let line;
  try { if (file) line = findReviewCalloutLine(await app.vault.cachedRead(file)); } catch { line = undefined; }
  return revealInNote(app, { path: file?.path || path, line }, options);
}

function revealSource(app, source, options) {
  const text = typeof source.text === "string" ? source.text : "", first = text.split("\n").find(l => l.trim()) || "";
  return revealInNote(app, { path: source.path, line: source.line, endLine: source.endLine, blockId: source.blockId || "", lineKey: first ? lineKey(first) : "", blockKey: text ? blockKey(text) : "" }, options);
}

async function revealThread(app, { topicId, commentId = "", comments = null, path = "", line } = {}, options) {
  const api = pluginApi(app, "orbit-comments");
  let failure = null;
  if (typeof api?.reveal === "function") {
    try { const res = await api.reveal({ ...options, topicId, commentId }); if (res?.ok !== false) return res; }
    catch (error) { failure = error; }
  }
  let loc = null;
  try { loc = comments?.location?.(topicId) || null; } catch {}
  const at = loc?.path || path;
  if (!at) throw failure || new Error(t("Enable Orbit Comments to open this comment."));
  if (loc?.status === "attached" && loc.to > loc.from) return revealInNote(app, { path: at, from: loc.from, to: loc.to, line: loc.line }, options);
  return revealInNote(app, { path: at, line: Number.isInteger(loc?.line) ? loc.line : line }, options);
}

async function openTaskPlace(app, record, options) {
  const where = taskPlace(record);
  if (where === "source") return revealSource(app, record.source, options);
  if (where === "note") return revealInNote(app, { path: record.values.note }, options);
  return openDetails(app, "orbit-board", record.id, options);
}

async function openDecisionPlace(app, id, { get = () => null } = {}, options = undefined) {
  const decisions = pluginApi(app, "orbit-decisions");
  let found = null;
  try { found = typeof decisions?.locate === "function" ? await decisions.locate(id) : null; } catch {}
  if (!found) {
    const p = `${place("decisions")}/${id}.md`;
    if (findVaultFile(app, p)) found = { path: p, line: 0 };
  }
  const hit = found?.path ? findVaultFile(app, found.path) : null;
  if (hit) return revealInNote(app, { path: hit.path || found.path, line: Number.isInteger(found.line) && found.line >= 0 ? found.line : undefined }, options);
  let task = null;
  try { const d = get("decision", id); task = d?.values?.taskId ? get("task", d.values.taskId) : null; } catch {}
  if (task && taskPlace(task) !== "details") return openTaskPlace(app, task, options);
  return openDetails(app, "orbit-decisions", id, options);
}

function resolveMovedPage(app, path, moves) {
  if (typeof path !== "string" || !path) return "";
  let cur = path;
  const hit = findVaultFile(app, cur);
  if (hit) cur = hit.path || cur;
  else if (typeof moves?.resolve === "function") {
    try { const next = moves.resolve(cur); if (typeof next === "string" && next) cur = findVaultFile(app, next)?.path || next; } catch {}
  }
  return archivedPath(cur, app) || protectedPath(cur) ? "" : cur;
}

async function openReminderTarget(app, row, { get = () => null, comments = null, moves = null, newLeaf, leaf } = {}, options = undefined) {
  const reveal = options ?? (newLeaf !== undefined || leaf ? { ...(newLeaf !== undefined ? { newLeaf } : {}), ...(leaf ? { leaf } : {}) } : undefined);
  const extra = row.commentId ? { ...(reveal || {}), commentId: row.commentId } : reveal;
  if (row.kind === "page") {
    const target = resolveMovedPage(app, row.targetId, moves);
    if (!target) throw new Error(t("This page is no longer available."));
    return revealPage(app, target, reveal);
  }
  if (row.kind === "document") return revealThread(app, { topicId: row.targetId, commentId: row.commentId || "", comments, path: row.sourcePath || "" }, reveal);
  if (row.kind === "decision") return row.commentId ? openDetails(app, "orbit-decisions", row.targetId, extra) : openDecisionPlace(app, row.targetId, { get }, reveal);
  if (row.kind === "task") {
    let record = null; try { record = get("task", row.targetId); } catch {}
    if (CANDIDATE_CATEGORIES.has(row.category)) {
      if (!record?.source?.path) throw new Error(t("This mention is no longer available."));
      return revealSource(app, record.source, reveal);
    }
    if (row.category === "document-review" && record?.source?.path) return revealPage(app, record.source.path, reveal);
    if (!row.commentId && record) return openTaskPlace(app, record, reveal);
    return openDetails(app, "orbit-board", row.targetId, extra);
  }
  throw new Error(t("Enable the matching collaboration plugin to open this reminder."));
}

module.exports = { CANDIDATE_CATEGORIES, openReminderTarget, revealPage, revealSource, revealThread, resolveMovedPage, taskPlace, openTaskPlace, openDecisionPlace };
