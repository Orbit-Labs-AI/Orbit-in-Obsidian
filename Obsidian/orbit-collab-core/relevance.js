"use strict";
const { ownVoteLine } = require("../orbit-core/collab/mentions");
const MENTION_KINDS = Object.freeze(["mention", "request"]);
const isMention = r => r?.nativeKind === "mention" || r?.nativeKind === "request";
const hasConflicts = r => Boolean(r?.conflicts) && Object.keys(r.conflicts).length > 0;
const assigneesOf = r => (Array.isArray(r?.assignees) ? r.assignees : typeof r?.values?.assignee === "string" && r.values.assignee ? [r.values.assignee] : []);
const waitingOf = r => (Array.isArray(r?.waiting) ? r.waiting : []);
const isAssigned = (r, actor) => assigneesOf(r).includes(actor) || waitingOf(r).includes(actor);

function taskRelated(record, actor) {
  if (!actor || !record?.values || isMention(record)) return false;
  const values = record.values;
  if (values.archived || hasConflicts(record)) return false;
  if (record.nativeKind === "todo") return isAssigned(record, actor);
  if (isAssigned(record, actor)) return true;
  return (values.owner === actor || values.createdBy === actor) && (values.status === "in-review" || !assigneesOf(record).length);
}
function mentionRelated(record, actor, { converted = null, assignedDocuments = null, broadcast = false } = {}) {
  if (!actor || !record || !isMention(record) || ownVoteLine(record.source?.text)) return false;
  const named = Array.isArray(record.ownMentions) ? record.ownMentions.includes(actor) : isAssigned(record, actor);
  if (!named && !(record.broadcast === true && broadcast)) return false;
  if (converted?.has(record.id)) return false;
  return named || !assignedDocuments?.has(record.source?.path);
}
const relatedTo = (record, actor, ctx = {}) => (isMention(record) ? mentionRelated(record, actor, ctx) : taskRelated(record, actor));

function humanMemberIds(memberIds, members) {
  if (Array.isArray(members) && members.length) {
    return members.filter(m => m && m.agent !== true && m.login && m.login !== "agent").map(m => m.login);
  }
  return (Array.isArray(memberIds) ? memberIds : [])
    .filter(m => (typeof m === "string" ? m && m !== "agent" : Boolean(m) && m.agent !== true && typeof m.login === "string" && m.login && m.login !== "agent"))
    .map(m => (typeof m === "string" ? m : m.login));
}

function decisionTodos(record, vote, actor, { team = null, memberIds = [], members = null, ballot = null, heldBallots = null } = {}) {
  const todos = [], v = record?.values;
  if (!actor || !v || hasConflicts(record) || record.archived) return todos;
  if (v.status === "draft") {
    if (v.owner === actor) todos.push({ category: "draft", key: ["draft"], due: "" });
    return todos;
  }
  if (v.status !== "open" || !vote) return todos;
  const incomplete = vote.result?.incomplete;
  if (incomplete && (vote.phase !== "voting" || vote.counting || heldBallots?.(record.id, actor) !== 0)) return todos;
  const breaker = team?.tieBreaker || v.owner, due = vote.deadline || "", eligible = !v.eligible?.length || v.eligible.includes(actor);
  if (vote.phase === "ended") {
    if (vote.waiting === "owner" && vote.result?.other) {
      if (v.owner === actor) todos.push({ category: "decision-unanswered", key: ["other", due], variant: "other", due });
    } else if (vote.waiting && breaker === actor) {
      const tie = vote.waiting === "tiebreak";
      todos.push({ category: tie ? "decision-tie" : "decision-unanswered", key: [tie ? "tie" : "unanswered", due], variant: tie ? "tie" : "unanswered", due });
    } else if ((v.owner === actor || eligible) && !(vote.decidedBy === "tiebreak" && record.tiebreak?.actor === actor)) {
      todos.push({ category: "decision-ended", key: ["ended", due], variant: "ended", due, news: true });
    }
    return todos;
  }
  if (!incomplete && !vote.counting && vote.extensions && vote.unanswered && breaker === actor) todos.push({ category: "decision-unanswered", key: ["extended", due], variant: "extended", due });
  const ballots = Array.isArray(vote.tally?.ballots) ? vote.tally.ballots : [];
  if (!incomplete && v.owner === actor && !due && vote.phase === "voting") {
    const voted = new Set(ballots.filter(i => !i.preEdit).map(i => i.actor));
    const everyone = v.eligible?.length ? v.eligible : humanMemberIds(memberIds, members);
    if (everyone.length && everyone.every(l => voted.has(l))) todos.push({ category: "decision-close", key: ["close", vote.tally?.editedAt || ""], variant: "close", due: "" });
  }
  if (!eligible) return todos;
  if (!ballot || hasConflicts(ballot) || ballot.values?.withdrawn) { todos.push({ category: "vote", key: ["vote"], variant: "vote", due }); return todos; }
  const lost = (vote.tally?.void || []).some(i => i.actor === actor);
  if (lost || ballots.some(i => i.actor === actor && i.preEdit)) todos.push({ category: "decision-edited", key: ["edited", vote.tally?.editedAt], variant: lost ? "voided" : "edited", due });
  return todos;
}
const decisionWaitsFor = (record, vote, actor, opts = {}) => decisionTodos(record, vote, actor, opts).some(t => !t.news);
const taskPlace = r => (r?.source?.path && !r.source.managed ? "source" : !r?.source?.path && r?.values?.note ? "note" : "details");

function convertedMentions(records) {
  const ids = new Set();
  for (const r of records || []) {
    const v = r?.values;
    if (!v || isMention(r)) continue;
    if (typeof v.sourceId === "string" && v.sourceId) ids.add(v.sourceId);
    if (Array.isArray(v.mentions)) for (const id of v.mentions) if (typeof id === "string" && id) ids.add(id);
  }
  return ids;
}
function assignedDocuments(records, actor) {
  const paths = new Set();
  if (!actor) return paths;
  for (const r of records || []) if (r?.source?.structure === "document" && typeof r.source.path === "string" && isAssigned(r, actor)) paths.add(r.source.path);
  return paths;
}

module.exports = { MENTION_KINDS, isMention, assigneesOf, waitingOf, isAssigned, taskRelated, mentionRelated, relatedTo, decisionTodos, decisionWaitsFor, taskPlace, convertedMentions, assignedDocuments };
