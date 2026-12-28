import { strict as assert } from "node:assert";
import { cp, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Orbit } from "../../../src/kernel/index.ts";
import { computer, exists } from "../../../src/platform/desktop/disk.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { type Disk, type Storage } from "../../../src/platform/host/disk.ts";
import { kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { choose, type Location } from "../../../src/platform/host/location.ts";
import { owner } from "../../../src/platform/host/owner.ts";
import { offline, projection, recover } from "../../../src/platform/host/storage.ts";
import { Time } from "../../kernel/store/disk.ts";
import { changeTask, createTask, tasks } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

test("an unmounted original vault's stale backup cannot steal its image and orphan later edits", async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-backup-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  const vaultA = join(root, "drive/VaultA");
  const vaultB = join(root, "local/BackupB");
  const unmountedA = join(root, "unmounted/VaultA");
  await mkdir(vaultA, { recursive: true });

  const db = new Map<string, unknown>();
  const storeFor = (prefix: string) => ({
    async read(keys: readonly string[]) {
      const result = new Map<string, unknown>();
      for (const key of keys) if (db.has(prefix + "/" + key)) result.set(key, structuredClone(db.get(prefix + "/" + key)));
      return result;
    },
    async write(put: ReadonlyMap<string, unknown>, remove: readonly string[] = []) {
      for (const key of remove) db.delete(prefix + "/" + key);
      for (const [key, value] of put) db.set(prefix + "/" + key, structuredClone(value));
    },
    async keys(start: string) {
      const full = prefix + "/" + start;
      return [...db.keys()].filter(key => key.startsWith(full)).map(key => key.slice(prefix.length + 1));
    },
  });

  const folders = storeFor("folders");
  const vaultMarker = random(32);
  async function openVault(vaultPath: string) {
    const files = computer(vaultPath);
    const hasMarker = await exists(join(vaultPath, "Orbit/.vault"));
    const line = hasMarker ? await files.read(".vault") : vaultMarker;
    if (!hasMarker) await files.write(".vault", line);
    const key = "computer/" + line;
    const known = ((await folders.read([key])).get(key) as Location[] | undefined) ?? [];
    const current = await choose(known, vaultPath, exists);
    if (!known.includes(current)) {
      await folders.write(new Map([[key, [...known.filter(old => old.image !== current.image), current]]]));
    }
    const local = storeFor(current.image);
    const identity = await device(local);
    const disk: Disk = { ...files, watch() {} };
    const host: Host = { random, hash, local, ...offline(disk), device: identity, clock: new Time(), lacks: null, form: "computer" };
    const orbit = await Orbit.open(kernel(host), modules, new Device(new World(), modules).setup());
    await orbit.settled;
    await orbit.store.load(tasks);
    return { orbit, host, local, image: current.image };
  }

  const a1 = await openVault(vaultA);
  const first = await a1.orbit.me.call(createTask, { title: "Before backup" });
  await a1.local.write(new Map([["draft/note", "keep"]]));
  await a1.orbit.close();

  await cp(vaultA, vaultB, { recursive: true });

  const a2 = await openVault(vaultA);
  await a2.orbit.me.call(changeTask, { id: first.out.id, title: "After backup" });
  await a2.orbit.close();

  await mkdir(join(root, "unmounted"), { recursive: true });
  await rename(vaultA, unmountedA);

  const b1 = await openVault(vaultB);
  await b1.orbit.me.call(changeTask, { id: first.out.id, title: "Edited in backup" });
  await b1.orbit.close();

  const freshLocal = storeFor("fresh");
  const freshHost: Host = {
    random, hash, local: freshLocal, ...offline({ ...computer(vaultB), watch() {} }),
    device: await device(freshLocal), clock: new Time(), lacks: null, form: "computer",
  };
  const freshB = await Orbit.open(kernel(freshHost), modules, new Device(new World(), modules).setup());
  await freshB.settled;
  await freshB.store.load(tasks);
  const freshTitle = freshB.me.get(tasks, first.out.id)?.title;
  const freshMissing = (await freshB.health()).missing.length;
  await freshB.close();

  await rename(unmountedA, vaultA);
  const a3 = await openVault(vaultA);
  const restoredDraft = (await a3.local.read(["draft/note"])).get("draft/note");
  const keptId = a3.host.device.id;
  await a3.orbit.close();

  assert.equal(freshTitle, "Edited in backup");
  assert.equal(freshMissing, 0);
  assert.equal(keptId, a1.host.device.id);
  assert.equal(restoredDraft, "keep");
});

test("a phone copy cannot silently take over the original image and drain its recovery queue", async () => {
  const sharedLocal = projection();
  const filesA = new Map<string, string>();
  const filesB = new Map<string, string>();
  const wrap = (map: Map<string, string>): Storage => ({
    keeps: "app",
    async list() { return [...map.keys()].map(path => ({ path, bytes: Buffer.byteLength(map.get(path)!), changed: 1 })); },
    async read(path) {
      const value = map.get(path);
      if (value === undefined) throw new Error("ENOENT " + path);
      return value;
    },
    async write(path, text) { map.set(path, text); },
    async remove(path) { map.delete(path); },
  });
  const storageA = await recover(wrap(filesA), sharedLocal, () => {});
  await storageA.write("log/devA/act1.jsonl", "unconfirmed-on-A\n");
  filesA.delete("log/devA/act1.jsonl");
  const copyChoice = await choose([{ folder: "appA", image: "img1", retired: [] }], "appB");
  if (copyChoice.image === "img1") await recover(wrap(filesB), sharedLocal, () => {});
  assert.equal(filesB.has("log/devA/act1.jsonl"), false);
  assert.equal((await sharedLocal.keys("recover/")).length, 1);
});

test("aborting startup does not hang when opening the profile IndexedDB is blocked", async t => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const request: Record<string, unknown> = {};
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    value: {
      open() {
        queueMicrotask(() => { (request.onblocked as (() => void) | undefined)?.(); });
        return request;
      },
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, "indexedDB", previous);
    else delete (globalThis as { indexedDB?: unknown }).indexedDB;
  });

  const controller = new AbortController();
  const storage: Storage = {
    keeps: "power",
    async list() { return []; },
    async read() { return "a".repeat(32); },
    async write() {},
    async remove() {},
  };
  const notices: string[] = [];
  const opening = owner({ folder: "/vault", files: storage, here: async () => true }, controller.signal, words => notices.push(words.en));
  await Promise.resolve();
  controller.abort();
  await assert.rejects(opening, { name: "AbortError" });
  assert.match(notices.join(" "), /blocked/i);
  let closed = false;
  request.result = { close() { closed = true; } };
  (request.onsuccess as () => void)();
  assert.equal(closed, true);
});

test("on a phone an unreadable recovery entry cannot block startup from reading earlier records", async () => {
  const lockedLocal = projection();
  await lockedLocal.write(new Map([["recover/log/dev/locked.jsonl", "later\n"]]));
  const lockedStorage: Storage = {
    keeps: "app",
    async list() { return [{ path: "log/dev/earlier.jsonl", bytes: 4, changed: 1 }]; },
    async read(path) {
      if (path.endsWith("locked.jsonl")) throw Object.assign(new Error("EACCES"), { code: "EACCES" });
      return "old\n";
    },
    async write() {},
    async remove() {},
  };
  const recovered = await recover(lockedStorage, lockedLocal, () => {});
  assert.equal(await recovered.read("log/dev/earlier.jsonl"), "old\n");
});

test("on a phone a local mirror failure after disk write cannot reject while leaving the act on disk", async () => {
  const diskFiles = new Map<string, string>();
  const failingLocal = {
    async read() { return new Map<string, unknown>(); },
    async keys() { return []; },
    async write() { throw new DOMException("QuotaExceeded", "QuotaExceededError"); },
  };
  const phoneDisk = await recover({
    keeps: "app",
    async list() { return [...diskFiles.keys()].map(path => ({ path, bytes: diskFiles.get(path)!.length, changed: 1 })); },
    async read(path) {
      const value = diskFiles.get(path);
      if (value === undefined) throw new Error("ENOENT " + path);
      return value;
    },
    async write(path, text) { diskFiles.set(path, text); },
    async remove(path) { diskFiles.delete(path); },
  }, failingLocal, () => {});
  let rejected = false;
  try { await phoneDisk.write("log/dev/published.jsonl", "act\n"); }
  catch { rejected = true; }
  assert.equal(rejected && diskFiles.has("log/dev/published.jsonl"), false);
});

test("an app-only phone without a carrier cannot retire older durable files after only a cached readback", async () => {
  const stored = new Map<string, string>();
  const raw: Disk = {
    keeps: "app",
    async list() { return []; },
    async read(path) {
      const text = stored.get(path);
      if (text === undefined) throw new Error("ENOENT " + path);
      return text;
    },
    async write(path, text) { stored.set(path, text); },
    async remove(path) { stored.delete(path); },
    watch() {},
  };
  const { disk, carrier } = offline(raw);
  const path = "log/dev/joined.0123456789abcdef0123.jsonl";
  const text = "act-line\n";
  await disk.write(path, text);
  await disk.read(path);
  const piece = { path, bytes: Buffer.byteLength(text), sum: (await hash(text)).slice(0, 20) };
  assert.notEqual(carrier.arrived(piece), "yes");
});
