"use strict";

const { createHash } = require("node:crypto");
const { t, language } = require("../../orbit-core/runtime/i18n");
const {
  VOTE_GRACE_MS: GRACE_MS, PRIORITIES, EDITING_OFF, isReviewDecision: reviewShape, has, date: validDate, iso: validIso,
  RECHECK_FIELDS: RECHECK, LINK_RELATIONS: RELATIONS, DEFINITION, MAX_LINKS, OPTION_ID, stable,
} = require("../../orbit-core/collab/core-constants");
const { decisionState, heldBallotsFor, HELD_VOTE_TEXT, latestWith, afterWrite } = require("../../orbit-core/collab/decisions-tally");
const { relativeTime, journalListing, decisionRecords, reviewsByDecision } = require("../../orbit-core/collab/trajectory");
const { boundDecision, documentArchived, reviewPagePath } = require("../../orbit-core/collab/notification-links");
const { documentStates } = require("../../orbit-core/collab/document-state");
const { validLogin } = require("../../orbit-core/runtime/login");
const { PRIORITY_TONES } = require("../../orbit-core/collab/ui-kit");
const { el } = require("./ui");
const { checkVote } = require("./blocks");
const { provider, coded, personName, need, must, MAX_LINKS_MSG } = require("./providers");

const PRIORITY_ORDER = ["none", "urgent", "high", "medium", "low"];
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 };
const PRIORITY_LABELS = { none: "None", low: "Low", medium: "Medium", high: "High", urgent: "Urgent" };
const PERMISSION_LABELS = { team: "Team", participants: "Participants and editors", owner: "Owner only" };
const MAX_TIMER_MS = 2147483647;
const linksCache = new WeakMap();

const VOID_REASONS = {
  "option-removed": "the option was removed",
  "other-disabled": "Other is no longer allowed",
  mode: "the vote is now single choice",
  eligibility: "not an eligible voter anymore",
  deadline: "cast after voting ended",
};

const VOID_EFFECTS = {
  "option-removed": "{names} voted for an option you removed: their votes become void, and they are asked to vote again.",
  "other-disabled": "{names} chose Other: without Other their votes become void.",
  mode: "{names} chose several options: in a single-choice vote their votes become void.",
  eligibility: "{names} can no longer vote: their votes become void.",
  deadline: "{names} voted after the new deadline: their votes become void.",
};

const LINK_META = {
  task: ["Task", "Task", "blue", ""],
  page: ["Page", "Page", "gray", ""],
  supersedes: ["Supersedes", "Superseded by", "orange", "Choose the decision this one supersedes"],
  follows: ["Follows", "Follow-up", "purple", "Choose the decision this one follows"],
  related: ["Related", "Related", "cyan", "Choose a related decision"],
};

const CONFLICT_LABELS = {
  title: "Question", options: "Options", mode: "Voting mode", allowOther: "Allow Other",
  eligible: "Eligible voters", quorum: "Quorum", closesAt: "Deadline", status: "Status",
  outcome: "Outcome", rationale: "Context", owner: "Owner", decisionId: "Decision reference",
  taskId: "Linked task", choices: "Choices", otherText: "Other response", withdrawn: "Withdrawn",
  priority: "Priority", permission: "Permission", editors: "Editors", links: "Links",
};

const safely = (fn, fb) => { try { return fn(); } catch { return fb; } };
const priorityOf = v => (PRIORITIES.includes(v?.priority) ? v.priority : "none");
const hasConflicts = r => Object.keys(r?.conflicts || {}).length > 0;
const revision = r => (r ? JSON.stringify([r.heads, r.values, r.conflicts]) : "missing");
const safeList = (api, k) => safely(() => api?.list(k) || [], []);
const sameHeads = (a, b) => Array.isArray(a) && Array.isArray(b) && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const pad = n => String(n).padStart(2, "0");
const dateOf = iso => { const d = new Date(iso || ""); return Number.isFinite(d.getTime()) ? d : null; };
const optionIds = v => [...(v?.options || []).map(o => o.id), ...(v?.allowOther ? ["other"] : [])];
const voteResult = (v, tally) => tally?.result || { kind: v?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false };
const cleanLogin = l => String(l).trim().replace(/^@/, "").toLowerCase();

const newDecisionValues = o => ({
  title: "", options: [], mode: "single", allowOther: true, eligible: [], quorum: 1,
  closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team",
  ...o,
});

const teamOf = api => safely(() => {
  const team = api?.team?.() || null;
  return { tieBreaker: typeof team?.tieBreaker === "string" ? team.tieBreaker : "", decisionFormat: team?.decisionFormat === 2 ? 2 : 1, known: !!team };
}, { tieBreaker: "", decisionFormat: 1, known: false });

const tieBreakerOf = api => teamOf(api).tieBreaker;

function availableTask(api, id) {
  const task = api.get("task", id);
  return !!task && !hasConflicts(task);
}

function checkTask(api, id) {
  must(!id || availableTask(api, id), "Choose an existing, conflict-free task, or remove the task link.");
}

const voterCount = (api, eligible) => (Array.isArray(eligible) && eligible.length ? new Set(eligible).size : safely(() => (api?.getMembers?.() || []).length, 0));

function checkQuorum(api, quorum, eligible) {
  const count = voterCount(api, eligible);
  need(!count || Number(quorum) <= count, "invalid", "The quorum ({quorum}) is more than the {count} people who can vote.", { quorum, count });
}

function deadlineIso(date, time = "") {
  const v = String(date || "").trim();
  if (!v) return "";
  const [day, clock = "23:59", extra] = v.split("T"), hm = time || clock;
  const d = new Date(`${day}T${hm}`);
  must(extra === undefined && validDate(day) && localDate(d) === day && localTime(d) === hm, "Choose a valid deadline.");
  return d.toISOString();
}

const localTime = iso => { const d = dateOf(iso); return d ? `${pad(d.getHours())}:${pad(d.getMinutes())}` : ""; };
const localDate = iso => { const d = dateOf(iso); return d ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : ""; };

function dateLabel(value, withTime = true) {
  const d = dateOf(value);
  if (!d) return String(value || "");
  const opts = {
    month: "short", day: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
    ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
  };
  try { return d.toLocaleString(language() === "en" ? "en-US" : "zh-CN", opts); }
  catch { return d.toLocaleString(); }
}

const voteInputs = (api, now = Date.now()) => ({ team: teamOf(api), now, heldBallots: heldBallotsFor(api) });
const voteState = (api, r, now = Date.now()) => (!r ? null : safely(() => decisionState(r, decisionRecords(api, "ballot", r.id), voteInputs(api, now)), null));
const voteAfter = (api, d, patch) => voteState(api, afterWrite(d, patch, decisionRecords(api, "ballot", d.id)));

function stateLabel(s, { stale = false } = {}) {
  if (stale || !s) return { state: "unavailable", label: "Unavailable", tone: "gray" };
  if (s.conflicted) return { state: "unavailable", label: "Conflict", tone: "red" };
  if (s.phase === "draft") return { state: "draft", label: "Draft", tone: "gray" };
  if (s.phase === "voting") return s.counting ? { state: "counting", label: "Counting", tone: "orange" } : { state: "open", label: "Voting", tone: "accent" };
  return { state: "closed", label: "Closed", tone: "green" };
}

function stateNote(s, api, d) {
  if (!s || s.conflicted) return null;
  if (s.result?.incomplete) return { text: t(HELD_VOTE_TEXT), tone: "orange" };
  let text = "";
  if (s.phase === "voting" && s.counting) text = t("Result at {time}", { time: localTime(new Date(Date.parse(s.deadline) + GRACE_MS).toISOString()) });
  else if (s.phase === "ended" && s.waiting === "owner" && s.result?.other) text = t("Other leads, waiting for the owner");
  else if (s.phase === "ended" && s.waiting === "tiebreak") text = t("Tied, waiting for {name}", { name: personName(api, tieBreakerOf(api) || d?.values?.owner) });
  else if (s.phase === "ended" && s.waiting === "owner") text = t(s.result?.empty ? "No votes by the deadline" : "Too few voters by the deadline");
  else if (s.phase === "voting" && s.extensions > 0) {
    text = t(s.unanswered === "quorum" ? "Too few voters by the deadline, extended to {date}" : "No votes by the deadline, extended to {date}", { date: dateLabel(s.deadline) });
  }
  return text ? { text, tone: "orange" } : null;
}

const shownValues = (v, s) => (!s || s.conflicted || s.phase === "draft" || s.phase === "voting" ? v : { ...v, status: "closed", outcome: s.outcome || "" });
const purgedDecision = (app, id) => safely(() => !!provider(app)?.hidden?.("decision", id), false);

function heldDecisionIds(api) {
  const records = safely(() => api.held?.()?.records, null);
  return new Set((Array.isArray(records) ? records : []).filter(r => r.kind === "decision").map(r => r.id));
}

function heldDecisionMessage(api, id) {
  const held = safely(() => api?.held?.("decision", id), null);
  return !held ? "" : held.hold === "newer" ? "A newer Orbit build changed this decision. Update Orbit to show it."
    : "This decision cannot be read on this device. A maintainer can find it in Rebuild caches and clean up.";
}

function needReadable(api, id) {
  const message = heldDecisionMessage(api, id);
  if (message) throw coded("NOT_READY", message, {}, { detail: "held" });
}

function missingDecision(plugin, api, id) {
  if (!api) return { state: "disabled", message: "Enable Orbit Identity to show this decision." };
  const message = heldDecisionMessage(api, id);
  if (message) return { state: "held", message };
  if (api.errors().length) return { state: "error", message: "Decision unavailable" };
  if (purgedDecision(plugin.app, id)) return { state: "deleted", message: "This decision was deleted." };
  if (coldDecision(api, id)) return { state: "cold", message: "Loading this decision from older history…" };
  const ready = plugin.journalReady?.(api);
  if (ready === false) return { state: "loading", message: "Loading decision" };
  return { state: "missing", message: ready ? "This decision was deleted." : "Decision unavailable" };
}

const coldDecision = (api, id) => safely(() => api?.isCold?.("decision", id) === true, false);
const olderDecisions = api => safely(() => (typeof api?.thaw === "function" ? Number(api?.coldTopics?.({ kind: "decision" })?.count) || 0 : 0), 0);
const optionLabel = (v, id, miss = "Unavailable option") => (id === "other" ? t("Other") : v?.options?.find(o => o.id === id)?.label || t(miss));
const outcomeLabel = (v, id) => (id ? optionLabel(v, id, "Unavailable outcome") : "");
const voteCountText = (v, tally) => (v.eligible?.length ? t("{count} of {total} voted", { count: tally.voters, total: v.eligible.length }) : t("{count} voted", { count: tally.voters }));

function plainLabel(text, limit = 40) {
  const v = String(text || "").replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/\[\[([^\]]*)\]\]/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_~`>#$]/g, "").replace(/\s+/g, " ").trim();
  return v.length > limit ? `${v.slice(0, limit)}…` : v;
}

function resultCounts(v, tally) {
  return optionIds(v).map((id, index) => ({ id, index, label: optionLabel(v, id), count: tally?.counts?.[id] || 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index);
}

function countsLine(v, tally, limit = 3) {
  const list = resultCounts(v, tally);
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
  const parts = [
    ballots ? t(ballots === 1 ? "1 ballot" : "{count} ballots", { count: ballots }) : "",
    comments ? t(comments === 1 ? "1 comment" : "{count} comments", { count: comments }) : "",
  ].filter(Boolean);
  return parts.length
    ? t("Click again to remove this decision with its {items} from every view. You can restore it.", { items: parts.join(t(" and ")) })
    : t("Click again to remove this decision from every view. You can restore it.");
}

function archivedText(api, a) {
  const time = relativeTime(Date.parse(a?.at || ""));
  if (a?.derived === "document-deleted") {
    return a.actor ? t("Document deleted · {name} {time}", { name: personName(api, a.actor), time }) : t("Document deleted · {time}", { time });
  }
  return t("Archived · {name} {time}", { name: personName(api, a?.actor), time });
}

const boundOf = (app, r) => (r && !r.archived ? boundDecision(app, r) : null);
const effective = (app, r) => (!r || r.archived ? r : documentArchived(r, boundDecision(app, r)));
const pageDeleted = (app, r) => !!boundOf(app, r);
const deletedPage = (app, r) => { const b = boundOf(app, r); return b ? { documentDeleted: { path: b.path, at: b.at ? new Date(b.at).toISOString() : "", by: b.by } } : {}; };
const isReviewDecision = (app, r) => !!r && (reviewShape(r.values) || (() => { try { return reviewsByDecision(app).has(r.id); } catch { return false; } })());

function decisionDocuments(plugin, options) {
  const states = documentStates(plugin?.app, options);
  const pathsOf = (r, review) => {
    if (typeof r?.id !== "string") return [];
    const page = (typeof review?.path === "string" && review.path) || reviewPagePath(r.values);
    if (page) return [page];
    try { return plugin?.homes?.ids?.().get(r.id.toLowerCase()) || []; } catch { return []; }
  };
  return { of: (r, review = null) => states.of(pathsOf(r, review)), stateOf: states.stateOf };
}

function showConflicts(box, r, api = null) {
  box.replaceChildren();
  if (!hasConflicts(r)) return;
  const det = el(box, "details", "od-cfl od-box");
  el(det, "summary", "", t("Conflicting values · excluded from the tally"));
  for (const k of Object.keys(r.conflicts)) {
    el(det, "h5", "", t(CONFLICT_LABELS[k] || k));
    for (const v of savedVersions(r, k)) {
      const row = el(det, "div");
      el(row, "span", "orbit-ui-field-help", `${t("version {number}", { number: v.number })} · @${personName(api, v.by || v.actor)} · ${v.at}`);
      el(row, "pre", "", k === "decisionId" || k === "taskId" ? t("Reference differs; review the original record.") : typeof v.value === "string" ? v.value : JSON.stringify(v.value));
    }
  }
}

function distinctOtherAnswers(tally) {
  const out = new Set();
  for (const b of tally?.ballots || []) {
    if (!b.choices?.includes("other")) continue;
    const text = String(b.otherText || "").trim().replace(/\s+/g, " ");
    if (text) out.add(text);
  }
  return [...out];
}

function tiebreakReady(state, now = Date.now(), { graceMs = GRACE_MS } = {}) {
  const at = Date.parse(state?.deadline || "");
  return Number.isFinite(at) && now >= at + graceMs;
}

function nextDeadlineDelay(vote, now = Date.now()) {
  if (!vote || (vote.phase !== "voting" && vote.phase !== "ended") || !vote.deadline) return NaN;
  const at = Date.parse(vote.deadline);
  if (!Number.isFinite(at)) return NaN;
  const target = at > now ? at : at + GRACE_MS > now ? at + GRACE_MS : NaN;
  return Number.isFinite(target) ? Math.min(target - now + 25, MAX_TIMER_MS) : NaN;
}

function endPlan(d, state, { actor = "", tieBreaker = "", choice = "", review = false, stopTie = false, admin = false, now = Date.now() } = {}) {
  const v = d?.values || {}, no = (code, extra = {}) => ({ ok: false, code, ...extra });
  if (!d || !state || state.conflicted || hasConflicts(d)) return no("conflict");
  if (d.archived) return no("archived", { pageDeleted: d.archived.derived === "document-deleted" });
  if (review || reviewShape(v)) return no("review");
  if (!actor || (v.owner !== actor && admin !== true)) return no("not-owner");
  if (state.result?.incomplete) return no("held");
  const result = state.result, tied = result?.tied || [], decider = tieBreaker || v.owner;
  const otherAnswers = distinctOtherAnswers(state.tally), otherConflict = tied.includes("other") && otherAnswers.length > 1;
  const tieExtra = { result, tied, decider, ...(otherConflict ? { otherConflict: true, otherAnswers } : {}) };
  const readyAt = () => new Date(Date.parse(state.deadline) + GRACE_MS).toISOString();
  const pick = (allowed, extra) => (!choice ? no("choose", extra) : !allowed.includes(choice) ? no("choice", extra) : { ok: true, patch: { status: "closed", outcome: choice }, result, choice });
  const otherPick = () => {
    const opts = optionIds(v);
    return pick(opts, { result, tied: opts, decider: v.owner, other: true, ...(otherAnswers.length > 1 ? { otherAnswers } : {}) });
  };
  if (state.phase === "ended") {
    if (state.waiting === "owner" && result?.other) return otherPick();
    if (state.waiting !== "tiebreak" || decider !== actor) return no("ended", { result, decider });
    return tiebreakReady(state, now) ? pick(tied, tieExtra) : no("running", { ...tieExtra, readyAt: readyAt() });
  }
  if (state.phase !== "voting") return no("not-open");
  if (state.counting) return no("counting", { result, readyAt: readyAt() });
  if (result.empty) return no("empty", { result });
  if (result.belowQuorum) return no("below-quorum", { result });
  if (result.other || (result.winner === "other" && otherAnswers.length > 1)) return otherPick();
  if (result.kind === "multiple") return { ok: true, patch: { status: "closed", outcome: "" }, result };
  if (result.winner) return { ok: true, patch: { status: "closed", outcome: result.winner }, result };
  if (!tied.length) return no("empty", { result });
  if (decider !== actor) return stopTie && !choice ? { ok: true, stop: true, patch: { closesAt: new Date(now).toISOString() }, ...tieExtra } : no("tie", tieExtra);
  return pick(tied, tieExtra);
}

const repairable = d => hasConflicts(d) && !d.archived && !(reviewShape(d.values) && (has(d.conflicts, "status") || has(d.conflicts, "outcome")));
const savedVersions = (d, f) => {
  const seen = new Map();
  for (const e of [...(d.conflicts[f] || [])].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.event < b.event ? -1 : 1))) { const k = stable(e.value); seen.delete(k); seen.set(k, e); }
  return [...seen.values()].map((e, i) => ({ ...e, number: i + 1 }));
};

function outcomeRationale(d) {
  const v = d?.values || {};
  if (!v.rationale || !v.outcome || v.status !== "closed") return false;
  const latest = latestWith(d.history, "rationale");
  return !!latest?.parents?.length && (has(latest.patch, "outcome") || latest.patch.status === "closed");
}

const usedOptionIds = d => new Set([...(d?.values?.options || []), ...(d?.history || []).flatMap(e => (Array.isArray(e?.patch?.options) ? e.patch.options : []))].map(o => o?.id).filter(Boolean));

const optionText = label => String(label).trim();
const wording = label => optionText(label).normalize("NFC").replace(/\s+/g, " ");

function matchOptionId(options, label) {
  const raw = optionText(label), key = wording(raw);
  const exact = options.filter(o => optionText(o.label) === raw);
  const matches = exact.length ? exact : options.filter(o => wording(o.label) === key);
  need(matches.length < 2, "invalid", "Several options have this wording. Specify the option ID; no changes were saved.");
  return matches[0]?.id;
}

function optionRow(options, id, label) {
  const current = id && options.find(o => o.id === id);
  return { id, label: current && wording(current.label) === wording(label) ? current.label : optionText(label) };
}

function newOptionId(label, taken) {
  const name = `option-${createHash("sha256").update(wording(label)).digest("hex").slice(0, 8)}`;
  let id = name;
  for (let n = 2; taken.has(id); n++) id = `${name}-${n}`;
  taken.add(id);
  return id;
}

function withNewOptionIds(d, options, renew) {
  const taken = usedOptionIds(d);
  return options.map(({ id, label }) => ({ id: renew(id) ? newOptionId(label, taken) : id, label }));
}

function assignOptionIds(d, rows) {
  const current = new Set((d?.values?.options || []).map(o => o.id)), used = usedOptionIds(d), given = rows.map(r => r.id).filter(Boolean);
  must(given.every(id => current.has(id) || !used.has(id)), "A new option needs a new ID: the IDs of removed options cannot be used again.");
  const taken = new Set([...used, ...given]);
  let n = 1;
  const numbered = () => { while (taken.has(`option-${n}`)) n++; taken.add(`option-${n}`); return `option-${n}`; };
  return rows.map(({ id, label }) => ({ id: id || (d ? newOptionId(label, taken) : numbered()), label }));
}

function definitionChanges(v, draft) {
  const patch = {};
  for (const f of DEFINITION) if (has(draft || {}, f) && stable(draft[f]) !== stable(v?.[f])) patch[f] = draft[f];
  return patch;
}

function editEffects(api, d, patch) {
  const recheck = RECHECK.some(f => has(patch || {}, f));
  try {
    const ballots = decisionRecords(api, "ballot", d.id), inputs = voteInputs(api);
    const before = decisionState(d, ballots, inputs).tally;
    const after = decisionState(afterWrite(d, patch, ballots), ballots, inputs).tally;
    const was = new Set((before.void || []).map(e => e.actor)), is = new Set((after.void || []).map(e => e.actor));
    return {
      recheck, counted: after.ballots || [],
      voided: (after.void || []).filter(e => !was.has(e.actor)),
      restored: (before.void || []).filter(e => !is.has(e.actor)),
    };
  } catch { return { recheck, counted: [], voided: [], restored: [] }; }
}

function historicLabel(d, id) {
  const cur = (d?.values?.options || []).find(o => o.id === id);
  if (cur) return cur.label;
  let found = "", at = "";
  for (const e of d?.history || []) {
    const o = Array.isArray(e?.patch?.options) ? e.patch.options.find(x => x?.id === id) : null;
    if (o && String(e.at) >= at) { found = o.label; at = String(e.at); }
  }
  return found;
}

function normalizeLogins(list, { clean = false, message = "Use valid GitHub logins for eligibility, not names or email addresses." } = {}) {
  need(Array.isArray(list), "invalid", message);
  const logins = [...new Set(clean ? list.map(cleanLogin) : list)];
  need(!logins.some(l => !validLogin(l)), "invalid", message);
  return logins;
}

function parseClosesAt(raw, { now = null, futureMessage = "closesAt must be in the future." } = {}) {
  if (raw === undefined || raw === "") return "";
  const v = typeof raw === "string" ? raw.trim() : "";
  let iso = "";
  if (validDate(v.slice(0, 10))) {
    if (v.length === 10) iso = safely(() => deadlineIso(v), "");
    else if (/^T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(?:Z|[+-](?:[01]\d|2[0-3]):?[0-5]\d)$/.test(v.slice(10))) {
      iso = safely(() => new Date(v).toISOString(), "");
    }
  }
  need(validIso(iso), "invalid", "closesAt must be an ISO time or a YYYY-MM-DD date.");
  need(now === null || !iso || Date.parse(iso) > now, "invalid", futureMessage);
  return iso;
}

function validateDecisionInput({
  title, labels, mode = "single", allowOther = true, eligible = [], quorum = 1, closesAt = "",
  api = null, now = null, cleanLogins = false, strictQuorum = false, maxQuorum = 10000,
} = {}) {
  const q = String(title || "").trim(), err = checkVote(q, labels);
  need(!err, "invalid", err);
  need(mode === "single" || mode === "multiple", "invalid", "mode must be single or multiple.");
  need(typeof allowOther === "boolean", "invalid", "allowOther must be true or false.");
  const voters = normalizeLogins(eligible, { clean: cleanLogins, message: cleanLogins ? "eligible must list GitHub logins; [] lets every member vote." : undefined });
  const min = strictQuorum ? quorum : Number(quorum);
  need(
    (strictQuorum || String(quorum).trim()) && Number.isSafeInteger(min) && min >= 0 && min <= maxQuorum,
    "invalid",
    strictQuorum ? "quorum must be a whole number from 0 to 10000." : "Quorum must be a nonnegative whole number.",
  );
  checkQuorum(api, min, voters);
  need(now === null || !closesAt || Date.parse(closesAt) > now, "invalid", "Choose a deadline in the future.");
  return { title: q, mode, allowOther, eligible: voters, quorum: min, closesAt };
}

function outgoingLinks(v) {
  const links = Array.isArray(v?.links) ? v.links : [], taskId = v?.taskId || "";
  return [
    ...(taskId ? [{ kind: "task", target: taskId, relation: "link", main: true }] : []),
    ...links.filter(l => l.kind === "task" && l.target !== taskId),
    ...links.filter(l => l.kind === "page"),
    ...links.filter(l => l.kind === "decision"),
  ];
}

function computeLinks(api, v, { add = [], remove = [] } = {}) {
  const cur = Array.isArray(v?.links) ? v.links : [];
  let taskId = v?.taskId || "", promote = false;
  let tasks = cur.filter(l => l.kind === "task" && l.target !== taskId).map(l => l.target);
  let others = cur.filter(l => l.kind !== "task").map(({ kind, target, relation }) => ({ kind, target, relation }));
  for (const l of remove) {
    if (l.kind === "task") { if (l.target === taskId) { taskId = ""; promote = true; } tasks = tasks.filter(x => x !== l.target); }
    else others = others.filter(o => !(o.kind === l.kind && o.target === l.target));
  }
  for (const l of add) {
    if (l.kind === "task") { if (l.target !== taskId && !tasks.includes(l.target)) { tasks.push(l.target); if (!taskId) promote = true; } continue; }
    const next = { kind: l.kind, target: l.target, relation: l.relation || RELATIONS[l.kind]?.[0] || "link" };
    const i = others.findIndex(o => o.kind === l.kind && o.target === l.target);
    if (i >= 0) others[i] = next; else others.push(next);
  }
  if (!taskId && promote) {
    const i = tasks.findIndex(k => availableTask(api, k));
    if (i >= 0) { taskId = tasks[i]; tasks.splice(i, 1); }
  }
  const links = [...tasks.map(target => ({ kind: "task", target, relation: "link" })), ...others.filter(l => l.kind === "page"), ...others.filter(l => l.kind === "decision")];
  need(links.length <= MAX_LINKS, "invalid", MAX_LINKS_MSG);
  return { taskId, links };
}

function linkPatch(v, next) {
  const patch = {};
  if ((v?.taskId || "") !== next.taskId) patch.taskId = next.taskId;
  if (stable(Array.isArray(v?.links) ? v.links : []) !== stable(next.links)) patch.links = next.links;
  return patch;
}

function linksTo(decisions, id) {
  if (!Array.isArray(decisions) || !decisions.length) return [];
  let cached = linksCache.get(decisions);
  if (!cached || cached.len !== decisions.length || decisions.some((d, i) => cached.refs[i] !== d || cached.heads[i] !== d?.heads?.[0] || cached.linksRefs[i] !== d?.values?.links)) {
    const byTarget = new Map(), latest = new Map();
    for (const r of decisions) {
      const seen = new Set();
      for (const item of Array.isArray(r?.values?.links) ? r.values.links : []) {
        if (item.kind !== "decision" || !item.target || item.target === r.id || seen.has(item.target)) continue;
        seen.add(item.target);
        (byTarget.get(item.target) || byTarget.set(item.target, []).get(item.target)).push({ record: r, relation: item.relation });
      }
    }
    const atOf = r => (latest.has(r) ? latest.get(r) : latest.set(r, (r?.history || []).reduce((m, e) => (String(e.at) > m ? String(e.at) : m), "")).get(r));
    for (const list of byTarget.values()) if (list.length > 1) list.sort((a, b) => atOf(b.record).localeCompare(atOf(a.record)) || a.record.id.localeCompare(b.record.id));
    cached = { len: decisions.length, refs: decisions.slice(), heads: decisions.map(d => d?.heads?.[0]), linksRefs: decisions.map(d => d?.values?.links), byTarget };
    linksCache.set(decisions, cached);
  }
  const found = cached.byTarget.get(id);
  return found ? [...found] : [];
}

module.exports = {
  GRACE_MS, PRIORITIES, PRIORITY_ORDER, PRIORITY_RANK, PRIORITY_LABELS, PRIORITY_TONES,
  PERMISSION_LABELS, EDITING_OFF, VOID_REASONS, VOID_EFFECTS, LINK_META, CONFLICT_LABELS,
  DEFINITION, RECHECK, RELATIONS, OPTION_ID, reviewShape, has, stable, priorityOf, hasConflicts,
  revision, safeList, sameHeads, optionIds, voteResult, cleanLogin, newDecisionValues, teamOf, tieBreakerOf,
  availableTask, checkTask, voterCount, checkQuorum, deadlineIso, localTime, localDate, dateLabel, voteInputs, voteState, voteAfter, stateLabel,
  stateNote, shownValues, purgedDecision, heldDecisionIds, needReadable, missingDecision, coldDecision, olderDecisions, optionLabel, outcomeLabel,
  voteCountText, plainLabel, resultCounts, countsLine, cascadeCounts, armedText, archivedText, effective,
  pageDeleted, deletedPage, isReviewDecision, decisionDocuments, showConflicts, distinctOtherAnswers,
  tiebreakReady, nextDeadlineDelay, endPlan, repairable, savedVersions, outcomeRationale,
  withNewOptionIds, assignOptionIds, optionText, optionRow, matchOptionId, definitionChanges, editEffects, historicLabel, normalizeLogins, parseClosesAt,
  validateDecisionInput, outgoingLinks, computeLinks, linkPatch, linksTo,
};
