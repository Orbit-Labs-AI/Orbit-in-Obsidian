import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { HistoryStore } = require("../history-store.js");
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
});
