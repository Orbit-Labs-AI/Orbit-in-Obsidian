import assert from "node:assert/strict";
import { test } from "node:test";
import { local } from "../../../src/platform/host/local.ts";
import { localDisk } from "../../../src/platform/host/kernel.ts";
import { keyRanges, listKeys } from "./profile.ts";

test("a device listing asks once for 5,000 keys and excludes neighboring collections and profiles", async t => {
  const range = Object.getOwnPropertyDescriptor(globalThis, "IDBKeyRange");
  Object.assign(globalThis, { IDBKeyRange: { ...keyRanges, lowerBound: (from: string) => from } });
  t.after(() => {
    if (range) Object.defineProperty(globalThis, "IDBKeyRange", range);
    else Reflect.deleteProperty(globalThis, "IDBKeyRange");
  });
  const rows = new Map<string, string>();
  for (let i = 0; i < 5000; i++) rows.set("vault/kernel/drafts/" + i, "body");
  for (const key of ["vault/kernel/drafts0", "vault/kernel/drafts", "vault2/kernel/drafts/0", "vault/kernel/drafts/\uffff🙂"]) rows.set(key, "body");
  let requests = 0;
  const store = {
    getAllKeys(range: IDBKeyRange) { requests++; return listKeys(rows)(range); },
    openKeyCursor() { throw new Error("a cursor would step through each draft"); },
  };
  const db = {
    transaction() {
      const tx = { objectStore: () => store, abort() {}, oncomplete() {} };
      setImmediate(() => tx.oncomplete());
      return tx;
    },
  } as unknown as IDBDatabase;
  const disk = local(db, "vault", error => { throw error; });
  const keys = await disk.keys("kernel/drafts/");
  assert.equal(requests, 1);
  assert.equal(keys.length, 5001);
  assert.ok(keys.every(key => key.startsWith("kernel/drafts/")));
  assert.deepEqual(await disk.keys("kernel/drafts/\uffff"), ["kernel/drafts/\uffff🙂"]);
});

test("a write asks for its commit in the task that made it, so a web view that ends right after it loses nothing", { tags: ["store.drafts"] }, async () => {
  const steps: string[] = [];
  const tx = {
    oncomplete() {},
    objectStore: () => records,
    commit() { steps.push("commit"); setImmediate(() => tx.oncomplete()); },
  };
  const records = {
    transaction: tx,
    put: (_: unknown, key: string) => { steps.push("put " + key); },
    delete: (key: string) => { steps.push("delete " + key); },
  };
  const db = { transaction: () => tx } as unknown as IDBDatabase;
  const disk = localDisk(local(db, "vault", error => { throw error; }));
  const written = disk.writeMany!(new Map([["words", "typed"], ["receipt", "saved"]]), ["old"]);
  assert.deepEqual(steps, ["delete vault/old", "put vault/words", "put vault/receipt", "commit"]);
  await written;
});
