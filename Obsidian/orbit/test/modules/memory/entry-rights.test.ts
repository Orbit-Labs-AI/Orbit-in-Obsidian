import assert from "node:assert/strict";
import { test } from "node:test";
import { Orbit, undo, type Module, type Operation, type Options } from "../../../src/kernel/index.ts";
import { detailModule } from "../../../src/contracts/detail.ts";
import { editorModule } from "../../../src/contracts/editor.ts";
import { projectModule } from "../../../src/contracts/project.ts";
import {
  createEntry, entries, getEntry, listEntries, listSubjects, memoryModule, mergeEntries, replaceEntry, updateEntry, type MemoryKey,
} from "../../../src/contracts/memory.ts";
import { Device, World } from "../../kit/world/world.ts";

const modules: Module[] = [
  { of: editorModule, load: () => import("../../../src/modules/editor/index.ts") },
  { of: detailModule, load: () => import("../../../src/modules/detail/index.ts") },
  { of: projectModule, load: () => import("../../../src/modules/project/index.ts") },
  { of: memoryModule, load: () => import("../../../src/modules/memory/index.ts") },
];

async function desk(device = new Device(new World(), modules)) {
  const { world } = device;
  const orbit = await device.open();
  await world.finish(orbit.part("memory").start());
  const call = <I, O, P>(op: Operation<I, O, P>, input: I, options?: Options) => world.finish(orbit.me.call(op, input, options));
  const get = async (entry: MemoryKey) => (await call(getEntry, { entry })).out;
  const row = (key: MemoryKey) => orbit.me.get(entries, key)!;
  return { device, orbit, call, get, row };
}

const place = { at: "file:Plans.md", title: "Printing plan" };
const north = { text: "Print at North.", details: "**North**\n\nKeep the colour proof.", about: ["Printers/North"],
  since: "2026-02-01", until: "2027-01-01", sources: [{ ...place, words: "North: proof" }] } as const;
const west = { text: "Bind at West.", details: "**West**\n\nDo not trim.", about: ["Binders/West"],
  since: "2026-01-01", sources: [{ ...place, words: "West: binding" }] } as const;

async function pair() {
  const d = await desk();
  const a = (await d.call(createEntry, north)).out.entry;
  const b = (await d.call(createEntry, west)).out.entry;
  const merge = { entries: [a, b], text: "Print at North and bind at West." };
  const expect = [d.row(a).$.revision, d.row(b).$.revision];
  return { ...d, a, b, merge, expect };
}

test("joining a team keeps a solo memory private to the first owner, including its quotes", async () => {
  const { device, call, row } = await desk();
  const { world, disk } = device;
  const { out: { entry } } = await call(createEntry, north);
  assert.equal(row(entry).$.private, true);
  await device.close();
  for (const person of ["alice", "ben", "alice"]) {
    const team = await world.finish(Orbit.open({ ...device.host(), privacy: { git: async () => "excluded" } }, modules,
      { ...device.setup(), person, workspace: { kind: "team", name: "Studio" } }));
    await world.finish(team.caughtUp());
    await world.finish(team.store.load(entries));
    assert.equal(team.me.get(entries, entry)?.text, person === "alice" ? north.text : undefined);
    if (team.part("memory").on && person === "ben") {
      const added = await world.finish(team.me.call(createEntry, west));
      assert.equal(team.me.get(entries, added.out.entry)?.$.private, true);
    }
    await world.finish(team.close());
  }
  for (const path of disk.names("log/")) assert.doesNotMatch(disk.peek(path)!, /North|West|proof|trim/);
});

test("a second reader cannot recover a private entry by key, by search or by counting its subjects", async () => {
  const { device, orbit, call } = await desk();
  const { out: { entry } } = await call(createEntry, north);
  const reader = orbit.as({ person: "ben" }, "window");
  const { world } = device;
  assert.equal((await call(listSubjects, {})).out.holds, 1);
  assert.equal((await world.finish(reader.call(listEntries, { only: "all", search: "North" }))).out.entries.length, 0);
  const counts = (await world.finish(reader.call(listSubjects, {}))).out;
  assert.equal(counts.holds, 0);
  assert.doesNotMatch(JSON.stringify(counts), /North/);
  await assert.rejects(world.finish(reader.call(getEntry, { entry })), { code: /^(missing|forbidden|private)$/ });
});

test("changing a summary preserves the hidden Markdown; a fresh revision cannot replace a stale details digest", async () => {
  const { call, get } = await desk();
  const { out: { entry } } = await call(createEntry, north);
  const summary = (await call(listEntries, { only: "all" })).out.entries[0]!;
  assert.equal(summary.more, true);
  assert.equal("detailsDigest" in summary, false);
  await assert.rejects(call(updateEntry, { entry, set: { details: "Only a proof." } }, { expect: summary.revision }), { code: "unread" });
  await call(updateEntry, { entry, set: { text: "Print in colour at North." } }, { expect: summary.revision });
  const seen = await get(entry);
  assert.equal(seen.details, north.details);
  const details = "Keep both proofs.";
  await call(updateEntry, { entry, set: { details }, detailsDigest: seen.detailsDigest }, { expect: seen.revision });
  const current = (await call(listEntries, { only: "all" })).out.entries[0]!;
  await assert.rejects(call(updateEntry, { entry, set: { details: "Keep one." }, detailsDigest: seen.detailsDigest },
    { expect: current.revision }), { code: "details-changed" });
  assert.equal((await get(entry)).details, details);
});

test("a merge cannot drop a source added to the second entry after selection", async () => {
  const { call, get, a, b, merge, expect } = await pair();
  const source = { ...place, words: "Bind before Friday" };
  await call(updateEntry, { entry: b, set: { sources: { add: [source] } } }, { expect: expect[1]! });
  await assert.rejects(call(mergeEntries, merge, { expect }), { code: "changed" });
  assert.equal((await get(a)).text, north.text);
  assert.ok((await get(b)).sources.some(s => s.words === source.words));
});

test("replacing merged details needs every current digest, even with current revisions", async () => {
  const { call, get, a, b, merge, expect } = await pair();
  const first = await get(a), second = await get(b);
  const shorter = { ...merge, details: "Colour proof." };
  await assert.rejects(call(mergeEntries, { ...shorter, detailsDigests: [first.detailsDigest] }, { expect }),
    { code: /^(unread|details-changed)$/ });
  await call(updateEntry, { entry: b, set: { details: "Keep this margin." }, detailsDigest: second.detailsDigest }, { expect: second.revision });
  const fresh = (await get(b)).revision;
  await assert.rejects(call(mergeEntries, { ...shorter, detailsDigests: [first.detailsDigest, second.detailsDigest] },
    { expect: [first.revision, fresh] }), { code: "details-changed" });
  assert.equal((await get(a)).details, north.details);
  assert.equal((await get(b)).details, "Keep this margin.");
});

test("merging keeps both quotes from one place and both sets of details; Undo after restart restores the originals", async () => {
  const { call, get, row, a, b, merge, expect, device } = await pair();
  const joined = await call(mergeEntries, merge, { expect });
  assert.equal(joined.out.entry, a);
  const result = await get(a);
  assert.equal(result.since, west.since);
  assert.equal(result.until, null);
  assert.ok(result.details.includes(north.details) && result.details.includes(west.details));
  assert.deepEqual(result.sources.map(s => s.words).sort(), ["North: proof", "West: binding"]);
  assert.deepEqual([...row(a).about].sort(), ["Binders/West", "Printers/North"]);
  assert.ok(row(a).merged.includes(b));
  assert.equal(row(a).$.private, true);
  await device.close();
  const again = await desk(device);
  await again.call(undo, { act: joined.act! });
  for (const [key, before] of [[a, north], [b, west]] as const) {
    const restored = await again.get(key);
    assert.equal(restored.text, before.text);
    assert.equal(restored.details, before.details);
    assert.deepEqual(restored.sources.map(s => s.words), before.sources.map(s => s.words));
    assert.equal(again.row(key).$.private, true);
  }
});

test("a second device's competing wording must be resolved before a merge deletes that entry", async () => {
  const { device, call, a, b, merge, expect } = await pair();
  const copy = (from: Device, to: Device) => {
    for (const path of from.disk.names("private/log/")) to.disk.put(path, from.disk.peek(path)!);
  };
  const phone = new Device(device.world, modules);
  copy(device, phone);
  const other = await desk(phone);
  await other.call(updateEntry, { entry: b, set: { text: "Bind at East." } }, { expect: (await other.get(b)).revision });
  await call(updateEntry, { entry: b, set: { text: "Bind at South." } }, { expect: expect[1]! });
  await phone.close();
  await device.close();
  copy(phone, device);
  const back = await desk(device);
  const current = back.row(b);
  const rival = current.$.open.find(v => v.is === "other-value" && v.field === "text");
  assert.ok(rival?.is === "other-value");
  assert.deepEqual([current.text, rival.value].sort(), ["Bind at East.", "Bind at South."]);
  await assert.rejects(back.call(mergeEntries, merge, { expect: [back.row(a).$.revision, current.$.revision] }),
    { code: /^(two-versions|conflict)$/ });
  assert.equal(back.row(b).$.revision, current.$.revision);
});

test("a cut while replacing a memory leaves the earlier wording recoverable and the dates consistent", async () => {
  const { device, orbit, call, get } = await desk();
  const { out: { entry } } = await call(createEntry, north);
  const first = await get(entry);
  const change = { entry, text: "Print at East.", since: "2026-05-01" } as const;
  device.fuse.left = 0;
  void orbit.me.call(replaceEntry, change, { expect: first.revision });
  await device.world.run();
  assert.equal(device.fuse.dead, true);
  device.cut("killed");
  const back = await desk(device);
  const earlier = await back.get(entry);
  assert.equal(earlier.text, north.text);
  assert.equal(earlier.details, north.details);
  assert.equal(earlier.until, north.until);
  assert.deepEqual(earlier.next, []);
  const made = await back.call(replaceEntry, change, { expect: earlier.revision });
  assert.equal((await back.get(entry)).until, "2026-04-30");
  assert.equal((await back.get(made.out.entry)).shared, false);
  await back.call(undo, { act: made.act! });
  const restored = await back.get(entry);
  assert.equal(restored.until, north.until);
  assert.equal(restored.details, north.details);
  assert.deepEqual(restored.next, []);
});
