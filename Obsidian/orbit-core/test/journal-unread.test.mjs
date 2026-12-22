import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { ballot, comment, decision, furnishedStore, headsIn, openStore } from "./helpers/journal-store.mjs";

const MINUTE_MS = 60_000;
const NOT_NOW = /cannot be read at the moment, so nothing was changed/;
const vote = (journal, id) => journal.mutate("ballot", `${id}--bob`, ballot(id, "b"));

const NEWS = {
  "a deletion": { make: (alice, id) => alice.purge("decision", id, headsIn(alice, id)), seen: (bob, id) => bob.get("decision", id) === null, refusal: /missing or closed/ },
  "the end of a vote": { make: (alice, id) => alice.mutate("decision", id, { status: "closed", outcome: "a" }), seen: (bob, id) => bob.get("decision", id).values.status === "closed", refusal: /missing or closed/ },
  "an archive flag": { make: (alice, id) => alice.archive("decision", id, headsIn(alice, id)), seen: (bob, id) => Boolean(bob.get("decision", id).archived), refusal: /is archived/ },
};

async function team() {
  const store = openStore(), id = store.newId(), other = store.newId();
  const alice = await store.open({ actor: () => "alice" }), bob = await store.open({ actor: () => "bob", storeEvents: true });
  for (const each of [id, other]) await alice.mutate("decision", each, decision());
  await bob.refresh();
  const arrives = async files => { bob.storeChanged(files); await bob.refresh({ paths: files }); };
  return {
    store, id, other, alice, bob, arrives,
    async unreadable(make, times = 1) {
      const before = new Set(Object.keys(store.files()));
      await make(alice, id);
      const [file, ...more] = Object.keys(store.files()).filter(path => !before.has(path));
      assert.deepEqual(more, []);
      store.faults.fail("readFile", { path: file, times, code: "EBUSY" });
      await arrives([file]);
      return file;
    },
  };
}

describe("a file of the shared log that is there but cannot be read", () => {
  for (const [name, { make, seen, refusal }] of Object.entries(NEWS)) {
    it(`is read again before the next write: ${name} counts, and the write is refused for it`, async () => {
      const { store, id, bob, unreadable } = await team();
      await unreadable(make);
      assert.equal(seen(bob, id), false);
      const before = store.files();
      await assert.rejects(vote(bob, id), refusal);
      assert.deepEqual(store.files(), before);
      assert.equal(seen(bob, id), true);
    });

    it(`is read again by itself after a moment: ${name} shows although nothing else happens`, async () => {
      const { store, id, bob, unreadable } = await team();
      await unreadable(make);
      assert.equal(seen(bob, id), false);
      await store.clock.advance(2000);
      assert.equal(seen(bob, id), true);
      store.faults.assertUsed();
      store.clock.assertIdle();
    });
  }

  it("a second device that still shows the older state cannot turn the end of a vote into a conflict", async () => {
    const { store, id, alice, unreadable } = await team();
    const second = await store.open({ actor: () => "alice", storeEvents: true }), old = headsIn(second, id);
    const file = await unreadable(NEWS["the end of a vote"].make, 2);
    second.storeChanged([file]);
    await second.refresh({ paths: [file] });
    assert.equal(second.get("decision", id).values.status, "open");
    await assert.rejects(second.mutate("decision", id, { status: "closed", outcome: "b" }, old), /changed during your action/);
    await alice.refresh();
    assert.deepEqual(alice.get("decision", id).conflicts, {});
  });

  it("stops a write while it still cannot be read, and says so; readable again, it counts", async () => {
    const { store, id, other, bob, unreadable } = await team();
    await unreadable(NEWS["a deletion"].make, Infinity);
    const before = store.files();
    for (const write of [() => vote(bob, id), () => vote(bob, other), () => bob.mutate("comment", store.newId(), comment(other), { expectedHeads: [] })]) await assert.rejects(write(), NOT_NOW);
    assert.deepEqual([store.files(), store.staged()], [before, []]);
    store.faults.clear();
    await assert.rejects(vote(bob, id), /missing or closed/);
    assert.deepEqual((await vote(bob, other)).values.choices, ["b"]);
  });

  it("no longer stops the others after some minutes, stays listed, and is read as soon as it can be", async () => {
    const { store, id, other, bob, unreadable } = await team();
    const file = await unreadable(NEWS["the end of a vote"].make, Infinity);
    await store.clock.advance(3 * MINUTE_MS);
    assert.deepEqual((await vote(bob, other)).values.choices, ["b"]);
    assert.deepEqual(bob.held().files.map(held => held.path), [file]);
    store.faults.clear();
    await store.clock.advance(MINUTE_MS);
    assert.equal(bob.get("decision", id).values.status, "closed");
    assert.deepEqual(bob.held().files, []);
    store.clock.assertIdle();
  });

  it("is not the same as a file that is broken: that one is set aside at once and stops nobody", async () => {
    const { store, other, bob, arrives } = await team(), broken = `Collaboration/log/events/2026-11/${store.newId()}.json`;
    store.disk.outside.write(broken, "{ \"schema\": 1,");
    await arrives([broken]);
    assert.deepEqual(bob.held().files.map(held => held.path), [broken]);
    assert.deepEqual((await vote(bob, other)).values.choices, ["b"]);
    store.clock.assertIdle();
  });

  it("does not take back what was read before", async () => {
    const { store, id, alice, bob, arrives } = await team();
    await alice.mutate("decision", id, { status: "closed", outcome: "a" });
    await alice.archive("decision", id, headsIn(alice, id));
    await bob.refresh();
    const shown = () => [bob.get("decision", id).values.status, Boolean(bob.get("decision", id).archived), bob.held().files];
    assert.deepEqual(shown(), ["closed", true, []]);
    const files = Object.keys(store.files()).filter(path => /\/log\/(?:events|flags)\//.test(path));
    for (const file of files) store.disk.outside.replace(file, store.disk.text(file));
    store.faults.fail("readFile", { path: /\/log\/(?:events|flags)\//, times: files.length, code: "EIO" });
    await arrives(files);
    assert.deepEqual(shown(), ["closed", true, []]);
    await store.clock.advance(2000);
    assert.deepEqual(shown(), ["closed", true, []]);
    store.clock.assertIdle();
  });

  it("is forgotten when it is gone", async () => {
    const { store, other, bob, unreadable } = await team();
    const file = await unreadable(NEWS["the end of a vote"].make, Infinity);
    store.disk.outside.remove(file);
    assert.deepEqual((await vote(bob, other)).values.choices, ["b"]);
    assert.deepEqual(bob.held().files, []);
    await store.clock.advance(2000);
    store.clock.assertIdle();
  });

  const packed = async () => {
    const { files, ids, now } = await furnishedStore(), store = openStore({ files, now }), changes = [];
    const open = () => store.open({ storeEvents: true, nextFrame: run => { store.program.time.setTimeout(run, 16); return () => {}; }, onChange: change => { changes.push(change); } });
    return { store, id: ids.packed, changes, open };
  };

  it("lets a packed decision open a moment later when it is the pack itself", async () => {
    const { store, id, changes, open } = await packed(), journal = await open();
    store.faults.fail("readFile", { path: /\/packs\/events\/[0-9a-f-]{36}\.json$/, times: 1, code: "EBUSY" });
    assert.equal(journal.get("decision", id), null);
    await store.clock.advance(100);
    assert.equal(journal.get("decision", id), null);
    changes.length = 0;
    await store.clock.advance(2000);
    assert.deepEqual(changes, [{ keys: [`decision/${id}`], places: ["packs"] }], "a view that asked hears that it can ask again");
    assert.equal(journal.get("decision", id), null);
    await store.clock.advance(100);
    assert.equal(journal.get("decision", id).values.status, "closed");
    store.faults.assertUsed();
    store.clock.assertIdle();
  });

  it("does not keep a packed decision away when it is the index of its pack, and the index is read later", async () => {
    const { store, id, open } = await packed();
    store.faults.fail("readFile", { path: /\.index\.json$/, times: 1, code: "EBUSY" });
    const journal = await open();
    assert.equal(journal.get("decision", id), null);
    await store.clock.advance(100);
    assert.equal(journal.get("decision", id).values.status, "closed");
    await store.clock.advance(2000);
    assert.deepEqual(journal.notices(), []);
    store.faults.assertUsed();
    store.clock.assertIdle();
  });

  it("leaves no timer behind when the journal is closed", async () => {
    const { store, bob, unreadable } = await team();
    await unreadable(NEWS["a deletion"].make, Infinity);
    await bob.dispose();
    await store.clock.settle();
    store.clock.assertIdle();
  });
});
