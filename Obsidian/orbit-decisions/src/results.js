"use strict";

const { VOTE_GRACE_MS: GRACE_MS, isReviewDecision: reviewShape, RECHECK_FIELDS: RECHECK, LINK_RELATIONS: RELATIONS, DEFINITION, MAX_LINKS, OPTION_ID, stable } = require("../../orbit-core/collab/core-constants");
const { latestWith, tallyDecision } = require("../../orbit-core/collab/decisions-tally");
const { validLogin } = require("../../orbit-core/runtime/login");
const { coded } = require("./errors");

const REPAIRABLE = ["status", "outcome", "closesAt"];
const MAX_TIMER_MS = 2147483647;
const incomingLinksCache = new WeakMap();

const voteResult = (values, tally) => tally?.result || { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false };
const tieBreakerOf = api => { try { const tb = api?.team?.()?.tieBreaker; return typeof tb === "string" ? tb : ""; } catch { return ""; } };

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

function endPlan(decision, state, { actor = "", tieBreaker = "", choice = "", review = false, stopTie = false, admin = false, now = Date.now() } = {}) {
  const values = decision?.values || {}, refuse = (code, extra = {}) => ({ ok: false, code, ...extra });
  if (!decision || !state || state.conflicted || Object.keys(decision.conflicts || {}).length) return refuse("conflict");
  if (decision.archived) return refuse("archived");
  if (review || reviewShape(values)) return refuse("review");
  if (!actor || (values.owner !== actor && admin !== true)) return refuse("not-owner");
  const result = state.result, tied = result?.tied || [], decider = tieBreaker || values.owner;
  const otherAnswers = distinctOtherAnswers(state.tally), otherConflict = tied.includes("other") && otherAnswers.length > 1;
  const tieExtra = { result, tied, decider, ...(otherConflict ? { otherConflict: true, otherAnswers } : {}) };
  const readyAt = () => new Date(Date.parse(state.deadline) + GRACE_MS).toISOString();
  const pickFrom = (allowed, extra) => (!choice ? refuse("choose", extra) : !allowed.includes(choice) ? refuse("choice", extra)
    : { ok: true, patch: { status: "closed", outcome: choice }, result, choice });
  const otherPick = () => {
    const options = [...(values.options || []).map(o => o.id), ...(values.allowOther ? ["other"] : [])];
    return pickFrom(options, { result, tied: options, decider: values.owner, other: true, ...(otherAnswers.length > 1 ? { otherAnswers } : {}) });
  };
  if (state.phase === "ended") {
    if (state.waiting === "owner" && result?.other) return otherPick();
    if (state.waiting !== "tiebreak" || decider !== actor) return refuse("ended", { result, decider });
    if (!tiebreakReady(state, now)) return refuse("running", { ...tieExtra, readyAt: readyAt() });
    return pickFrom(tied, tieExtra);
  }
  if (state.phase !== "voting") return refuse("not-open");
  if (state.counting) return refuse("counting", { result, readyAt: readyAt() });
  if (result.empty) return refuse("empty", { result });
  if (result.belowQuorum) return refuse("below-quorum", { result });
  if (result.other || (result.winner === "other" && otherAnswers.length > 1)) return otherPick();
  if (result.kind === "multiple") return { ok: true, patch: { status: "closed", outcome: "" }, result };
  if (result.winner) return { ok: true, patch: { status: "closed", outcome: result.winner }, result };
  if (!tied.length) return refuse("empty", { result });
  if (decider !== actor) return stopTie && !choice ? { ok: true, stop: true, patch: { closesAt: new Date(now).toISOString() }, ...tieExtra } : refuse("tie", tieExtra);
  return pickFrom(tied, tieExtra);
}

const repairable = d => { const f = Object.keys(d?.conflicts || {}); return f.length > 0 && f.every(k => REPAIRABLE.includes(k)) && !d.archived && !reviewShape(d.values); };

function repairDeadline(decision) {
  const list = decision?.conflicts?.closesAt ? decision.conflicts.closesAt.map(e => e.value) : [decision?.values?.closesAt || ""];
  return list.some(v => typeof v !== "string" || !v) ? "" : list.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

const repairView = decision => ({ ...decision, conflicts: {}, values: { ...decision.values, status: "open", outcome: "", closesAt: repairDeadline(decision) } });

function repairPlan(decision, state) {
  if (!repairable(decision)) return null;
  const values = decision.values, conflicts = decision.conflicts;
  const target = { status: values.status, outcome: values.outcome, closesAt: repairDeadline(decision) };
  let code = "deadline";
  if (Object.hasOwn(conflicts, "status") || Object.hasOwn(conflicts, "outcome")) {
    const latest = latestWith(decision.history, "status");
    Object.assign(target, { status: "open", outcome: "" });
    code = latest?.parents?.length && latest.patch.status === "open" ? "reopened" : "open";
    if (latest?.patch.status === "closed" && state) {
      const r = state.result || {};
      const decided = state.phase === "ended" ? (state.decidedBy === "votes" || state.decidedBy === "tiebreak") : !r.empty && !r.belowQuorum && (r.kind === "multiple" || Boolean(r.winner));
      if (decided) {
        Object.assign(target, { status: "closed", outcome: state.phase === "ended" ? state.outcome || "" : r.kind === "multiple" ? "" : r.winner });
        code = "closed";
      }
    }
  }
  const patch = {};
  for (const f of REPAIRABLE) if (Object.hasOwn(conflicts, f) || (Object.hasOwn(values, f) && values[f] !== target[f])) patch[f] = target[f];
  return { target, patch, code };
}

function outcomeRationale(decision) {
  const v = decision?.values || {};
  if (!v.rationale || !v.outcome || v.status !== "closed") return false;
  const latest = latestWith(decision.history, "rationale");
  return Boolean(latest?.parents?.length) && (Object.hasOwn(latest.patch, "outcome") || latest.patch.status === "closed");
}

function assignOptionIds(decision, rows) {
  const current = new Set((decision?.values?.options || []).map(o => o.id)), used = new Set(current);
  for (const e of decision?.history || []) for (const o of Array.isArray(e?.patch?.options) ? e.patch.options : []) if (o?.id) used.add(o.id);
  for (const v of decision?.conflicts?.options || []) for (const o of Array.isArray(v?.value) ? v.value : []) if (o?.id) used.add(o.id);
  const taken = new Set([...used, ...rows.map(r => r.id).filter(Boolean)]);
  let n = 1;
  return rows.map(row => {
    if (row.id) {
      if (!current.has(row.id) && used.has(row.id)) throw new Error("A new option needs a new ID: the IDs of removed options cannot be used again.");
      return { id: row.id, label: row.label };
    }
    while (taken.has(`option-${n}`)) n++;
    const id = `option-${n++}`;
    taken.add(id);
    return { id, label: row.label };
  });
}

function definitionChanges(values, draft) {
  const patch = {};
  for (const f of DEFINITION) if (Object.hasOwn(draft || {}, f) && stable(draft[f]) !== stable(values?.[f])) patch[f] = draft[f];
  return patch;
}

function editEffects(decision, ballots, patch, now = Date.now(), { format = 1, held = 0 } = {}) {
  const recheck = RECHECK.some(f => Object.hasOwn(patch || {}, f));
  try {
    const before = tallyDecision(decision, ballots, now, { format, held });
    const after = tallyDecision({ ...decision, values: { ...decision.values, ...patch } }, ballots, now, { format, held });
    const wasVoid = new Set((before.void || []).map(e => e.actor)), isVoid = new Set((after.void || []).map(e => e.actor));
    return { recheck, counted: after.ballots || [], voided: (after.void || []).filter(e => !wasVoid.has(e.actor)), restored: (before.void || []).filter(e => !isVoid.has(e.actor)) };
  } catch { return { recheck, counted: [], voided: [], restored: [] }; }
}

function historicLabel(decision, id) {
  const cur = (decision?.values?.options || []).find(o => o.id === id);
  if (cur) return cur.label;
  let found = "", at = "";
  for (const e of decision?.history || []) {
    const o = Array.isArray(e?.patch?.options) ? e.patch.options.find(x => x?.id === id) : null;
    if (o && String(e.at) >= at) { found = o.label; at = String(e.at); }
  }
  return found;
}

function normalizeLogins(list, { clean = false, message = "Use valid GitHub logins for eligibility, not names or email addresses." } = {}) {
  if (!Array.isArray(list)) throw coded("invalid", message);
  const logins = [...new Set(clean ? list.map(l => String(l).trim().replace(/^@/, "").toLowerCase()) : list)];
  if (logins.some(l => !validLogin(l))) throw coded("invalid", message);
  return logins;
}

function parseClosesAt(raw, { deadlineIso, now = null, futureMessage = "closesAt must be in the future." } = {}) {
  if (raw === undefined || raw === "") return "";
  const v = typeof raw === "string" ? raw.trim() : null;
  let iso = "";
  if (v) { try { iso = /^\d{4}-\d\d-\d\d$/.test(v) ? deadlineIso(v) : new Date(v).toISOString(); } catch {} }
  if (v === null || (v && !iso)) throw coded("invalid", "closesAt must be an ISO time or a YYYY-MM-DD date.");
  if (now !== null && iso && Date.parse(iso) <= now) throw coded("invalid", futureMessage);
  return iso;
}

function validateDecisionInput({ title, labels, mode = "single", allowOther = true, eligible = [], quorum = 1, closesAt = "", api = null, now = null, cleanLogins = false, strictQuorum = false, maxQuorum = 10000 } = {}) {
  const question = String(title || "").trim(), problem = require("./lists").checkVote(question, labels);
  if (problem) throw coded("invalid", problem);
  if (mode !== "single" && mode !== "multiple") throw coded("invalid", "mode must be single or multiple.");
  if (typeof allowOther !== "boolean") throw coded("invalid", "allowOther must be true or false.");
  const voters = normalizeLogins(eligible, { clean: cleanLogins, message: cleanLogins ? "eligible must list GitHub logins; [] lets every member vote." : undefined });
  const minimum = strictQuorum ? quorum : Number(quorum);
  if ((!strictQuorum && !String(quorum).trim()) || !Number.isSafeInteger(minimum) || minimum < 0 || minimum > maxQuorum) {
    throw coded("invalid", strictQuorum ? "quorum must be a whole number from 0 to 10000." : "Quorum must be a nonnegative whole number.");
  }
  require("./vote-view").checkQuorum(api, minimum, voters);
  if (now !== null && closesAt && Date.parse(closesAt) <= now) throw coded("invalid", "Choose a deadline in the future.");
  return { title: question, mode, allowOther, eligible: voters, quorum: minimum, closesAt };
}

function outgoingLinks(values) {
  const links = Array.isArray(values?.links) ? values.links : [], taskId = values?.taskId || "";
  return [...(taskId ? [{ kind: "task", target: taskId, relation: "link", main: true }] : []),
    ...links.filter(l => l.kind === "task" && l.target !== taskId), ...links.filter(l => l.kind === "page"), ...links.filter(l => l.kind === "decision")];
}

function applyLinkChanges(values, { add = [], remove = [] } = {}, { taskExists = () => true } = {}) {
  const cur = Array.isArray(values?.links) ? values.links : [];
  let taskId = values?.taskId || "", promote = false;
  let tasks = cur.filter(l => l.kind === "task" && l.target !== taskId).map(l => l.target);
  let others = cur.filter(l => l.kind !== "task").map(({ kind, target, relation }) => ({ kind, target, relation }));
  for (const link of remove) {
    if (link.kind === "task") {
      if (link.target === taskId) {
        taskId = "";
        promote = true;
      }
      tasks = tasks.filter(x => x !== link.target);
    } else {
      others = others.filter(o => !(o.kind === link.kind && o.target === link.target));
    }
  }
  for (const link of add) {
    if (link.kind === "task") {
      if (link.target !== taskId && !tasks.includes(link.target)) {
        tasks.push(link.target);
        if (!taskId) promote = true;
      }
      continue;
    }
    const next = { kind: link.kind, target: link.target, relation: link.relation || RELATIONS[link.kind]?.[0] || "link" };
    const i = others.findIndex(o => o.kind === link.kind && o.target === link.target);
    if (i >= 0) others[i] = next;
    else others.push(next);
  }
  if (!taskId && promote) {
    const i = tasks.findIndex(taskExists);
    if (i >= 0) {
      taskId = tasks[i];
      tasks.splice(i, 1);
    }
  }
  return { taskId, links: [...tasks.map(target => ({ kind: "task", target, relation: "link" })), ...others.filter(l => l.kind === "page"), ...others.filter(l => l.kind === "decision")] };
}

function linkPatch(values, next) {
  const patch = {};
  if ((values?.taskId || "") !== next.taskId) patch.taskId = next.taskId;
  if (stable(Array.isArray(values?.links) ? values.links : []) !== stable(next.links)) patch.links = next.links;
  return patch;
}

function linksTo(decisions, id) {
  if (!Array.isArray(decisions) || !decisions.length) return [];
  let cached = incomingLinksCache.get(decisions);
  const valid = Boolean(cached) && cached.len === decisions.length && decisions.every((d, i) => cached.refs[i] === d && cached.heads[i] === d?.heads?.[0] && cached.linksRefs[i] === d?.values?.links);
  if (!valid) {
    const byTarget = new Map(), latest = new Map();
    for (const record of decisions) {
      const seen = new Set();
      for (const item of Array.isArray(record?.values?.links) ? record.values.links : []) {
        if (item.kind !== "decision" || !item.target || item.target === record.id || seen.has(item.target)) continue;
        seen.add(item.target);
        (byTarget.get(item.target) || byTarget.set(item.target, []).get(item.target)).push({ record, relation: item.relation });
      }
    }
    const atOf = rec => (latest.has(rec) ? latest.get(rec) : latest.set(rec, (rec?.history || []).reduce((m, e) => (String(e.at) > m ? String(e.at) : m), "")).get(rec));
    for (const list of byTarget.values()) if (list.length > 1) list.sort((a, b) => atOf(b.record).localeCompare(atOf(a.record)) || a.record.id.localeCompare(b.record.id));
    cached = { len: decisions.length, refs: decisions.slice(), heads: decisions.map(d => d?.heads?.[0]), linksRefs: decisions.map(d => d?.values?.links), byTarget };
    incomingLinksCache.set(decisions, cached);
  }
  const found = cached.byTarget.get(id);
  return found ? [...found] : [];
}

module.exports = {
  voteResult, endPlan, tieBreakerOf, tiebreakReady, distinctOtherAnswers, nextDeadlineDelay, outcomeRationale, reviewShape,
  REPAIRABLE, repairable, repairView, repairPlan, GRACE_MS, DEFINITION, RECHECK, RELATIONS, MAX_LINKS, OPTION_ID,
  stable, assignOptionIds, definitionChanges, editEffects, historicLabel, normalizeLogins, parseClosesAt,
  validateDecisionInput, outgoingLinks, applyLinkChanges, linkPatch, linksTo,
};
