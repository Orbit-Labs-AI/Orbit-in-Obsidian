"use strict";

const { createGate } = require("../../../orbit-testkit/gate.mjs");
const { realServiceFixture } = require("./real-service.cjs");

const VOTE_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_VOTE_ID = "22222222-2222-4222-8222-222222222222";
const VOTE = Object.freeze({
  title: "Which approach?", options: [{ id: "a", label: "First approach" }, { id: "b", label: "Second approach" }], mode: "single", allowOther: true,
  eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", priority: "none", permission: "team",
});

async function boardWithDecisions(t, { prepare = null, ...options } = {}) {
  const f = await realServiceFixture({ ...options, withDecisions: false });
  const gate = createGate(), { mutate } = f.identityApi;
  t.after(async () => {
    gate.faults.clear();
    await f.cleanup();
  });
  const propose = async (values = {}, id = VOTE_ID) => {
    await mutate("decision", id, { ...VOTE, ...values }, { expectedHeads: [] });
    return id;
  };
  await prepare?.({ ...f, propose });
  const decisions = await f.clock.until(f.kit.load("orbit-decisions"));
  f.identityApi.mutate = (...args) => gate.perform({ op: "mutate", write: true }, { whole: () => mutate(...args) });
  return { ...f, decisions, gate, propose, saves: () => gate.log.length };
}

module.exports = { boardWithDecisions, VOTE_ID, OTHER_VOTE_ID };
