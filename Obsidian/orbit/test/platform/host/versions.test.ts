import { deepStrictEqual, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import type { App } from "obsidian";
import { protection } from "../../../src/platform/host/protection.ts";
import { World } from "../../kit/world/world.ts";
import type { Local } from "../../../src/platform/host/local.ts";
import { keepVersion, listVersions, readVersion } from "../../../src/platform/host/versions.ts";

const day = 86_400_000;
const path = "笔记/一.md", first = Uint8Array.of(0, 255, 128), second = Uint8Array.of(1, 2, 3);
function profile() {
  const data = new Map<string, unknown>();
  const local: Local = {
    async read(keys) { return structuredClone(new Map(keys.filter(key => data.has(key)).map(key => [key, data.get(key)]))); },
    async write(put, remove = []) {
      for (const key of remove) data.delete(key);
      for (const [key, value] of structuredClone(put)) data.set(key, value);
    },
    async keys(prefix) { return [...data.keys()].filter(key => key.startsWith(prefix)); },
  };
  return { local, data };
}

test("a restore keeps the current file first, even when another edit wins or the disk fills", { tags: ["guard.kept-versions"] }, async () => {
  const { local } = profile(), world = new World(), file = { path }, signal = new AbortController().signal;
  const encode = (text: string) => new TextEncoder().encode(text);
  let text = "present", competing = false, ignored = false;
  const app = {
    metadataCache: { isUserIgnored: () => ignored },
    workspace: { getLeavesOfType: () => [] },
    vault: {
      getFileByPath: () => file,
      adapter: { exists: async () => true, readBinary: async () => encode(text).buffer },
      process: async (_file: unknown, work: (source: string) => string) => {
        if (competing) text = "later";
        text = work(text);
      },
    },
  } as unknown as App;
  const host = protection(app, () => local, () => world.now, () => false);
  await host.keep(path, encode("original"), "carrier");
  const id = (await host.list(0)).versions[0]!.id;
  strictEqual(atob((await host.show(id, 2)).base64), "iginal");
  strictEqual((await host.show(id, 0)).text, "original");
  ignored = true;
  await rejects(host.restore(id, signal), { code: "forbidden" });
  ignored = false;
  const write = local.write;
  local.write = async () => { throw new Error("full"); };
  await rejects(host.restore(id, signal), { code: "full" });
  strictEqual(text, "present");
  local.write = write;
  competing = true;
  await rejects(host.restore(id, signal), { code: "changed" });
  strictEqual(text, "later");
  competing = false;
  await host.restore(id, signal);
  strictEqual(text, "original");
  const files = await host.list(0);
  const copies = await Promise.all(files.versions.filter(v => v.reason === "restore").map(v => host.show(v.id, 0)));
  deepStrictEqual(copies.map(c => atob(c.base64)).sort(), ["later", "present"]);
});

test("a multi-part binary version returns to a missing file and can replace a different binary", { tags: ["guard.kept-versions"] }, async () => {
  const { local } = profile(), world = new World(), path = "file.bin", signal = new AbortController().signal;
  const original = new Uint8Array(49155).fill(255), file = { path };
  let disk: Uint8Array | undefined;
  const write = async (_target: unknown, bytes: ArrayBuffer) => { disk = new Uint8Array(bytes); };
  const app = { vault: {
    getFileByPath: () => disk ? file : null, createBinary: write, modifyBinary: write,
    adapter: { exists: async () => !!disk, readBinary: async () => disk!.slice().buffer },
  } } as unknown as App;
  const host = protection(app, () => local, () => world.now, () => false);
  await host.keep(path, original, "carrier");
  const id = (await host.list(0)).versions[0]!.id;
  const chunk = await host.show(id, 0);
  strictEqual(chunk.text, null);
  strictEqual(atob(chunk.base64).length, 49152);
  strictEqual(atob((await host.show(id, 49152)).base64).length, 3);
  await host.restore(id, signal);
  deepStrictEqual(disk, original);
  disk = first;
  await host.restore(id, signal);
  deepStrictEqual(disk, original);
  const kept = (await host.list(0)).versions.find(v => v.reason === "restore")!;
  deepStrictEqual((await readVersion(local, kept.id, world.now)).bytes, first);
});

test("the list and restore can read a copy kept by takeover before the host was upgraded", { tags: ["guard.kept-versions"] }, async () => {
  const { local, data } = profile(), { now } = new World();
  await keepVersion(local, ".obsidian/hotkeys.json", first, "takeover", now);
  const id = (await listVersions(local, now)).versions[0]!.id;
  data.set("private/bytes/" + id, first);
  deepStrictEqual((await readVersion(local, id, now)).bytes, first);
});

test("a clock jump cannot erase the other copies or leave a version inaccessible under its original id", { tags: ["guard.kept-versions"] }, async () => {
  const { now } = new World(), { local } = profile();
  await keepVersion(local, path, first, "module", now);
  const id = (await listVersions(local, now)).versions[0]!.id;
  await keepVersion(local, "x", second, "module", now + 365 * day);
  strictEqual((await listVersions(local, now + 365 * day + 1)).count, 2);
  let versions = (await listVersions(local, now + 1000)).versions;
  strictEqual(versions.length, 2);
  ok(versions.every(version => Date.parse(version.at) <= now + 1000));
  deepStrictEqual((await readVersion(local, id, now + 1000)).bytes, first);
  await keepVersion(local, "y", second, "module", Date.UTC(2001, 0, 1));
  versions = (await listVersions(local, now + 2000)).versions;
  strictEqual(versions.length, 3);
  strictEqual(versions.find(v => v.path === "y")!.at, new Date(now + 2000).toISOString());
  strictEqual((await listVersions(local, now + 2000 + 30 * day)).count, 0);
});

test("a restart keeps the exact bytes for thirty days, with no copy on a second device", { tags: ["guard.kept-versions"] }, async () => {
  const { local, data } = profile(), { now } = new World();
  await keepVersion(local, path, first, "carrier", now);
  await keepVersion(local, path, new Uint8Array(), "takeover", now + 1);
  const restarted = { ...local };
  const { versions } = await listVersions(restarted, now + 30 * day - 1);
  deepStrictEqual(versions.map(({ id, ...info }) => info), [
    { path, reason: "takeover", at: new Date(now + 1).toISOString(), bytes: 0 },
    { path, reason: "carrier", at: new Date(now).toISOString(), bytes: first.length },
  ]);
  const id = versions[1]!.id;
  deepStrictEqual((await readVersion(restarted, id, now)).bytes, first);
  await rejects(readVersion(profile().local, id, now), { code: "missing" });
  await rejects(readVersion(restarted, "device", now), { code: "missing" });
  await rejects(readVersion(restarted, id, now + 30 * day), { code: "missing" });
  strictEqual((await listVersions(restarted, now + 30 * day)).versions.length, 1);
  strictEqual([...data.keys()].some(key => key.includes(id)), false);
});

test("two windows compete for the last space; only a committed copy permits replacement", { tags: ["guard.kept-versions"] }, async () => {
  const { local } = profile(), { now } = new World();
  const writes: string[] = [];
  const change = async (file: string, bytes: Uint8Array) => {
    await keepVersion({ ...local }, file, bytes, "module", now, 4);
    writes.push(file);
  };
  const both = await Promise.allSettled([change(path, first), change("other", second)]);
  strictEqual(writes.length, 1);
  strictEqual(both.find(result => result.status === "rejected")?.reason.code, "full");
  const listed = await listVersions(local, now);
  deepStrictEqual(listed.versions.map(v => v.path), writes);
  await keepVersion(local, path, first, "restore", now + 30 * day, 4);
  strictEqual((await listVersions(local, now + 30 * day)).versions[0]!.reason, "restore");
});

test("a disk failure before commit leaves no receipt, and the original stays put", { tags: ["guard.kept-versions"] }, async () => {
  const { local } = profile(), { now } = new World();
  const full = { ...local, async write() { throw new DOMException("Full", "QuotaExceededError"); } };
  let file = first;
  await rejects(async () => {
    await keepVersion(full, path, file, "merge", now);
    file = second;
  }, { code: "full" });
  deepStrictEqual(file, first);
  strictEqual((await listVersions(local, now)).versions.length, 0);
});
