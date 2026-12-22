import { before, describe, it } from "node:test";
import assert from "node:assert/strict";

import { everyCrash } from "../../orbit-testkit/crash.mjs";
import { awake, furnishedStore, openStore, readable, receiptOf } from "./helpers/journal-store.mjs";

const REOPENED = { status: "open", outcome: "" };

describe("a packed topic that is written back", () => {
  let furnished, ids;
  before(async () => { furnished = await furnishedStore(); ({ ids } = furnished); });

  const start = () => openStore({ files: furnished.files, now: furnished.now });
  const reopen = async journal => journal.mutate("decision", ids.packed, REOPENED, await awake(journal, ids.packed));
  const statusOf = async journal => { await awake(journal, ids.packed); return journal.get("decision", ids.packed).values.status; };
  const listed = (journal, id) => journal.list("decision").some(record => record.id === id);
  const packedEvents = (store, id) => Object.entries(store.files()).filter(([path]) => /\/packs\/events\/[0-9a-f-]{36}\.json$/.test(path))
    .flatMap(([, text]) => JSON.parse(text).events).filter(event => event.entityId === id).sort((one, two) => one.parents.length - two.parents.length)
    .map(event => ({ path: `Collaboration/log/events/${event.at.slice(0, 7)}/${event.id}.json`, text: `${JSON.stringify(event, null, 2)}\n` }));

  it("stays readable wherever a reopening is cut off, and the next one succeeds", () => everyCrash({
    start,
    run: async store => reopen(await store.open()),
    check: async store => {
      const journal = await store.open();
      await readable(journal, "after the restart");
      if (await statusOf(journal) === "closed") await reopen(journal);
      const next = await store.open();
      await readable(next, "after the next reopening");
      assert.equal(await statusOf(next), "open");
      assert.equal(next.get("decision", ids.packed).history.length, 3);
    },
  }));

  it("can still be restored, or is restored, wherever the restore of a packed deletion is cut off", () => everyCrash({
    start,
    run: async store => { const journal = await store.open(); return journal.restore(receiptOf(journal, ids.deletedAndPacked)); },
    check: async store => {
      const journal = await store.open(), receipt = receiptOf(journal, ids.deletedAndPacked);
      await readable(journal, "after the restart");
      assert.notEqual(Boolean(receipt), listed(journal, ids.deletedAndPacked), "it is deleted or listed, never neither");
      if (receipt) assert.deepEqual(await journal.restore(receipt), [`decision/${ids.deletedAndPacked}`]);
      const next = await store.open();
      await readable(next, "after the next restore");
      assert.ok(listed(next, ids.deletedAndPacked), "it is listed after the next start");
    },
  }));

  it("loses its temporary files at a later packing pass when a write-back was cut off", async () => {
    const store = start(), journal = await store.open();
    store.gate.cutWith(entry => (entry.op === "rename" ? "before" : null));
    const ended = new Promise(resolve => store.gate.program.endings.add(resolve));
    void reopen(journal);
    await ended;
    store.gate.cutWith(null);
    store.restart();
    assert.equal(store.staged().length, 3);
    const next = await store.open();
    await next.compact();
    assert.equal(store.staged().length, 3, "a file that may still be in use stays for a day");
    store.later(2);
    assert.equal((await next.compact()).temporary, 3);
    assert.deepEqual(store.staged(), []);
  });

  const CUTS = { "cut in the middle": text => text.slice(0, 60), empty: () => "", "filled with zeros": text => "\0".repeat(text.length) };
  for (const [how, cut] of Object.entries(CUTS)) {
    it(`replaces a file that an earlier build left ${how} when the decision is reopened again`, async () => {
      const store = start(), [first, second] = packedEvents(store, ids.packed);
      store.disk.outside.write(first.path, cut(first.text));
      const journal = await store.open();
      assert.equal(journal.held().files.length, 1);
      await reopen(journal);
      assert.deepEqual([first, second].map(event => store.disk.text(event.path)), [first.text, second.text]);
      await readable(await store.open());
    });

    it(`replaces a file that an earlier build left ${how} when the deletion is restored again`, async () => {
      const store = start(), [event] = packedEvents(store, ids.deletedAndPacked);
      store.disk.outside.write(event.path, cut(event.text));
      const journal = await store.open();
      await journal.restore(receiptOf(journal, ids.deletedAndPacked));
      const next = await store.open();
      await readable(next);
      assert.ok(listed(next, ids.deletedAndPacked));
    });

    it(`comes back at the next packing pass when an earlier build restored it over a file that was ${how}`, async () => {
      const store = start(), [event] = packedEvents(store, ids.deletedAndPacked);
      const journal = await store.open();
      store.disk.outside.remove(`Collaboration/log/purged/${receiptOf(journal, ids.deletedAndPacked)}.json`);
      store.disk.outside.write(event.path, cut(event.text));
      const lost = await store.open();
      assert.equal(listed(lost, ids.deletedAndPacked), false);
      assert.equal((await lost.compact()).repaired, 1);
      const next = await store.open();
      await readable(next);
      assert.ok(listed(next, ids.deletedAndPacked));
    });

    it(`has a leftover file that is ${how} removed by the next packing pass when nobody touches the topic again`, async () => {
      const store = start(), [first, second] = packedEvents(store, ids.packed), before = store.files();
      store.disk.outside.write(second.path, cut(second.text));
      const journal = await store.open();
      assert.equal(journal.held().files.length, 1);
      assert.equal((await journal.compact()).temporary, 1);
      await readable(journal);
      assert.deepEqual(store.files(), before);
      assert.equal(await statusOf(await store.open()), "closed");
      assert.equal(store.disk.exists(first.path), false);
    });
  }

  it("never takes away a cut file whose event no pack holds, or a copy that says something else", async () => {
    const store = start(), [first] = packedEvents(store, ids.packed), foreign = `Collaboration/log/events/2026-11/${store.newId()}.json`;
    const other = first.text.replace('"packed"', '"Said something else"');
    assert.notEqual(other, first.text);
    store.disk.outside.write(foreign, first.text.slice(0, 60));
    store.disk.outside.write(first.path, other);
    const journal = await store.open();
    await journal.compact();
    assert.deepEqual([store.disk.text(foreign), store.disk.text(first.path)], [first.text.slice(0, 60), other]);
    assert.equal(journal.held().files.some(file => file.path === foreign), true);
  });

  describe("while the disk cannot read one of its files", () => {
    const busy = async (store, path) => {
      const journal = await store.open();
      store.faults.fail("readFile", { path, times: Infinity, code: "EBUSY" });
      return journal;
    };

    it("is not restored, and the deletion stays", async () => {
      const store = start(), [event] = packedEvents(store, ids.deletedAndPacked);
      store.disk.outside.write(event.path, event.text.slice(0, 60));
      const journal = await busy(store, event.path), before = store.files();
      await assert.rejects(journal.restore(receiptOf(journal, ids.deletedAndPacked)), /cannot be read at the moment, so nothing was changed/);
      assert.deepEqual([store.files(), store.staged()], [before, []]);
      store.faults.clear();
      await journal.restore(receiptOf(journal, ids.deletedAndPacked));
      assert.ok(listed(await store.open(), ids.deletedAndPacked));
    });

    it("can still be reopened, the packed copy counts, and the file is put right by a later pass", async () => {
      const store = start(), [first] = packedEvents(store, ids.packed);
      store.disk.outside.write(first.path, first.text.slice(0, 60));
      const journal = await busy(store, first.path);
      await reopen(journal);
      assert.equal(store.disk.text(first.path), first.text.slice(0, 60));
      store.faults.clear();
      const next = await store.open();
      assert.equal(await statusOf(next), "open");
      assert.equal((await next.compact()).healed, 1);
      assert.equal(store.disk.text(first.path), first.text);
      await readable(await store.open());
    });
  });
});
