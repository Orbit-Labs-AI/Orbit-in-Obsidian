"use strict";

const { archivedPath, protectedPath } = require("./markdown");
const { t } = require("../orbit-core/runtime/i18n");
const { CALLOUT: REVIEW_CALLOUT } = require("./review-state");
const { revealInNote, lineKey, blockKey } = require("./reveal");
const { place } = require("./store-layout");
const taskPlace = record => require("./relevance").taskPlace(record);

const CANDIDATE_CATEGORIES = new Set(["mention-candidate", "decision-request-candidate"]);
const pluginApi = (app, id) => { const api = app.plugins?.plugins?.[id]?.api; return api?.version === 1 ? api : null; };
const OPEN = { "orbit-board": ["openTask", "Enable Orbit Board to open this task."], "orbit-decisions": ["openDecision", "Enable Orbit Decisions to open this decision."] };
async function openDetails(app, id, targetId, options) {
  const [method, missing] = OPEN[id], api = pluginApi(app, id);
  if (typeof api?.[method] !== "function") throw new Error(t(missing));
  return api[method](targetId, options);
}
async function revealPage(app, path, options) {
  const file = app.vault.getAbstractFileByPath(path);
  let line;
  try { const lines = file ? (await app.vault.cachedRead(file)).replace(/\r\n?/g, "\n").split("\n") : []; const index = lines.findIndex(text => REVIEW_CALLOUT.test(text)); if (index >= 0) line = index; }
  catch { line = undefined; }
  return revealInNote(app, { path, line }, options);
}
function revealSource(app, source, options) {
  const text = typeof source.text === "string" ? source.text : "", first = text.split("\n").find(line => line.trim()) || "";
  return revealInNote(app, { path: source.path, line: source.line, endLine: source.endLine, blockId: source.blockId || "", lineKey: first ? lineKey(first) : "", blockKey: text ? blockKey(text) : "" }, options);
}
async function revealThread(app, { topicId, commentId = "", comments = null, path = "", line } = {}, options) {
  const api = pluginApi(app, "orbit-comments");
  let failure = null;
  if (typeof api?.reveal === "function") {
    try { const result = await api.reveal({ ...options, topicId, commentId }); if (result?.ok !== false) return result; }
    catch (error) { failure = error; }
  }
  let location = null;
  try { location = comments?.location?.(topicId) || null; } catch { location = null; }
  const at = location?.path || path;
  if (!at) throw failure || new Error(t("Enable Orbit Comments to open this comment."));
  if (location?.status === "attached" && location.to > location.from) return revealInNote(app, { path: at, from: location.from, to: location.to, line: location.line }, options);
  return revealInNote(app, { path: at, line: Number.isInteger(location?.line) ? location.line : line }, options);
}
async function openTaskPlace(app, record, options) {
  const where = taskPlace(record);
  if (where === "source") return revealSource(app, record.source, options);
  if (where === "note") return revealInNote(app, { path: record.values.note }, options);
  return openDetails(app, "orbit-board", record.id, undefined);
}
async function openDecisionPlace(app, id, { get = () => null } = {}, options = undefined) {
  const decisions = pluginApi(app, "orbit-decisions");
  let found = null;
  try { found = typeof decisions?.locate === "function" ? await decisions.locate(id) : null; } catch { found = null; }
  if (!found) {
    const path = `${place("decisions")}/${id}.md`;
    if (app.vault?.getAbstractFileByPath?.(path)) found = { path, line: 0 };
  }
  if (found?.path && app.vault?.getAbstractFileByPath?.(found.path)) return revealInNote(app, { path: found.path, line: Number.isInteger(found.line) && found.line > 0 ? found.line : undefined }, options);
  let decision = null, task = null;
  try { decision = get("decision", id); task = decision?.values?.taskId ? get("task", decision.values.taskId) : null; } catch { task = null; }
  if (task && taskPlace(task) !== "details") return openTaskPlace(app, task, options);
  return openDetails(app, "orbit-decisions", id, undefined);
}
function resolveMovedPage(app, path, moves) {
  if (typeof path !== "string" || !path) return "";
  let current = path;
  if (!app?.vault?.getAbstractFileByPath?.(current) && typeof moves?.resolve === "function") {
    try { const next = moves.resolve(current); if (typeof next === "string" && next) current = next; } catch {}
  }
  return archivedPath(current, app) || protectedPath(current) ? "" : current;
}
async function openReminderTarget(app, row, { get = () => null, comments = null, moves = null, newLeaf, leaf } = {}, options = undefined) {
  const reveal = options ?? (newLeaf !== undefined || leaf ? { ...(newLeaf !== undefined ? { newLeaf } : {}), ...(leaf ? { leaf } : {}) } : undefined);
  const extra = row.commentId ? { commentId: row.commentId } : undefined;
  if (row.kind === "page") {
    const target = resolveMovedPage(app, row.targetId, moves);
    if (!target) throw new Error(t("This page is no longer available."));
    return revealPage(app, target, reveal);
  }
  if (row.kind === "document") return revealThread(app, { topicId: row.targetId, commentId: row.commentId || "", comments, path: row.sourcePath || "" }, reveal);
  if (row.kind === "decision") return extra ? openDetails(app, "orbit-decisions", row.targetId, extra) : openDecisionPlace(app, row.targetId, { get }, reveal);
  if (row.kind === "task") {
    let record = null; try { record = get("task", row.targetId); } catch { record = null; }
    if (CANDIDATE_CATEGORIES.has(row.category)) {
      if (!record?.source?.path) throw new Error(t("This mention is no longer available."));
      return revealSource(app, record.source, reveal);
    }
    if (row.category === "document-review" && record?.source?.path) return revealPage(app, record.source.path, reveal);
    if (!extra && record) return openTaskPlace(app, record, reveal);
    return openDetails(app, "orbit-board", row.targetId, extra);
  }
  throw new Error(t("Enable the matching collaboration plugin to open this reminder."));
}

module.exports = { CANDIDATE_CATEGORIES, openReminderTarget, revealPage, revealSource, revealThread, resolveMovedPage, taskPlace, openTaskPlace, openDecisionPlace };
