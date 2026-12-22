import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const layout = require("../collab/store-layout.js");
const { Journal } = require("../collab/journal.js");
const { newId } = require("../runtime/ids.js");
const { tallyDecision, heldBallotsOf } = require("../collab/decisions-tally.js");
const { reviewState, HELD_VERDICT_TEXT } = require("../collab/review-state.js");

const ROOT = "Collaboration";
const EVENTS = ROOT + "/log/events";
const FLAGS = ROOT + "/log/flags";
const PACKS = ROOT + "/log/packs/events";
const SETTLED_AT_MS = Date.UTC(2026, 10, 20);

function memoryVault(initial = {}) {
  layout.setStoreRoot(ROOT);
  layout.setLayout(2);
  const files = new Map(), stats = new Map(), folders = new Set();
  let tick = 1000;
  const put = (file, text) => { files.set(file, text); stats.set(file, { size: Buffer.byteLength(text, "utf8"), mtime: ++tick }); };
  for (const [file, text] of Object.entries(initial)) put(file, text);
  const present = (target) => files.has(target) || folders.has(target) || [...files.keys()].some((key) => key.startsWith(target + "/"));
  const childrenOf = (folder) => {
    const prefix = folder + "/", out = [], below = new Set();
    for (const key of files.keys()) {
      if (!key.startsWith(prefix)) continue;
      const rest = key.slice(prefix.length);
      if (rest.includes("/")) below.add(prefix + rest.split("/")[0]); else out.push(key);
    }
    for (const dir of folders) if (dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) below.add(dir);
    return { files: out, folders: [...below] };
  };
  const adapter = {
    exists: async (target) => present(target),
    stat: async (target) => stats.get(target) || null,
    read: async (target) => { if (!files.has(target)) throw Object.assign(new Error("ENOENT " + target), { code: "ENOENT" }); return files.get(target); },
    write: async (target, text) => put(target, text),
    mkdir: async (target) => { folders.add(target); },
    remove: async (target) => { files.delete(target); stats.delete(target); },
    rename: async (from, to) => { const text = files.get(from); files.delete(from); stats.delete(from); put(to, text); },
    list: async (target) => childrenOf(target),
  };
  return { files, stats, folders, adapter, put };
}

const warnings = [];
const journalOn = (vault, actor = "alice") => new Journal({ adapter: vault.adapter, actor: () => actor, checkIgnore: async () => false, logger: { warn: (event, data) => warnings.push({ event, data }), span: () => ({ end() {} }) } });
const task = (extra = {}) => ({ title: "Review", description: "", status: "todo", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: false, ...extra });
const decision = (extra = {}) => ({ title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "", ...extra });
const eventText = (event) => JSON.stringify(event, null, 2) + "\n";
const eventFile = (event) => EVENTS + "/" + event.at.slice(0, 7) + "/" + event.id + ".json";
const firstEvent = (vault, predicate) => [...vault.files].filter(([path]) => path.startsWith(EVENTS + "/")).map(([path, text]) => [path, JSON.parse(text)]).find(([, event]) => predicate(event));


const eventsOf = (vault, entity, entityId) => [...vault.files].filter(([path]) => path.startsWith(EVENTS + "/")).map(([path, text]) => [path, JSON.parse(text)]).filter(([, event]) => event.entity === entity && event.entityId === entityId).map(([, event]) => event);
const plant = (vault, base, changes) => { const event = { ...base, id: newId(), parents: [base.id], ...changes }; const path = eventFile(event); vault.put(path, eventText(event)); return path; };
const broken = (base, actor) => ({ actor, patch: { ...base.patch, futureField: true } });

async function voted() {
  const vault = memoryVault(), alice = journalOn(vault, "alice"), bob = journalOn(vault, "bob");
  await alice.refresh();
  const decisionId = newId();
  await alice.mutate("decision", decisionId, decision({ quorum: 1 }));
  await alice.mutate("ballot", decisionId + "--alice", { decisionId, choices: ["a"], otherText: "", withdrawn: false });
  await bob.refresh();
  await bob.mutate("ballot", decisionId + "--bob", { decisionId, choices: ["b"], otherText: "", withdrawn: false });
  await alice.refresh();
  return { vault, alice, decisionId };
}

describe("held records: who may hold one, and what is decided over it", () => {
  it("a broken event in another member's name does not take their ballot out of the tally; it is set aside and listed", async () => {
    const { vault, alice, decisionId } = await voted();
    const [base] = eventsOf(vault, "ballot", decisionId + "--bob");
    const path = plant(vault, base, broken(base, "mallory"));
    await alice.refresh();
    assert.ok(alice.get("ballot", decisionId + "--bob"), "bob's ballot stays");
    assert.equal(alice.heldRecord("ballot", decisionId + "--bob"), null);
    const held = alice.held();
    assert.ok(held.ignored.some(entry => entry.path === path && /in the name of someone/.test(entry.reason)), JSON.stringify(held));
    assert.deepEqual(held.records, []);
  });

  it("the same file in the voter's own name holds the ballot, and the decision is not decided over it", async () => {
    const { vault, alice, decisionId } = await voted();
    const [base] = eventsOf(vault, "ballot", decisionId + "--bob");
    plant(vault, base, broken(base, "bob"));
    await alice.refresh();
    assert.ok(alice.heldRecord("ballot", decisionId + "--bob"));
    const record = alice.get("decision", decisionId), ballots = alice.list("ballot");
    const now = Date.UTC(2026, 11, 3);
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
    const vault = memoryVault(), alice = journalOn(vault, "alice"), bob = journalOn(vault, "bob");
    await alice.refresh();
    const taskId = newId(), commentId = newId();
    await alice.mutate("task", taskId, task());
    await bob.refresh();
    await bob.mutate("comment", commentId, { taskId, text: "I object", deleted: false, decisionId: "", parentId: "", documentId: "", anchor: null, resolved: false });
    await alice.refresh();
    const [base] = eventsOf(vault, "comment", commentId);
    plant(vault, base, broken(base, "mallory"));
    await alice.refresh();
    assert.equal(alice.get("comment", commentId)?.values?.text, "I object");
    plant(vault, base, broken(base, "bob"));
    await alice.refresh();
    assert.ok(alice.heldRecord("comment", commentId), "the author's own unreadable edit holds it");
  });

  it("a team task can still be held by a broken event of any member, since every member may change it (the journal cannot prove who wrote an event)", async () => {
    const vault = memoryVault(), alice = journalOn(vault, "alice");
    await alice.refresh();
    const taskId = newId();
    await alice.mutate("task", taskId, task());
    const [base] = eventsOf(vault, "task", taskId);
    plant(vault, base, broken(base, "mallory"));
    await alice.refresh();
    assert.ok(alice.heldRecord("task", taskId));
  });

  it("a file without a key is listed, leaves the record writable in its older state, and once repaired joins by the normal rules", async () => {
    const vault = memoryVault(), alice = journalOn(vault, "alice");
    await alice.refresh();
    const taskId = newId();
    await alice.mutate("task", taskId, task({ title: "Before" }));
    const [base] = eventsOf(vault, "task", taskId);
    const repaired = { ...base, id: newId(), parents: [base.id], patch: { title: "Repaired" } };
    const path = eventFile(repaired);
    vault.put(path, "{ not json");
    await alice.refresh();
    const held = alice.held();
    assert.ok(held.files.some(entry => entry.path === path && entry.key === ""), JSON.stringify(held.files));
    assert.equal(alice.get("task", taskId).values.title, "Before");
    await alice.mutate("task", taskId, { status: "in-progress" });
    vault.put(path, eventText(repaired));
    await alice.refresh();
    const record = alice.get("task", taskId);
    assert.equal(record.values.status, "in-progress");
    assert.ok(record.values.title === "Repaired" || Object.keys(record.conflicts || {}).length > 0, JSON.stringify(record.values));
    assert.equal(alice.held().files.length, 0);
  });
});

describe("held records are decided from the same load", () => {
  async function store() {
    const vault = memoryVault(), alice = journalOn(vault, "alice"), bob = journalOn(vault, "bob");
    await alice.refresh();
    const taskId = newId(), ownTask = newId(), decisionId = newId(), commentId = newId(), reactionId = commentId + "--bob";
    await alice.mutate("task", taskId, task());
    await bob.refresh();
    await bob.mutate("task", ownTask, task({ title: "Bob's own", permission: "owner" }));
    await bob.mutate("decision", decisionId, decision({ permission: "owner" }));
    await bob.mutate("comment", commentId, { taskId, text: "I object", deleted: false, decisionId: "", parentId: "", documentId: "", anchor: null, resolved: false });
    await bob.mutate("reaction", reactionId, { commentId, value: "like" }, { expectedHeads: [] });
    const victims = [["task", ownTask], ["decision", decisionId], ["comment", commentId], ["reaction", reactionId]];
    const forge = () => victims.map(([kind, id]) => { const [base] = eventsOf(vault, kind, id); return plant(vault, base, broken(base, "mallory")); });
    return { vault, victims, forge };
  }

  it("a fresh journal over a store that already holds forged files keeps bob's owned task, decision, comment and reaction", async () => {
    const { vault, victims, forge } = await store();
    const forged = forge();
    const fresh = journalOn(vault, "carol");
    await fresh.refresh();
    for (const [kind, id] of victims) {
      assert.ok(fresh.get(kind, id), kind + " is listed");
      assert.equal(fresh.heldRecord(kind, id), null, kind + " is not held");
    }
    const held = fresh.held();
    for (const path of forged) assert.ok(held.ignored.some(entry => entry.path === path && /in the name of someone/.test(entry.reason)), path);
    assert.deepEqual(held.records, []);
  });

  it("a warm journal and a fresh journal over the same files report the same held state", async () => {
    const { vault, victims, forge } = await store();
    const warm = journalOn(vault, "alice");
    await warm.refresh();
    forge();
    const [own] = victims;
    const [base] = eventsOf(vault, own[0], own[1]);
    plant(vault, base, broken(base, "bob"));
    await warm.refresh();
    const fresh = journalOn(vault, "carol");
    await fresh.refresh();
    assert.deepEqual(fresh.held(), warm.held());
    assert.ok(fresh.heldRecord(own[0], own[1]), "the owner's own unreadable change holds the task on both");
  });

  it("a failing creation that is the only trace of its record holds that new record as needing a newer build; a lone failing change holds nothing", async () => {
    const vault = memoryVault(), alice = journalOn(vault, "alice");
    await alice.refresh();
    const ghost = newId(), stray = newId();
    const event = { schema: 1, id: newId(), entity: "task", entityId: ghost, actor: "alice", at: new Date().toISOString(), parents: [], patch: { ...task(), owner: "alice", futureField: true } };
    const change = { schema: 1, id: newId(), entity: "task", entityId: stray, actor: "alice", at: new Date().toISOString(), parents: [newId()], patch: { title: "x", futureField: true } };
    vault.put(eventFile(event), eventText(event));
    vault.put(eventFile(change), eventText(change));
    await alice.refresh();
    assert.ok(alice.held().files.some(entry => entry.path === eventFile(event)));
    assert.equal(alice.heldRecord("task", ghost)?.hold, "newer");
    assert.ok(alice.held().files.some(entry => entry.path === eventFile(change)));
    assert.equal(alice.heldRecord("task", stray), null);
  });
});

describe("a vote this build cannot read", () => {
  async function timedVote(t) {
    const vault = memoryVault(), team = () => ({ decisionFormat: 2 }), id = newId();
    const device = actor => new Journal({ adapter: vault.adapter, actor: () => actor, team });
    const alice = device("alice"), bob = device("bob"), carol = device("carol");
    const cast = (journal, actor, choice) => journal.mutate("ballot", id + "--" + actor, { decisionId: id, choices: [choice], otherText: "", withdrawn: false });
    const hold = () => {
      const [base] = eventsOf(vault, "ballot", id + "--bob");
      return plant(vault, base, broken(base, "bob"));
    };
    t.mock.timers.enable({ apis: ["Date"], now: SETTLED_AT_MS });
    const end = SETTLED_AT_MS + 60000;
    await alice.mutate("decision", id, decision({ closesAt: new Date(end).toISOString() }));
    return { vault, alice, bob, carol, id, end, cast, hold };
  }

  it("a held ballot cannot start an extension, even through a late vote or an explicit save of the deadline", async t => {
    const { vault, alice, bob, id, end, cast, hold } = await timedVote(t);
    await cast(bob, "bob", "a");
    hold();
    t.mock.timers.setTime(end + 180000);
    const saved = await alice.persistExtension(id);
    assert.deepEqual([saved.extended, saved.extensions, saved.deadline], [false, 0, new Date(end).toISOString()]);
    await assert.rejects(cast(alice, "alice", "b"), /cannot be read/);
    assert.equal([...vault.files.keys()].filter(file => file.startsWith(FLAGS + "/")).length, 0);
  });

  it("a held ballot keeps a step that people used, but never opens the next one", async t => {
    const { alice, bob, id, end, cast, hold } = await timedVote(t);
    t.mock.timers.setTime(end + 180000);
    await cast(bob, "bob", "a");
    hold();
    await cast(alice, "alice", "b");
    await alice.mutate("ballot", id + "--alice", { choices: [], withdrawn: true });
    const extension = alice.get("decision", id).extension;
    assert.equal(extension.extensions, 1);
    t.mock.timers.setTime(Date.parse(extension.deadline) + 180000);
    await assert.rejects(cast(alice, "alice", "a"), /cannot be read/);
    assert.equal(alice.get("decision", id).extension.flag, extension.flag);
  });

  it("a held ballot prevents breaking an apparent tie and hides a saved tie-break until the ballot is readable", async t => {
    const { vault, alice, bob, carol, id, end, cast, hold } = await timedVote(t);
    await cast(alice, "alice", "a");
    await cast(carol, "carol", "b");
    t.mock.timers.setTime(end + 180000);
    await alice.tiebreak(id, "b");
    assert.equal(alice.get("decision", id).tiebreak.choice, "b");
    t.mock.timers.setTime(end - 1000);
    await cast(bob, "bob", "a");
    const path = hold();
    t.mock.timers.setTime(end + 240000);
    await alice.refresh();
    assert.ok(!alice.get("decision", id).tiebreak);
    await assert.rejects(alice.tiebreak(id, "a"), /cannot be read/);
    await vault.adapter.remove(path);
    await alice.refresh();
    assert.ok(!alice.get("decision", id).tiebreak, "the full result was not tied");
  });

  it("a first vote written by a newer build makes the decision incomplete on this build, and complete once the build knows the field; a lone vote in a name that is not in its key holds nothing", async () => {
    const vault = memoryVault(), alice = journalOn(vault, "alice");
    await alice.refresh();
    const decisionId = newId(), now = Date.UTC(2026, 11, 3);
    await alice.mutate("decision", decisionId, decision({ quorum: 1 }));
    await alice.mutate("ballot", decisionId + "--alice", { decisionId, choices: ["a"], otherText: "", withdrawn: false });
    const vote = { schema: 1, id: newId(), entity: "ballot", entityId: decisionId + "--bob", actor: "bob", at: new Date(now).toISOString(), parents: [], patch: { decisionId, choices: ["b"], otherText: "", withdrawn: false, owner: "bob", futureField: true } };
    const forged = { ...vote, id: newId(), entityId: decisionId + "--carol", actor: "mallory" };
    vault.put(eventFile(vote), eventText(vote));
    vault.put(eventFile(forged), eventText(forged));
    await alice.refresh();
    assert.ok(alice.heldRecord("ballot", decisionId + "--bob"), "the newer build's first vote holds its ballot");
    assert.equal(alice.heldRecord("ballot", decisionId + "--carol"), null);
    assert.ok(alice.held().ignored.some(entry => entry.path === eventFile(forged)), "a vote in a name not in its key is set aside");
    assert.equal(heldBallotsOf(alice.held(), decisionId), 1);
    const before = tallyDecision(alice.get("decision", decisionId), alice.list("ballot"), now, { held: heldBallotsOf(alice.held(), decisionId) });
    assert.equal(before.result.incomplete, true);
    assert.equal(before.result.winner, undefined);
    const known = { ...vote, patch: { decisionId, choices: ["b"], otherText: "", withdrawn: false, owner: "bob" } };
    vault.put(eventFile(vote), eventText(known));
    await alice.refresh();
    assert.equal(heldBallotsOf(alice.held(), decisionId), 0, JSON.stringify(alice.held().records));
    const after = tallyDecision(alice.get("decision", decisionId), alice.list("ballot"), now, { held: heldBallotsOf(alice.held(), decisionId) });
    assert.equal(after.result.incomplete, undefined);
    assert.equal(after.voters, 2);
  });
});

describe("a review verdict this build cannot read", () => {
  async function round() {
    const vault = memoryVault(), alice = journalOn(vault, "alice");
    await alice.refresh();
    const decisionId = newId();
    await alice.mutate("decision", decisionId, decision({ title: "审阅：说明页", options: [{ id: "approve", label: "通过" }, { id: "revise", label: "需修改" }], eligible: ["bob"], quorum: 1 }));
    const frontmatter = { Author: ["alice"], Owner: "alice", Reviewer: ["bob"] };
    const verdict = { schema: 1, id: newId(), entity: "ballot", entityId: decisionId + "--bob", actor: "bob", at: new Date(Date.UTC(2026, 11, 3)).toISOString(), parents: [], patch: { decisionId, choices: ["revise"], otherText: "", withdrawn: false, owner: "bob", futureField: true } };
    const stateOf = () => reviewState(frontmatter, { decision: alice.get("decision", decisionId), ballots: alice.list("ballot").filter(ballot => ballot.values.decisionId === decisionId), held: heldBallotsOf(alice.held(), decisionId) });
    return { vault, alice, verdict, stateOf };
  }

  it("a reviewer's verdict written by a newer build leaves the round incomplete and waiting here, and complete once the field is known", async () => {
    const { vault, alice, verdict, stateOf } = await round();
    vault.put(eventFile(verdict), eventText(verdict));
    await alice.refresh();
    const waiting = stateOf();
    assert.equal(waiting.incomplete, true);
    assert.equal(waiting.state, "pending", "not approved, not changes requested");
    assert.ok(HELD_VERDICT_TEXT.includes("cannot be read"));
    vault.put(eventFile(verdict), eventText({ ...verdict, patch: { ...verdict.patch, futureField: undefined } }));
    await alice.refresh();
    const known = stateOf();
    assert.equal(known.incomplete, undefined);
    assert.equal(known.state, "changes-requested");
  });

  it("a verdict in a foreign name changes nothing", async () => {
    const { vault, alice, verdict, stateOf } = await round();
    const before = stateOf();
    const forged = { ...verdict, actor: "mallory" };
    vault.put(eventFile(forged), eventText(forged));
    await alice.refresh();
    assert.ok(alice.held().ignored.some(entry => entry.path === eventFile(forged)));
    assert.deepEqual(stateOf(), before);
  });
});
