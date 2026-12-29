import { strict as assert } from "node:assert";
import { test } from "node:test";
import { guarded, projection, recover } from "../../../src/platform/host/storage.ts";
import type { Storage } from "../../../src/platform/host/disk.ts";

test("a phone recovers a missing act after restart, but never replaces a changed one", async () => {
  const files = new Map<string, string>(), local = projection();
  let warnings = 0;
  const storage: Storage = {
    keeps: "app",
    async read(path) { return files.get(path); },
    async write(path, text) { files.set(path, text); },
    async remove(path) { files.delete(path); },
    async list() { return []; },
  };
  const start = () => recover(storage, local, () => warnings++);
  const one = await start();
  await one.write("log/one.jsonl", "first");
  await one.write("log/two.jsonl", "second");
  await storage.remove("log/one.jsonl");
  await storage.write("log/two.jsonl", "edited");
  await start();
  assert.equal(await storage.read("log/one.jsonl"), "first");
  assert.equal(await storage.read("log/two.jsonl"), "edited");
  assert.equal(warnings, 1);
  await storage.write("log/two.jsonl", "second");
  await start();
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a phone keeps pending private work local when the vault now belongs to a team", async () => {
  const files = new Map<string, string>(), local = projection(), path = "private/log/a/one.jsonl";
  const storage: Storage = {
    keeps: "app", async list() { return []; },
    async read(name) { return files.get(name); }, async write(name, text) { files.set(name, text); }, async remove(name) { files.delete(name); },
  };
  const notices: string[] = [];
  const open = (kind: "solo" | "team") => recover(storage, local, () => assert.fail(), kind, message => notices.push(message.en));
  const solo = await open("solo");
  await solo.write(path, "mine");
  await storage.remove(path);
  const team = await open("team");
  assert.equal(await team.read(path), "mine");
  assert.deepEqual((await team.list("log", undefined, "private/log")).map(row => row.path), [path]);
  assert.equal(files.size, 0);
  assert.deepEqual(await local.keys("recover/"), ["recover/" + path]);
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /this device/);
  await open("solo");
  assert.equal(files.get(path), "mine");
  await solo.write(path, "whole");
  await open("team");
  assert.equal(notices.length, 1);
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a read-only folder cannot block recovery of earlier records or lose a missing act", async () => {
  const local = projection();
  await local.write(new Map([["recover/log/missing.jsonl", "later"]]));
  const warnings: string[] = [];
  let paused = false;
  const files = guarded({
    keeps: "app",
    async list(folder, owner, also) {
      if (paused) {
        assert.equal(owner, undefined);
        assert.equal(also, "private/log");
        return [];
      }
      if (owner) throw Object.assign(new Error("staging cleanup"), { code: "EACCES" });
      return [{ path: folder + "/earlier.jsonl", bytes: 3, changed: 0 }];
    },
    async read(path) { if (path.endsWith("missing.jsonl")) return undefined; return "old"; },
    async write() { throw Object.assign(new Error("folder"), { code: "EROFS" }); },
    async remove() { throw new Error("no removal expected"); },
  }, () => true, text => warnings.push(text.en), () => paused);
  const disk = await recover(files, local, () => assert.fail());
  paused = true;
  await disk.list("log", 1, "private/log");
  paused = false;
  assert.equal((await disk.list("log", 1))[0]?.path, "log/earlier.jsonl");
  assert.equal(await disk.read("log/earlier.jsonl"), "old");
  assert.equal((await local.read(["recover/log/missing.jsonl"])).get("recover/log/missing.jsonl"), "later");
  assert.equal(warnings.length, 2);
  assert.ok(warnings.every(text => text.includes("write access")));
});

test("without persistent storage device-only private files cannot be reported as saved", async () => {
  const local = projection();
  for (const key of ["private/log/one.jsonl", "private/files/one.jpg", "private/conflicts/one.json"]) {
    await assert.rejects(local.write(new Map([[key, "unsaved"]])), /device storage/);
    assert.equal((await local.read([key])).has(key), false);
  }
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
