import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { App, TFile } from "obsidian";
import { coalesceFileEvents, createObsidianFiles } from "../../../src/platform/services/files.ts";
import type { FileChange } from "../../../src/kernel/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createFakeObsidianSyncApp } from "../obsidian-sync/fake-app.ts";

test("a batch that holds an arrived revision and a typed one isn't typed", () => {
  const change = coalesceFileEvents([
    { kind: "changed", path: "a.md", bytes: 40, changed: 1, origin: { is: "carrier" } },
    { kind: "changed", path: "a.md", bytes: 41, changed: 2, origin: { is: "typed" } },
  ]);
  assert.notEqual(change?.files[0]?.origin.is, "typed");
});

test("the file index counts Markdown notes through duplicate events, renames and removal without another vault scan", () => {
  const life = new AbortController(), events = new Map<string, (file: object, from?: string) => void>();
  let reads = 0;
  const page = { path: "a.md", stat: { size: 1, mtime: 1 } };
  const app = {
    workspace: { onLayoutReady(run: () => void) { run(); } },
    vault: {
      getAllLoadedFiles() { reads++; return [page, { path: "looks.md", children: [] }]; },
      on(name: string, handle: (file: object, from?: string) => void) { events.set(name, handle); return name; },
      offref(name: string) { events.delete(name); },
    },
  } as unknown as App;
  const { service } = createObsidianFiles({
    app, signal: life.signal, clock: new Device(new World(), []).clock, emit: () => {},
    protection: { check() {}, async keep() { assert.fail("counting notes must not write to the vault"); } },
  });
  try {
    assert.equal(service.notes, 1);
    events.get("create")!(page);
    events.get("modify")!(page);
    assert.equal(service.notes, 1);
    events.get("rename")!({ ...page, path: "a.txt" }, page.path);
    assert.equal(service.notes, 0);
    events.get("rename")!({ ...page, path: "nested/B.MD" }, "a.txt");
    assert.equal(service.notes, 1);
    events.get("delete")!({ path: "nested", children: [] });
    assert.equal(service.notes, 0);
    assert.equal(reads, 1);
  } finally { life.abort(); }
});

test("no file is trashed or overwritten before its complete contents are kept", { tags: ["guard.kept-versions"] }, async () => {
  const world = new World(), life = new AbortController(), file = { path: "one.txt", stat: { size: 3, mtime: 1 } };
  const writes: string[] = [];
  const app = {
    workspace: { onLayoutReady() {} },
    vault: {
      on() {}, offref() {}, getAbstractFileByPath: () => file,
      readBinary: async () => Uint8Array.of(1, 2, 3).buffer,
      process: async () => writes.push("write"),
    },
    fileManager: { trashFile: async () => writes.push("trash") },
  } as unknown as App;
  const controller = createObsidianFiles({
    app, clock: new Device(world, []).clock, signal: life.signal, emit() {},
    protection: { check() {}, async keep() { throw new Error("no space"); } },
  });
  try {
    await assert.rejects(controller.service.write(file.path, "old", "new"), /no space/);
    await assert.rejects(controller.service.trash(file.path), /no space/);
    assert.deepEqual(writes, []);
  } finally { life.abort(); }
});

test("creation time is separate from edits and remains unknown when a phone supplies no time", () => {
  const life = new AbortController();
  const files = [{ path: "one.md", stat: { size: 7, mtime: 12, ctime: 4 } }, { path: "phone.md", stat: { size: 3, mtime: 8 } }];
  const app = {
    workspace: { onLayoutReady(callback: () => void) { callback(); } },
    vault: { getAllLoadedFiles: () => files, on() {}, offref() {} },
  } as unknown as App;
  const controller = createObsidianFiles({
    app, signal: life.signal, clock: new Device(new World(), []).clock, emit() {},
    protection: { check() {}, async keep() {} },
  });
  try {
    assert.equal(controller.service.get("one.md")?.created, 4);
    assert.equal(controller.service.get("phone.md")?.created, undefined);
    assert.equal(controller.service.get("phone.md")?.changed, 8);
  } finally { life.abort(); }
});

function syncEvents(t: TestContext) {
  const sync = createFakeObsidianSyncApp(), events = new Map<string, (file: TFile) => void>();
  const reads: string[] = [], changes: FileChange[] = [];
  let saved = "";
  const app = {
    ...sync.app,
    workspace: { onLayoutReady(start: () => void) { start(); } },
    vault: {
      getAllLoadedFiles: () => [],
      on(name: string, handle: (file: TFile) => void) { events.set(name, handle); return name; },
      offref(name: string) { events.delete(name); },
      read: async (file: TFile) => { reads.push(file.path); return saved; },
    },
  } as unknown as App;
  const controller = createObsidianFiles({
    app, signal: t.signal, clock: new Device(new World(79), []).clock, emit: (_, change) => changes.push(change),
    protection: { check() {}, async keep() { assert.fail("file events must not write"); } },
  });
  const deliver = async (kind: "create" | "modify", path: string, text: string, edit?: string) => {
    const file = { path, stat: { size: Buffer.byteLength(text), mtime: changes.length + 1 } } as TFile;
    if (edit !== undefined) controller.edited(file, edit);
    saved = text;
    events.get(kind)!(file);
    await Promise.resolve();
    controller.flush();
    return changes.at(-1)!.files[0]!.origin.is;
  };
  return { sync, deliver, reads };
}

test("a matching Sync download is a carrier event on create or modify, even over an unsaved local edit", async t => {
  const { sync, deliver } = syncEvents(t);
  const path = "notes/one.md", text = "来自手机\n";
  sync.pushServerFile(path, text);
  sync.putLocalFile(path, text);
  assert.equal(await deliver("create", path, text), "carrier");
  assert.equal(await deliver("modify", path, text, "unsaved"), "carrier");
  assert.equal(await deliver("modify", path, text, text), "typed");
  assert.equal(await deliver("modify", path, "来自电脑\n"), "other");
});

for (const kind of ["create", "modify"] as const) {
  test(`a pending Sync ${kind} is verified before the local and server hashes settle`, async t => {
    const { sync, deliver, reads } = syncEvents(t);
    const path = kind === "create" ? "Incoming.md" : "Updated.markdown";
    const previous = sync.pushServerFile(path, "past");
    const pending = sync.pushServerFile(path, "next");
    sync.instance.version = previous.uid!;
    if (kind === "create") delete sync.instance.serverFiles[path];
    else sync.instance.serverFiles[path] = previous;
    sync.putLocalFile(path, "next", { hash: "" });
    sync.instance.newServerFiles.push({ path });
    assert.equal(await deliver(kind, path, "next"), "other");
    assert.deepEqual(reads, []);
    sync.instance.newServerFiles[0] = pending;
    assert.equal(await deliver(kind, path, "edit"), "other");
    assert.equal(await deliver(kind, path, "next", kind === "modify" ? "local" : undefined), "carrier");
    assert.equal(await deliver(kind, path, "next", "next"), "typed");
  });
}

test("an overwritten local edit checks for a pending Sync download after reading the saved revision", async t => {
  const { sync, deliver } = syncEvents(t);
  const path = "Queue.md", pending = sync.pushServerFile(path, "next");
  delete sync.instance.serverFiles[path];
  const writing = deliver("modify", path, "next", "local");
  sync.instance.newServerFiles.push(pending);
  sync.putLocalFile(path, "next", { hash: "" });
  assert.equal(await writing, "carrier");
});

test("Sync attribution does not read attachments, unknown notes, wrong sizes or inactive vaults", async t => {
  const { sync, deliver, reads } = syncEvents(t);
  const path = "one.md";
  sync.pushServerFile("large.png", "data");
  sync.pushServerFile(path, "text");
  assert.equal(await deliver("create", "large.png", "data"), "other");
  assert.equal(await deliver("modify", "unknown.md", "data"), "other");
  assert.equal(await deliver("modify", path, "longer"), "other");
  sync.putLocalFile(path, "else");
  assert.equal(await deliver("modify", path, "text"), "other");
  sync.putLocalFile(path, "text");
  sync.syncPluginWrapper.enabled = false;
  assert.equal(await deliver("modify", path, "text"), "other");
  assert.deepEqual(reads, []);
});

test("a foreign edit taints the whole revision but not a later clean save", async () => {
  const life = new AbortController();
  const changes: FileChange[] = [];
  const file = { path: "page.md", stat: { size: 10, mtime: 1 } } as TFile;
  const events = new Map<string, (file: TFile) => void>();
  let saved = "start";
  let ready!: () => void;
  const app = {
    workspace: { onLayoutReady(callback: () => void) { ready = callback; } },
    vault: {
      getAllLoadedFiles: () => [file],
      on(name: string, handler: (file: TFile) => void) { events.set(name, handler); return name; },
      offref(name: string) { events.delete(name); },
      read: async () => saved,
    },
  } as unknown as App;
  const controller = createObsidianFiles({
    protection: { check() {}, async keep() {} },
    app, signal: life.signal, clock: new Device(new World(27), []).clock,
    emit: (_, change) => changes.push(change),
  });
  try {
    events.get("create")?.(file);
    ready();
    controller.flush();
    assert.equal(changes.length, 0);
    assert.equal(controller.service.get(file.path)?.bytes, 10);
    const save = async (text: string) => {
      controller.edited(file, text);
      saved = text;
      events.get("modify")!(file);
      await Promise.resolve();
      controller.flush();
    };
    controller.edited(file, null);
    controller.edited(file, "start pasted x");
    await save("start pasted xy");
    await save("start pasted xyz");
    assert.deepEqual(changes.map(change => change.files[0]?.origin.is), ["other", "typed"]);
  } finally {
    life.abort();
    assert.equal(events.size, 0);
  }
});

test("a caller that ends while the folder of a new note is made gets no note", async () => {
  const life = new AbortController(), caller = new AbortController(), made: string[] = [];
  const app = {
    workspace: { onLayoutReady() {} },
    vault: {
      adapter: { exists: async () => false }, getAbstractFileByPath: () => null,
      createFolder: async (path: string) => { made.push(path); caller.abort(); },
      create: async (path: string) => { made.push(path); return { path, stat: { size: 1, mtime: 1 } }; },
    },
  } as unknown as App;
  const { provider } = createObsidianFiles({
    app, signal: life.signal, clock: new Device(new World(28), []).clock, emit() {},
    protection: { check() {}, async keep() { assert.fail("no previous version of a new note"); } },
  });
  await assert.rejects(provider.for({ module: "docmodel", by: { person: "ada" }, signal: caller.signal }).write("Orbit-Ob/Tasks.md", null, "x"), { code: "stopped" });
  assert.deepEqual(made, ["Orbit-Ob"]);
  life.abort();
});
