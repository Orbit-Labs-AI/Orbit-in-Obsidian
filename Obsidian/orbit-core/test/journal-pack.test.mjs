import { describe, it } from "node:test";
import assert from "node:assert/strict";

import loader from "../../orbit-testkit/loader.cjs";

const sandbox = loader.createSandbox({});
const { JournalPack } = sandbox.source("orbit-core/collab/journal-pack.js");
const { project, keyOf, splitKey, eventPath, PACKS_OF, MAX_PACK_EVENTS, MAX_PACK_BYTES, MAX_INDEX_BYTES } = sandbox.source("orbit-core/collab/core-constants.js");
const { tiebreakOf } = sandbox.source("orbit-core/collab/decisions-tally.js");
const { captureAnchor } = sandbox.source("orbit-core/collab/comment-anchor.js");

const DAY = 86_400_000, START = Date.UTC(2026, 11, 1, 8), TEAM = { tieBreaker: "", decisionFormat: 2 };
const timeOf = day => START + Math.round(day * DAY);
const at = day => new Date(timeOf(day)).toISOString();
const DECISION = { title: "Which?", options: [{ id: "a", label: "A" }, { id: "b", label: "B" }], mode: "single", allowOther: false, eligible: [], quorum: 1, closesAt: "", status: "open", outcome: "", rationale: "", taskId: "" };
const COMMENT = { taskId: "", text: "A thought", deleted: false };
const TASK = { title: "Review", description: "", status: "done", assignee: "", priority: "none", labels: [], project: "", cycle: "", due: "", note: "", decisionId: "", blockedBy: [], rank: 1, archived: true };

function log() {
  let serial = 0;
  const events = [], receipts = [], flags = [];
  const newId = () => `${String(++serial).padStart(8, "0")}-0000-4000-8000-000000000000`;
  const write = (entity, entityId, day, patch, { by = "alice", after = null } = {}) => {
    const event = { schema: 1, id: newId(), entity, entityId, actor: by, at: at(day), parents: after ? [after.id] : [], patch: after ? patch : { owner: by, ...patch } };
    events.push(event);
    return event;
  };
  const change = (event, day, patch) => write(event.entity, event.entityId, day, patch, { by: event.actor, after: event });
  return {
    events, receipts, flags, newId, write, change,
    decision: (day, values = {}) => write("decision", newId(), day, { ...DECISION, ...values }),
    close: (decision, day, outcome = "a") => change(decision, day, { status: "closed", outcome }),
    vote: (decision, by, day, choice) => write("ballot", `${decision.entityId}--${by}`, day, { decisionId: decision.entityId, choices: [choice], otherText: "", withdrawn: false }, { by }),
    comment: (day, values) => write("comment", newId(), day, { ...COMMENT, ...values }),
    react: (comment, by, day) => write("reaction", `${comment.entityId}--${by}`, day, { commentId: comment.entityId, value: "like" }, { by }),
    thread(day, path = "Notes/plan.md") {
      const documentId = newId();
      return write("comment", documentId, day, { ...COMMENT, documentId, anchor: captureAnchor(path, "First line\nSecond line", { from: 0, to: 5 }) });
    },
    breakTie: (decision, day, choice) => flags.push({ schema: 1, id: newId(), actor: "alice", at: at(day), flag: "tiebreak", entities: [["decision", decision.entityId]], choice }),
    remove: (day, ...gone) => receipts.push({ schema: 1, id: newId(), actor: "alice", at: at(day), entities: [...new Set(gone.map(keyOf))].map(splitKey) }),
  };
}

function shown({ events, receipts, flags }, { held = [], firstBuilds = [], packed = [], active = events.length } = {}) {
  const hiddenBy = new Map(receipts.flatMap(receipt => receipt.entities.map(pair => [pair.join("/"), receipt.id])));
  const records = new Map(), hidden = new Map(), legacy = new Set(firstBuilds.map(event => event.id));
  for (const [key, group] of Map.groupBy(events, keyOf)) (hiddenBy.has(key) ? hidden : records).set(key, project(...splitKey(key), group));
  for (const flag of flags) {
    const key = flag.entities[0].join("/"), record = records.get(key);
    records.set(key, { ...record, tiebreak: tiebreakOf(record, flags, TEAM, [], [...records.values()].filter(({ kind }) => kind === "ballot")) });
  }
  return {
    records, hidden, hiddenBy, receipts: new Map(receipts.map(receipt => [receipt.id, receipt])), purged: new Set(hiddenBy.keys()), heldRefs: new Set(held.map(keyOf)), heldFiles: [],
    loose: new Map(events.map(event => [event.id, event])), legacy, roots: new Map(events.filter(event => !legacy.has(event.id)).map(event => [event.id, eventPath(event)])),
    packedEvents: new Map(packed.map(([event]) => [event.id, event])), packedTopics: new Map(packed.map(([event, topic]) => [event.id, topic])),
    packs: new Map(), coldTopicInfo: new Map(), recordTopics: new Map(), warm: new Set(), stats: { active }, team: TEAM, incomplete: false,
  };
}

const packing = (state, given = {}) => new JournalPack({ state: () => state, limits: { activeEvents: 50_000 }, ...given });
const planned = (story, day, { force = true, ...options } = {}) => {
  const written = log(), extra = story(written) ?? {};
  return packing(shown(written, { ...extra, ...options })).plan(timeOf(day), { force });
};

function pass(written, { read = value => value } = {}) {
  const state = shown(written), files = new Map(written.events.map(event => [eventPath(event), JSON.stringify(event)])), removed = [];
  const packer = packing(state, {
    adapter: { exists: async path => files.has(path), read: async path => read(files.get(path), path), remove() {} },
    checkIgnore: async () => false, inTurn: work => work(), load: async () => {}, actor: () => "alice", assertActor() {},
    publish: async ({ files: added }) => added.map(({ path, text }) => { files.set(path, text); return path; }),
    remove: async path => { files.delete(path); removed.push(path); },
  });
  const packs = suffix => [...files].filter(([path]) => path.startsWith(`${PACKS_OF()}/`) && path.endsWith(".index.json") === (suffix === "index")).map(([, value]) => value);
  return { files, removed, bodies: () => packs("body"), indexes: () => packs("index"), run: day => packer.compact({ now: timeOf(day), force: true }) };
}

describe("packing without a journal", () => {
  it("loads neither the journal nor anything of its reading side", () => {
    assert.deepEqual(sandbox.loaded().filter(file => /collab\/(journal|document-store)\.js$/.test(file)), []);
  });

  for (const [what, from, story] of [
    ["a closed decision, 7 days after its last event", 8, w => { w.close(w.decision(0), 1); }],
    ["a closed decision that somebody commented on later, 7 days after the comment", 11, w => { const { entityId } = w.close(w.decision(0), 1); w.comment(4, { decisionId: entityId }); }],
    ["a draft, 30 days after its last event", 32, w => { w.change(w.decision(0, { status: "draft" }), 2, { title: "Later" }); }],
    ["a vote that its deadline ended, 7 days after the deadline", 10, w => { w.vote(w.decision(0, { closesAt: at(3) }), "alice", 1, "a"); }],
    ["a tie, 7 days after the tie-breaker chose", 12, w => { const d = w.decision(0, { closesAt: at(3), eligible: ["alice", "bob"] }); w.vote(d, "alice", 1, "a"); w.vote(d, "bob", 1, "b"); w.breakTie(d, 5, "b"); }],
    ["a resolved thread on a page, 7 days after its last event", 9, w => { w.change(w.thread(0), 2, { resolved: true }); }],
    ["a thread on a page whose first comment was deleted, 7 days after that", 9, w => { w.change(w.thread(0), 2, { deleted: true }); }],
    ["what a member deleted, 3 days after the deletion", 5, w => { w.remove(2, w.decision(0)); }],
    ["a closed decision in a log of 30,000 active events, after 3 days", 4, w => { w.close(w.decision(0), 1); return { active: 30_000 }; }],
    ["a deletion in a log of 30,000 active events, after 1 day", 3, w => { w.remove(2, w.decision(0)); return { active: 30_000 }; }],
  ]) {
    it(`moves ${what}`, () => {
      assert.equal(planned(story, from - 0.01), null, "not a moment earlier");
      assert.equal(planned(story, from + 0.01)?.topics, 1);
    });
  }

  for (const [what, story] of [
    ["an open vote without a deadline", w => { w.vote(w.decision(0), "alice", 1, "a"); }],
    ["a tie that waits for its tie-breaker", w => { const d = w.decision(0, { closesAt: at(3), eligible: ["alice", "bob"] }); w.vote(d, "alice", 1, "a"); w.vote(d, "bob", 1, "b"); }],
    ["an open thread on a page", w => { w.thread(0); }],
    ["a resolved thread on a task", w => { w.change(w.comment(0, { taskId: w.newId() }), 1, { resolved: true }); }],
    ["a decision that two devices closed with different outcomes", w => { const d = w.decision(0); w.close(d, 1, "a"); w.close(d, 1, "b"); }],
    ["a decision with a vote that is held", w => { const d = w.decision(0), vote = w.vote(d, "bob", 1, "a"); w.close(d, 2); return { held: [vote] }; }],
    ["a decision with an event in the folder of the first builds", w => { const d = w.decision(0); w.close(d, 1); return { firstBuilds: [d] }; }],
    ["member cards, views, tasks and a reaction whose comment is missing", w => {
      w.write("member", "alice", 0, { label: "Alice" });
      w.write("view", w.newId(), 0, { name: "Mine", filters: {}, groupBy: "status", sortBy: "rank" });
      w.write("task", w.newId(), 0, TASK);
      w.react({ entityId: w.newId() }, "bob", 0);
    }],
  ]) {
    it(`leaves ${what} where it is, however old`, () => assert.equal(planned(story, 400), null));
  }

  it("moves a decision with its votes, its whole discussion and the reactions, and says so in the index", async () => {
    const w = log(), decision = w.decision(0);
    for (const login of ["alice", "bob"]) w.vote(decision, login, 0.1, "a");
    const comment = w.comment(0.2, { decisionId: decision.entityId }), reply = w.comment(0.3, { decisionId: decision.entityId, parentId: comment.entityId });
    w.react(reply, "bob", 0.4);
    w.close(decision, 1);
    const open = w.decision(0), { files, removed, bodies, indexes, run } = pass(w);
    assert.deepEqual(Object.entries(await run(9)).filter(([name]) => name !== "packs"), Object.entries({ topics: 1, events: 7, removed: 7, repaired: 0, healed: 0, temporary: 0 }));
    const [index] = indexes().map(JSON.parse), [topic] = index.topics;
    assert.deepEqual([index.topics.length, topic.kind, topic.id, topic.status, topic.last], [1, "decision", decision.entityId, "closed", at(1)]);
    assert.deepEqual(topic.records.map(pair => pair.join("/")).sort(), [...new Set(w.events.filter(event => event !== open).map(keyOf))].sort());
    assert.deepEqual(JSON.parse(bodies()[0]).events, w.events.filter(event => event !== open));
    assert.deepEqual([...files.keys()].filter(path => !path.startsWith(PACKS_OF())), [eventPath(open)]);
    const order = [decision, w.events.at(-2)].map(event => removed.indexOf(eventPath(event)));
    assert.ok(order[1] < order[0], "the later event of a record goes before the one it builds on");
  });

  it("waits until 20 events are due, unless a topic is from an earlier month or 7 days over its time", () => {
    const votes = (count, day) => w => { const d = w.decision(day); for (let n = 0; n < count; n++) w.vote(d, `m${n}`, day, "a"); w.close(d, day); };
    const waits = { force: false };
    assert.equal(planned(votes(17, 1), 10, waits), null, "19 events of this month");
    assert.equal(planned(votes(18, 1), 10, waits).packs[0].events.length, 20);
    assert.equal(planned(votes(0, 1), 14.99, waits), null);
    assert.equal(planned(votes(0, 1), 15.01, waits).topics, 1, "7 days over its time");
    assert.equal(planned(votes(0, -3), 5, waits).topics, 1, "from November");
  });

  it("only removes an event that a pack holds under the same topic, and packs one that it holds under another", () => {
    const again = topic => planned(w => { const d = w.decision(0), end = w.close(d, 1), name = topic(d); return { packed: [[d, name], [end, name]] }; }, 9);
    const same = again(d => `decision:${d.entityId}`), other = again(d => `hidden:${d.entityId}`);
    assert.deepEqual([same.packs.length, same.packed.length], [0, 2]);
    assert.deepEqual([other.packs.length, other.packs[0].events.length, other.packed.length], [1, 2, 0]);
  });

  const LONG = "x".repeat(10_000), FAR = `Notes/${"a long name ".repeat(40)}end.md`;
  for (const [what, packs, story] of [
    [`${MAX_PACK_EVENTS} events`, 2, w => { w.vote(w.decision(0), "alice", 0, "a"); w.close(w.events[0], 1); for (let n = 0; n < 2100; n++) w.close(w.decision(0), 1); }],
    ["4 MiB", 2, w => { const { entityId } = w.close(w.decision(0), 1); for (let n = 0; n < 450; n++) w.comment(1, { decisionId: entityId, text: LONG }); }],
    ["an index of 512 KiB", 2, w => { for (let n = 0; n < 900; n++) w.change(w.thread(0, FAR), 1, { resolved: true }); }],
    ["4 MiB for one record alone", 2, w => { let event = w.thread(0); for (let n = 0; n < 450; n++) event = w.change(event, 1, { text: LONG }); w.change(event, 1, { resolved: true }); }],
  ]) {
    it(`starts another pack at ${what}, and every event is in one of them`, async () => {
      const w = log();
      story(w);
      const { files, bodies, indexes, run } = pass(w), summary = await run(9), contents = bodies().map(JSON.parse);
      assert.deepEqual([summary.packs.length, summary.removed, files.size], [packs, w.events.length, 2 * packs]);
      for (const body of bodies()) assert.ok(Buffer.byteLength(body) <= MAX_PACK_BYTES);
      for (const index of indexes()) assert.ok(Buffer.byteLength(index) <= MAX_INDEX_BYTES);
      for (const { events } of contents) assert.ok(events.length <= MAX_PACK_EVENTS);
      assert.deepEqual(contents.flatMap(({ events }) => events.map(event => event.id)).sort(), w.events.map(event => event.id).sort());
      const homes = contents.flatMap(({ topics }) => topics.flatMap(({ records }) => records.map(pair => pair.join("/"))));
      assert.equal(homes.length - new Set(homes).size, what.endsWith("alone") ? 1 : 0, "a record is split only when no pack could hold it");
    });
  }

  it("removes nothing when a pack does not read back as it was written", async () => {
    const w = log();
    w.close(w.decision(0), 1);
    const { files, removed, run } = pass(w, { read: (value, path) => (path.startsWith(PACKS_OF()) ? value.replace("Which?", "Witch?") : value) });
    await assert.rejects(run(9), /differs from its events; nothing was removed/);
    assert.deepEqual([removed, w.events.every(event => files.has(eventPath(event)))], [[], true]);
  });

  it("keeps a file that says something else than its pack, as a pull during the pass can leave it", async () => {
    const w = log(), decision = w.decision(0), closed = w.close(decision, 1), theirs = JSON.stringify({ ...decision, patch: { ...decision.patch, title: "Theirs" } });
    const { files, run } = pass(w, { read: (value, path) => (path === eventPath(decision) ? theirs : value) });
    await assert.rejects(run(9), /Event copies disagree; preserve both and review\./);
    assert.deepEqual([decision, closed].map(event => files.has(eventPath(event))), [true, false]);
  });
});
