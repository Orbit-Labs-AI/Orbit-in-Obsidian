import { deepStrictEqual, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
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
