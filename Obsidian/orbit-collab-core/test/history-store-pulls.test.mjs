import { test } from "node:test";
import assert from "node:assert/strict";

import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { systemError } from "../../orbit-testkit/disk.mjs";
import { createProgram } from "../../orbit-testkit/program.mjs";
import { forAll } from "../../orbit-testkit/random.mjs";

const ITEMS = ["one", "two", "three"], OBSERVERS = ["alice", "bob"], STATUSES = ["todo", "doing", "done"];
const sideOf = (id, status) => [{ id, values: { status } }];
const line = value => `${JSON.stringify(value)}\n`;

function pulledVault(random) {
  const program = createProgram(), { clock, disk } = program, adapter = createAdapter(disk, { clock });
  const layout = program.source("orbit-core/collab/store-layout.js");
  layout.setStoreRoot("Collaboration");
  layout.setLayout(2);
  const { HistoryStore, changeIn, entryOf, PACK_ROOT } = program.source("orbit-collab-core/history-store.js");
  const torn = new Map(), loose = new Map(), vault = { faults: 0, meanwhile: null, loose };
  let seconds = 0;
  const later = (month, day = 1) => new Date(Date.UTC(2026, month, day) + ++seconds * 1000).toISOString();
  const put = (path, text) => { clock.shiftWallClock(1); disk.outside.write(path, text); };
  const drop = path => { disk.outside.remove(path); torn.delete(path); loose.delete(path); };
  const arrive = (path, text) => { if (random.bool()) put(path, text); else { put(path, text.slice(0, random.int(0, text.length - 1))); torn.set(path, text); } };
  disk.faults.before(/^(?:readFile|readdir)$/, { times: Infinity }, ({ op, target }) => {
    if (random.bool(0.25)) vault.meanwhile?.();
    if (op === "readFile" && random.bool(vault.faults)) throw systemError(random.pick(["EBUSY", "EACCES", "EIO"]), "open", target);
  });
  vault.record = (observedBy, write = put) => {
    const side = () => sideOf(item, random.pick(STATUSES)), item = random.pick(ITEMS), id = random.uuid();
    const record = { schema: 1, id, observedBy, at: later(9), action: "source-observation", actor: null, before: side(), after: side(), note: "" };
    const path = layout.recordAt("history", id, record.at);
    write(path, line(record));
    loose.set(path, record);
    return path;
  };
  vault.pack = () => {
    const moved = [...loose].filter(([path, record]) => record.observedBy === "bob" && !torn.has(path)).slice(0, 5), records = moved.map(([, record]) => record);
    if (records.length < 2) return;
    const head = { schema: 1, id: random.uuid(), observer: "bob", at: later(11) }, body = line({ ...head, records });
    arrive(`${PACK_ROOT}/${head.id}.json`, body);
    arrive(`${PACK_ROOT}/${head.id}.index.json`, line({ ...head, entries: records.map(entryOf), count: records.length, bytes: Buffer.byteLength(body) }));
    for (const [path] of moved) drop(path);
  };
  vault.pull = () => random.weighted([[5, () => vault.record("bob", arrive)], [2, vault.pack], [2, vault.finish]])();
  vault.finish = () => { for (const [path, text] of torn) put(path, text); torn.clear(); };
  vault.open = () => new HistoryStore(adapter);
  vault.changes = (from, to) => new Map(ITEMS.map(id => [id, changeIn({ before: sideOf(id, from), after: sideOf(id, to) }, id)]));
  vault.answers = async store => {
    const queries = [];
    for (const id of ["", ...ITEMS]) queries.push((await store.query(id, 500)).map(record => record.id));
    for (const observer of OBSERVERS) for (const from of STATUSES) for (const to of STATUSES) queries.push([...await store.repeated(vault.changes(from, to), observer)]);
    return [...queries, [...await store.touched(ITEMS)].map(String).sort()];
  };
  return vault;
}

test("after pulls that cut, fail and complete files while the history is being read, it answers like one that was just opened", () => forAll({
  name: "history during pulls",
  trials: 6,
  gen: random => random,
  async check(random) {
    const vault = pulledVault(random), store = vault.open();
    for (let index = 0; index < 12; index++) vault.record(random.pick(OBSERVERS));
    for (let round = 0; round < 10; round++) {
      Object.assign(vault, { faults: random.pick([0, 0.1, 0.4]), meanwhile: vault.pull });
      const asked = Array.from({ length: random.int(1, 4) }, () => random.pick([() => store.query(random.pick(["", ...ITEMS])), () => store.repeated(vault.changes("todo", "done"), "alice"), () => store.touched(ITEMS)])());
      if (random.bool()) { const path = vault.record("alice"); store.added(path, vault.loose.get(path)); }
      for (const { status, reason } of await Promise.allSettled(asked)) if (status === "rejected") assert.match(reason.code, /^E(?:BUSY|ACCES|IO)$/);
      Object.assign(vault, { faults: 0, meanwhile: null });
      vault.finish();
      store.invalidate();
      assert.deepEqual(await vault.answers(store), await vault.answers(vault.open()), `round ${round}`);
      assert.equal(store.problems.size, 0);
    }
  },
}));
