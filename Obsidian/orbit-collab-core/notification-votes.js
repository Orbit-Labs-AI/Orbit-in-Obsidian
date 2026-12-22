"use strict";
const { decisionState, heldBallotsOf, HELD_VOTE_TEXT } = require("../orbit-core/collab/decisions-tally");

function voteInputs(api) {
  const held = api?.held?.();
  return { team: api?.team?.() || {}, heldBallots: held?.records?.length ? id => heldBallotsOf(held, id) : null };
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
  return { byDecision, byId, of, ended };
}

module.exports = { voteInputs, notificationVotes, HELD_VOTE_TEXT };
