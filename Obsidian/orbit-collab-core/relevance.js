"use strict";
// "Related to me": one definition for Board, workspace.query (`member`) and Notify (Orbit Collab 0.1.0). Pure functions
// over the records that the workspace index and the journal return; nothing here reads the vault or imports Obsidian.
//
// A formal task (a member task block, a document task, a task note or a journal task) is related to the people who
// work on it: its assignees, and its owner while the task waits for the owner (handed in for acceptance, or assigned to
// nobody). Editors are a permission, not a relation. An inline to-do is related to the people its line names or its
// list or heading parent hands down (`assignees`), never to the document's owner or editors. A mention or a request is
// related to the people its own lines name (`ownMentions`, markdown.js): not to people inherited from a parent block,
// and to everybody through @all only when the caller asks for broadcasts. Closed tasks stay related; lists page them
// and counts leave them out.
const MENTION_KINDS = Object.freeze(["mention", "request"]);
const isMention = record => record?.nativeKind === "mention" || record?.nativeKind === "request";
function hasConflicts(record) {
  const c = record?.conflicts;
  if (!c) return false;
  for (const key in c) if (Object.prototype.hasOwnProperty.call(c, key)) return true;
  return false;
}
// Workspace records carry `assignees`; journal tasks only `values.assignee`.
function assigneesOf(record) {
  if (Array.isArray(record?.assignees)) return record.assignees;
  return typeof record?.values?.assignee === "string" && record.values.assignee ? [record.values.assignee] : [];
}
function hasAssignee(record, actor) {
  if (Array.isArray(record?.assignees)) return record.assignees.includes(actor);
  return typeof record?.values?.assignee === "string" && record.values.assignee === actor;
}
function hasAnyAssignee(record) {
  if (Array.isArray(record?.assignees)) return record.assignees.length > 0;
  return typeof record?.values?.assignee === "string" && record.values.assignee.length > 0;
}
// A formal task or an inline to-do.
function taskRelated(record, actor) {
  if (!actor || !record?.values || isMention(record)) return false;
  if (record.nativeKind === "todo") return hasAssignee(record, actor);
  const values = record.values;
  if (values.archived || hasConflicts(record)) return false;
  if (hasAssignee(record, actor)) return true;
  return (values.owner === actor || values.createdBy === actor) && (values.status === "in-review" || !hasAnyAssignee(record));
}
// A mention or a request. `converted` (convertedMentions) and `assignedDocuments` (assignedDocuments) are Sets;
// `broadcast` also lists records that name everybody (@all, @所有人, @everyone). Records of builds that did not store
// `ownMentions` fall back to `assignees`.
function mentionRelated(record, actor, { converted = null, assignedDocuments = null, broadcast = false } = {}) {
  if (!actor || !record || !isMention(record)) return false;
  const named = Array.isArray(record.ownMentions) ? record.ownMentions.includes(actor) : hasAssignee(record, actor);
  if (!named && !(record.broadcast === true && broadcast)) return false;
  if (converted?.has(record.id)) return false;
  // Inside a document that is assigned to the actor, a block that does not name the actor repeats that assignment.
  return named || !assignedDocuments?.has(record.source?.path);
}
function relatedTo(record, actor, context = {}) {
  return isMention(record) ? mentionRelated(record, actor, context) : taskRelated(record, actor);
}

function mixStr(h, s) {
  if (typeof s !== "string" || !s.length) return (Math.imul(h ^ 19, 16777619)) >>> 0;
  const n = s.length;
  h = Math.imul(h ^ n, 16777619);
  h = Math.imul(h ^ s.charCodeAt(0), 16777619);
  h = Math.imul(h ^ s.charCodeAt(n - 1), 16777619);
  return (Math.imul(h ^ s.charCodeAt(n >> 1), 16777619)) >>> 0;
}

const relevanceCache = new WeakMap();

function relevanceIndex(records) {
  if (!Array.isArray(records)) return null;
  let h = 2166136261;
  for (let i = 0; i < records.length; i++) {
    const r = records[i], v = r?.values;
    if (v && !isMention(r)) {
      if (v.sourceId) h = mixStr(h, v.sourceId);
      if (Array.isArray(v.mentions) && v.mentions.length) {
        h = Math.imul(h ^ v.mentions.length, 16777619) >>> 0;
        for (let j = 0; j < v.mentions.length; j++) h = mixStr(h, v.mentions[j]);
      }
    }
    if (r?.source?.structure === "document" && typeof r.source.path === "string") {
      h = mixStr(h, r.source.path);
      const a = assigneesOf(r);
      for (let j = 0; j < a.length; j++) h = mixStr(h, a[j]);
    }
  }
  const stamp = h >>> 0;
  const hit = relevanceCache.get(records);
  if (hit && hit.len === records.length && hit.stamp === stamp) return hit;
  const converted = new Set();
  const docPathsByActor = new Map();
  for (let i = 0; i < records.length; i++) {
    const record = records[i];
    const values = record?.values;
    if (values && !isMention(record)) {
      if (typeof values.sourceId === "string" && values.sourceId) converted.add(values.sourceId);
      if (Array.isArray(values.mentions)) {
        for (let j = 0; j < values.mentions.length; j++) {
          const id = values.mentions[j];
          if (typeof id === "string" && id) converted.add(id);
        }
      }
    }
    if (record?.source?.structure === "document" && typeof record.source.path === "string") {
      const assigned = assigneesOf(record);
      for (let j = 0; j < assigned.length; j++) {
        const login = assigned[j];
        let set = docPathsByActor.get(login);
        if (!set) { set = new Set(); docPathsByActor.set(login, set); }
        set.add(record.source.path);
      }
    }
  }
  const entry = { len: records.length, stamp, converted, docPathsByActor };
  relevanceCache.set(records, entry);
  return entry;
}

// The mentions and requests that a task stands for: converted into it (`sourceId`) or linked to it (`mentions`).
function convertedMentions(records) {
  const indexed = relevanceIndex(records);
  if (indexed) return new Set(indexed.converted);
  const ids = new Set();
  for (const record of records || []) {
    const values = record?.values;
    if (!values || isMention(record)) continue;
    if (typeof values.sourceId === "string" && values.sourceId) ids.add(values.sourceId);
    if (Array.isArray(values.mentions)) for (const id of values.mentions) if (typeof id === "string" && id) ids.add(id);
  }
  return ids;
}
// The paths of document cards and document tasks assigned to `actor`.
function assignedDocuments(records, actor) {
  if (!actor) return new Set();
  const indexed = relevanceIndex(records);
  if (indexed) {
    const set = indexed.docPathsByActor.get(actor);
    return set ? new Set(set) : new Set();
  }
  const paths = new Set();
  for (const record of records || []) if (record?.source?.structure === "document" && typeof record.source.path === "string" && assigneesOf(record).includes(actor)) paths.add(record.source.path);
  return paths;
}
module.exports = { MENTION_KINDS, isMention, assigneesOf, taskRelated, mentionRelated, relatedTo, convertedMentions, assignedDocuments };
