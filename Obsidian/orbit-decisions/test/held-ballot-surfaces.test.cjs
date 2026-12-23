"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, DAY } = require("./helpers/decision-host.cjs");

const unreadable = (device, id) => { device.api.held = kind => kind ? null : { records: [{ kind: "ballot", id: id + "--bob" }] }; };

describe("a vote with a ballot that this device cannot read", () => {
  it("the card of a running vote still says when voting closes", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    const id = await alice.decide({ closesAt: team.at(2 * DAY) });
    const card = (await alice.screen()).card(id);
    const closes = /Closes [^.]*\d/.exec(card.metaEl.textContent)?.[0];
    assert.ok(closes, "the card names the closing time while every ballot can be read");
    unreadable(alice, id);
    card.update();
    assert.match(card.metaEl.textContent, /cannot be read on this device/);
    assert.ok(card.metaEl.textContent.includes(closes.slice(0, 12)), "the card says: " + card.metaEl.textContent);
  });

  it("the change history calls a running vote Voting and a vote its owner ended Closed, as the dialog does", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), id = await alice.decide();
    await alice.vote(id, ["a"]);
    const host = await alice.screen(), { plugin } = host, { decisionTimeline } = host.source("orbit-core/collab/trajectory.js");
    const V = host.source("orbit-decisions/src/vote-view.js"), readable = alice.api.held;
    const labels = async () => [(await decisionTimeline(alice.api, id)).status.label, V.stateLabel(V.voteState(alice.api, alice.get(id))).label];
    unreadable(alice, id);
    const running = await labels();
    alice.api.held = readable;
    await plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" });
    unreadable(alice, id);
    assert.deepEqual([running, await labels()], [["Voting", "Voting"], ["Closed", "Closed"]]);
  });

  it("a vote that its owner ended with an outcome does not say that its result waits", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice"), id = await alice.decide();
    await alice.vote(id, ["a"]);
    const host = await alice.screen(), { plugin } = host, V = host.source("orbit-decisions/src/vote-view.js");
    await plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" });
    unreadable(alice, id);
    const decision = alice.get(id), vote = V.voteState(alice.api, decision);
    assert.equal(vote.outcome, "a");
    assert.equal(V.stateNote(vote, alice.api, decision)?.text || "", "");
  });
});
