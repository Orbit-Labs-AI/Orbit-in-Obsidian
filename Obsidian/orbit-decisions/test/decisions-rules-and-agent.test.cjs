"use strict";

const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decisionHost, decisionValues, blockOf, DECISION_ID, OTHER_DECISION_ID, MINUTE, DAY } = require("./helpers/decision-host.cjs");

const TASK_ID = "33333333-3333-4333-8333-333333333333";
const viewOf = async t => { const host = await decisionHost(t); return { host, V: host.source("orbit-decisions/src/vote-view.js") }; };

describe("deadlines, Other as a result, and the two minutes after a deadline", () => {
  it("deadlines accept real local dates and zoned ISO times, without guessing a date or rolling over the day", async t => {
    const { V } = await viewOf(t);
    for (const raw of ["2027-02-29", "2027-02-31T10:00Z", "2028-04-31T23:00:00-08:00", "3/4/2027", "2027", "15",
      "2027-10-21T10:00", "2027-10-21T24:00Z", "2027-10-21T12:00:00+12:60", "2027-10-21 10:00Z", 123, null]) {
      assert.throws(() => V.parseClosesAt(raw), error => error.code === "invalid", String(raw));
    }
    assert.equal(V.parseClosesAt("2028-02-29"), new Date(2028, 1, 29, 23, 59).toISOString());
    assert.equal(V.parseClosesAt("2027-01-05T10:00:00+08:00"), "2027-01-05T02:00:00.000Z");
    assert.equal(V.parseClosesAt("2028-02-29T23:30-02:00"), "2028-03-01T01:30:00.000Z");
    assert.equal(V.parseClosesAt("2028-02-29T23:30:12.5Z"), "2028-02-29T23:30:12.500Z");
    assert.equal(V.parseClosesAt(""), "");
    assert.throws(() => V.deadlineIso("2027-02-31"), /valid deadline/);
    assert.throws(() => V.deadlineIso("2027-02-28", "24:00"), /valid deadline/);
  });

  it("a closed vote whose deadline was extended reopens at once and keeps the extended deadline, though the one that was typed has passed", async t => {
    const host = await decisionHost(t, { start: "2026-11-17T12:00:00.000Z" }), { team, device } = host, V = host.source("orbit-decisions/src/vote-view.js");
    const id = await host.decision({ closesAt: team.at(DAY) }), state = () => V.voteState(host.api, host.api.get("decision", id));
    await team.pass(2 * DAY);
    await device.journal.mutate("decision", id, { status: "closed", outcome: "a" });
    await team.pass(DAY);
    const { child } = host.openDialog(id), { phase, extensions, deadline } = state();
    assert.deepEqual([phase, extensions, Date.parse(deadline) > team.now()], ["closed", 1, true]);
    host.click(child.closeButton);
    await host.settle();
    assert.equal(Boolean(child.reopening), false, "nobody is asked for a new deadline");
    assert.deepEqual(host.api.get("decision", id).history.at(-1).patch, { status: "open", outcome: "" });
    assert.equal(child.ownerStatus.textContent, "Voting reopened. The original deadline still applies.");
    assert.equal(state().phase, "voting");
    assert.match(V.stateNote(state(), null, host.api.get("decision", id)).text, /extended to/i);
  });

  it("the owner may choose Other as the result where the vote offers it, and Other that has won closes the vote", async t => {
    const { host, V } = await viewOf(t), owner = { actor: "alice", admin: false }, past = "2026-11-14T00:00:00.000Z";
    const recordOf = allowOther => ({ id: DECISION_ID, kind: "decision", heads: ["h1"], conflicts: {}, archived: null, history: [], values: { ...decisionValues({ allowOther }), owner: "alice" } });
    const decision = recordOf(true), leading = { phase: "ended", deadline: past, counting: false, outcome: "", waiting: "owner", result: { kind: "single", empty: false, belowQuorum: false, other: true } };
    const plan = V.endPlan(decision, leading, owner);
    assert.deepEqual([plan.ok, plan.code, plan.other, plan.tied], [false, "choose", true, ["a", "b", "other"]]);
    const chosen = V.endPlan(decision, leading, { ...owner, choice: "other" });
    assert.deepEqual([chosen.ok, chosen.patch], [true, { status: "closed", outcome: "other" }]);
    assert.equal(V.stateNote(leading, null, decision)?.text, "Other leads, waiting for the owner");
    assert.deepEqual(V.endPlan(recordOf(false), leading, owner).tied, ["a", "b"]);
    const won = { phase: "voting", deadline: host.team.at(MINUTE), counting: false, outcome: "", decidedBy: "", waiting: "", result: { kind: "single", empty: false, belowQuorum: false, winner: "other", otherText: "Use SQLite" } };
    const early = V.endPlan(decision, won, owner);
    assert.deepEqual([early.ok, early.patch], [true, { status: "closed", outcome: "other" }]);
    assert.equal(V.endPlan(decision, { ...won, phase: "ended", deadline: past, outcome: "other", decidedBy: "votes" }, owner).code, "ended");
  });

  it("the card hides its Vote button while the votes are counted, and unloading it clears the timer that waits for the end", async t => {
    const host = await decisionHost(t), waiting = () => host.clock.pending().filter(({ waitMs }) => waitMs === 90000).length;
    await host.decision({ closesAt: host.team.at(30000) });
    await host.ballot(DECISION_ID, ["a"], { as: "bob" });
    await host.advance(MINUTE);
    const card = host.card();
    assert.deepEqual([card.voteButton.hidden, waiting()], [true, 1]);
    card.unload();
    assert.equal(waiting(), 0);
  });
});

describe("a decision that an agent proposes", () => {
  it("refuses a result, repeated options, a missing task and a hidden page before anything is written; otherwise it offers Yes and No to the people of its task, and both point to each other", async t => {
    const host = await decisionHost(t), { api, device } = host, calls = [], { mutate } = api;
    const propose = values => host.request({ operation: "decision.propose", values });
    await device.journal.mutate("task", TASK_ID, {
      title: "Ship feature", description: "", status: "todo", assignee: "bob", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false,
    });
    api.mutate = (...args) => { calls.push(args); return mutate(...args); };
    await assert.rejects(propose({ title: "Bad", outcome: "yes", options: [{ label: "A" }, { label: "B" }] }), error => error.detail === "invalid" && /Unknown values/i.test(error.message) && /outcome/.test(error.message));
    await assert.rejects(propose({ title: "Dupes", options: [{ label: "Same" }, { label: "same " }] }), /own wording|repeated|duplicate|at least two|options/i);
    await assert.rejects(propose({ title: "Missing task", taskId: OTHER_DECISION_ID }), /task/i);
    await assert.rejects(propose({ title: "Bad link", links: [{ kind: "page", target: ".obsidian/plugins/secret.md" }] }), /path|Attachments|protected|Markdown|invalid/i);
    assert.deepEqual(calls, []);

    const { heads } = api.get("task", TASK_ID), { id } = await propose({ title: "Should we enable caching?", taskId: TASK_ID });
    assert.deepEqual(calls.map(([kind]) => kind), ["decision", "task"]);
    const { options, eligible, taskId } = api.get("decision", id).values;
    assert.deepEqual([options, eligible, taskId], [[{ id: "yes", label: "Yes" }, { id: "no", label: "No" }], ["bob"], TASK_ID]);
    assert.deepEqual(calls[1].slice(1), [TASK_ID, { decisionId: id }, { expectedHeads: heads }]);
    assert.ok(host.disk.text(`Agent/collaboration/decisions/${id}.md`).includes(blockOf(id)));
  });
});
