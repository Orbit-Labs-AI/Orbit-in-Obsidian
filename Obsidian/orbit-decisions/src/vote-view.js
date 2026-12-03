"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const { VOTE_GRACE_MS, PRIORITIES, EDITING_OFF } = require("../../orbit-core/collab/core-constants");
const { decisionState, heldBallotsOf } = require("../../orbit-core/collab/decisions-tally");
const { relativeTime, journalListing, decisionRecords, reviewsByDecision } = require("../../orbit-core/collab/trajectory");
const { tieBreakerOf, reviewShape } = require("./results");
const { boundDecision, documentArchived } = require("../../orbit-core/collab/notification-links");
const { element, personName } = require("./ui");
const { coded } = require("./errors");

const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const PRIORITY_LABELS = { none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "blue" };
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const STATUS_LABELS = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const PERMISSION_LABELS = { team: "Team", participants: "Participants and editors", owner: "Owner only" };

function priorityOf(values) {
  return PRIORITIES.includes(values?.priority) ? values.priority : "none";
}

function hasConflicts(record) {
  return Object.keys(record?.conflicts || {}).length > 0;
}

function revision(record) {
  return record ? JSON.stringify([record.heads, record.values, record.conflicts]) : "missing";
}

function teamOf(api) {
  try {
    const team = typeof api?.team === "function" ? api.team() : null;
    return { tieBreaker: typeof team?.tieBreaker === "string" ? team.tieBreaker : "", decisionFormat: team?.decisionFormat === 2 ? 2 : 1, known: Boolean(team) };
  } catch { return { tieBreaker: "", decisionFormat: 1, known: false }; }
}
const QUORUM_LIMIT = "The quorum ({quorum}) is more than the {count} people who can vote.";
function voterCount(api, eligible) {
  if (Array.isArray(eligible) && eligible.length) return new Set(eligible).size;
  try { return (api?.getMembers?.() || []).length; } catch { return 0; }
}
function checkQuorum(api, quorum, eligible) {
  const count = voterCount(api, eligible);
  if (count && Number(quorum) > count) throw coded("invalid", QUORUM_LIMIT, { quorum, count });
}
const VOID_REASONS = Object.freeze({ "option-removed": "the option was removed", "other-disabled": "Other is no longer allowed", mode: "the vote is now single choice",
  eligibility: "not an eligible voter anymore", deadline: "cast after the deadline" });
const VOID_EFFECTS = Object.freeze({
  "option-removed": "{names} voted for an option you removed: their votes become void, and they are asked to vote again.",
  "other-disabled": "{names} chose Other: without Other their votes become void.",
  mode: "{names} chose several options: in a single-choice vote their votes become void.",
  eligibility: "{names} can no longer vote: their votes become void.",
  deadline: "{names} voted after the new deadline: their votes become void.",
});
const LINK_LABELS = Object.freeze({ task: "Task", page: "Page", supersedes: "Supersedes", follows: "Follows", related: "Related" });
const REVERSE_LABELS = Object.freeze({ supersedes: "Superseded by", follows: "Follow-up", related: "Related" });
const LINK_TONES = Object.freeze({ task: "blue", page: "gray", supersedes: "orange", follows: "purple", related: "cyan" });
const PICK_TITLES = Object.freeze({ supersedes: "Choose the decision this one supersedes", follows: "Choose the decision this one follows", related: "Choose a related decision" });
const REPAIR_LABELS = Object.freeze({ status: "Status", outcome: "Outcome", closesAt: "Deadline" });
const safeList = (api, kind) => { try { return api?.list(kind) || []; } catch { return []; } };

const pad = number => String(number).padStart(2, "0");
function deadlineIso(date, time = "") {
  const value = String(date || "").trim();
  if (!value) return "";
  const local = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(value), clock = /^(\d\d):(\d\d)$/.exec(String(time || "")) || [null, local?.[4] || "23", local?.[5] || "59"];
  const parsed = local ? new Date(Number(local[1]), Number(local[2]) - 1, Number(local[3]), Number(clock[1]), Number(clock[2])) : new Date(NaN);
  if (!Number.isFinite(parsed.getTime())) throw new Error("Choose a valid deadline.");
  return parsed.toISOString();
}
function localTime(iso) {
  const date = new Date(iso || "");
  return Number.isFinite(date.getTime()) ? `${pad(date.getHours())}:${pad(date.getMinutes())}` : "";
}

function dateLabel(value, withTime = true) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value || "");
  const year = date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try { return date.toLocaleString(language() === "en" ? "en-US" : "zh-CN", { month: "short", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), ...year }); }
  catch { return date.toLocaleString(); }
}

function heldBallotsFor(api) {
  let held = null;
  try { held = typeof api?.held === "function" ? api.held() : null; } catch { held = null; }
  return id => heldBallotsOf(held, id);
}
function voteState(api, record, now = Date.now()) {
  if (!record) return null;
  try { return decisionState(record, decisionRecords(api, "ballot", record.id), { team: teamOf(api), now, heldBallots: heldBallotsFor(api) }); } catch { return null; }
}
function stateLabel(state, { stale = false } = {}) {
  if (stale || !state) return { state: "unavailable", label: "Unavailable", tone: "gray" };
  if (state.conflicted) return { state: "unavailable", label: "Conflict", tone: "red" };
  if (state.phase === "draft") return { state: "draft", label: "Draft", tone: "gray" };
  if (state.phase === "voting" && state.counting) return { state: "counting", label: "Counting", tone: "orange" };
  if (state.phase === "voting") return { state: "open", label: "Voting", tone: "accent" };
  return { state: "closed", label: "Closed", tone: "green" };
}
function stateNote(state, api, decision) {
  if (!state || state.conflicted) return null;
  if (state.phase === "voting" && state.counting) return { text: t("Result at {time}", { time: localTime(new Date(Date.parse(state.deadline) + VOTE_GRACE_MS).toISOString()) }), tone: "orange" };
  if (state.phase === "ended" && state.waiting === "owner" && state.result?.other) return { text: t("Other leads, waiting for the owner"), tone: "orange" };
  if (state.phase === "ended" && state.waiting === "tiebreak") return { text: t("Tied, waiting for {name}", { name: personName(api, tieBreakerOf(api) || decision?.values?.owner) }), tone: "orange" };
  if (state.phase === "ended" && state.waiting === "owner") return { text: t(state.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline"), tone: "orange" };
  if (state.phase === "voting" && state.extensions > 0) {
    return { text: t(state.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}", { date: dateLabel(state.deadline) }), tone: "orange" };
  }
  return null;
}
function shownValues(values, state) {
  if (!state || state.conflicted || state.phase === "draft" || state.phase === "voting") return values;
  return { ...values, status: "closed", outcome: state.outcome || "" };
}

function purgedDecision(app, id) {
  try {
    const api = app?.plugins?.plugins?.["orbit-identity"]?.api;
    if (typeof api?.hidden === "function") return Boolean(api.hidden("decision", id));
    return false;
  } catch { return false; }
}

function coldDecision(api, id) {
  try { return typeof api?.isCold === "function" && api.isCold("decision", id) === true; } catch { return false; }
}
function olderDecisions(api) {
  try { return typeof api?.coldTopics === "function" && typeof api.thaw === "function" ? Number(api.coldTopics({ kind: "decision" })?.count) || 0 : 0; } catch { return 0; }
}

function optionLabel(values, id) {
  return id === "other" ? t("Other") : values?.options?.find(item => item.id === id)?.label || t("Unavailable option");
}
function resultCounts(values, tally) {
  const ids = [...(values?.options || []).map(item => item.id), ...(values?.allowOther ? ["other"] : [])];
  return ids.map((id, index) => ({ id, index, label: optionLabel(values, id), count: tally?.counts?.[id] || 0 })).sort((a, b) => b.count - a.count || a.index - b.index);
}
function countsLine(values, tally, limit = 3) {
  const counts = resultCounts(values, tally);
  return counts.slice(0, limit).map(item => `${plainLabel(item.label, 24)} ${item.count}`).join(" · ") + (counts.length > limit ? " …" : "");
}
function plainLabel(text, limit = 40) {
  const value = String(text || "").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim();
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

function cascadeCounts(api, id) {
  try {
    const ballots = decisionRecords(api, "ballot", id).length;
    const comments = journalListing(api, "comment"), ids = new Set(decisionRecords(api, "comment", id).map(comment => comment.id));
    for (let grew = true; grew;) {
      grew = false;
      for (const comment of comments) if (!ids.has(comment.id) && ids.has(comment.values.parentId)) { ids.add(comment.id); grew = true; }
    }
    return { ballots, comments: ids.size };
  } catch { return { ballots: 0, comments: 0 }; }
}

function armedText({ ballots, comments }) {
  const parts = [
    ballots ? t(ballots === 1 ? "1 ballot" : "{count} ballots", { count: ballots }) : "",
    comments ? t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) : "",
  ].filter(Boolean);
  return parts.length ? t("Click again to remove this decision with its {items} from every view. You can restore it.", { items: parts.join(t(" and ")) })
    : t("Click again to remove this decision from every view. You can restore it.");
}

function archivedText(api, archived) {
  if (archived?.derived === "document-deleted") {
    const time = relativeTime(Date.parse(archived.at || ""));
    return archived.actor ? t("Document deleted · {name} {time}", { name: personName(api, archived.actor), time }) : t("Document deleted · {time}", { time });
  }
  return t("Archived · {name} {time}", { name: personName(api, archived?.actor), time: relativeTime(Date.parse(archived?.at || "")) });
}
function effective(app, record) {
  if (!record || record.archived) return record;
  return documentArchived(record, boundDecision(app, record));
}
const pageDeleted = (app, record) => Boolean(record && !record.archived && boundDecision(app, record));
function isReviewDecision(app, record) {
  if (!record) return false;
  if (reviewShape(record.values)) return true;
  try { return reviewsByDecision(app).has(record.id); } catch { return false; }
}
function deletedPage(app, record) {
  const bound = record && !record.archived ? boundDecision(app, record) : null;
  return bound ? { documentDeleted: { path: bound.path, at: bound.at ? new Date(bound.at).toISOString() : "", by: bound.by } } : {};
}

function showConflicts(container, record, api = null) {
  container.replaceChildren();
  if (!hasConflicts(record)) return;
  const details = element(container, "details", undefined, "orbit-decisions-conflicts");
  element(details, "summary", t("Conflicting values · excluded from the tally"));
  for (const [name, variants] of Object.entries(record.conflicts)) {
    element(details, "h5", t({ title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other", eligible: "Eligible voters", quorum: "Quorum", closesAt: "Deadline", status: "Status", outcome: "Outcome", rationale: "Outcome rationale", owner: "Owner", decisionId: "Decision reference", taskId: "Task reference", choices: "Choices", otherText: "Other response", withdrawn: "Withdrawn", priority: "Priority", permission: "Permission", editors: "Editors" }[name] || name));
    for (const variant of variants) {
      const row = element(details, "div", undefined, "orbit-decisions-conflict-value");
      element(row, "span", `@${personName(api, variant.actor)} · ${variant.at}`, "orbit-ui-field-help");
      element(row, "pre", ["decisionId", "taskId"].includes(name) ? t("Reference differs; review the original record.") : typeof variant.value === "string" ? variant.value : JSON.stringify(variant.value));
    }
  }
}

const sameHeads = (left, right) => Array.isArray(left) && Array.isArray(right) && JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());

module.exports = { heldBallotsFor, PRIORITIES, PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUS_LABELS, PERMISSION_LABELS, priorityOf, hasConflicts, revision, teamOf, EDITING_OFF, checkQuorum, VOID_REASONS, VOID_EFFECTS, LINK_LABELS, REVERSE_LABELS, LINK_TONES, PICK_TITLES, REPAIR_LABELS, safeList, deadlineIso, localTime, dateLabel, voteState, stateLabel, stateNote, shownValues, purgedDecision, coldDecision, olderDecisions, optionLabel, resultCounts, countsLine, plainLabel, cascadeCounts, armedText, archivedText, effective, pageDeleted, isReviewDecision, deletedPage, showConflicts, sameHeads };
