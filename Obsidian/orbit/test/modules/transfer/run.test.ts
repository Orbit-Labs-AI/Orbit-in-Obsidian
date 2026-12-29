import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { oldKinds, oldWriter, type OldKind } from "../../../src/contracts/old-records.ts";
import { listRemarks, oldVersion, start, transferModule, transferStatus, updateRemark } from "../../../src/contracts/transfer.ts";
import { collection, contract, give, implement, key, offer, text } from "../../../src/kernel/index.ts";
import { trackMoves } from "../../../src/modules/transfer/records/moves.ts";
import { Device, World } from "../../kit/world/world.ts";

const feature = "transfer.import-records", name = { zh: "原记录", en: "Previous records" };
const rows = collection({ id: "sample.entries", feature, oldRights: {}, key: { entry: key("entry") }, fields: { title: text(200) } });
const writer = oldWriter(rows, feature);
const sample = contract({ id: "sample", name, collections: [rows], operations: { team: writer.team, solo: writer.solo },
  gives: [give(oldKinds, { id: "sample.old", feature, data: { feature } })] });
const one: OldKind<typeof rows> = {
  feature, writer, accepts: path => path === "Orbit/data/a.json",
  async *read(source) {
    for await (const file of source.files()) {
      yield { key: "entry:a", record: { from: "personal", place: file.path, values: { title: file.text } } };
    }
  },
};

test("an explicit import preserves the source, retries once per record and keeps the text of an unreadable neighbour locally", { tags: ["transfer.import-records", "transfer.quarantine-unreadable-note"] }, async t => {
  const world = new World(), device = new Device(world, [
    { of: transferModule, load: () => import("../../../src/modules/transfer/index.ts") },
    { of: sample, load: async () => ({ default: implement(sample, () => ({
      operations: { team: writer.take, solo: writer.take }, gives: { "sample.old": one },
    })) }) },
  ]);
  const source = new Map([["Orbit/data/a.json", "我的记录"], ["Orbit/data/unknown.json", "not a record"]]);
  device.setup = () => ({ person: "me", workspace: { kind: "solo", name: "Test" }, services: [offer(oldVersion, {
    async records() { return { store: "personal" as const, host: { paths: () => source.keys(), roster: [], read: async path => source.get(path) } }; },
    read: async path => source.get(path) ?? null, devices: async () => [],
  })] });
  const orbit = await device.open();
  t.after(() => device.close());
  await rejects(world.finish(orbit.me.call(start, {})), { code: "person-only" });
  const run = (trial = false) => world.finish(orbit.me.call(start, { trial }, { press: orbit.press() }));
  equal((await run(true)).out.run, null);
  equal(orbit.me.get(rows, "entry:a"), undefined);
  equal((await run()).out.counts.find(row => row.kind === rows.id)?.added, 1);
  equal((await run()).out.counts.find(row => row.kind === rows.id)?.added, 0);
  equal(orbit.me.get(rows, "entry:a")?.title, "我的记录");
  const result = (await world.finish(orbit.me.call(listRemarks, {}))).out;
  deepStrictEqual(result.remarks.map(row => row.words), ["not a record"]);
  await world.finish(orbit.me.call(updateRemark, { remark: result.remarks[0]!.remark }));
  equal((await world.finish(orbit.me.call(transferStatus, {}))).out.looks, 0);
  ok(!device.disk.names().some(path => device.disk.peek(path)?.includes("not a record")));
  deepStrictEqual([...source.values()], ["我的记录", "not a record"]);
});

test("old move chains follow the original document, not the new note at its former path", { tags: ["document.move-tracking"] }, async () => {
  const files = new Map([["A", "B", "one"], ["B", "C", "one"], ["A", "D", "two"]].map(([from, to, doc], index) =>
    [`Collaboration/log/documents/${index}.json`, JSON.stringify({ schema: 1, id: String(index), documentId: doc,
      event: "moved", path: from + ".md", to: to + ".md", by: "mira", at: `2026-09-0${index + 2}T10:00:00Z` })]));
  const trail = trackMoves({ paths: () => files.keys(), read: async path => files.get(path) });
  const paths = [];
  for await (const path of trail.paths()) paths.push(path);
  deepStrictEqual(paths, [...files.keys()]);
  equal(trail.moved("A.md", "2026-09-01T00:00:00Z"), "C.md");
  equal(trail.moved("A.md", "2026-09-04T00:00:00Z"), "D.md");
});
