"use strict";

const REVIEW_OPTION_IDS = "approve,revise";
const reviewShape = values => String(values?.title || "").startsWith("审阅：") && (values?.options || []).map(option => option.id).join(",") === REVIEW_OPTION_IDS;
const { VOTE_GRACE_MS: GRACE_MS } = require("../../orbit-core/collab/core-constants");

function voteResult(values, tally) {
  return tally?.result || { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false };
}

function tieBreakerOf(api) {
  try {
    const team = typeof api?.team === "function" ? api.team() : null;
    return typeof team?.tieBreaker === "string" ? team.tieBreaker : "";
  } catch { return ""; }
}

function endPlan(decision, state, { actor = "", tieBreaker = "", choice = "", review = false, stopTie = false, admin = false, now = Date.now() } = {}) {
  const values = decision?.values || {}, refuse = (code, extra = {}) => ({ ok: false, code, ...extra });
  if (!decision || !state || state.conflicted || Object.keys(decision.conflicts || {}).length) return refuse("conflict");
  if (decision.archived) return refuse("archived");
  if (review || reviewShape(values)) return refuse("review");
  if (!actor || (values.owner !== actor && admin !== true)) return refuse("not-owner");
  const result = state.result, tied = result?.tied || [], decider = tieBreaker || values.owner;
  const otherPick = () => {
    const options = [...(values.options || []).map(item => item.id), ...(values.allowOther ? ["other"] : [])];
    const extra = { result, tied: options, decider: values.owner, other: true };
    if (!choice) return refuse("choose", extra);
    if (!options.includes(choice)) return refuse("choice", extra);
    return { ok: true, patch: { status: "closed", outcome: choice }, result, choice };
  };
  if (state.phase === "ended") {
    if (state.waiting === "owner" && result?.other) return otherPick();
    if (state.waiting !== "tiebreak" || decider !== actor) return refuse("ended", { result, decider });
    if (!tiebreakReady(state, now)) return refuse("running", { result, tied, decider, readyAt: new Date(Date.parse(state.deadline) + GRACE_MS).toISOString() });
    if (!choice) return refuse("choose", { result, tied, decider });
    if (!tied.includes(choice)) return refuse("choice", { result, tied, decider });
    return { ok: true, patch: { status: "closed", outcome: choice }, result, choice };
  }
  if (state.phase !== "voting") return refuse("not-open");
  if (state.counting) return refuse("counting", { result, readyAt: new Date(Date.parse(state.deadline) + GRACE_MS).toISOString() });
  if (result.empty) return refuse("empty", { result });
  if (result.belowQuorum) return refuse("below-quorum", { result });
  if (result.other) return otherPick();
  if (result.kind === "multiple") return { ok: true, patch: { status: "closed", outcome: "" }, result };
  if (result.winner) return { ok: true, patch: { status: "closed", outcome: result.winner }, result };
  if (!tied.length) return refuse("empty", { result });
  if (decider !== actor) {
    if (stopTie && !choice) return { ok: true, stop: true, patch: { closesAt: new Date(now).toISOString() }, result, tied, decider };
    return refuse("tie", { result, tied, decider });
  }
  if (!choice) return refuse("choose", { result, tied, decider });
  if (!tied.includes(choice)) return refuse("choice", { result, tied, decider });
  return { ok: true, patch: { status: "closed", outcome: choice }, result, choice };
}

function latestWith(history, field) {
  const byId = new Map((history || []).map(event => [event.id, event])), depth = new Map();
  const depthOf = event => {
    if (depth.has(event.id)) return depth.get(event.id);
    let value = 0;
    for (const parent of event.parents || []) if (byId.has(parent)) value = Math.max(value, depthOf(byId.get(parent)) + 1);
    depth.set(event.id, value);
    return value;
  };
  let latest = null;
  for (const event of history || []) {
    if (!Object.hasOwn(event.patch || {}, field)) continue;
    if (!latest || depthOf(event) > depthOf(latest) || (depthOf(event) === depthOf(latest) && String(event.at) >= String(latest.at))) latest = event;
  }
  return latest;
}

function tiebreakReady(state, now = Date.now(), { graceMs = GRACE_MS } = {}) {
  const deadline = Date.parse(state?.deadline || "");
  return Number.isFinite(deadline) && now >= deadline + graceMs;
}

const REPAIRABLE = Object.freeze(["status", "outcome", "closesAt"]);
function repairable(decision) {
  const fields = Object.keys(decision?.conflicts || {});
  return fields.length > 0 && fields.every(field => REPAIRABLE.includes(field)) && !decision.archived && !reviewShape(decision.values);
}
function repairDeadline(decision) {
  const versions = decision?.conflicts?.closesAt ? decision.conflicts.closesAt.map(entry => entry.value) : [decision?.values?.closesAt || ""];
  if (versions.some(value => typeof value !== "string" || !value)) return "";
  return versions.reduce((latest, value) => Date.parse(value) > Date.parse(latest) ? value : latest);
}
function repairView(decision) {
  return { ...decision, conflicts: {}, values: { ...decision.values, status: "open", outcome: "", closesAt: repairDeadline(decision) } };
}
function repairPlan(decision, state) {
  if (!repairable(decision)) return null;
  const values = decision.values, conflicts = decision.conflicts, view = repairView(decision);
  const target = { status: values.status, outcome: values.outcome, closesAt: view.values.closesAt };
  let code = "deadline";
  if (Object.hasOwn(conflicts, "status") || Object.hasOwn(conflicts, "outcome")) {
    const latest = latestWith(decision.history, "status");
    Object.assign(target, { status: "open", outcome: "" });
    code = latest?.parents?.length && latest.patch.status === "open" ? "reopened" : "open";
    if (latest?.patch.status === "closed" && state) {
      const result = state.result || {};
      const decided = state.phase === "ended" ? ["votes", "tiebreak"].includes(state.decidedBy)
        : !result.empty && !result.belowQuorum && (result.kind === "multiple" || Boolean(result.winner));
      if (decided) {
        Object.assign(target, { status: "closed", outcome: state.phase === "ended" ? state.outcome || "" : result.kind === "multiple" ? "" : result.winner });
        code = "closed";
      }
    }
  }
  const patch = {};
  for (const field of REPAIRABLE) {
    if (Object.hasOwn(conflicts, field) || (Object.hasOwn(values, field) && values[field] !== target[field])) patch[field] = target[field];
  }
  return { target, patch, code };
}

function outcomeRationale(decision) {
  const values = decision?.values || {};
  if (!values.rationale || !values.outcome || values.status !== "closed") return false;
  const latest = latestWith(decision.history, "rationale");
  return Boolean(latest?.parents?.length) && (Object.hasOwn(latest.patch, "outcome") || latest.patch.status === "closed");
}

module.exports = { voteResult, endPlan, tieBreakerOf, tiebreakReady, outcomeRationale, latestWith, reviewShape,
  REPAIRABLE, repairable, repairDeadline, repairView, repairPlan, GRACE_MS };
