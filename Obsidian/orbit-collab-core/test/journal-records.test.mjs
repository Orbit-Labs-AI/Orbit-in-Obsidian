import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ballot, createCopy, decision, task } from "./helpers/journal-copy.mjs";

const CONFLICTED = "<<<<<<< HEAD\n{}\n=======\n";
const vote = (extra = {}) => decision({ allowOther: true, quorum: 2, ...extra });
const eventIn = (copy, fits) => Object.entries(copy.files()).map(([path, text]) => [path, JSON.parse(text)]).find(([, event]) => fits(event));

function start(t, options = {}) {
  const copy = createCopy(t, options), { tallyDecision } = copy.source("orbit-core/collab/decisions-tally.js");
  return Object.assign(copy, {
    count: () => Object.keys(copy.files()).length,
    tally: id => tallyDecision(copy.journal.get("decision", id), copy.journal.list("ballot")),
  });
}

const inBothLayouts = (title, run) => { for (const layout of [2, 1]) it(layout === 2 ? title : `${title}, also in a store that was never moved`, t => run(t, layout)); };

describe("the records of the journal", () => {
  inBothLayouts("reading an empty store writes nothing and creates no folder", async (t, layout) => {
    const { journal, disk, writes } = start(t, { layout });
    await journal.refresh();
    assert.deepEqual(writes(), []);
    assert.deepEqual(disk.paths(), []);
    assert.deepEqual(journal.list("task"), []);
  });

  inBothLayouts("task lifecycle writes immutable events and defensive snapshots", async (t, layout) => {
    const copy = start(t, { layout }), { journal } = copy, id = copy.newId();
    const first = await journal.mutate("task", id, task()), [[path, text]] = Object.entries(copy.files());
    await journal.mutate("task", id, { status: "done" });
    assert.equal(journal.get("task", id).values.status, "done");
    assert.equal(copy.count(), 2);
    assert.equal(copy.disk.text(path), text);
    assert.throws(() => { first.values.title = "tampered"; }, TypeError);
    assert.equal(journal.get("task", id).values.title, "Ship feature");
    assert.ok(journal.get("task", id) === journal.list("task")[0], "both ways to a record give the same one");
  });

  it("serialized writes preserve both independent changes", async t => {
    const copy = start(t), { journal } = copy, id = copy.newId();
    await journal.mutate("task", id, task());
    await Promise.all([journal.mutate("task", id, { priority: "high" }), journal.mutate("task", id, { assignee: "bob" })]);
    const { values, history } = journal.get("task", id);
    assert.deepEqual([values.priority, values.assignee, history.length], ["high", "bob", 3]);
  });

  it("expected heads reject stale operations without overwriting", async t => {
    const copy = start(t), { journal } = copy, id = copy.newId(), first = await journal.mutate("task", id, task());
    await journal.mutate("task", id, { title: "New title" });
    await assert.rejects(journal.mutate("task", id, { title: "Stale title" }, { expectedHeads: first.heads }), /changed during/);
    assert.equal(copy.count(), 2);
  });

  it("offline independent fields merge regardless of event timestamps and file order", async t => {
    const alice = start(t), id = alice.newId();
    await alice.journal.mutate("task", id, task());
    const bob = alice.clone("bob");
    await alice.journal.mutate("task", id, { priority: "urgent" });
    await bob.journal.mutate("task", id, { assignee: "bob" });
    await alice.pull(bob);
    const { values, conflicts, heads } = alice.journal.get("task", id);
    assert.deepEqual([values.priority, values.assignee, conflicts, heads.length], ["urgent", "bob", {}, 2]);
  });

  it("conflicting same-field edits are explicit and resolve retains all history", async t => {
    const alice = start(t), { journal } = alice, id = alice.newId();
    await journal.mutate("task", id, task());
    const bob = alice.clone("bob");
    await journal.mutate("task", id, { status: "done" });
    await bob.journal.mutate("task", id, { status: "in-review" });
    await alice.pull(bob);
    assert.equal(journal.get("task", id).conflicts.status.length, 2);
    await assert.rejects(journal.mutate("task", id, { status: "done" }), /explicitly resolve/);
    await assert.rejects(journal.mutate("task", id, { priority: "high" }, { resolve: true }), /explicitly resolve/);
    const result = await journal.mutate("task", id, { status: "in-review" }, { resolve: true });
    assert.deepEqual([result.values.status, result.conflicts, result.history.length], ["in-review", {}, 4]);
  });

  it("identical concurrent values converge without artificial conflicts", async t => {
    const alice = start(t), id = alice.newId();
    await alice.journal.mutate("task", id, task());
    const other = alice.clone();
    await alice.journal.mutate("task", id, { status: "done" });
    await other.journal.mutate("task", id, { status: "done" });
    await alice.pull(other);
    assert.deepEqual(alice.journal.get("task", id).conflicts, {});
  });

  it("ballots are unique per actor and Other is editable only by its author", async t => {
    const copy = start(t), { journal, tally } = copy, id = copy.newId();
    await journal.mutate("decision", id, vote());
    await journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["other"], otherText: "My alternative" }));
    copy.login = "bob";
    await assert.rejects(journal.mutate("ballot", `${id}--alice`, { otherText: "Overwrite" }), /own record/);
    await journal.mutate("ballot", `${id}--bob`, ballot(id));
    assert.deepEqual([tally(id).voters, tally(id).counts.other, tally(id).quorumMet], [2, 1, true]);
    copy.login = "alice";
    await journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["other"], otherText: "Revised alternative" }));
    assert.deepEqual([tally(id).voters, tally(id).ballots[0].otherText], [2, "Revised alternative"]);
  });

  it("ballot validation enforces eligibility, choices, Other, and withdrawal", async t => {
    const copy = start(t), { journal, tally } = copy, id = copy.newId(), mine = `${id}--alice`;
    await journal.mutate("decision", id, vote({ eligible: ["alice"] }));
    for (const change of [{ choices: [] }, { choices: ["a", "b"] }, { choices: ["other"], otherText: "  " }, { choices: ["no-such"] }, { otherText: "orphan text" }]) await assert.rejects(journal.mutate("ballot", mine, ballot(id, change)));
    copy.login = "bob";
    await assert.rejects(journal.mutate("ballot", `${id}--bob`, ballot(id)), /not eligible/);
    copy.login = "alice";
    await journal.mutate("ballot", mine, ballot(id));
    await journal.mutate("ballot", mine, ballot(id, { choices: [], withdrawn: true }));
    assert.deepEqual([tally(id).voters, tally(id).excluded], [0, 1]);
  });

  it("multiple choice counts selections but quorum counts people", async t => {
    const copy = start(t), { journal, tally } = copy, id = copy.newId();
    await journal.mutate("decision", id, vote({ mode: "multiple" }));
    await journal.mutate("ballot", `${id}--alice`, ballot(id, { choices: ["a", "b", "other"], otherText: "A third route" }));
    assert.deepEqual([tally(id).counts, tally(id).voters, tally(id).quorumMet], [{ a: 1, b: 1, other: 1 }, 1, false]);
  });

  it("same actor offline ballot conflicts are excluded then resolved", async t => {
    const alice = start(t), { journal, tally } = alice, id = alice.newId(), mine = `${id}--alice`;
    await journal.mutate("decision", id, vote());
    await journal.mutate("ballot", mine, ballot(id));
    const laptop = alice.clone();
    await journal.mutate("ballot", mine, ballot(id, { choices: ["b"] }));
    await laptop.journal.mutate("ballot", mine, ballot(id, { choices: ["other"], otherText: "Alternative" }));
    await alice.pull(laptop);
    assert.deepEqual([tally(id).voters, tally(id).excluded], [0, 1]);
    await journal.mutate("ballot", mine, ballot(id, { choices: ["b"] }), { resolve: true });
    assert.equal(tally(id).counts.b, 1);
  });

  it("deadline stops writes; close/outcome restricted to owner; definitions immutable", async t => {
    const copy = start(t), { journal, tally } = copy, id = copy.newId(), mine = `${id}--alice`;
    await journal.mutate("decision", id, vote());
    copy.login = "bob";
    await assert.rejects(journal.mutate("decision", id, { status: "closed" }), /own record/);
    copy.login = "alice";
    await assert.rejects(journal.mutate("decision", id, { title: "New question" }), /not switched on/);
    await journal.mutate("ballot", mine, ballot(id));
    await journal.mutate("decision", id, { status: "closed", outcome: "b", rationale: "Owner decision, not automatic majority" });
    await assert.rejects(journal.mutate("ballot", mine, ballot(id, { choices: ["b"] })), /closed/);
    assert.equal(tally(id).counts.a, 1);
    await journal.mutate("decision", id, { status: "open" });
    const expired = copy.newId();
    await journal.mutate("decision", expired, vote({ closesAt: "2000-01-01T00:00:00.000Z" }));
    await assert.rejects(journal.mutate("ballot", `${expired}--alice`, ballot(expired)), /deadline/);
  });

  it("comments, member cards and shared views are owner-scoped", async t => {
    const copy = start(t), { journal } = copy, id = copy.newId(), comment = copy.newId(), view = copy.newId();
    await journal.mutate("task", id, task());
    await journal.mutate("comment", comment, { taskId: id, text: "Discuss", deleted: false });
    await journal.mutate("member", "alice", { label: "alice" });
    await journal.mutate("view", view, { name: "My tasks", filters: { assignee: "@me" }, groupBy: "status", sortBy: "rank" });
    copy.login = "bob";
    for (const [kind, key, patch] of [["comment", comment, { text: "overwrite" }], ["member", "alice", { label: "bob" }], ["view", view, { name: "overwrite" }]]) await assert.rejects(journal.mutate(kind, key, patch), /own record/);
    await journal.mutate("task", id, { assignee: "bob" });
  });

  it("task links require known targets, reject self and dependency cycles", async t => {
    const copy = start(t), { journal } = copy, first = copy.newId(), second = copy.newId();
    await assert.rejects(journal.mutate("task", first, task({ blockedBy: [first] })), /itself/);
    await assert.rejects(journal.mutate("task", first, task({ blockedBy: [second] })), /missing/);
    await journal.mutate("task", first, task());
    await journal.mutate("task", second, task({ blockedBy: [first] }));
    await assert.rejects(journal.mutate("task", first, { blockedBy: [second] }), /cycle/);
  });

  it("unknown fields/prototype keys, invalid shapes and anonymous writes fail closed", async t => {
    const copy = start(t), { journal } = copy, id = copy.newId();
    for (const patch of [task({ status: "arbitrary" }), task({ rank: Infinity }), task({ due: "2026-02-31" }), task({ extra: true }), task({ owner: "bob" }), JSON.parse('{"__proto__":{}}')]) await assert.rejects(journal.mutate("task", id, patch));
    copy.login = null;
    await assert.rejects(journal.mutate("task", id, task()), /identity/);
    assert.equal(copy.count(), 0);
  });

  inBothLayouts("a corrupt or Git conflict event file is held and listed, every other record stays writable, and its original is preserved", async (t, layout) => {
    const copy = start(t, { layout }), { journal, disk } = copy, id = copy.newId(), bad = copy.placeOf("events", copy.newId());
    await journal.mutate("task", id, task());
    disk.outside.write(bad, CONFLICTED);
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    assert.deepEqual(journal.held().files.map(entry => [entry.path, entry.kind]), [[bad, "invalid"]]);
    assert.equal(journal.get("task", id).values.title, "Ship feature");
    await journal.mutate("task", id, { status: "done" });
    assert.equal(journal.get("task", id).values.status, "done");
    assert.equal(disk.text(bad), CONFLICTED);
    disk.outside.remove(bad);
    await journal.refresh();
    assert.deepEqual(journal.held().files, []);
  });

  for (const [what, change, hold] of [
    ["a missing parent", (event, newId) => { event.parents = [newId()]; }, "projection"],
    ["an unsupported schema", event => { event.schema = 99; }, "newer"],
    ["another owner", event => { event.patch.owner = "bob"; }, "projection"],
  ]) it(`${what} cannot become valid history: the record is held and refuses writes, the store stays readable`, async t => {
    const copy = start(t), { journal, disk } = copy, id = copy.newId(), other = copy.newId();
    await journal.mutate("task", id, task());
    await journal.mutate("task", other, task());
    const [path, event] = eventIn(copy, value => value.entityId === id);
    change(event, copy.newId);
    disk.outside.write(path, JSON.stringify(event));
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
    assert.deepEqual([journal.get("task", id), journal.heldRecord("task", id).hold], [null, hold]);
    await assert.rejects(journal.mutate("task", id, { status: "done" }), /cannot be changed on this device/);
    await journal.mutate("task", other, { status: "done" });
    assert.equal(journal.get("task", other).values.status, "done");
  });

  it("tampered foreign-owner ballot events are rejected on replay", async t => {
    const copy = start(t), { journal, disk } = copy, id = copy.newId(), mine = `${id}--alice`;
    await journal.mutate("decision", id, vote());
    await journal.mutate("ballot", mine, ballot(id));
    await journal.mutate("ballot", mine, ballot(id, { choices: ["b"] }));
    const [path, event] = eventIn(copy, value => value.entity === "ballot" && value.parents.length);
    disk.outside.write(path, JSON.stringify({ ...event, actor: "bob" }));
    await journal.refresh();
    assert.equal(journal.get("ballot", mine), null);
    assert.match(journal.heldRecord("ballot", mine).reason, /owner/);
    assert.ok(journal.get("decision", id));
  });

  inBothLayouts("fresh replicas reconstruct identical data with no local settings", async (t, layout) => {
    const alice = start(t, { layout }), id = alice.newId();
    await alice.journal.mutate("task", id, task());
    await alice.journal.mutate("task", id, { assignee: "bob" });
    const files = Object.entries(alice.files()), bob = start(t, { layout, login: "bob", files: Object.fromEntries(files.reverse()) });
    await bob.journal.refresh();
    assert.deepEqual(bob.journal.get("task", id), alice.journal.get("task", id));
    assert.deepEqual(files.map(([path]) => path), files.map(([, text]) => alice.placeOf("events", JSON.parse(text).id)));
    for (const [path, text] of files) assert.doesNotMatch(text, /noreply|\/Users\//, path);
  });

  it("concurrent initial ballots and member cards merge without journal-wide failure", async t => {
    const alice = start(t), { journal, tally } = alice, id = alice.newId(), mine = `${id}--alice`;
    await journal.mutate("decision", id, vote());
    const laptop = alice.clone();
    await journal.mutate("ballot", mine, ballot(id));
    await laptop.journal.mutate("ballot", mine, ballot(id, { choices: ["b"] }));
    await journal.mutate("member", "alice", { label: "Alice" });
    await laptop.journal.mutate("member", "alice", { label: "alice" });
    await alice.pull(laptop);
    assert.deepEqual(journal.errors(), []);
    assert.equal(journal.get("ballot", mine).conflicts.choices.length, 2);
    assert.equal(journal.get("member", "alice").conflicts.label.length, 2);
    await journal.mutate("member", "alice", { label: "alice" }, { resolve: true });
    await journal.mutate("ballot", mine, ballot(id), { resolve: true });
    assert.equal(tally(id).voters, 1);
  });

  it("identical concurrent initial ballots converge", async t => {
    const alice = start(t), { journal, tally } = alice, id = alice.newId(), mine = `${id}--alice`;
    await journal.mutate("decision", id, vote());
    const laptop = alice.clone();
    for (const copy of [alice, laptop]) await copy.journal.mutate("ballot", mine, ballot(id));
    await alice.pull(laptop);
    assert.deepEqual(journal.get("ballot", mine).conflicts, {});
    assert.equal(tally(id).voters, 1);
  });

  inBothLayouts("at journal capacity reads work and the next append writes nothing", async (t, layout) => {
    const limit = 100, copy = start(t, { layout, options: { limits: { activeEvents: limit } } }), { journal } = copy, at = "2026-01-01T00:00:00.000Z";
    for (let index = 0; index < limit; index++) {
      const id = copy.newId(), actor = `user${index}`;
      copy.disk.outside.write(copy.placeOf("events", id, at), JSON.stringify({ schema: 1, id, entity: "member", entityId: actor, actor, at, parents: [], patch: { owner: actor, label: actor } }));
    }
    copy.disk.outside.write(copy.placeOf("events", "x", at).replace("x.json", ".DS_Store"), "ignored");
    await journal.refresh();
    assert.equal(journal.list("member").length, limit);
    await assert.rejects(journal.mutate("member", "alice", { label: "alice" }), /50,000 active entries/);
    assert.equal(copy.count(), limit + 1);
    await journal.refresh();
    assert.deepEqual(journal.errors(), []);
  });
});
