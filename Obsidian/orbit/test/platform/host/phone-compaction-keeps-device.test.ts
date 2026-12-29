import { strict as assert } from "node:assert";
import { test } from "node:test";
import { Orbit } from "../../../src/kernel/index.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { phone, type Disk } from "../../../src/platform/host/disk.ts";
import { kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { register } from "../../../src/platform/host/location.ts";
import { recover } from "../../../src/platform/host/storage.ts";
import { Time } from "../../kernel/store/disk.ts";
import { createTask, tasks } from "../../kit/world/contracts/tasks.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

function memoryAdapter() {
  const files = new Map<string, { text: string; mtime: number }>();
  const folders = new Set<string>(["Orbit"]);
  return {
    files,
    async stat(path: string) {
      const file = files.get(path);
      if (file) return { type: "file" as const, size: Buffer.byteLength(file.text), mtime: file.mtime, ctime: file.mtime };
      if (folders.has(path)) return { type: "folder" as const, size: 0, mtime: 0, ctime: 0 };
      return null;
    },
    async list(dir: string) {
      const prefix = dir ? dir + "/" : "";
      const outFiles: string[] = [], outFolders = new Set<string>();
      for (const path of files.keys()) {
        if (!path.startsWith(prefix)) continue;
        const rest = path.slice(prefix.length);
        if (!rest.includes("/")) outFiles.push(path);
        else outFolders.add(prefix + rest.split("/")[0]);
      }
      for (const folder of folders) {
        if (!folder.startsWith(prefix)) continue;
        const rest = folder.slice(prefix.length);
        if (rest && !rest.includes("/")) outFolders.add(folder);
      }
      return { files: outFiles, folders: [...outFolders] };
    },
    async read(path: string) {
      const file = files.get(path);
      if (!file) throw new Error("ENOENT " + path);
      return file.text;
    },
    async write(path: string, text: string) {
      const parts = path.split("/");
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join("/"));
      files.set(path, { text, mtime: Date.now() });
    },
    async rename(from: string, to: string) {
      const file = files.get(from);
      if (!file) throw new Error("ENOENT " + from);
      if (files.has(to)) throw new Error("EEXIST " + to);
      files.delete(from);
      files.set(to, file);
    },
    async mkdir(path: string) { folders.add(path); },
    async remove(path: string) { files.delete(path); },
  };
}

function memoryProfile() {
  const db = new Map<string, unknown>();
  return (prefix: string) => ({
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
}

test("a phone keeps its device identity, key and drafts after log compaction retires its first file", { tags: ["store.device-id"] }, async () => {
  const adapter = memoryAdapter(), storeFor = memoryProfile(), index = storeFor("folders");
  const clock = new Time(), signal = new AbortController().signal, appId = "phone-vault-01";
  const carrier = { kind: "obsidian-sync" as const, most: 5_000_000, carries: () => ({ yes: true as const }), arrived: () => "yes" as const, nudge() {} };

  async function openPhone() {
    const raw = phone(adapter);
    const reg = await register(index, { folder: appId }, await raw.devices(), signal, raw.read);
    const local = storeFor(reg.image);
    const files = await recover(raw, local, () => {});
    const identity = await device(local);
    await reg.remember(identity.id);
    const disk: Disk = {
      ...files,
      watch() {},
      async write(path, text) {
        await files.write(path, text);
        await reg.written(path, text);
      },
    };
    const host: Host = { random, hash, local, disk, carrier, device: identity, clock, lacks: null, form: "phone" };
    const orbit = await Orbit.open(kernel(host), modules, new Device(new World(), modules).setup());
    await orbit.settled;
    await orbit.store.load(tasks);
    return { orbit, local, reg, deviceId: identity.id, key: identity.key };
  }

  const run1 = await openPhone();
  await run1.local.write(new Map([["draft/morning", "unsent phone note"]]));
  for (let i = 0; i < 16; i++) await run1.orbit.me.call(createTask, { title: "Phone task " + i });
  await run1.orbit.store.saveNow();
  await run1.orbit.close();

  const joined = [...adapter.files.keys()].filter(path => path.includes("/joined."));
  assert.equal(joined.length, 1);

  clock.advance(2 * 3_600_000);
  const run2 = await openPhone();
  assert.equal(run2.deviceId, run1.deviceId);
  await run2.orbit.store.saveNow();
  await run2.orbit.close();

  const remainingSmall = [...adapter.files.keys()].filter(path => path.startsWith("Orbit/log/" + run1.deviceId + "/") && !path.includes("/joined."));
  assert.equal(remainingSmall.length, 0);

  const run3 = await openPhone();
  const keptDraft = (await run3.local.read(["draft/morning"])).get("draft/morning");
  await run3.orbit.close();

  assert.equal(run3.reg.offer, undefined);
  assert.equal(run3.deviceId, run1.deviceId);
  assert.equal(run3.key, run1.key);
  assert.equal(keptDraft, "unsent phone note");
});
