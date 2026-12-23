import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ballot, createCopy, decision } from "./helpers/journal-copy.mjs";

const DAY = 864e5, ID = "4e8f2130-d8fc-47ae-838a-1e17db5987aa";
const TEAM = Object.freeze({ schema: 1, tieBreaker: "", decisionFormat: 2, decisionFormatBy: "alice", decisionFormatAt: "2026-10-01T00:00:00.000Z" });
const iso = time => new Date(time).toISOString();

function team(t) {
  const copy = createCopy(t, { options: { team: () => TEAM } }), { decisionState } = copy.source("orbit-core/collab/decisions-tally.js");
  return Object.assign(copy, {
    by: (login, ...change) => { copy.login = login; return copy.journal.mutate(...change); },
    stateOf: (id, voters, now) => decisionState(copy.journal.get("decision", id), voters.map(login => copy.journal.get("ballot", `${id}--${login}`)), { team: { decisionFormat: 2 }, now }),
  });
}

describe("a vote with a deadline", () => {
  it("is extended once, and a vote that was cast in time but arrives late voids none of the votes that came after it", async t => {
    const alice = team(t), now = alice.clock.now(), deadline = now - 5 * 60_000;
    const event = fields => ({ schema: 1, id: alice.newId(), actor: "alice", parents: [], ...fields });
    const send = item => alice.receive({ [alice.placeOf("events", item.id, item.at)]: `${JSON.stringify(item, null, 2)}\n` });
    send(event({ entity: "decision", entityId: ID, at: iso(now - 2 * DAY), patch: { owner: "alice", ...decision({ eligible: ["alice", "bob"], closesAt: iso(deadline) }) } }));
    const bob = alice.clone("bob"), mine = `${ID}--bob`, flags = () => Object.keys(bob.files()).filter(path => path.includes("/flags/")).length;
    send(event({ entity: "ballot", entityId: `${ID}--alice`, at: iso(deadline - 30_000), patch: { owner: "alice", ...ballot(ID) } }));

    await bob.journal.load();
    await bob.journal.mutate("ballot", mine, ballot(ID, { choices: ["b"] }));
    assert.equal(flags(), 1);
    await bob.journal.mutate("ballot", mine, ballot(ID, { choices: ["b"] }), { expectedHeads: bob.journal.get("ballot", mine).heads });
    assert.equal((await bob.journal.persistExtension(ID, { now: now + 3_600_000 })).extended, false);
    assert.equal(flags(), 1);

    await alice.pull(bob);
    const { extensions, deadline: extended, tally, result } = alice.stateOf(ID, ["alice", "bob"], now + 4 * DAY);
    assert.deepEqual([extensions, extended, tally.voters, tally.void.length, result.tied], [1, iso(deadline + 3 * DAY), 2, 0, ["a", "b"]]);
  });

  const others = async t => {
    const copy = team(t), closed = copy.clock.now() + 300_000;
    await copy.by("alice", "decision", ID, decision({ allowOther: true, closesAt: iso(copy.clock.now() + 60_000) }));
    const answer = (login, ...choice) => copy.by(login, "ballot", `${ID}--${login}`, ballot(ID, choice[0] === "other" ? { choices: ["other"], otherText: choice[1] } : { choices: choice }));
    return { ...copy, answer, state: () => copy.stateOf(ID, ["alice", "bob"], closed) };
  };

  it("is decided by Other answers that differ only in their spaces", async t => {
    const { answer, state } = await others(t);
    await answer("alice", "other", " Route   C ");
    await answer("bob", "other", "Route C");
    const { result, outcome, decidedBy, waiting } = state();
    assert.deepEqual([result.winner, result.otherText, result.other, outcome, decidedBy, waiting], ["other", "Route C", undefined, "other", "votes", ""]);
  });

  it("waits for its owner when the Other answers differ, and takes Other as the outcome the owner sets", async t => {
    const { answer, state, by } = await others(t);
    await answer("alice", "other", "Route C");
    await answer("bob", "other", "Route D");
    assert.deepEqual([state().result.other, state().waiting], [true, "owner"]);
    assert.equal((await by("alice", "decision", ID, { status: "closed", outcome: "other", rationale: "Pick C" })).values.outcome, "other");
  });

  it("waits for a tie-break between an option and an Other answer", async t => {
    const { answer, state } = await others(t);
    await answer("alice", "a");
    await answer("bob", "other", "Alternative");
    assert.deepEqual([state().result.tied, state().waiting], [["a", "other"], "tiebreak"]);
  });
});

describe("closing and reopening a review", () => {
  const review = (title, extra = {}) => decision({ title: `审阅：${title}`, options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }], eligible: ["bob"], priority: "none", permission: "team", editors: [], links: [], ...extra });
  const notYours = /edit only your own/i, open = { status: "open", outcome: "" }, approve = { status: "closed", outcome: "approve" };

  it("a reviewer closes a review they do not own and an editor opens it again, but neither may change anything else of it", async t => {
    const copy = team(t), { by, journal } = copy, now = () => journal.get("decision", ID);
    const newest = () => { const { values, history, heads } = now(); return [values.owner, values.status, values.outcome, history.find(event => event.id === heads[0]).actor]; };
    await by("alice", "decision", ID, review("Architecture Spec", { rationale: "审阅 [[Notes/Spec|Spec]]" }));
    await by("bob", "decision", ID, approve, { expectedHeads: now().heads });
    assert.deepEqual(newest(), ["alice", "closed", "approve", "bob"]);
    await by("carol", "decision", ID, open, { expectedHeads: now().heads });
    assert.deepEqual(newest(), ["alice", "open", "", "carol"]);
    await assert.rejects(by("carol", "decision", ID, approve), notYours, "who reviews nothing closes nothing");
    await by("bob", "decision", ID, { status: "closed", outcome: "revise" });
    assert.equal(now().values.outcome, "revise");
    for (const change of [{ status: "open", outcome: "approve" }, { status: "closed", outcome: "other" }, { ...open, rationale: "hijack" }, { eligible: ["bob", "carol"] }]) await assert.rejects(by("bob", "decision", ID, change), notYours, JSON.stringify(change));
    assert.deepEqual(Object.keys(copy.files()).filter(path => path.includes("/admin/")), []);
  });

  it("a review for its participants is opened again by an editor, one for its owner alone by a reviewer, and by nobody else", async t => {
    const { by, journal } = team(t), status = () => journal.get("decision", ID).values.status;
    await by("alice", "decision", ID, review("Restricted", { ...approve, permission: "participants", editors: ["dave"] }));
    await assert.rejects(by("eve", "decision", ID, open), notYours);
    await by("dave", "decision", ID, open);
    assert.equal(status(), "open");
    await by("alice", "decision", ID, { permission: "owner", ...approve });
    await assert.rejects(by("dave", "decision", ID, open), notYours);
    await by("bob", "decision", ID, { status: "open" });
    assert.equal(status(), "open");
  });

  it("a decision that is no review, or that allows Other, is closed by its owner alone", async t => {
    const { by, newId } = team(t), plain = newId(), withOther = newId();
    await by("alice", "decision", plain, decision({ title: "Pick Release Date", eligible: ["bob"], priority: "none", permission: "team", editors: [], links: [] }));
    await by("alice", "decision", withOther, review("With Other", { allowOther: true }));
    await assert.rejects(by("bob", "decision", plain, { status: "closed", outcome: "a" }), notYours);
    await assert.rejects(by("bob", "decision", withOther, approve), notYours);
  });

  it("whether a review could be opened again depends on what its events knew, not on the order they are read in", t => {
    const { source, newId } = team(t), { project } = source("orbit-core/collab/core-constants.js");
    const event = (actor, minute, parents, patch) => ({ schema: 1, id: newId(), entity: "decision", entityId: ID, actor, at: `2026-11-14T10:0${minute}:00.000Z`, parents: parents.map(parent => parent.id), patch });
    const asked = event("alice", 0, [], { owner: "alice", ...review("DAG Check") }), closed = event("bob", 1, [asked], approve), restricted = event("alice", 2, [asked], { permission: "owner" });
    const reopened = event("carol", 3, [closed], open), tooLate = event("carol", 4, [closed, restricted], open);
    const forward = project("decision", ID, [asked, closed, restricted, reopened]), backward = project("decision", ID, [reopened, restricted, closed, asked]);
    assert.deepEqual([forward.values.permission, forward.values.status], ["owner", "open"]);
    assert.deepEqual([backward.values, backward.heads], [forward.values, forward.heads]);
    for (const order of [[tooLate, closed, restricted, asked], [asked, restricted, closed, tooLate]]) assert.throws(() => project("decision", ID, order), /Only the owner may write decision history/);
  });
});
