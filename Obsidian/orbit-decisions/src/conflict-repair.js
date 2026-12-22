"use strict";

const { stable, has, causalOrder, causalAncestors, standingWriters } = require("../../orbit-core/collab/core-constants");
const { latestWith } = require("../../orbit-core/collab/decisions-tally");
const V = require("./vote-view");
const { need } = require("./providers");

const FROM_VOTES = ["status", "outcome", "closesAt"];
const NAME_ALL = "Choose a value for every conflicting field: {fields}.";

const pastOf = (history, ev) => [...causalAncestors(ev, new Map(history.map(e => [e.id, e])))];
const seenBy = (history, ev, field) => (ev ? latestWith([ev, ...pastOf(history, ev)], field)?.patch[field] : undefined);
const optionsIn = ev => (Array.isArray(ev.patch?.options) ? ev.patch.options : []);

function sharedOptionIds(history) {
  const labels = new Map();
  for (const ev of causalOrder(history)) {
    if (!optionsIn(ev).length) continue;
    const known = new Set(pastOf(history, ev).flatMap(optionsIn).map(o => o.id));
    for (const { id, label } of optionsIn(ev)) if (!known.has(id)) labels.set(id, new Set([...(labels.get(id) || []), label]));
  }
  return new Map([...labels].filter(([, list]) => list.size > 1).map(([id, list]) => [id, [...list]]));
}

function versionsOf(d, field, shared) {
  const list = V.savedVersions(d, field);
  if (field !== "options" || !shared.size) return list;
  return list.map(version => ({ ...version, value: V.withNewOptionIds(d, version.value, id => shared.has(id)) }));
}

function patchOf(d, kept) {
  return Object.fromEntries(Object.entries(kept).filter(([f, value]) => has(d.conflicts, f) || (has(d.values, f) && stable(d.values[f]) !== stable(value))));
}

function quorumOf(api, d, picks, saved, wanted) {
  if (!has(d.conflicts, "quorum") && !has(d.conflicts, "eligible")) return { value: d.values.quorum, choices: [] };
  const most = V.voterCount(api, has(picks, "eligible") ? picks.eligible : d.values.eligible), reached = q => !most || q <= most;
  const values = [...new Set([...(saved.every(reached) ? [] : [most]), ...saved])], open = values.filter(reached);
  const value = open.includes(wanted) ? wanted : saved.filter(reached).at(-1) ?? most;
  return { value, most, choices: has(d.conflicts, "quorum") || values.length > 1 ? values.map(q => ({ value: q, reached: reached(q) })) : [] };
}

function resultOf(api, d, next, shared, chosen) {
  const { conflicts, history } = d, ids = V.optionIds(next), multiple = next.mode === "multiple", ender = latestWith(history, "status");
  const recorded = standingWriters(history, "outcome").filter(ev => ev.patch.outcome);
  const stands = id => ids.includes(id) && !shared.has(id), standing = ids.filter(id => stands(id) && recorded.some(ev => ev.patch.outcome === id));
  const settled = d.values.status !== "closed" ? !d.values.outcome
    : d.values.outcome ? stands(d.values.outcome) : multiple || seenBy(history, ender, "mode") !== "multiple";
  const stateOf = status => V.voteAfter(api, d, patchOf(d, { ...next, status, outcome: "" }));
  const fromVotes = () => {
    if (ender?.patch.status !== "closed") return { status: "open", outcome: "" };
    const result = stateOf("closed")?.result;
    if (result && !result.empty && !result.belowQuorum && (result.kind === "multiple" || result.winner)) return { status: "closed", outcome: result.winner || "" };
    const runs = has(conflicts, "status") || (!result?.incomplete && stateOf("open")?.phase === "voting");
    return { status: runs ? "open" : "closed", outcome: "" };
  };
  const asked = has(conflicts, "status") || has(conflicts, "outcome") || !settled;
  if (!asked) return { asked, proposal: { status: d.values.status, outcome: d.values.outcome }, kept: { status: d.values.status, outcome: d.values.outcome }, lost: [], outcomes: [], ready: true };
  const proposal = fromVotes(), labelOf = ev => (ev.patch.outcome === "other" ? "" : (seenBy(history, ev, "options") || []).find(o => o.id === ev.patch.outcome)?.label || ev.patch.outcome);
  const missing = recorded.filter(ev => !stands(ev.patch.outcome)), labels = new Set((next.options || []).map(o => o.label));
  const outcomes = multiple ? ["", ...standing] : standing.length && !missing.length ? ids.filter(id => standing.includes(id) || id === proposal.outcome) : ids;
  const status = ["open", "closed"].includes(chosen.status) ? chosen.status : proposal.status;
  const usual = status === proposal.status ? proposal.outcome : !multiple && standing.length === 1 ? standing[0] : "";
  const outcome = status !== "closed" ? "" : has(chosen, "outcome") && outcomes.includes(chosen.outcome) ? chosen.outcome : usual;
  return {
    asked, proposal, kept: { status, outcome }, outcomes, ready: status !== "closed" || multiple || ids.includes(outcome),
    lost: [...new Set(missing.map(labelOf))].filter(label => !labels.has(label)),
  };
}

function repairOf(api, d, { picks: wanted = {}, chosen = {} } = {}) {
  const { conflicts } = d, shared = has(conflicts, "options") ? sharedOptionIds(d.history) : new Map();
  const versions = Object.fromEntries(Object.keys(conflicts).filter(f => !FROM_VOTES.includes(f)).map(f => [f, versionsOf(d, f, shared)]));
  const picks = Object.fromEntries(Object.entries(versions).map(([f, list]) => [f, (list.find(v => has(wanted, f) && stable(v.value) === stable(wanted[f])) || list.at(-1)).value]));
  const missingTasks = (versions.taskId || []).map(e => e.value).filter(id => id && !V.availableTask(api, id));
  const unlink = missingTasks.length > 0 && missingTasks.length === versions.taskId.length;
  if (unlink && wanted.taskId === "") picks.taskId = "";
  const quorum = quorumOf(api, d, picks, (versions.quorum || [{ value: d.values.quorum }]).map(v => v.value), wanted.quorum);
  const deadlines = has(conflicts, "closesAt") ? [...new Set(conflicts.closesAt.map(e => e.value))].sort((a, b) => (Date.parse(a) || 0) - (Date.parse(b) || 0)) : [d.values.closesAt || ""];
  const latest = deadlines.includes("") ? "" : deadlines.at(-1), closesAt = deadlines.includes(chosen.closesAt) ? chosen.closesAt : latest;
  const next = { ...d.values, ...picks, quorum: quorum.value, closesAt }, result = resultOf(api, d, next, shared, chosen);
  const patch = patchOf(d, { ...next, ...result.kept });
  return {
    versions, picks, quorum, deadlines, values: next, shared: [...shared.values()], asked: result.asked, lost: result.lost, outcomes: result.outcomes,
    missingTasks, unlink, ready: result.ready && !missingTasks.includes(picks.taskId),
    proposal: { ...result.proposal, closesAt: latest }, kept: { ...result.kept, closesAt }, patch, after: V.voteAfter(api, d, patch),
    fromVotes: result.asked || has(conflicts, "closesAt"),
  };
}

function checkRepair(api, d, patch, proposal = null) {
  need(V.repairable(d), "conflict", "This conflict cannot be resolved here.");
  const asked = patch || {}, all = { fields: Object.keys(d.conflicts).join(", ") }, kept = { ...d.values, ...asked };
  need(Object.keys(d.conflicts).every(f => has(asked, f)), "invalid", NAME_ALL, all);
  const plan = repairOf(api, d, { picks: kept, chosen: kept });
  need(!proposal || stable(plan.proposal) === stable(proposal), "stale", "The votes changed while you chose. Look at the new proposal and resolve again.");
  if (has(asked, "quorum") || has(asked, "eligible")) V.checkQuorum(api, kept.quorum, kept.eligible);
  if (has(asked, "taskId")) V.checkTask(api, asked.taskId);
  need(plan.ready, "invalid", "Choose a result for a closed vote.");
  need(kept.status === "closed" || !kept.outcome, "invalid", "An open vote has no result: choose Closed, or no result.");
  need(stable(plan.patch) === stable(asked), "invalid", NAME_ALL, all);
}

module.exports = { FROM_VOTES, sharedOptionIds, repairOf, checkRepair };
