import assert from "node:assert/strict";
import { test } from "node:test";
import { local } from "../../../src/platform/host/local.ts";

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
  const written = local(db, "vault", error => { throw error; }).write(new Map([["words", "typed"]]), ["old"]);
  assert.deepEqual(steps, ["delete vault/old", "put vault/words", "commit"]);
  await written;
});
