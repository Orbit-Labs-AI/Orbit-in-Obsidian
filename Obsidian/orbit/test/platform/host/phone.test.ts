import { strict as assert } from "node:assert";
import { test } from "node:test";
import { privatePath } from "../../../src/kernel/store/private.ts";
import { pathPrivacy } from "../../../src/contracts/guard.ts";
import { Time, turn } from "../../kernel/store/disk.ts";
import { hash } from "../../../src/platform/host/device.ts";
import { guarded, projection, recover } from "../../../src/platform/host/storage.ts";
import { partial, phone, watched } from "../../../src/platform/host/disk.ts";

function vault() {
  const dirs = new Set<string>(), files = new Map<string, string>();
  return {
    dirs, files,
    async stat(name: string) {
      if (!dirs.has(name) && !files.has(name)) return null;
      return { type: dirs.has(name) ? "folder" as const : "file" as const, size: files.get(name)?.length ?? 0, mtime: 9, ctime: 2 };
    },
    async list(dir: string) {
      const within = (path: string) => path.slice(0, path.lastIndexOf("/")) === dir;
      return { files: [...files.keys()].filter(within), folders: [...dirs].filter(within) };
    },
    async mkdir(dir: string) { dirs.add(dir); },
    async write(path: string, text: string) { assert.match(path, /^Orbit-Ob\/(?:private\/)?log\/me\/\..+\.part$/); files.set(path, text); },
    async read(path: string) { return files.get(path)!; },
    async rename(from: string, to: string) {
      if (!files.has(from) || files.has(to)) throw new Error("Not a free destination");
      files.set(to, files.get(from)!);
      files.delete(from);
    },
    async remove(path: string) { files.delete(path); },
  };
}

const path = "log/me/a.jsonl", target = "Orbit-Ob/" + path;
const backup = "Orbit-Ob/log/me/" + partial().replace(/\.part$/, ".old.a.jsonl");

test("a phone only publishes by rename and never claims to have flushed a file", { tags: ["host.atomic-write"] }, async () => {
  const adapter = vault(), { files } = adapter, disk = phone(adapter);
  assert.equal(disk.keeps, "app");
  await disk.write(path, "old");
  adapter.rename = async () => { throw new Error("ENOSPC"); };
  await assert.rejects(disk.write(path, "new"), /ENOSPC/);
  assert.equal(await disk.read(path), "old");
  assert.deepEqual([...files.keys()], ["Orbit-Ob/" + path]);
  assert.deepEqual(await disk.list("log"), [{ path, bytes: 3, changed: 9 }]);
  await assert.rejects(disk.write("../outside", "new"));
});

test("both vault roots keep private work out of shared transfers", () => {
  for (const root of ["Orbit", "Orbit-Ob"]) {
    for (const path of [root + "/private/log/me.jsonl", root.toUpperCase() + "\\PRIVATE\\files\\hidden", root + "/private"]) {
      assert.equal(privatePath(path), true);
      assert.equal(pathPrivacy(path, { folder: "", ignored: false }), "private");
    }
    assert.equal(privatePath(root + "/privateer/notes.md"), false);
  }
});

test("the last readable copy survives an aged cloud stub, then retires only after the replacement opens", { tags: ["host.atomic-write", "store.busy-retry"] }, async () => {
  const adapter = vault(), { files, read } = adapter, skipped: string[] = [];
  const disk = phone(adapter, name => skipped.push(name));
  await disk.write(path, "synced");
  files.set(backup, "last readable copy");
  adapter.read = async file => { if (file === target) throw new Error("offline"); return read(file); };
  await disk.list("log", 10);
  assert.equal(files.get(backup), "last readable copy");
  assert.equal(skipped.length, 1);
  await assert.rejects(disk.read(path), /offline/);
  adapter.read = read;
  await disk.list("log", 10);
  assert.equal(files.has(backup), false);
  assert.equal(await disk.read(path), "synced");
});

test("the read-only view of a crash exposes the displaced record without changing the vault", { tags: ["host.atomic-write"] }, async () => {
  const adapter = vault(), { files } = adapter;
  await phone(adapter).write(path, "uninterrupted");
  await adapter.rename(target, backup);
  const reader = guarded(phone(adapter), () => false, () => assert.fail("no writes"));
  assert.deepEqual((await reader.list("log")).map(entry => entry.path), [path]);
  assert.equal(await reader.read(path), "uninterrupted");
  assert.deepEqual([...files.keys()], [backup]);
  const writer = phone(adapter);
  await writer.list("log", 10);
  assert.equal(await writer.read(path), "uninterrupted");
  assert.deepEqual([...files.keys()], [target]);
});

test("a missing stat during an outage does not turn a read failure into a deletion", { tags: ["store.busy-retry"] }, async () => {
  const adapter = vault(), disk = phone(adapter);
  adapter.read = async () => { throw Object.assign(new Error("offline"), { code: "EIO" }); };
  await assert.rejects(disk.read(path), /offline/);
  adapter.read = async () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); };
  assert.equal(await disk.read(path), undefined);
});

for (const cut of ["displacement", "publication", "cleanup"]) test("a phone interrupted after " + cut + " never reports a published save as failed", { tags: ["store.atomic-staging"] }, async () => {
  const adapter = vault(), { files, rename, remove } = adapter;
  const disk = phone(adapter);
  await disk.write(path, "old");
  adapter.rename = async (from, to) => {
    await rename(from, to);
    if (cut === (from === target ? "displacement" : "publication")) throw new Error("interrupted");
  };
  adapter.remove = async name => {
    if (cut === "cleanup" && name.includes(".old.")) throw new Error("interrupted");
    await remove(name);
  };
  if (cut === "displacement") await assert.rejects(disk.write(path, "new"), /interrupted/);
  else await disk.write(path, "new");
  adapter.rename = rename;
  adapter.remove = remove;
  const next = phone(adapter);
  await next.list("log", 10);
  assert.equal(await next.read(path), cut === "displacement" ? "old" : "new");
  assert.deepEqual([...files.keys()], [target]);
});

test("a phone never replaces an edit that arrived during staging, even with the same length and time", { tags: ["store.atomic-staging"] }, async () => {
  const adapter = vault(), { files, write } = adapter, disk = phone(adapter);
  await disk.write(path, "old");
  adapter.write = async (file, text) => { await write(file, text); files.set(target, "新稿件"); };
  await assert.rejects(disk.write(path, "stale"));
  assert.equal(files.get(target), "新稿件");
  assert.deepEqual([...files.keys()], [target]);
});

test("the phone restores a displaced record if the workspace closes during the final check", { tags: ["store.atomic-staging"] }, async () => {
  const adapter = vault(), { rename, files } = adapter;
  await phone(adapter).write(path, "saved");
  const waiting = Promise.withResolvers<void>(), resume = Promise.withResolvers<void>(), warnings: string[] = [];
  let writable = true, paused = false;
  adapter.rename = async (from, to) => {
    await rename(from, to);
    if (from === target) paused = true;
  };
  const disk = guarded(phone(adapter), () => writable, message => warnings.push(message.en), () => {
    if (!paused) return false;
    waiting.resolve();
    return { wait: resume.promise };
  });
  const local = projection(), save = await recover(disk, local, () => assert.fail("unexpected earlier change"), "solo");
  const pending = save.write(path, "not saved");
  await waiting.promise;
  writable = paused = false;
  resume.resolve();
  await assert.rejects(pending, /lost access/);
  assert.equal(warnings.length, 1);
  assert.deepEqual([...files], [[target, "saved"]]);
  const next = await recover(phone(adapter), local, () => assert.fail("no replay on reopening"), "solo");
  assert.equal(await next.read(path), "saved");
});

test("two writes to the same phone record stage and publish in order", { tags: ["host.atomic-write"] }, async () => {
  const adapter = vault(), { files, write } = adapter, disk = phone(adapter);
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>(), staged: string[] = [];
  adapter.write = async (file, text) => {
    staged.push(text);
    if (text === "first") { entered.resolve(); await release.promise; }
    await write(file, text);
  };
  const first = disk.write(path, "first");
  await entered.promise;
  const second = disk.write(path, "second");
  await turn();
  const before = staged.slice();
  release.resolve();
  const results = await Promise.allSettled([first, second]);
  assert.deepEqual(before, ["first"]);
  assert.deepEqual(results.map(item => item.status), ["fulfilled", "fulfilled"]);
  assert.equal(files.get(target), "second");
});

test("only the unreadable record is retried at 2, 10 and 60 seconds, then change or wake can restart it", { tags: ["store.busy-retry"] }, async () => {
  const adapter = vault(), { read } = adapter, clock = new Time(), life = new AbortController();
  let event!: (path?: string) => void, offline = true;
  const disk = watched(phone(adapter), clock, changed => { event = changed; });
  const visits: (string | undefined)[] = [];
  await disk.write(path, "同步");
  adapter.read = async file => { if (offline) throw new Error("busy"); return read(file); };
  disk.watch(name => {
    visits.push(name);
    void disk.read(name ?? path).catch(error => assert.match(String(error), /busy/));
  }, life.signal);
  event(path);
  await turn();
  await assert.rejects(disk.read(path), /busy/);
  for (const delay of [2_000, 10_000, 60_000]) {
    assert.deepEqual([...clock.due].map(item => item.at - clock.date), [delay]);
    clock.date += delay;
    for (const timer of clock.due) timer.run();
    await turn();
  }
  assert.deepEqual(visits, [path, path, path, path]);
  assert.equal(clock.due.size, 0);
  event(path);
  await turn();
  assert.equal(clock.due.size, 1);
  clock.advance(2_000);
  await turn();
  assert.deepEqual(visits.slice(4), [path, undefined]);
  assert.equal(clock.due.size, 1);
  offline = false;
  assert.equal(await disk.read(path), "同步");
  assert.equal(clock.due.size, 0);
  offline = true;
  event(path);
  await turn();
  life.abort();
  assert.equal(clock.due.size, 0);
  assert.equal(clock.wakes.size, 0);
});

test("a wake revisits a cloud stub without discarding the copy that was still readable yesterday", { tags: ["store.busy-retry", "host.atomic-write"] }, async () => {
  const adapter = vault(), { read, files } = adapter, clock = new Time(), life = new AbortController();
  const storage = phone(adapter, () => {});
  await storage.write(path, "new");
  files.set(backup, "old");
  adapter.read = async () => { throw new Error("offline"); };
  const disk = watched(storage, clock, () => {});
  disk.watch(() => { void disk.list("log", 10); }, life.signal);
  await disk.list("log", 10);
  assert.equal(files.get(backup), "old");
  assert.equal(clock.due.size, 1);
  adapter.read = read;
  clock.advance(1);
  await turn();
  assert.deepEqual([...files.keys()], [target]);
  assert.equal(clock.due.size, 0);
  life.abort();
});

test("a replacement withdrawn by sync while being read cannot cost the last phone copy", { tags: ["host.atomic-write"] }, async () => {
  const adapter = vault(), { files, read } = adapter, disk = phone(adapter, () => {});
  await disk.write(path, "temporary replacement");
  files.set(backup, "saved");
  adapter.read = async name => {
    const text = await read(name);
    if (name === target) files.delete(target);
    return text;
  };
  await disk.list("log", 10);
  adapter.read = read;
  assert.equal(files.get(backup), "saved");
  await disk.list("log", 10);
  assert.equal(await disk.read(path), "saved");
});

test("one scan of shared and private logs carries a phone recovery retry through the storage guards", { tags: ["store.busy-retry", "store.atomic-staging"] }, async () => {
  const adapter = vault(), { files, read } = adapter, clock = new Time(), life = new AbortController();
  const privatePath = "private/" + path, old = backup.replace("Orbit-Ob/log/", "Orbit-Ob/private/log/");
  const filesOnPhone = phone(adapter, () => {});
  await filesOnPhone.write(path, "shared");
  await filesOnPhone.write(privatePath, "private");
  files.set(old, "last private copy");
  adapter.read = async name => { if (name === "Orbit-Ob/" + privatePath) throw new Error("offline"); return read(name); };
  const protectedFiles = guarded(filesOnPhone, () => true, () => assert.fail("unexpected save failure"));
  const disk = watched(await recover(protectedFiles, projection(), () => assert.fail("no divergence")), clock, () => {});
  const scan = () => disk.list("log", 10, "private/log");
  let resumed: ReturnType<typeof scan> | undefined;
  disk.watch(() => { resumed = scan(); }, life.signal);
  assert.deepEqual((await scan()).map(entry => entry.path).sort(), [path, privatePath]);
  assert.equal(files.get(old), "last private copy");
  assert.equal(clock.due.size, 1);
  adapter.read = read;
  clock.advance(2_000);
  assert.ok(resumed);
  await resumed;
  assert.equal(files.has(old), false);
  assert.equal(clock.due.size, 0);
  assert.equal(await disk.read(privatePath), "private");
  life.abort();
});

test("a 0-byte cloud stub, short-read placeholder, or mismatched log hash never retires a non-empty old copy", { tags: ["host.atomic-write", "store.busy-retry"] }, async () => {
  const makeAdapter = (entries: Map<string, { text: string; mtime: number; size?: number }>) => ({
    async stat(name: string) {
      const f = entries.get(name);
      if (f) return { type: "file" as const, size: f.size ?? Buffer.byteLength(f.text), mtime: f.mtime, ctime: f.mtime };
      if (["Orbit-Ob", "Orbit-Ob/log", "Orbit-Ob/log/dev"].includes(name)) return { type: "folder" as const, size: 0, mtime: 1000, ctime: 1000 };
      return null;
    },
    async list(dir: string) {
      const prefix = dir + "/", outFiles: string[] = [], outFolders = new Set<string>();
      for (const key of entries.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length), slash = rest.indexOf("/");
        if (slash < 0) outFiles.push(key); else outFolders.add(prefix + rest.slice(0, slash));
      }
      return { files: outFiles, folders: [...outFolders] };
    },
    async read(name: string) {
      const f = entries.get(name);
      if (!f) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return f.text;
    },
    async write() {},
    async rename() {},
    async mkdir() {},
    async remove(name: string) { entries.delete(name); },
  });

  const oldKey = "Orbit-Ob/log/dev/.orbit-11111111-1111-1111-1111-111111111111.old.a.jsonl";
  const zeroStub = new Map([["Orbit-Ob/log/dev/a.jsonl", { text: "", mtime: 2_000, size: 0 }], [oldKey, { text: '{"v":1,"act":"w.1"}\n', mtime: 100 }]]);
  await phone(makeAdapter(zeroStub), () => {}).list("log", 1_000);
  assert.equal(zeroStub.has(oldKey), true);

  const shortStub = new Map([["Orbit-Ob/log/dev/a.jsonl", { text: "stub", mtime: 2_000, size: 200 }], [oldKey, { text: '{"v":1,"act":"w.1"}\n', mtime: 100 }]]);
  await phone(makeAdapter(shortStub), () => {}).list("log", 1_000);
  assert.equal(shortStub.has(oldKey), true);

  const validText = '{"v":1,"act":"w.1"}\n';
  const sum = (await hash(validText)).slice(0, 20);
  const hashedName = `abcdefghijkl-1-1.${sum}.jsonl`;
  const oldHashed = `Orbit-Ob/log/dev/.orbit-11111111-1111-1111-1111-111111111111.old.${hashedName}`;
  const badHashStub = new Map([[`Orbit-Ob/log/dev/${hashedName}`, { text: "placeholder-not-log", mtime: 2_000 }], [oldHashed, { text: validText, mtime: 100 }]]);
  await phone(makeAdapter(badHashStub), () => {}).list("log", 1_000);
  assert.equal(badHashStub.has(oldHashed), true);

  badHashStub.set(`Orbit-Ob/log/dev/${hashedName}`, { text: validText, mtime: 2_000 });
  await phone(makeAdapter(badHashStub), () => {}).list("log", 1_000);
  assert.equal(badHashStub.has(oldHashed), false);
});
