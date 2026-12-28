import { strict as assert } from "node:assert";
import { test } from "node:test";
import { guarded, projection, recover } from "../../../src/platform/host/storage.ts";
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

test("a read-only folder cannot block recovery of earlier records or lose a missing act", async () => {
  const local = projection();
  await local.write(new Map([["recover/log/missing.jsonl", "later"]]));
  const warnings: string[] = [];
  const files = guarded({
    keeps: "app",
    async list(folder, owner) {
      if (owner) throw Object.assign(new Error("staging cleanup"), { code: "EACCES" });
      return [{ path: folder + "/earlier.jsonl", bytes: 3, changed: 0 }];
    },
    async read(path) { if (path.endsWith("missing.jsonl")) throw new Error("ENOENT " + path); return "old"; },
    async write() { throw Object.assign(new Error("folder"), { code: "EROFS" }); },
    async remove() { throw new Error("no removal expected"); },
  }, () => true, text => warnings.push(text.en));
  const disk = await recover(files, local, () => assert.fail());
  assert.equal((await disk.list("log", "mine"))[0]?.path, "log/earlier.jsonl");
  assert.equal(await disk.read("log/earlier.jsonl"), "old");
  assert.equal((await local.read(["recover/log/missing.jsonl"])).get("recover/log/missing.jsonl"), "later");
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every(text => text.includes("write access")));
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
