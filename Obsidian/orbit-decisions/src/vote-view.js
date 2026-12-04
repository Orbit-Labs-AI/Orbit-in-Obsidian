"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const { VOTE_GRACE_MS, PRIORITIES, EDITING_OFF } = require("../../orbit-core/collab/core-constants");
const { decisionState, heldBallotsOf } = require("../../orbit-core/collab/decisions-tally");
const { relativeTime, journalListing, decisionRecords, reviewsByDecision } = require("../../orbit-core/collab/trajectory");
const { boundDecision, documentArchived, reviewPagePath } = require("../../orbit-core/collab/notification-links");
const { documentStates } = require("../../orbit-core/collab/document-state");
const { tieBreakerOf, reviewShape } = require("./results");
const { element, personName } = require("./ui");
const { coded } = require("./errors");
const { provider } = require("./providers");

const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const PRIORITY_LABELS = { none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const PRIORITY_TONES = { urgent: "red", high: "orange", medium: "yellow", low: "blue" };
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const STATUS_LABELS = { backlog: "Backlog", todo: "To do", "in-progress": "In progress", "in-review": "In review", done: "Done", canceled: "Canceled" };
const PERMISSION_LABELS = { team: "Team", participants: "Participants and editors", owner: "Owner only" };
const VOID_REASONS = { "option-removed": "the option was removed", "other-disabled": "Other is no longer allowed", mode: "the vote is now single choice", eligibility: "not an eligible voter anymore", deadline: "cast after the deadline" };
const VOID_EFFECTS = {
  "option-removed": "{names} voted for an option you removed: their votes become void, and they are asked to vote again.",
  "other-disabled": "{names} chose Other: without Other their votes become void.",
  mode: "{names} chose several options: in a single-choice vote their votes become void.",
  eligibility: "{names} can no longer vote: their votes become void.",
  deadline: "{names} voted after the new deadline: their votes become void.",
};
const LINK_LABELS = { task: "Task", page: "Page", supersedes: "Supersedes", follows: "Follows", related: "Related" };
const REVERSE_LABELS = { supersedes: "Superseded by", follows: "Follow-up", related: "Related" };
const LINK_TONES = { task: "blue", page: "gray", supersedes: "orange", follows: "purple", related: "cyan" };
const PICK_TITLES = { supersedes: "Choose the decision this one supersedes", follows: "Choose the decision this one follows", related: "Choose a related decision" };
const REPAIR_LABELS = { status: "Status", outcome: "Outcome", closesAt: "Deadline" };
const CONFLICT_LABELS = { title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other", eligible: "Eligible voters", quorum: "Quorum", closesAt: "Deadline", status: "Status", outcome: "Outcome", rationale: "Outcome rationale", owner: "Owner", decisionId: "Decision reference", taskId: "Task reference", choices: "Choices", otherText: "Other response", withdrawn: "Withdrawn", priority: "Priority", permission: "Permission", editors: "Editors" };

const priorityOf = values => (PRIORITIES.includes(values?.priority) ? values.priority : "none");
const hasConflicts = record => Object.keys(record?.conflicts || {}).length > 0;
const revision = record => (record ? JSON.stringify([record.heads, record.values, record.conflicts]) : "missing");
const safeList = (api, kind) => { try { return api?.list(kind) || []; } catch { return []; } };
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const pad = n => String(n).padStart(2, "0");

function teamOf(api) {
  try {
    const team = api?.team?.() || null;
    return { tieBreaker: typeof team?.tieBreaker === "string" ? team.tieBreaker : "", decisionFormat: team?.decisionFormat === 2 ? 2 : 1, known: Boolean(team) };
  } catch { return { tieBreaker: "", decisionFormat: 1, known: false }; }
}

function checkQuorum(api, quorum, eligible) {
  let count = Array.isArray(eligible) && eligible.length ? new Set(eligible).size : 0;
  if (!count) { try { count = (api?.getMembers?.() || []).length; } catch {} }
  if (count && Number(quorum) > count) throw coded("invalid", "The quorum ({quorum}) is more than the {count} people who can vote.", { quorum, count });
}

function deadlineIso(date, time = "") {
  const v = String(date || "").trim();
  if (!v) return "";
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?$/.exec(v);
  const c = /^(\d\d):(\d\d)$/.exec(String(time || "")) || [null, m?.[4] || "23", m?.[5] || "59"];
  const d = m ? new Date(+m[1], +m[2] - 1, +m[3], +c[1], +c[2]) : new Date(NaN);
  if (!Number.isFinite(d.getTime())) throw new Error("Choose a valid deadline.");
  return d.toISOString();
}

const localTime = iso => { const d = new Date(iso || ""); return Number.isFinite(d.getTime()) ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : ""; };
const localDate = iso => { const d = new Date(iso || ""); return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ""; };

function dateLabel(value, withTime = true) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return String(value || "");
  const opts = { month: "short", day: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) };
  try { return d.toLocaleString(language() === "en" ? "en-US" : "zh-CN", opts); } catch { return d.toLocaleString(); }
}

function heldBallotsFor(api) {
  let held = null;
  try { held = api?.held?.() ?? null; } catch {}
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
  if (state.phase === "voting") return state.counting ? { state: "counting", label: "Counting", tone: "orange" } : { state: "open", label: "Voting", tone: "accent" };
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

const shownValues = (values, state) => (!state || state.conflicted || state.phase === "draft" || state.phase === "voting" ? values : { ...values, status: "closed", outcome: state.outcome || "" });
const purgedDecision = (app, id) => { try { return Boolean(provider(app)?.hidden?.("decision", id)); } catch { return false; } };
const coldDecision = (api, id) => { try { return api?.isCold?.("decision", id) === true; } catch { return false; } };
const olderDecisions = api => { try { return typeof api?.thaw === "function" ? Number(api?.coldTopics?.({ kind: "decision" })?.count) || 0 : 0; } catch { return 0; } };
const optionLabel = (values, id) => (id === "other" ? t("Other") : values?.options?.find(o => o.id === id)?.label || t("Unavailable option"));

function plainLabel(text, limit = 40) {
  const v = String(text || "").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2").replace(/\[\[([^\]]*)\]\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim();
  return v.length > limit ? `${v.slice(0, limit)}…` : v;
}

function resultCounts(values, tally) {
  return [...(values?.options || []).map(o => o.id), ...(values?.allowOther ? ["other"] : [])]
    .map((id, index) => ({ id, index, label: optionLabel(values, id), count: tally?.counts?.[id] || 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index);
}

function countsLine(values, tally, limit = 3) {
  const list = resultCounts(values, tally);
  return list.slice(0, limit).map(x => `${plainLabel(x.label, 24)} ${x.count}`).join(" · ") + (list.length > limit ? " …" : "");
}

function cascadeCounts(api, id) {
  try {
    const ballots = decisionRecords(api, "ballot", id).length, comments = journalListing(api, "comment");
    const ids = new Set(decisionRecords(api, "comment", id).map(c => c.id));
    for (let grew = true; grew;) {
      grew = false;
      for (const c of comments) if (!ids.has(c.id) && ids.has(c.values.parentId)) { ids.add(c.id); grew = true; }
    }
    return { ballots, comments: ids.size };
  } catch { return { ballots: 0, comments: 0 }; }
}

function armedText({ ballots, comments }) {
  const parts = [ballots ? t(ballots === 1 ? "1 ballot" : "{count} ballots", { count: ballots }) : "", comments ? t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) : ""].filter(Boolean);
  return parts.length ? t("Click again to remove this decision with its {items} from every view. You can restore it.", { items: parts.join(t(" and ")) })
    : t("Click again to remove this decision from every view. You can restore it.");
}

function archivedText(api, archived) {
  const time = relativeTime(Date.parse(archived?.at || ""));
  if (archived?.derived === "document-deleted") {
    return archived.actor ? t("Document deleted · {name} {time}", { name: personName(api, archived.actor), time }) : t("Document deleted · {time}", { time });
  }
  return t("Archived · {name} {time}", { name: personName(api, archived?.actor), time });
}

const effective = (app, record) => (!record || record.archived ? record : documentArchived(record, boundDecision(app, record)));
const pageDeleted = (app, record) => Boolean(record && !record.archived && boundDecision(app, record));
const isReviewDecision = (app, record) => Boolean(record && (reviewShape(record.values) || (() => { try { return reviewsByDecision(app).has(record.id); } catch { return false; } })()));
const deletedPage = (app, record) => { const b = record && !record.archived ? boundDecision(app, record) : null; return b ? { documentDeleted: { path: b.path, at: b.at ? new Date(b.at).toISOString() : "", by: b.by } } : {}; };

function decisionDocuments(plugin, options) {
  const states = documentStates(plugin?.app, options);
  const pathsOf = (record, review) => {
    if (typeof record?.id !== "string") return [];
    const page = (typeof review?.path === "string" && review.path) || reviewPagePath(record.values);
    if (page) return [page];
    try { return plugin?.homes?.ids?.().get(record.id.toLowerCase()) || []; } catch { return []; }
  };
  return { of: (record, review = null) => states.of(pathsOf(record, review)), stateOf: states.stateOf };
}

function showConflicts(container, record, api = null) {
  container.replaceChildren();
  if (!hasConflicts(record)) return;
  const details = element(container, "details", undefined, "od-cfl od-box");
  element(details, "summary", t("Conflicting values · excluded from the tally"));
  for (const [name, variants] of Object.entries(record.conflicts)) {
    element(details, "h5", t(CONFLICT_LABELS[name] || name));
    for (const v of variants) {
      const row = element(details, "div");
      element(row, "span", `@${personName(api, v.actor)} · ${v.at}`, "orbit-ui-field-help");
      element(row, "pre", name === "decisionId" || name === "taskId" ? t("Reference differs; review the original record.") : typeof v.value === "string" ? v.value : JSON.stringify(v.value));
    }
  }
}

module.exports = {
  heldBallotsFor, PRIORITIES, PRIORITY_ORDER, PRIORITY_LABELS, PRIORITY_TONES, PRIORITY_RANK, STATUS_LABELS, PERMISSION_LABELS,
  priorityOf, hasConflicts, revision, teamOf, EDITING_OFF, checkQuorum, VOID_REASONS, VOID_EFFECTS, LINK_LABELS, REVERSE_LABELS,
  LINK_TONES, PICK_TITLES, REPAIR_LABELS, safeList, deadlineIso, localTime, localDate, dateLabel, voteState, stateLabel, stateNote,
  shownValues, purgedDecision, coldDecision, olderDecisions, optionLabel, resultCounts, countsLine, plainLabel, cascadeCounts,
  armedText, archivedText, effective, pageDeleted, isReviewDecision, deletedPage, decisionDocuments, showConflicts, sameHeads,
};
