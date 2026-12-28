import { strict as assert } from "node:assert";
import { test } from "node:test";
import { projection, recover } from "../../../src/platform/host/storage.ts";
import { Disk } from "../../kernel/store/disk.ts";
import type { Storage } from "../../../src/platform/host/disk.ts";

test("a phone recovers a missing act after restart, but never replaces a changed one", async () => {
  const files = new Disk(), local = projection();
  let warnings = 0;
  const storage: Storage = {
    keeps: "app",
    read: path => files.read(path),
    write: (path, text) => files.write(path, text),
    remove: path => files.remove(path),
    list: async folder => (await files.list(folder)).map(path => ({ path, bytes: 1, changed: 0 })),
  };
  const start = () => recover(storage, local, () => warnings++);
  const one = await start();
  await one.write("log/one.jsonl", "first");
  await one.write("log/two.jsonl", "second");
  await files.remove("log/one.jsonl");
  await files.write("log/two.jsonl", "edited");
  await start();
  assert.equal(await files.read("log/one.jsonl"), "first");
  assert.equal(await files.read("log/two.jsonl"), "edited");
  assert.equal(warnings, 1);
  await files.write("log/two.jsonl", "second");
  await start();
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a failed phone write is never replayed as a successful act", async () => {
  const local = projection();
  const storage: Storage = {
    keeps: "app",
    async list() { return []; },
    async read() { throw new Error("ENOENT"); },
    async write() { throw new Error("ENOSPC"); },
    async remove() {},
  };
  const disk = await recover(storage, local, () => assert.fail());
  await assert.rejects(disk.write("log/no.jsonl", "absent"), /ENOSPC/);
  assert.deepEqual(await local.keys("recover/"), []);
});
