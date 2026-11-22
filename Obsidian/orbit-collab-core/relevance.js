"use strict";
const MENTION_KINDS = Object.freeze(["mention", "request"]);
const isMention = record => record?.nativeKind === "mention" || record?.nativeKind === "request";
function hasConflicts(record) {
  const c = record?.conflicts;
  if (!c) return false;
  for (const key in c) if (Object.prototype.hasOwnProperty.call(c, key)) return true;
  return false;
}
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
function taskRelated(record, actor) {
  if (!actor || !record?.values || isMention(record)) return false;
  if (record.nativeKind === "todo") return hasAssignee(record, actor);
  const values = record.values;
  if (values.archived || hasConflicts(record)) return false;
  if (hasAssignee(record, actor)) return true;
  return (values.owner === actor || values.createdBy === actor) && (values.status === "in-review" || !hasAnyAssignee(record));
}
function mentionRelated(record, actor, { converted = null, assignedDocuments = null, broadcast = false } = {}) {
  if (!actor || !record || !isMention(record)) return false;
  const named = Array.isArray(record.ownMentions) ? record.ownMentions.includes(actor) : hasAssignee(record, actor);
  if (!named && !(record.broadcast === true && broadcast)) return false;
  if (converted?.has(record.id)) return false;
  return named || !assignedDocuments?.has(record.source?.path);
}
function relatedTo(record, actor, context = {}) {
  return isMention(record) ? mentionRelated(record, actor, context) : taskRelated(record, actor);
}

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
function assignedDocuments(records, actor) {
  if (!actor) return new Set();
  const paths = new Set();
  for (const record of records || []) if (record?.source?.structure === "document" && typeof record.source.path === "string" && assigneesOf(record).includes(actor)) paths.add(record.source.path);
  return paths;
}
module.exports = { MENTION_KINDS, isMention, assigneesOf, taskRelated, mentionRelated, relatedTo, convertedMentions, assignedDocuments };
