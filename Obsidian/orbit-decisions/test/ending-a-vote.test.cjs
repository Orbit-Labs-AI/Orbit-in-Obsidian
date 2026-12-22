"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, MINUTE, HOUR } = require("./helpers/vote-team.cjs");

describe("ending a vote", () => {
  for (const [how, end] of [
    ["End voting", ({ screen, alice, id }) => screen.plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" })],
    ["an agent's conclusion", ({ screen, alice, id }) => screen.request({ operation: "decision.conclude", id, expectedHeads: alice.heads(id), outcome: "a" })],
  ]) {
    it(`with a clock that runs behind, ${how} keeps every ballot that it counted`, async t => {
      const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
      const id = await alice.decide();
      await team.sync();
      team.pass(5 * MINUTE);
      await bob.vote(id, ["a"]);
      await team.sync();
      team.pass(-4 * MINUTE);
      await end({ screen: await alice.screen(), alice, id });
      await team.sync();
      for (const device of team.devices) {
        const { phase, outcome, tally } = device.state(id, Date.now() + HOUR);
        assert.deepEqual([phase, outcome, tally.counts, tally.void], ["closed", "a", { a: 1, b: 0 }, []]);
      }
    });
  }

  it("a member whose ballot came after the end reads that it does not count, and why", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob"), carol = await team.device("carol");
    const id = await alice.decide();
    await team.sync();
    await bob.vote(id, ["a"]);
    await team.sync(alice, bob);
    team.pass(MINUTE);
    await (await alice.screen()).plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" });
    team.pass(HOUR);
    await carol.vote(id, ["b"]);
    await team.sync();
    const screen = await carol.screen(), modal = screen.host.openDialog(id);
    await screen.host.settle();
    assert.match(modal.child.ballotSaved.textContent, /Your vote is void: cast after voting ended/);
    modal.close();
  });
});
