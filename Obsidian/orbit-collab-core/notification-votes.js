"use strict";
const { decisionTodos } = require("./relevance");
const { decisionState, heldBallotsFor, HELD_VOTE_TEXT } = require("../orbit-core/collab/decisions-tally");

function voteInputs(api) {
  return { team: api?.team?.() || {}, heldBallots: heldBallotsFor(api) };
}

function notificationVotes(ballots, { team, heldBallots, now }) {
  const byDecision = new Map(), byId = new Map();
  for (const b of Array.isArray(ballots) ? ballots : []) {
    if (!b?.id) continue;
    byId.set(b.id, b);
    const id = b.values?.decisionId || String(b.id).split("--")[0];
    if (!byDecision.has(id)) byDecision.set(id, []);
    byDecision.get(id).push(b);
  }
  const of = (record, time = now) => decisionState(record, byDecision.get(record.id) || [], { team, heldBallots, now: time });
  const ended = record => {
    const vote = of(record);
    return vote.phase === "ended" && !vote.result?.incomplete ? Date.parse(vote.deadline || "") || 0 : 0;
  };
  const todos = (record, vote, actor, memberIds) => decisionTodos(record, vote, actor, {
    team, memberIds, heldBallots, ballot: byId.get(`${record.id}--${actor}`) || null,
  });
  return { byDecision, byId, of, ended, todos };
}

module.exports = { voteInputs, notificationVotes, HELD_VOTE_TEXT };
