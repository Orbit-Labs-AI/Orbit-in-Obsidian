import assert from "node:assert/strict";
import { test } from "node:test";
import { renderStoreReadme } from "../../../src/contracts/store-pages.ts";
import { hash } from "../../../src/platform/host/device.ts";
import { phone } from "../../../src/platform/host/disk.ts";
import { projection } from "../../../src/platform/host/storage.ts";

function vault(files: Map<string, string>) {
  const dirs = new Set<string>();
  const addParents = (path: string) => {
    for (let at = path.indexOf("/"); at !== -1; at = path.indexOf("/", at + 1)) dirs.add(path.slice(0, at));
  };
  for (const path of files.keys()) addParents(path);
  return {
    files, dirs,
    put(path: string, text: string) { addParents(path); files.set(path, text); },
    async stat(path: string) {
      if (!files.has(path) && !dirs.has(path)) return null;
      return { type: files.has(path) ? "file" as const : "folder" as const, size: files.get(path)?.length ?? 0, mtime: 1, ctime: 1 };
    },
    async list(dir: string) {
      const within = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/"))) === dir;
      return { files: [...files.keys()].filter(within), folders: [...dirs].filter(within) };
    },
    async mkdir(dir: string) { dirs.add(dir); },
    async read(path: string) { return files.get(path)!; },
    async write(path: string, text: string) { files.set(path, text); },
    async remove(path: string) { files.delete(path); },
    async rename(from: string, to: string) {
      if (files.has(to) || dirs.has(to)) throw new Error("Destination file already exists!");
      files.set(to, files.get(from)!);
      files.delete(from);
    },
  };
}

async function previousLog() {
  const act = JSON.stringify({ v: 1, act: "abcdefghijkl.1", n: 1, at: "2026-12-01", by: { person: "ada" }, device: "me", via: "window", op: "test", do: [] }) + "\n";
  const log = act + JSON.stringify({ seal: "", of: 1, sum: (await hash(act)).slice(0, 20) }) + "\n";
  const path = "log/me/abcdefghijkl-1-1." + (await hash(log)).slice(0, 20) + ".jsonl";
  return { path, log };
}

test("a second device never re-imports deleted or compacted legacy logs and gets no false collision", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const source = "Orbit/" + path, target = "Orbit-Ob/" + path;
  const privateSource = "Orbit/private/" + path, privateTarget = "Orbit-Ob/private/" + path;
  const files = new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    [source, log],
    [privateSource, log],
  ]);
  const adapter = vault(files);
  const first: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => first.push(words.en), () => {}, () => true);
  assert.equal(files.get(target), log);
  assert.equal(files.get(privateTarget), log);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("solo"));
  assert.deepEqual(first, []);

  files.delete(target);
  files.delete(privateTarget);
  adapter.put("Orbit-Ob/README.md", renderStoreReadme("team"));
  const second: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => second.push(words.en), () => {}, () => true);
  assert.equal(files.has(target), false);
  assert.equal(files.has(privateTarget), false);
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));
  assert.equal(files.get(source), log);
  assert.equal(files.get(privateSource), log);
  assert.deepEqual(second, []);
});

test("a device holding the old local completion marker records the vault receipt for later devices", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const source = "Orbit/" + path, target = "Orbit-Ob/" + path;
  const files = new Map([[source, log]]);
  const adapter = vault(files);
  const oldDevice = projection();
  await oldDevice.write(new Map([["migration/orbit-ob/1", { collisions: ["private/conflicts/secret-note-42.json"], warned: ["private/log/me/abcdefghijkl-1-1.9aff6d12a77c1a6eb869.jsonl"] }]]));
  await phone(adapter).migrateRoot(oldDevice, () => assert.fail("unexpected notice"), () => {}, () => true);
  assert.equal(files.has(target), false);
  assert.equal(files.get("Orbit-Ob/migration/orbit-ob/1"), '{"schema":1}\n');

  const second: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => second.push(words.en), () => {}, () => true);
  assert.equal(files.has(target), false);
  assert.deepEqual(second, []);
});

test("the shared receipt never skips a device's own local private migration", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const source = "Orbit/private/" + path, target = "Orbit-Ob/private/" + path;
  const files = new Map([["Orbit/README.md", renderStoreReadme("solo")], [source, log]]);
  const adapter = vault(files);
  await phone(adapter).migrateRoot(projection(), () => {}, () => {}, path => !path.includes("private/"));
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("solo"));
  assert.equal(files.get("Orbit-Ob/migration/orbit-ob/1"), '{"schema":1}\n');
  assert.equal(files.get("Orbit-Ob/private/migration/orbit-ob/1"), undefined);
  assert.equal(files.has(target), false);

  adapter.put("Orbit-Ob/README.md", renderStoreReadme("team"));
  const notices: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => notices.push(words.en), () => {}, () => true);
  assert.equal(files.get(target), log);
  assert.equal(files.get("Orbit-Ob/private/migration/orbit-ob/1"), '{"schema":1}\n');
  assert.equal(files.get("Orbit-Ob/README.md"), renderStoreReadme("team"));
  assert.deepEqual(notices, []);
});

test("migration receipts have a fixed content-free body", { tags: ["store.locate-folder"] }, async () => {
  const { path, log } = await previousLog();
  const secret = "secret-note-42.json";
  const conflict = JSON.stringify({ schema: 1, id: "secret-note-42", path: "N.md", kind: "text", at: 1, from: 0, to: 1, base: "a", ours: "b", theirs: "c" });
  const partial = log + '{"v":1';
  const files = new Map([
    ["Orbit/README.md", renderStoreReadme("solo")],
    ["Orbit/private/" + path, partial],
    ["Orbit/private/conflicts/" + secret, conflict],
    ["Orbit-Ob/private/conflicts/" + secret, "different"],
  ]);
  const adapter = vault(files), notices: string[] = [];
  await phone(adapter).migrateRoot(projection(), words => notices.push(words.en), () => {}, () => true);
  assert.equal(files.get("Orbit-Ob/migration/orbit-ob/1"), '{"schema":1}\n');
  assert.equal(files.get("Orbit-Ob/private/migration/orbit-ob/1"), '{"schema":1}\n');
  assert.equal(files.get("Orbit-Ob/private/log/" + path.slice("log/".length)), partial);
  assert.equal(files.get("Orbit-Ob/private/conflicts/" + secret), "different");
  assert.ok(notices.some(line => line.includes(secret)));
  assert.ok(notices.some(line => line.includes("private/log/")));
});
