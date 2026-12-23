import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";
import { ballot, decision, openStore, task } from "./helpers/journal-store.mjs";

const { source } = loader.createSandbox({});
const { decisionState, tallyDecision, heldBallotsOf } = source("orbit-core/collab/decisions-tally.js");
const { reviewState, HELD_VERDICT_TEXT } = source("orbit-core/collab/review-state.js");

const EVENTS = "Collaboration/log/events/";
const FLAGS = "Collaboration/log/flags/";
const NOW_MS = Date.UTC(2026, 11, 3);
const remark = taskId => ({ taskId, text: "I object", deleted: false, decisionId: "", parentId: "", documentId: "", anchor: null, resolved: false });

function sharedStore() {
  const store = openStore({ now: NOW_MS });
  const write = (event, text = `${JSON.stringify(event, null, 2)}\n`) => {
    const path = `${EVENTS}${event.at.slice(0, 7)}/${event.id}.json`;
    store.disk.outside.write(path, text);
    return path;
  };
  return Object.assign(store, {
    write,
    journal: (login, options = {}) => store.open({ actor: () => login, team: undefined, ...options }),
    firstOf: (entity, entityId) => Object.entries(store.files()).filter(([path]) => path.startsWith(EVENTS)).map(([, text]) => JSON.parse(text)).find(event => event.entity === entity && event.entityId === entityId),
    plant: (base, changes) => write({ ...base, id: store.newId(), parents: [base.id], ...changes }),
    event: (actor, entity, entityId, patch, parents = []) => ({ schema: 1, id: store.newId(), entity, entityId, actor, at: new Date(store.clock.now()).toISOString(), parents, patch }),
  });
}

const broken = (base, actor) => ({ actor, patch: { ...base.patch, futureField: true } });
const setAside = (journal, path) => journal.held().ignored.some(entry => entry.path === path && /in the name of someone/.test(entry.reason));

async function voted() {
  const store = sharedStore(), alice = await store.journal("alice"), decisionId = store.newId();
  await alice.mutate("decision", decisionId, decision({ quorum: 1 }));
  await alice.mutate("ballot", `${decisionId}--alice`, ballot(decisionId, "a"));
  const bob = await store.journal("bob");
  await bob.mutate("ballot", `${decisionId}--bob`, ballot(decisionId, "b"));
  await alice.refresh();
  return { store, alice, decisionId };
}

describe("held records: who may hold one, and what is decided over it", () => {
  it("a broken event in another member's name does not take their ballot out of the tally; it is set aside and listed", async () => {
    const { store, alice, decisionId } = await voted();
    const base = store.firstOf("ballot", decisionId + "--bob");
    const path = store.plant(base, broken(base, "mallory"));
    await alice.refresh();
    assert.ok(alice.get("ballot", decisionId + "--bob"), "bob's ballot stays");
    assert.equal(alice.heldRecord("ballot", decisionId + "--bob"), null);
    assert.ok(setAside(alice, path), JSON.stringify(alice.held()));
    assert.deepEqual(alice.held().records, []);
  });

  it("the same file in the voter's own name holds the ballot, and the decision is not decided over it", async () => {
    const { store, alice, decisionId } = await voted();
    const base = store.firstOf("ballot", decisionId + "--bob");
    store.plant(base, broken(base, "bob"));
    await alice.refresh();
    assert.ok(alice.heldRecord("ballot", decisionId + "--bob"));
    const record = alice.get("decision", decisionId), ballots = alice.list("ballot");
    const now = store.clock.now();
    const blind = tallyDecision(record, ballots, now);
    assert.equal(blind.result.winner, "a", "without the guard the remaining vote decides");
    const guarded = tallyDecision(record, ballots, now, { held: heldBallotsOf(alice.held(), decisionId) });
    assert.equal(guarded.held, 1);
    assert.equal(guarded.quorumMet, false);
    assert.equal(guarded.result.winner, undefined);
    assert.equal(guarded.result.tied, undefined);
    assert.equal(guarded.result.incomplete, true);
  });

  it("a broken edit of a comment in another member's name leaves the comment in its thread", async () => {
    const store = sharedStore(), alice = await store.journal("alice");
    const taskId = store.newId(), commentId = store.newId();
    await alice.mutate("task", taskId, task());
    const bob = await store.journal("bob");
    await bob.mutate("comment", commentId, remark(taskId));
    await alice.refresh();
    const base = store.firstOf("comment", commentId);
    store.plant(base, broken(base, "mallory"));
    await alice.refresh();
    assert.equal(alice.get("comment", commentId)?.values?.text, "I object");
    store.plant(base, broken(base, "bob"));
    await alice.refresh();
    assert.ok(alice.heldRecord("comment", commentId), "the author's own unreadable edit holds it");
  });

  it("a team task can still be held by a broken event of any member, since every member may change it (the journal cannot prove who wrote an event)", async () => {
    const store = sharedStore(), alice = await store.journal("alice"), taskId = store.newId();
    await alice.mutate("task", taskId, task());
    const base = store.firstOf("task", taskId);
    store.plant(base, broken(base, "mallory"));
    await alice.refresh();
    assert.ok(alice.heldRecord("task", taskId));
  });

  it("a file without a key is listed, leaves the record writable in its older state, and once repaired joins by the normal rules", async () => {
    const store = sharedStore(), alice = await store.journal("alice"), taskId = store.newId();
    await alice.mutate("task", taskId, task({ title: "Before" }));
    const base = store.firstOf("task", taskId);
    const repaired = { ...base, id: store.newId(), parents: [base.id], patch: { title: "Repaired" } };
    const path = store.write(repaired, "{ not json");
    await alice.refresh();
    const held = alice.held();
    assert.ok(held.files.some(entry => entry.path === path && entry.key === ""), JSON.stringify(held.files));
    assert.equal(alice.get("task", taskId).values.title, "Before");
    await alice.mutate("task", taskId, { status: "in-progress" });
    store.write(repaired);
    await alice.refresh();
    const record = alice.get("task", taskId);
    assert.equal(record.values.status, "in-progress");
    assert.ok(record.values.title === "Repaired" || Object.keys(record.conflicts || {}).length > 0, JSON.stringify(record.values));
    assert.equal(alice.held().files.length, 0);
  });
});

describe("held records are decided from the same load", () => {
  async function ownedByBob() {
    const store = sharedStore(), alice = await store.journal("alice");
    const [taskId, ownTask, decisionId, commentId] = Array.from({ length: 4 }, store.newId), reactionId = commentId + "--bob";
    await alice.mutate("task", taskId, task());
    const bob = await store.journal("bob");
    await bob.mutate("task", ownTask, task({ title: "Bob's own", permission: "owner" }));
    await bob.mutate("decision", decisionId, decision({ permission: "owner" }));
    await bob.mutate("comment", commentId, remark(taskId));
    await bob.mutate("reaction", reactionId, { commentId, value: "like" }, { expectedHeads: [] });
    const victims = [["task", ownTask], ["decision", decisionId], ["comment", commentId], ["reaction", reactionId]];
    const forge = () => victims.map(([kind, id]) => { const base = store.firstOf(kind, id); return store.plant(base, broken(base, "mallory")); });
    return { store, victims, forge };
  }

  it("a fresh journal over a store that already holds forged files keeps bob's owned task, decision, comment and reaction", async () => {
    const { store, victims, forge } = await ownedByBob();
    const forged = forge(), fresh = await store.journal("carol");
    for (const [kind, id] of victims) {
      assert.ok(fresh.get(kind, id), kind + " is listed");
      assert.equal(fresh.heldRecord(kind, id), null, kind + " is not held");
    }
    for (const path of forged) assert.ok(setAside(fresh, path), path);
    assert.deepEqual(fresh.held().records, []);
  });

  it("a warm journal and a fresh journal over the same files report the same held state", async () => {
    const { store, victims, forge } = await ownedByBob();
    const warm = await store.journal("alice");
    forge();
    const [own] = victims, base = store.firstOf(...own);
    store.plant(base, broken(base, "bob"));
    await warm.refresh();
    const fresh = await store.journal("carol");
    assert.deepEqual(fresh.held(), warm.held());
    assert.ok(fresh.heldRecord(own[0], own[1]), "the owner's own unreadable change holds the task on both");
  });

  it("a failing creation that is the only trace of its record holds that new record as needing a newer build; a lone failing change holds nothing", async () => {
    const store = sharedStore(), alice = await store.journal("alice"), ghost = store.newId(), stray = store.newId();
    const creation = store.write(store.event("alice", "task", ghost, { ...task(), owner: "alice", futureField: true }));
    const change = store.write(store.event("alice", "task", stray, { title: "x", futureField: true }, [store.newId()]));
    await alice.refresh();
    assert.deepEqual(alice.held().files.map(entry => entry.path).sort(), [creation, change].sort());
    assert.equal(alice.heldRecord("task", ghost)?.hold, "newer");
    assert.equal(alice.heldRecord("task", stray), null);
  });
});

describe("a vote this build cannot read", () => {
  async function timedVote() {
    const store = sharedStore(), id = store.newId(), end = NOW_MS + 60_000;
    const [alice, bob, carol] = await Promise.all(["alice", "bob", "carol"].map(login => store.journal(login, { team: () => ({ decisionFormat: 2 }) })));
    const cast = (journal, actor, choice) => journal.mutate("ballot", `${id}--${actor}`, ballot(id, choice));
    const hold = () => {
      const base = store.firstOf("ballot", id + "--bob");
      return store.plant(base, broken(base, "bob"));
    };
    await alice.mutate("decision", id, decision({ closesAt: new Date(end).toISOString() }));
    return { store, alice, bob, carol, id, end, cast, hold, at: ms => store.clock.setWallClock(ms) };
  }

  it("a held ballot cannot start an extension: the deadline stays as it is on screen, and a late vote records none", async () => {
    const { store, alice, bob, id, end, cast, hold, at } = await timedVote();
    await cast(bob, "bob", "a");
    hold();
    at(end + 180_000);
    await alice.refresh();
    const seen = decisionState(alice.get("decision", id), alice.decisionBallots(id), { team: { decisionFormat: 2 }, now: store.clock.now(), heldBallots: key => heldBallotsOf(alice.held(), key) });
    assert.deepEqual([seen.extensions, seen.deadline], [0, new Date(end).toISOString()]);
    await assert.rejects(cast(alice, "alice", "b"), /cannot be read/);
    assert.deepEqual(Object.keys(store.files()).filter(path => path.startsWith(FLAGS)), []);
  });

  it("a held ballot keeps a step that people used, but never opens the next one", async () => {
    const { alice, bob, id, end, cast, hold, at } = await timedVote();
    at(end + 180_000);
    await cast(bob, "bob", "a");
    hold();
    await cast(alice, "alice", "b");
    await alice.mutate("ballot", id + "--alice", { choices: [], withdrawn: true });
    const extension = alice.get("decision", id).extension;
    assert.equal(extension.extensions, 1);
    at(Date.parse(extension.deadline) + 180_000);
    await assert.rejects(cast(alice, "alice", "a"), /cannot be read/);
    assert.equal(alice.get("decision", id).extension.flag, extension.flag);
  });

  it("a held ballot prevents breaking an apparent tie and hides a saved tie-break until the ballot is readable", async () => {
    const { store, alice, bob, carol, id, end, cast, hold, at } = await timedVote();
    await cast(alice, "alice", "a");
    await cast(carol, "carol", "b");
    at(end + 180_000);
    await alice.tiebreak(id, "b");
    assert.equal(alice.get("decision", id).tiebreak.choice, "b");
    at(end - 1000);
    await cast(bob, "bob", "a");
    const path = hold();
    at(end + 240_000);
    await alice.refresh();
    assert.ok(!alice.get("decision", id).tiebreak);
    await assert.rejects(alice.tiebreak(id, "a"), /cannot be read/);
    store.disk.outside.remove(path);
    await alice.refresh();
    assert.ok(!alice.get("decision", id).tiebreak, "the full result was not tied");
  });

  it("a first vote written by a newer build makes the decision incomplete on this build, and complete once the build knows the field; a lone vote in a name that is not in its key holds nothing", async () => {
    const store = sharedStore(), alice = await store.journal("alice"), decisionId = store.newId(), now = store.clock.now();
    await alice.mutate("decision", decisionId, decision({ quorum: 1 }));
    await alice.mutate("ballot", decisionId + "--alice", ballot(decisionId, "a"));
    const known = { ...ballot(decisionId, "b"), owner: "bob" };
    const vote = store.event("bob", "ballot", decisionId + "--bob", { ...known, futureField: true });
    store.write(vote);
    const forged = store.write({ ...vote, id: store.newId(), entityId: decisionId + "--carol", actor: "mallory" });
    await alice.refresh();
    assert.ok(alice.heldRecord("ballot", decisionId + "--bob"), "the newer build's first vote holds its ballot");
    assert.equal(alice.heldRecord("ballot", decisionId + "--carol"), null);
    assert.ok(alice.held().ignored.some(entry => entry.path === forged), "a vote in a name not in its key is set aside");
    assert.equal(heldBallotsOf(alice.held(), decisionId), 1);
    const before = tallyDecision(alice.get("decision", decisionId), alice.list("ballot"), now, { held: heldBallotsOf(alice.held(), decisionId) });
    assert.equal(before.result.incomplete, true);
    assert.equal(before.result.winner, undefined);
    store.write({ ...vote, patch: known });
    await alice.refresh();
    assert.equal(heldBallotsOf(alice.held(), decisionId), 0, JSON.stringify(alice.held().records));
    const after = tallyDecision(alice.get("decision", decisionId), alice.list("ballot"), now, { held: heldBallotsOf(alice.held(), decisionId) });
    assert.equal(after.result.incomplete, undefined);
    assert.equal(after.voters, 2);
  });
});

describe("a review verdict this build cannot read", () => {
  async function round() {
    const store = sharedStore(), alice = await store.journal("alice"), decisionId = store.newId();
    await alice.mutate("decision", decisionId, decision({ title: "审阅：说明页", options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }], eligible: ["bob"], quorum: 1 }));
    const frontmatter = { Author: ["alice"], Owner: "alice", Reviewer: ["bob"] };
    const verdict = store.event("bob", "ballot", decisionId + "--bob", { ...ballot(decisionId, "revise"), owner: "bob", futureField: true });
    const stateOf = () => reviewState(frontmatter, { decision: alice.get("decision", decisionId), ballots: alice.list("ballot").filter(ballot => ballot.values.decisionId === decisionId), held: heldBallotsOf(alice.held(), decisionId) });
    return { store, alice, verdict, stateOf };
  }

  it("a reviewer's verdict written by a newer build leaves the round incomplete and waiting here, and complete once the field is known", async () => {
    const { store, alice, verdict, stateOf } = await round();
    store.write(verdict);
    await alice.refresh();
    const waiting = stateOf();
    assert.equal(waiting.incomplete, true);
    assert.equal(waiting.state, "pending", "not approved, not changes requested");
    assert.ok(HELD_VERDICT_TEXT.includes("cannot be read"));
    store.write({ ...verdict, patch: { ...verdict.patch, futureField: undefined } });
    await alice.refresh();
    const known = stateOf();
    assert.equal(known.incomplete, undefined);
    assert.equal(known.state, "changes-requested");
  });

  it("a verdict in a foreign name changes nothing", async () => {
    const { store, alice, verdict, stateOf } = await round();
    const before = stateOf(), forged = store.write({ ...verdict, actor: "mallory" });
    await alice.refresh();
    assert.ok(alice.held().ignored.some(entry => entry.path === forged));
    assert.deepEqual(stateOf(), before);
  });
});
