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
const isMention = record => MENTION_KINDS.includes(record?.nativeKind);
// Workspace records carry `assignees`; journal tasks only `values.assignee`.
function assigneesOf(record) {
  if (Array.isArray(record?.assignees)) return record.assignees;
  return typeof record?.values?.assignee === "string" && record.values.assignee ? [record.values.assignee] : [];
}
// A formal task or an inline to-do.
function taskRelated(record, actor) {
  if (!actor || !record?.values || isMention(record)) return false;
  const assigned = assigneesOf(record), values = record.values;
  if (record.nativeKind === "todo") return assigned.includes(actor);
  if (values.archived || Object.keys(record.conflicts || {}).length) return false;
  if (assigned.includes(actor)) return true;
  return (values.owner === actor || values.createdBy === actor) && (values.status === "in-review" || !assigned.length);
}
// A mention or a request. `converted` (convertedMentions) and `assignedDocuments` (assignedDocuments) are Sets;
// `broadcast` also lists records that name everybody (@all, @所有人, @everyone). Records of builds that did not store
// `ownMentions` fall back to `assignees`.
function mentionRelated(record, actor, { converted = null, assignedDocuments = null, broadcast = false } = {}) {
  if (!actor || !record || !isMention(record)) return false;
  const named = (Array.isArray(record.ownMentions) ? record.ownMentions : assigneesOf(record)).includes(actor);
  if (!named && !(record.broadcast === true && broadcast)) return false;
  if (converted?.has(record.id)) return false;
  // Inside a document that is assigned to the actor, a block that does not name the actor repeats that assignment.
  return named || !assignedDocuments?.has(record.source?.path);
}
function relatedTo(record, actor, context = {}) {
  return isMention(record) ? mentionRelated(record, actor, context) : taskRelated(record, actor);
}
// The mentions and requests that a task stands for: converted into it (`sourceId`) or linked to it (`mentions`).
function convertedMentions(records) {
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
  const paths = new Set();
  if (!actor) return paths;
  for (const record of records || []) if (record?.source?.structure === "document" && typeof record.source.path === "string" && assigneesOf(record).includes(actor)) paths.add(record.source.path);
  return paths;
}
module.exports = { MENTION_KINDS, isMention, assigneesOf, taskRelated, mentionRelated, relatedTo, convertedMentions, assignedDocuments };
