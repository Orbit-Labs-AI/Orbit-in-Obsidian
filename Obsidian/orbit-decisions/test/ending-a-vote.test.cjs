"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");

const { voteTeam, refusalOf, MINUTE, HOUR, DAY } = require("./helpers/vote-team.cjs");

describe("ending a vote", () => {
  for (const mode of ["single", "multiple"]) it(`an unreadable ballot keeps a ${mode}-choice result pending in the dialog, history and agent`, async t => {
    const team = voteTeam(t, { format: 2 }), alice = await team.device("alice");
    const id = await alice.decide({ mode, closesAt: new Date(Date.now() + MINUTE).toISOString() });
    await alice.vote(id, ["a"]);
    const { host, request } = await alice.screen();
    alice.api.held = kind => kind ? null : { records: [{ kind: "ballot", id: id + "--bob" }] };
    const end = () => request({ operation: "decision.end", id, expectedHeads: alice.heads(id) });
    const held = { code: "NOT_READY", detail: "held", message: /cannot be read/ };
    await assert.rejects(end(), held);
    assert.equal(alice.get(id).values.status, "open");
    team.pass(4 * MINUTE);
    await assert.rejects(end(), held);
    const { state, result } = await request({ operation: "decision.get", id });
    assert.deepEqual([state.phase, state.waiting, state.outcome, state.decidedBy, result.incomplete], ["ended", "held", "", "", true]);
    const modal = host.openDialog(id);
    t.after(() => modal.close());
    await host.settle();
    assert.ok(modal.child.tieBreakEl.hidden);
    assert.match(modal.child.tallyEl.textContent, /cannot be read/);
    assert.ok(modal.child.outcomeEl.hidden);
    const { decisionTimeline } = host.load("orbit-core/collab/trajectory.js");
    const timeline = await decisionTimeline(alice.api, id);
    assert.match(timeline.status.label, /cannot be read/);
    assert.equal(timeline.state.waiting, "held");
    assert.equal(timeline.events.find(e => e.type === "deadline").waiting, "held");
  });

  it("a ballot held during the final refresh stops a multiple-choice close", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), id = await alice.decide({ mode: "multiple" });
    await alice.vote(id, ["a"]);
    const { plugin } = await alice.screen(), mutate = alice.api.mutate;
    alice.api.mutate = (...args) => {
      alice.api.held = kind => kind ? null : { records: [{ kind: "ballot", id: id + "--bob" }] };
      return mutate(...args);
    };
    await assert.rejects(plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" }), /cannot be read/);
    assert.equal(alice.get(id).values.status, "open");
  });

  for (const format of [1, 2]) it(`only the designated maintainer may choose a tie after the wait in format ${format}`, async t => {
    const team = voteTeam(t, { format, tieBreaker: "carol", admins: ["bob", "carol"] });
    const alice = await team.device("alice");
    const id = await alice.decide({ closesAt: new Date(Date.now() + MINUTE).toISOString() });
    const bob = await team.device("bob"), carol = await team.device("carol");
    await alice.vote(id, ["a"]);
    await bob.vote(id, ["b"]);
    await team.sync();
    team.pass(2 * MINUTE);
    const { host } = await carol.screen(), modal = host.openDialog(id);
    await host.settle();
    assert.ok(!modal.child.tieBreakButtons?.length);
    team.pass(MINUTE);
    modal.child.refresh();
    const other = (await bob.screen()).host.openDialog(id);
    assert.ok(!other.child.tieBreakButtons?.length);
    other.close();
    assert.equal(modal.child.tieBreakButtons?.length, 2);
    host.click(modal.child.tieBreakButtons[1]);
    await host.settle();
    assert.equal(carol.state(id).outcome, "b");
    assert.equal(carol.get(id).values.status, format === 1 ? "closed" : "open");
    modal.close();
  });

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
        const close = device.get(id).history.find(event => event.patch.status === "closed");
        assert.ok(Date.parse(close.at) > Date.parse(tally.ballots[0].at), "closing follows the counted ballot");
      }
    });
  }

  for (const mode of ["single", "multiple"]) {
    it(`a ${mode}-choice close that would discard ballots stops until the device clock catches up`, async t => {
      const team = voteTeam(t), alice = await team.device("alice"), id = await alice.decide({ mode });
      const bob = await team.device("bob"), carol = await team.device("carol"), dave = await team.device("dave");
      await dave.vote(id, ["a"]);
      team.pass(DAY + MINUTE);
      await bob.vote(id, ["b"]);
      await carol.vote(id, ["b"]);
      await team.sync();
      team.pass(-DAY - MINUTE);
      const screen = await alice.screen(), before = alice.heads(id);
      const end = () => screen.request({ operation: "decision.end", id, expectedHeads: before });
      assert.deepEqual(alice.state(id).tally.counts, { a: 1, b: 2 });
      await assert.rejects(end(), { code: "CONFLICT", detail: "stale", message: /clock/i });
      assert.deepEqual([alice.heads(id), alice.get(id).values.status], [before, "open"]);
      team.pass(MINUTE);
      await end();
      await team.sync();
      for (const device of team.devices) {
        const { phase, tally, outcome } = device.state(id);
        assert.deepEqual([phase, tally.counts, outcome], ["closed", { a: 1, b: 2 }, mode === "single" ? "b" : ""]);
      }
    });
  }

  it("the check uses the journal's proposed close time even when the clock changes before the final check", async t => {
    const team = voteTeam(t), alice = await team.device("alice"), id = await alice.decide(), bob = await team.device("bob");
    team.pass(DAY + MINUTE);
    await bob.vote(id, ["a"]);
    await team.sync();
    team.pass(-DAY - MINUTE);
    const screen = await alice.screen(), mutate = alice.api.mutate;
    alice.api.mutate = (kind, key, patch, opts) => mutate(kind, key, patch, {
      ...opts, beforeWrite: () => { team.pass(DAY); return opts.beforeWrite(); },
    });
    await assert.rejects(screen.plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" }), /clock/i);
    assert.equal(alice.get(id).values.status, "open");
  });

  for (const [name, { format = 1, tieBreaker = "", mode = "single", votes = [["bob", "a"]], late, refusal, choice, result }] of Object.entries({
    "another winner": { late: [["carol", "b"], ["dave", "b"]], refusal: "stale" },
    "a tie that its owner breaks": { late: [["carol", "b"]], refusal: "choose" },
    "a tie that somebody else breaks": { late: [["carol", "b"]], tieBreaker: "dave", refusal: "tie" },
    "no tie any more, after the owner chose": { votes: [["bob", "a"], ["carol", "b"]], late: [["dave", "b"]], choice: "a", refusal: "stale" },
    "the same winner": { late: [["carol", "a"]], result: ["closed", "a", { a: 2, b: 0 }] },
    "more counts of a multiple choice": { mode: "multiple", late: [["carol", "b"]], result: ["closed", "", { a: 1, b: 1 }] },
    "a tie that ended voting and still is one": { format: 2, tieBreaker: "dave", votes: [["bob", "a"], ["carol", "b"]], late: [], result: ["voting", "", { a: 1, b: 1 }] },
  })) {
    it(`counts the ballots that arrive with the write, from clocks that run ahead too: ${name}`, async t => {
      const team = voteTeam(t, { format, tieBreaker }), alice = await team.device("alice"), id = await alice.decide({ mode }), screen = await alice.screen();
      const voters = new Map();
      for (const login of ["bob", "carol", "dave"]) voters.set(login, await team.device(login));
      for (const [login, option] of votes) await voters.get(login).vote(id, [option]);
      await team.sync();
      team.pass(5 * MINUTE);
      for (const [login, option] of late) await voters.get(login).vote(id, [option]);
      team.pass(-4 * MINUTE);
      const mutate = alice.api.mutate;
      alice.api.mutate = (...args) => { for (const voter of voters.values()) team.copyFiles(voter, alice); return mutate(...args); };
      const before = alice.heads(id), ended = await refusalOf(() => screen.plugin.endVote(id, { expectedHeads: before, actor: "alice", choice }));
      assert.equal(ended, refusal || "accepted");
      if (refusal) { assert.deepEqual([alice.heads(id), alice.get(id).values.status], [before, "open"]); return; }
      await team.sync();
      for (const device of team.devices) {
        const state = device.state(id);
        assert.deepEqual([state.phase, state.outcome, state.tally.counts, state.tally.void], [...result, []]);
      }
    });
  }

  it("a member who changed or withdrew the ballot after the end reads that the earlier vote counts, and sees it chosen", async t => {
    for (const change of [["b"], []]) {
      const team = voteTeam(t), alice = await team.device("alice"), bob = await team.device("bob");
      const id = await alice.decide({ mode: "multiple" });
      await team.sync();
      await bob.vote(id, ["a"]);
      await team.sync();
      team.pass(MINUTE);
      await (await alice.screen()).plugin.endVote(id, { expectedHeads: alice.heads(id), actor: "alice" });
      team.pass(HOUR);
      await bob.vote(id, change, { withdrawn: !change.length });
      await team.sync();
      const { host } = await bob.screen(), modal = host.openDialog(id), dialog = modal.child;
      await host.settle();
      assert.match(dialog.ballotSaved.textContent, /after voting ended.*First approach/);
      assert.deepEqual([...dialog.optionElements].map(([option, { control, count }]) => [option, control.getAttribute("aria-checked"), count.textContent]), [["a", "true", "1"], ["b", "false", "0"]]);
      modal.close();
      const { decision } = await (await alice.screen()).request({ operation: "decision.get", id }).then(found => ({ decision: found }));
      assert.deepEqual(decision.tally.ballots.map(entry => [entry.actor, entry.choices, entry.late.choices, entry.late.withdrawn]), [["bob", ["a"], change, !change.length]]);
      t.mock.timers.reset();
    }
  });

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
