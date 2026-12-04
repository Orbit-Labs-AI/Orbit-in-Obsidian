"use strict";
const { ownVoteLine } = require("../orbit-core/collab/mentions");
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
  if (!actor || !record || !isMention(record) || ownVoteLine(record.source?.text)) return false;
  const named = Array.isArray(record.ownMentions) ? record.ownMentions.includes(actor) : hasAssignee(record, actor);
  if (!named && !(record.broadcast === true && broadcast)) return false;
  if (converted?.has(record.id)) return false;
  return named || !assignedDocuments?.has(record.source?.path);
}
function relatedTo(record, actor, context = {}) {
  return isMention(record) ? mentionRelated(record, actor, context) : taskRelated(record, actor);
}
function decisionTodos(record, vote, actor, { team = null, memberIds = [], ballot = null } = {}) {
  const todos = [], value = record?.values;
  if (!actor || !value || hasConflicts(record) || record.archived) return todos;
  if (value.status === "draft") {
    if (value.owner === actor) todos.push({ category: "draft", key: ["draft"], due: "" });
    return todos;
  }
  if (value.status !== "open" || !vote) return todos;
  const breaker = team?.tieBreaker || value.owner, due = vote.deadline || "", eligible = !value.eligible?.length || value.eligible.includes(actor);
  if (vote.phase === "ended") {
    if (vote.waiting === "owner" && vote.result?.other) {
      if (value.owner === actor) todos.push({ category: "decision-unanswered", key: ["other", due], variant: "other", due });
    } else if (vote.waiting && breaker === actor) {
      const tie = vote.waiting === "tiebreak";
      todos.push({ category: tie ? "decision-tie" : "decision-unanswered", key: [tie ? "tie" : "unanswered", due], variant: tie ? "tie" : "unanswered", due });
    } else if ((value.owner === actor || eligible) && !(vote.decidedBy === "tiebreak" && record.tiebreak?.actor === actor)) {
      todos.push({ category: "decision-ended", key: ["ended", due], variant: "ended", due, news: true });
    }
    return todos;
  }
  if (!vote.counting && vote.extensions && vote.unanswered && breaker === actor) todos.push({ category: "decision-unanswered", key: ["extended", due], variant: "extended", due });
  const ballots = Array.isArray(vote.tally?.ballots) ? vote.tally.ballots : [];
  if (value.owner === actor && !due && vote.phase === "voting") {
    const voted = new Set(ballots.filter(item => !item.preEdit).map(item => item.actor)), everyone = value.eligible?.length ? value.eligible : memberIds;
    if (everyone.length && everyone.every(login => voted.has(login))) todos.push({ category: "decision-close", key: ["close", vote.tally?.editedAt || ""], variant: "close", due: "" });
  }
  if (!eligible) return todos;
  if (!ballot || hasConflicts(ballot) || ballot.values?.withdrawn) {
    todos.push({ category: "vote", key: ["vote"], variant: "vote", due });
    return todos;
  }
  const lost = (vote.tally?.void || []).some(item => item.actor === actor);
  if (lost || ballots.some(item => item.actor === actor && item.preEdit)) todos.push({ category: "decision-edited", key: ["edited", vote.tally?.editedAt], variant: lost ? "voided" : "edited", due });
  return todos;
}
const decisionWaitsFor = (record, vote, actor, options = {}) => decisionTodos(record, vote, actor, options).some(todo => !todo.news);
function taskPlace(record) {
  if (record?.source?.path && !record.source.managed) return "source";
  if (!record?.source?.path && record?.values?.note) return "note";
  return "details";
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
module.exports = { MENTION_KINDS, isMention, assigneesOf, taskRelated, mentionRelated, relatedTo, decisionTodos, decisionWaitsFor, taskPlace, convertedMentions, assignedDocuments };
