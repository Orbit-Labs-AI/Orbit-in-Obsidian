"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, DAY } = require("./helpers/vote-team.cjs");

const unreadable = (device, id) => { device.api.held = kind => kind ? null : { records: [{ kind: "ballot", id: id + "--bob" }] }; };

describe("a vote with a ballot that this device cannot read", () => {
  it("the card of a running vote still says when voting closes", async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    const id = await alice.decide({ closesAt: new Date(Date.now() + 2 * DAY).toISOString() });
    const { host } = await alice.screen(), { DecisionCardChild } = host.load("orbit-decisions/src/card.js");
    const box = host.doc.createElement("div"), card = new DecisionCardChild(box, host.plugin, id);
    host.doc.body.appendChild(box);
    card.load();
    t.after(() => card.unload());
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
    const { host, plugin } = await alice.screen(), { decisionTimeline } = host.load("orbit-core/collab/trajectory.js");
    const V = host.load("orbit-decisions/src/vote-view.js"), readable = alice.api.held;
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
    const { host, plugin } = await alice.screen(), V = host.load("orbit-decisions/src/vote-view.js");
    await plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" });
    unreadable(alice, id);
    const decision = alice.get(id), vote = V.voteState(alice.api, decision);
    assert.equal(vote.outcome, "a");
    assert.equal(V.stateNote(vote, alice.api, decision)?.text || "", "");
  });
});
