"use strict";
// Ending a vote under the team's rules (TeamHub decisions D-20261021-2…4), from the vote as every device computes it
// (core decisionState: its phase, effective deadline, counts and result). Nothing is written when a deadline passes:
// from its effective deadline on, a vote's result follows from its ballots by itself. Before it, the owner's End voting
// records the close now: a single choice its unique top option, Other included; a multiple choice no single outcome (the
// per-option counts are the result); a tie waits for the tie-breaker (the owner when the team names none); a vote nobody
// answered, or one below its quorum, cannot end yet. Pure functions shared by the dialog, decision.end and the owner's
// Resolve conflicts step.

// A review decision of an agent page, recognized by its own shape (as in core.js and reminders.js).
const REVIEW_OPTION_IDS = "approve,revise";
const reviewShape = values => String(values?.title || "").startsWith("审阅：") && (values?.options || []).map(option => option.id).join(",") === REVIEW_OPTION_IDS;
// The tie-breaker waits this long after voting stopped, so a ballot cast just before on another device can sync first:
// the grace period of the core's vote computation (VOTE_GRACE_MS), during which decision format 2 counts the votes.
const { VOTE_GRACE_MS: GRACE_MS } = require("../../orbit-core/collab/core-constants");

// The result a tally implies: { kind: "single" | "multiple", winner?, tied?: [ids], empty, belowQuorum }, as core
// tallyDecision computes it (leaving void ballots out); an empty one for a view's placeholder tally without a result.
function voteResult(values, tally) {
  return tally?.result || { kind: values?.mode === "multiple" ? "multiple" : "single", empty: true, belowQuorum: false };
}

// The team's tie-breaker from Identity (api.team(), round 4); "" when the API or the setting is missing.
function tieBreakerOf(api) {
  try {
    const team = typeof api?.team === "function" ? api.team() : null;
    return typeof team?.tieBreaker === "string" ? team.tieBreaker : "";
  } catch { return ""; }
}

// What the owner's End voting (or their choice for a tie) does now, from `state`, the vote's computed state (core
// decisionState): { ok: true, patch, result, choice? } or { ok: false, code, result?, tied?, decider?, readyAt? }. Codes:
// conflict, archived, review (it ends through its page), not-owner, not-open (a draft or a vote its owner closed), ended
// (voting ended at its deadline: the votes decide, there is nothing to end), empty, below-quorum, tie (someone else
// breaks it), choose (the actor breaks it: pass one of `tied` as choice), choice (not a tied option) and running (a tie
// that just stopped: the tie-breaker waits the grace, `readyAt`), and under decision format 2 counting (the deadline
// passed and its grace period runs until `readyAt`; then the votes decide).
// Decision format 2: when "Other" leads a single-choice vote (result.other; its answers differ, so it is no result), the
// owner (or an admin) closes the vote with the option they choose, before or after the deadline: choose and choice then
// carry `other: true` and every option in `tied`.
// While voting runs, ending a tie that someone else breaks stops voting under decision format 2 (`stopTie`): `stop: true`
// with the deadline moved to `now`, so the vote ends as it is and waits for the tie-breaker's choice. After the deadline,
// an owner who is also the tie-breaker closes a tie that waits with the option they choose. `admin` (the actor is an
// admin, Identity 0.0.9) ends another member's vote like its owner; a tie stays the tie-breaker's (the owner when the team
// names none), so an admin who is neither stops it or is refused, as the owner would be with another tie-breaker.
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

// The latest event that wrote `field`, in causal order (an event comes after its parents; equal depths by time), so
// two events written in the same millisecond never swap.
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

// The tie-breaker answers a tie once voting stopped (its effective deadline in `state`, the computed state, or the
// moment its owner stopped it) and the grace passed, so a ballot cast just before on another device can sync first. A
// vote without a deadline is still running.
function tiebreakReady(state, now = Date.now(), { graceMs = GRACE_MS } = {}) {
  const deadline = Date.parse(state?.deadline || "");
  return Number.isFinite(deadline) && now >= deadline + graceMs;
}

// Two devices of the owner that changed the same vote apart (one ended it and the other reopened it, or both moved its
// deadline) leave a conflict in its status, outcome or deadline only. Nothing repairs it by itself: the owner picks the
// state to keep in the dialog (Resolve conflicts), written in one write with every conflicting field (resolve).
const REPAIRABLE = Object.freeze(["status", "outcome", "closesAt"]);
function repairable(decision) {
  const fields = Object.keys(decision?.conflicts || {});
  return fields.length > 0 && fields.every(field => REPAIRABLE.includes(field)) && !decision.archived && !reviewShape(decision.values);
}
// The deadline every device accepts: none when a version has none, else the latest one, so no ballot cast in time on
// either device is lost.
function repairDeadline(decision) {
  const versions = decision?.conflicts?.closesAt ? decision.conflicts.closesAt.map(entry => entry.value) : [decision?.values?.closesAt || ""];
  if (versions.some(value => typeof value !== "string" || !value)) return "";
  return versions.reduce((latest, value) => Date.parse(value) > Date.parse(latest) ? value : latest);
}
// The vote as the devices last had it open: conflict-free, open, without an outcome and with the repaired deadline.
// Its computed state (core decisionState) is what the votes say for repairPlan.
function repairView(decision) {
  return { ...decision, conflicts: {}, values: { ...decision.values, status: "open", outcome: "", closesAt: repairDeadline(decision) } };
}
// What the votes say for a conflict between the owner's devices: the state to keep ({status, outcome, closesAt}), the
// patch that writes it and why (`code`), or null when the conflict is not repairable. `state` is the computed state of
// repairView. When status or outcome conflict, the owner's latest status write decides: a reopening keeps the vote open
// ("reopened"); after a close, the vote stays closed with the result its votes give (at its deadline, or now for one the
// owner ended early: "closed"), and open when they give none yet ("open"). Fields that do not conflict keep their values.
// The patch holds every conflicting field and any field whose kept value differs, nothing else.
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

// The rationale written together with the closing step (decision.conclude or the earlier owner form) explains the
// outcome; any other rationale is the vote's context.
function outcomeRationale(decision) {
  const values = decision?.values || {};
  if (!values.rationale || !values.outcome || values.status !== "closed") return false;
  const latest = latestWith(decision.history, "rationale");
  return Boolean(latest?.parents?.length) && (Object.hasOwn(latest.patch, "outcome") || latest.patch.status === "closed");
}

module.exports = { voteResult, endPlan, tieBreakerOf, tiebreakReady, outcomeRationale, latestWith, reviewShape,
  REPAIRABLE, repairable, repairDeadline, repairView, repairPlan, GRACE_MS };
