import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { forAll } from "../../orbit-testkit/random.mjs";

const require = createRequire(import.meta.url);
const { HistoryStore, changeIn, entryOf, PACK_ROOT } = require("./load.cjs").createSandbox({}).require(require.resolve("../history-store.js"));
const { recordAt } = require("../../orbit-core/collab/store-layout.js");

const ITEMS = ["one", "two", "three"], OBSERVERS = ["alice", "bob"], STATUSES = ["todo", "doing", "done"];
const sideOf = (id, status) => [{ id, values: { status } }];
const changesOf = (from, to) => new Map(ITEMS.map(id => [id, changeIn({ before: sideOf(id, from), after: sideOf(id, to) }, id)]));
const failure = code => Object.assign(new Error(code), { code });
const line = value => `${JSON.stringify(value)}\n`;

function pulledVault(random) {
  const files = new Map(), stats = new Map(), torn = new Map(), loose = new Map(), vault = { faults: 0, meanwhile: null, loose };
  let clock = 0;
  const put = (path, text) => { files.set(path, text); stats.set(path, { size: Buffer.byteLength(text), mtime: ++clock }); };
  const drop = path => { for (const map of [files, stats, torn, loose]) map.delete(path); };
  const arrive = (path, text) => { if (random.bool()) put(path, text); else { put(path, text.slice(0, random.int(0, text.length - 1))); torn.set(path, text); } };
  const turn = async op => {
    if (random.bool(0.3)) await new Promise(resolve => setImmediate(resolve));
    if (random.bool(0.25)) vault.meanwhile?.();
    if (op === "read" && random.bool(vault.faults)) throw failure(random.pick(["EBUSY", "EACCES", "EIO"]));
  };
  vault.adapter = {
    async exists(path) { return files.has(path) || [...files.keys()].some(file => file.startsWith(`${path}/`)); },
    async stat(path) { return stats.get(path) || null; },
    async read(path) { await turn("read"); if (!files.has(path)) throw failure("ENOENT"); return files.get(path); },
    async list(folder) {
      await turn("list");
      const inside = [...files.keys()].filter(path => path.startsWith(`${folder}/`)).map(path => path.slice(folder.length + 1));
      return { files: inside.filter(rest => !rest.includes("/")).map(rest => `${folder}/${rest}`), folders: [...new Set(inside.filter(rest => rest.includes("/")).map(rest => `${folder}/${rest.split("/")[0]}`))] };
    },
  };
  vault.record = (observedBy, write = put) => {
    const side = () => sideOf(item, random.pick(STATUSES)), item = random.pick(ITEMS), id = random.uuid();
    const record = { schema: 1, id, observedBy, at: new Date(Date.UTC(2026, 9, 1) + ++clock * 1000).toISOString(), action: "source-observation", actor: null, before: side(), after: side(), note: "" };
    const path = recordAt("history", id, record.at);
    write(path, line(record));
    loose.set(path, record);
    return path;
  };
  vault.pack = () => {
    const moved = [...loose].filter(([path, record]) => record.observedBy === "bob" && !torn.has(path)).slice(0, 5), records = moved.map(([, record]) => record);
    if (records.length < 2) return;
    const head = { schema: 1, id: random.uuid(), observer: "bob", at: new Date(Date.UTC(2026, 11, 1) + ++clock * 1000).toISOString() }, body = line({ ...head, records });
    arrive(`${PACK_ROOT}/${head.id}.json`, body);
    arrive(`${PACK_ROOT}/${head.id}.index.json`, line({ ...head, entries: records.map(entryOf), count: records.length, bytes: Buffer.byteLength(body) }));
    for (const [path] of moved) drop(path);
  };
  vault.pull = () => random.weighted([[5, () => vault.record("bob", arrive)], [2, vault.pack], [2, vault.finish]])();
  vault.finish = () => { for (const [path, text] of torn) put(path, text); torn.clear(); };
  return vault;
}

async function answers(store) {
  const queries = [];
  for (const id of ["", ...ITEMS]) queries.push((await store.query(id, 500)).map(record => record.id));
  for (const observer of OBSERVERS) for (const from of STATUSES) for (const to of STATUSES) queries.push([...await store.repeated(changesOf(from, to), observer)]);
  return [...queries, [...await store.touched(ITEMS)].map(String).sort()];
}

test("after pulls that cut, fail and complete files while the history is being read, it answers like one that was just opened", () => forAll({
  name: "history during pulls",
  trials: 6,
  gen: random => random,
  async check(random) {
    const vault = pulledVault(random), store = new HistoryStore(vault.adapter);
    for (let index = 0; index < 12; index++) vault.record(random.pick(OBSERVERS));
    for (let round = 0; round < 10; round++) {
      Object.assign(vault, { faults: random.pick([0, 0.1, 0.4]), meanwhile: vault.pull });
      const asked = Array.from({ length: random.int(1, 4) }, () => random.pick([() => store.query(random.pick(["", ...ITEMS])), () => store.repeated(changesOf("todo", "done"), "alice"), () => store.touched(ITEMS)])());
      if (random.bool()) { const path = vault.record("alice"); store.added(path, vault.loose.get(path)); }
      for (const { status, reason } of await Promise.allSettled(asked)) if (status === "rejected") assert.match(reason.code, /^E(?:BUSY|ACCES|IO)$/);
      Object.assign(vault, { faults: 0, meanwhile: null });
      vault.finish();
      store.invalidate();
      assert.deepEqual(await answers(store), await answers(new HistoryStore(vault.adapter)), `round ${round}`);
      assert.equal(store.problems.size, 0);
    }
  },
}));
