"use strict";

const { t, language } = require("../../orbit-core/runtime/i18n");
const {
  decisionState: computedState, voteWakeAt, voteWakeDelay, heldBallotsOf,
} = require("../../orbit-core/collab/decisions-tally");
const { voteStatus, voteNote, heldNote } = require("../../orbit-core/collab/vote-status");
const { decisionWaitsFor } = require("../../orbit-collab-core/relevance");
const { pluginApi, conflicted, friendly } = require("./ui");
const { linkedDecisions } = require("./read-model");

const teamOf = p => { try { return p?.provider?.()?.team?.() || null; } catch { return null; } };

const shortTime = v => {
  const d = new Date(v || "");
  return Number.isFinite(d.getTime())
    ? `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "";
};

function shortDateTime(value) {
  const d = new Date(value);
  if (!Number.isFinite(d.getTime())) return friendly(value);
  const yr = d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" };
  try {
    return d.toLocaleString(language() === "en" ? "en-US" : "zh-CN", {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", ...yr,
    });
  } catch { return d.toLocaleString(); }
}

function watchVotes(previous, states, now, update) {
  clearTimeout(previous);
  let until = Infinity, next = null;
  for (const state of states) {
    const at = voteWakeAt(state?.vote);
    if (at > now && at < until) { until = at; next = state.vote; }
  }
  const delay = voteWakeDelay(next, now);
  return { until, timer: delay === null ? null : setTimeout(update, delay) };
}

function heldBallotsFor(app) {
  let held = null;
  try { const api = pluginApi(app, "orbit-identity"); held = typeof api?.held === "function" ? api.held() : null; } catch {}
  const recs = Array.isArray(held?.records) ? held.records : [];
  return { of: recs.length ? heldBallotsOf.bind(null, held) : null, key: recs.map(e => String(e?.key || "")).sort().join("|") };
}

function decisionState(rec, ballots = [], { team = null, now = Date.now(), name = l => `@${l}`, heldBallots = null } = {}) {
  if (conflicted(rec)) return { key: "conflict", label: "Conflict", tone: "red", vote: null, note: null, held: null };
  let vote = null;
  try { vote = Array.isArray(rec.values.options) ? computedState(rec, ballots, { team, now, heldBallots }) : null; } catch {}
  const { state, label, tone } = voteStatus(vote || { phase: rec.values.status === "open" ? "voting" : rec.values.status });
  const note = voteNote(vote, { name: () => name(team?.tieBreaker || rec.values.owner), time: shortTime, date: shortDateTime });
  return { key: state === "counting" ? "open" : state, label, tone, vote, note, held: heldNote(vote), heldBallots };
}

const outcomeLabel = (rec, out = rec.values.outcome) => !out
  ? "" : friendly(rec.values.options?.find(o => o.id === out)?.label || t(out === "other" ? "Other" : "Unavailable option"));

const ballotBelongs = (item, did, actor) => Boolean(item && !conflicted(item) && !item.values?.withdrawn)
  && (item.id === `${did}--${actor}` || (item.values?.decisionId === did && (item.values?.owner || item.history?.[0]?.actor || "") === actor));

function decisionWaits(rec, actor, state, { team = null, members = [], ballots = [], ballotsByDecision = null } = {}) {
  if (!actor || !state || state.key === "conflict") return false;
  const cands = ballotsByDecision ? (ballotsByDecision.get(rec.id) || []) : ballots;
  return decisionWaitsFor(rec, state.vote, actor, {
    team, heldBallots: state.heldBallots, memberIds: members.map(m => m?.id).filter(Boolean),
    ballot: cands.find(i => ballotBelongs(i, rec.id, actor)) || null,
  });
}

function decisionRelated(rec, actor, { ballots = [], ballotsByDecision = null, state, team = null, members = [] } = {}) {
  if (!actor || !state || conflicted(rec)) return false;
  const v = rec.values, own = v.owner === actor;
  const cands = ballotsByDecision ? (ballotsByDecision.get(rec.id) || []) : ballots;
  const voted = cands.some(i => ballotBelongs(i, rec.id, actor));
  if (state.key === "draft") return own;
  if (decisionWaits(rec, actor, state, { team, members, ballots, ballotsByDecision })) return true;
  return state.key === "open" ? (!v.eligible?.length || v.eligible.includes(actor)) && !voted : own || voted;
}

function linkedDecisionStates(plugin, snap, task, now) {
  const linked = linkedDecisions(snap, task);
  if (!linked.length) return linked;
  const team = teamOf(plugin), heldBallots = heldBallotsFor(plugin.app).of;
  for (const entry of linked) {
    const ballots = snap.ballotsByDecision ? (snap.ballotsByDecision.get(entry.id) || []) : (snap.ballots || []);
    if (entry.record) entry.state = decisionState(entry.record, ballots, { team, now, heldBallots });
  }
  return linked;
}

module.exports = {
  decisionRelated, decisionState, decisionWaits, heldBallotsFor, linkedDecisionStates, outcomeLabel,
  shortDateTime, shortTime, teamOf, watchVotes,
};
