import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { HistoryStore, entryOf, PACK_ROOT } = require("../history-store.js");
const { recordAt } = require("../../orbit-core/collab/store-layout.js");

const recordOf = (n, id = `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`) => ({
  schema: 1, id, observedBy: "alice", at: `2026-11-${String(10 + n).padStart(2, "0")}T00:00:00.000Z`, action: "task-update-intent", actor: "alice", taskId: "task-1", before: [], after: [], note: "",
});

function memoryAdapter(records) {
  const files = new Map(records.map(record => [recordAt("history", record.id, record.at), `${JSON.stringify(record)}\n`]));
  const listings = [];
  const folders = () => [...new Set([...files.keys()].map(path => path.slice(0, path.lastIndexOf("/"))))];
  return {
    files,
    listings,
    async exists(path) { return files.has(path) || folders().some(folder => folder === path || folder.startsWith(`${path}/`)); },
    async list(folder) {
      listings.push(folder);
      const inside = [...files.keys()].filter(path => path.startsWith(`${folder}/`));
      return {
        files: inside.filter(path => !path.slice(folder.length + 1).includes("/")),
        folders: [...new Set(inside.filter(path => path.slice(folder.length + 1).includes("/")).map(path => `${folder}/${path.slice(folder.length + 1).split("/")[0]}`))],
      };
    },
    async read(path) { if (!files.has(path)) throw new Error(`ENOENT: ${path}`); return files.get(path); },
  };
}

describe("HistoryStore", () => {
  it("answers a query from a recent listing that no vault event outdated", async () => {
    const adapter = memoryAdapter([recordOf(1), recordOf(2)]), store = new HistoryStore(adapter);
    assert.equal((await store.query("task-1")).length, 2);
    const listed = adapter.listings.length;
    assert.equal((await store.query("task-1")).length, 2);
    assert.equal(adapter.listings.length, listed);
  });

  it("lists the folders again for a query after a vault event names a record it does not know", async () => {
    const adapter = memoryAdapter([recordOf(1)]), store = new HistoryStore(adapter);
    await store.query("task-1");
    const arriving = recordOf(3);
    const path = recordAt("history", arriving.id, arriving.at);
    adapter.files.set(path, `${JSON.stringify(arriving)}\n`);
    store.invalidate(path);
    assert.equal((await store.query("task-1")).length, 2);
  });

  it("keeps its listing when a vault event names a record this device wrote, or its temporary file", async () => {
    const adapter = memoryAdapter([recordOf(1)]), store = new HistoryStore(adapter);
    await store.query("task-1");
    const own = recordOf(4), path = recordAt("history", own.id, own.at);
    adapter.files.set(path, `${JSON.stringify(own)}\n`);
    store.added(path, own);
    store.invalidate(`${path}.tmp`);
    store.invalidate(path);
    const listed = adapter.listings.length;
    assert.equal((await store.query("task-1")).length, 2);
    assert.equal(adapter.listings.length, listed);
    store.invalidate();
    await store.query("task-1");
    assert.ok(adapter.listings.length > listed);
  });

  it("answers from the disk when its listing names records that a pull moved into a pack, before any vault event", async () => {
    const records = [recordOf(1), recordOf(2)], adapter = memoryAdapter(records), store = new HistoryStore(adapter);
    assert.equal((await store.query("task-1")).length, 2);
    const id = "4f1c2d3e-5a6b-4c7d-8e9f-0a1b2c3d4e5f", at = "2026-12-20T00:00:00.000Z";
    const body = `${JSON.stringify({ schema: 1, id, observer: "alice", at, records })}\n`;
    adapter.files.set(`${PACK_ROOT}/${id}.json`, body);
    adapter.files.set(`${PACK_ROOT}/${id}.index.json`, `${JSON.stringify({ schema: 1, id, observer: "alice", at, entries: records.map(entryOf), count: records.length, bytes: Buffer.byteLength(body) })}\n`);
    for (const record of records) adapter.files.delete(recordAt("history", record.id, record.at));
    assert.deepEqual((await store.query("task-1")).map(record => record.id), records.map(record => record.id).reverse());
  });

  it("writes its cache again over the earlier file, although Obsidian's adapter refuses to rename onto an existing file", async () => {
    const adapter = memoryAdapter([recordOf(1)]), warnings = [];
    Object.assign(adapter, {
      async write(path, text) { adapter.files.set(path, text); },
      async remove(path) { adapter.files.delete(path); },
      async rename(from, to) {
        if (adapter.files.has(to)) throw new Error("Destination file already exists!");
        adapter.files.set(to, adapter.files.get(from));
        adapter.files.delete(from);
      },
    });
    const store = new HistoryStore(adapter, { cache: "cache/history-entries.json", logger: { warn: (event, data) => warnings.push([event, data]) } });
    await store.query("task-1");
    await store.saveCache();
    store.loose.set("extra.json", { ...entryOf(recordOf(2)), observedBy: "alice" });
    await store.saveCache();
    assert.deepEqual(warnings, []);
    assert.equal(Object.keys(JSON.parse(adapter.files.get("cache/history-entries.json")).entries).length, 2);
  });
});
