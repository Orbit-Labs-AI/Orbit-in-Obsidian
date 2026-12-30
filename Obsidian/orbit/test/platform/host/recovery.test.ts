import { strict as assert } from "node:assert";
import { chmod, mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Orbit, collection, contract, implement, text, type Module } from "../../../src/kernel/index.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { phone, watched, type Storage } from "../../../src/platform/host/disk.ts";
import { kernel } from "../../../src/platform/host/kernel.ts";
import { guarded, offline, projection, recover } from "../../../src/platform/host/storage.ts";

function phoneFiles(files: Map<string, string>): Storage {
  const storage: Storage = {
    keeps: "app",
    async read(path) { return files.get(path); },
    async write(path, text) { files.set(path, text); },
    async remove(path) { files.delete(path); },
    async list() { return []; },
  };
  return storage;
}

test("a phone recovers a missing act after restart, but never replaces a changed one", { tags: ["host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), local = projection();
  let warnings = 0;
  const storage = phoneFiles(files);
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
  }, () => true, text => warnings.push(text.en), { paused: () => paused });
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

for (const folder of ["log", "private/log"]) test("before publishing in " + folder + " the device can recover the entire record even if it dies at rename", { tags: ["host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), storage = phoneFiles(files), local = projection();
  const path = folder + "/me/one.jsonl", key = "recover/" + path, text = "新内容\n";
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const disk = await recover({ ...storage, async write(name, data) {
    entered.resolve();
    await release.promise;
    files.set(name, data);
  } }, local, () => assert.fail(), "solo");
  const write = disk.write(path, text);
  await entered.promise;
  const before = (await local.read([key])).get(key);
  release.resolve();
  await write;
  assert.equal(before, text);
  files.clear();
  await recover(storage, local, () => assert.fail(), "solo");
  assert.equal(files.get(path), text);
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a quota refusal keeps earlier drafts and publishes no log, even on the next start", { tags: ["store.drafts", "host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), storage = phoneFiles(files), local = projection();
  await local.write(new Map([["draft", "previous edit"]]));
  const quota = new DOMException("full", "QuotaExceededError");
  const disk = await recover({ ...storage }, { ...local, async write() { throw quota; } }, () => {}, "team", () => {});
  await assert.rejects(disk.write("log/me/one.jsonl", "unconfirmed"), { name: "QuotaExceededError" });
  assert.equal(files.size, 0);
  await recover(storage, local, () => assert.fail());
  assert.equal((await local.read(["draft"])).get("draft"), "previous edit");
  assert.equal(files.size, 0);
});

test("a definite primary failure clears only the attempted copy; a completed rename must not trigger discard", { tags: ["host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), storage = phoneFiles(files), local = projection(), path = "log/me/one.jsonl";
  let published = false;
  const disk = await recover({ ...storage, async write(name, data) {
    if (published) files.set(name, data);
    throw new Error("interrupted");
  } }, local, () => {});
  await assert.rejects(disk.write(path, "not published"), /interrupted/);
  assert.deepEqual(await local.keys("recover/"), []);
  published = true;
  await disk.write(path, "published");
  assert.equal((await local.read(["recover/" + path])).get("recover/" + path), "published");
  await recover(storage, local, () => assert.fail());
  assert.equal(files.get(path), "published");
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a cut can be mended, a different intact record or altered local proof is never overwritten or published", { tags: ["host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), storage = phoneFiles(files), local = projection(), text = "first line\nsecond line\n";
  const path = "log/me/abcdefghijkl-1-1." + (await hash(text)).slice(0, 20) + ".jsonl", key = "recover/" + path;
  let warnings = 0;
  const open = () => recover(storage, local, () => { warnings++; });
  await (await open()).write(path, text);
  files.set(path, "different record\n");
  await open();
  assert.equal(files.get(path), "different record\n");
  assert.equal((await local.read([key])).get(key), text);
  files.delete(path);
  await local.write(new Map([[key, "corrupted"]]));
  await open();
  assert.equal(files.has(path), false);
  assert.equal(warnings, 2);
  assert.deepEqual(await local.keys("recover/"), [key]);
  await local.write(new Map([[key, text]]));
  files.set(path, text.slice(0, 8));
  await open();
  assert.equal(files.get(path), text);
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a verification interruption keeps its proof for a later start without publishing twice", { tags: ["host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), storage = phoneFiles(files), local = projection(), path = "log/me/update.jsonl";
  await (await recover(storage, local, () => assert.fail())).write(path, "saved");
  files.clear();
  let writes = 0, warnings = 0;
  const restart = async (offline: boolean) => recover({ ...storage,
    async write(name, text) { writes++; await storage.write(name, text); },
    async read(name) {
      if (offline && files.has(name)) throw new Error("offline");
      return storage.read(name);
    },
  }, local, () => { warnings++; });
  await restart(true);
  assert.equal(warnings, 1);
  assert.deepEqual(await local.keys("recover/"), ["recover/" + path]);
  await restart(false);
  assert.equal(writes, 1);
  assert.deepEqual(await local.keys("recover/"), []);
});

test("a power-capable disk keeps its pre-write proof when folder flush or proof cleanup fails", { tags: ["host.atomic-write"] }, async () => {
  const files = new Map<string, string>(), local = projection(), storage = phoneFiles(files);
  const path = "log/me/one.jsonl", key = "recover/" + path, notices: string[] = [];
  let flush = false, cleanup = false;
  const disk = await recover({ ...storage, keeps: "power", async write(name, text) {
    assert.equal((await local.read([key])).get(key), text);
    files.set(name, text);
    if (!flush) throw new Error("folder not flushed");
  } }, { ...local, async write(put, remove) {
    if (remove?.length && !cleanup) throw new Error("device storage closed");
    return local.write(put, remove);
  } }, () => assert.fail(), "team", words => notices.push(words.en));
  await disk.write(path, "confirmed bytes");
  assert.deepEqual(await local.keys("recover/"), [key]);
  flush = true;
  await disk.write(path, "confirmed bytes");
  assert.equal(notices.length, 1);
  assert.deepEqual(await local.keys("recover/"), [key]);
  cleanup = true;
  await disk.write(path, "confirmed bytes");
  assert.deepEqual(await local.keys("recover/"), []);
  assert.equal(files.get(path), "confirmed bytes");
});

test("a write that fails before touching disk under chmod 000 clears its recovery copy and never resurrects on restart", { tags: ["host.atomic-write", "store.atomic-staging"] }, async t => {
  const items = collection({ id: "rec.items", feature: "rec.items", key: { id: text(80) }, fields: { title: text(200) } });
  const part = contract({ id: "rec", name: { en: "Rec", zh: "恢复" }, what: { en: "Rec", zh: "恢复" }, collections: [items] });
  const mod: Module = { of: part, load: async () => ({ default: implement(part, () => ({})) }) };
  const noopClock = { now: () => 1_700_000_000_000, wait: async () => {}, woke: () => {}, frame: () => Promise.resolve(), idle: () => Promise.resolve() };
  const root = await mkdtemp(join(tmpdir(), "orbit-rec-b2-"));
  const localMem = projection();
  let devDir = "";
  t.after(async () => {
    if (devDir) await chmod(devDir, 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });
  async function openOnce() {
    const raw = computer(root, undefined, { wait: async () => {} });
    const rec = await recover(guarded(raw, () => true, () => {}), localMem, () => {}, "solo", () => {});
    const disk = watched(rec, noopClock, () => {});
    const dev = await device(localMem);
    const orbit = await Orbit.open(kernel({
      person: { id: "alice", name: "Alice" }, disk, carrier: offline(disk).carrier, local: localMem, device: dev,
      clock: noopClock, lacks: null, form: "computer", hash, random,
    }), [mod], { workspace: { kind: "solo", name: "Vault" }, person: "alice", language: "en" });
    await orbit.settled;
    await orbit.store.load(items);
    return { orbit, dev };
  }
  const s1 = await openOnce();
  await s1.orbit.store.commit({ by: { person: "alice" }, via: "window", op: "rec.create", do: [s1.orbit.store.table(items).change("t-1", { title: "Original" }, true)] });
  devDir = join(root, "Orbit-Ob", "log", s1.dev.id);
  const before = await readdir(devDir);
  await chmod(devDir, 0o000);
  await assert.rejects(
    s1.orbit.store.commit({ by: { person: "alice" }, via: "window", op: "rec.create", do: [s1.orbit.store.table(items).change("t-fail", { title: "Failed" }, true)] }),
    { code: "failed" },
  );
  assert.deepEqual(await localMem.keys("recover/"), []);
  await chmod(devDir, 0o755);
  assert.deepEqual(await readdir(devDir), before);
  await s1.orbit.store.commit({ by: { person: "alice" }, via: "window", op: "rec.create", do: [s1.orbit.store.table(items).change("t-2", { title: "Replacement" }, true)] });
  await s1.orbit.close();

  const s2 = await openOnce();
  assert.equal(s2.orbit.store.table(items).get("t-fail"), undefined);
  assert.deepEqual([...s2.orbit.store.table(items).all()].map(r => r.id).sort(), ["t-1", "t-2"]);
  await s2.orbit.close();
});

test("recover.write checks write permission before persisting recover/ when paused or read-only", { tags: ["host.atomic-write"] }, async () => {
  const localMem = projection();
  const writes: string[] = [];
  const spyLocal = {
    ...localMem,
    async write(put: ReadonlyMap<string, unknown>, remove?: readonly string[]) {
      for (const k of put.keys()) writes.push("put:" + k);
      return localMem.write(put, remove);
    },
  };
  const emptyPhone = phone({
    async stat() { return null; },
    async list() { return { files: [], folders: [] }; },
    async read() { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); },
    async write() {},
    async rename() {},
    async mkdir() {},
    async remove() {},
  });
  const pausedGuard = guarded(emptyPhone, () => true, () => {}, { paused: () => true });
  const pausedRec = await recover(pausedGuard, spyLocal, () => {}, "solo", () => {});
  await assert.rejects(pausedRec.write("log/dev/a.jsonl", "refused"), { code: "read-only" });
  const readonlyGuard = guarded(emptyPhone, () => false, () => {});
  const readonlyRec = await recover(readonlyGuard, spyLocal, () => {}, "solo", () => {});
  await assert.rejects(readonlyRec.write("log/dev/a.jsonl", "refused"));
  assert.deepEqual(writes, []);
});
