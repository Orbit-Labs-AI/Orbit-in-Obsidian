import assert from "node:assert/strict";
import { test } from "node:test";
import type { App, TAbstractFile } from "obsidian";
import { createObsidianOwnWays } from "../../../src/platform/services/own-ways.ts";
import { OriginTracker, coalesceFileEvents, normalizeVaultPath } from "../../../src/platform/services/index.ts";
import type { FileChange } from "../../../src/kernel/index.ts";
import { MemoryFiles } from "../../kit/services/files.ts";
import { Device, World } from "../../kit/world/world.ts";

test("native delete keeps each confirmation in a batch and stops when Orbit claims the prompt", { tags: ["lifecycle.delete"] }, async t => {
  const file = (path: string) => ({ path }) as TAbstractFile;
  const asked: string[] = [], batches: string[][] = [];
  const original = async ({ path }: TAbstractFile) => { asked.push(path); return path === "Yes.md"; };
  const fileManager = { promptForDeletion: original };
  const hook = createObsidianOwnWays({ fileManager } as App, t.signal);
  t.after(() => hook.dispose());
  const stop = hook.service.watch(async ({ paths }) => {
    batches.push([...paths]);
    return paths.includes("Linked.md") ? "mine" : "go on";
  });
  const prompt = (path: string) => fileManager.promptForDeletion(file(path));
  assert.deepEqual(await Promise.all([prompt("Yes.md"), prompt("No.md")]), [true, false]);
  assert.equal(await prompt("Linked.md"), false);
  assert.deepEqual(batches, [["Yes.md", "No.md"], ["Linked.md"]]);
  assert.deepEqual(asked, ["Yes.md", "No.md"]);
  stop();
  assert.equal(await prompt("Yes.md"), true);
  hook.dispose();
  assert.equal(fileManager.promptForDeletion, original);
});

test("a vault lookup collapses mixed separators without changing a note's name", { tags: ["document.move-tracking"] }, () => {
  assert.equal(normalizeVaultPath("/A//\\B\\\\ a.MD/"), "A/B/ a.MD");
  assert.equal(normalizeVaultPath(" A/Note.md "), " A/Note.md ");
});

test("200 files of one pull coalesce into a single filesChanged signal", { tags: ["events.changed-paths"] }, async () => {
  const world = new World(1);
  const device = new Device(world, []);
  const stop = new AbortController();
  const received: FileChange[] = [];
  const mem = new MemoryFiles({
    clock: device.clock,
    emit: (_sig, change) => received.push(change),
    signal: stop.signal,
    coalesceMs: 20,
    maxBatchMs: 200,
  });

  for (let i = 0; i < 200; i++) {
    mem.put(`notes/pull-${i}.md`, `content ${i}`, { is: "carrier" });
  }
  await world.run();

  assert.equal(received.length, 1);
  const filesOnly = received[0]!.files.filter(item => item.path.startsWith("notes/pull-"));
  assert.equal(filesOnly.length, 200);
  assert.ok(filesOnly.every(item => item.is === "created" && item.origin.is === "carrier"));
  stop.abort();
});

test("only a proven folder rename becomes a single move", { tags: ["events.changed-paths"] }, async () => {
  const world = new World(2);
  const device = new Device(world, []);
  const stop = new AbortController();
  const received: FileChange[] = [];
  const mem = new MemoryFiles({
    clock: device.clock,
    emit: (_sig, change) => received.push(change),
    signal: stop.signal,
  });

  mem.seed("docs/a.md", "alpha");
  mem.seed("docs/sub/b.md", "beta");
  mem.seed("docs/sub/deep/c.md", "gamma");

  assert.equal(mem.rename("docs", "archive", { is: "other" }, "rename"), true);
  await world.run();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0]!.moved, [{ from: "docs", to: "archive", folder: true, origin: { is: "other" } }]);
  assert.equal(received[0]!.files.length, 0);
  assert.equal(mem.service.get("docs"), undefined);
  assert.equal(mem.service.get("docs/sub/b.md"), undefined);
  assert.equal(await mem.service.read("archive/sub/deep/c.md"), "gamma");

  received.length = 0;
  assert.equal(mem.rename("archive", "vault-docs", { is: "carrier" }, "delete-create"), true);
  await world.run();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0]!.moved, []);
  assert.ok(received[0]!.files.some(item => item.path === "archive/sub/b.md" && item.is === "deleted"));
  assert.ok(received[0]!.files.some(item => item.path === "vault-docs/sub/b.md" && item.is === "created"));
  assert.equal(await mem.service.read("vault-docs/a.md"), "alpha");
  stop.abort();
});

test("edits follow a proven rename chain to the final path, without claiming the move was typed", { tags: ["events.changed-paths"] }, () => {
  const origin = { is: "other" } as const;
  const result = coalesceFileEvents([
    { kind: "changed", path: "a.md", bytes: 10, changed: 1, origin: { is: "typed" } },
    { kind: "moved", from: "a.md", to: "b.md", folder: false, origin },
    { kind: "moved", from: "b.md", to: "c.md", folder: false, origin },
  ]);
  assert.deepEqual(result?.moved, [{ from: "a.md", to: "c.md", folder: false, origin }]);
  assert.deepEqual(result?.files, [{ path: "c.md", is: "changed", origin }]);
});

test("all and get answer from memory at 10,000 files and 500 folders", () => {
  const world = new World(3);
  const device = new Device(world, []);
  const stop = new AbortController();
  const mem = new MemoryFiles({
    clock: device.clock,
    emit: () => {},
    signal: stop.signal,
  });

  for (let folder = 0; folder < 500; folder++) {
    mem.seed(`f-${folder}`, null);
    for (let file = 0; file < 20; file++) {
      mem.seed(`f-${folder}/n-${file}.md`, "x");
    }
  }

  let count = 0;
  let folders = 0;
  for (const item of mem.service.all()) {
    count++;
    if (item.folder) folders++;
  }
  assert.equal(folders, 500);
  assert.equal(count, 10_500);
  assert.equal(mem.service.get("f-499/n-19.md")?.bytes, 1);
  assert.equal(mem.service.get("f-250")?.folder, true);
  assert.equal(mem.service.get("missing.md"), undefined);
  stop.abort();
});

test("write only succeeds when the file still matches seen, and move refuses existing destinations", async () => {
  const world = new World(4);
  const device = new Device(world, []);
  const stop = new AbortController();
  const received: FileChange[] = [];
  const mem = new MemoryFiles({
    clock: device.clock,
    emit: (_sig, change) => received.push(change),
    signal: stop.signal,
  });

  assert.equal(await mem.service.write("note.txt", "wrong", "v1"), false);
  assert.equal(await mem.service.write("note.txt", null, "v1"), true);
  assert.equal(await mem.service.write("note.txt", null, "v2"), false);
  assert.equal(await mem.service.read("note.txt"), "v1");

  const [first, second] = await Promise.all([
    mem.service.write("note.txt", "v1", "v2-a"),
    mem.service.write("note.txt", "v1", "v2-b"),
  ]);
  assert.notEqual(first, second);
  assert.equal(await mem.service.read("note.txt"), first ? "v2-a" : "v2-b");

  assert.equal(await mem.service.write("taken.txt", null, "occupied"), true);
  assert.equal(await mem.service.move("note.txt", "taken.txt"), false);
  assert.equal(await mem.service.move("note.txt", "moved.txt"), true);
  assert.equal(mem.service.get("note.txt"), undefined);
  assert.ok(mem.service.get("moved.txt"));

  await mem.service.trash("moved.txt");
  assert.equal(mem.service.get("moved.txt"), undefined);
  await world.run();
  assert.ok(received.length >= 1);
  stop.abort();
});

test("page creation and replacement are reserved for docmodel, including mixed-case paths", async () => {
  const mem = new MemoryFiles({
    clock: new Device(new World(9), []).clock, emit() {}, signal: new AbortController().signal,
  });
  for (const path of ["note.md", "folder/note.Md", "page.markdown", "note.md.", "note.md ", "note.md\u200c"]) {
    await assert.rejects(mem.service.write(path, null, "new"), { code: "forbidden" });
    assert.equal(mem.service.get(path), undefined);
    mem.seed(path, "draft");
    await assert.rejects(mem.service.write(path, "draft", "replacement"), { code: "forbidden" });
    assert.equal(await mem.service.read(path), "draft");
  }
});

test("a cancelled file writer cannot change a queued path or take credit for another writer", { tags: ["host.atomic-write"] }, async () => {
  const received: FileChange[] = [];
  const mem = new MemoryFiles({
    clock: new Device(new World(13), []).clock,
    signal: new AbortController().signal, emit: (_, change) => received.push(change),
  });
  const by = { person: "me", agent: { id: "agent" } };
  const life = new AbortController();
  const scoped = mem.provider.for({ by, module: "tasks", signal: life.signal });
  await scoped.write("test.txt", null, "before");
  const pending = scoped.write("test.txt", "before", "late");
  life.abort();
  await assert.rejects(pending, { code: "stopped" });
  await assert.rejects(scoped.trash("test.txt"), { code: "stopped" });
  assert.equal(await mem.service.read("test.txt"), "before");
  mem.flush();
  assert.deepEqual(received[0]?.files[0]?.origin, { is: "orbit", by, module: "tasks" });
});

test("everybody who hears of one change that a carrier brought learns it, and the next change is asked anew", { tags: ["events.changed-paths"] }, async () => {
  const origins = new OriginTracker(new Device(new World(6), []).clock);
  origins.markCarrier("a.md");
  assert.equal(origins.carries("a.md"), true);
  assert.deepEqual(origins.consume("a.md", "changed"), { is: "carrier" });
  assert.equal(origins.carries("a.md"), true, "a second listener of the same change");
  await Promise.resolve();
  assert.deepEqual([origins.carries("a.md"), origins.consume("a.md", "changed")], [false, { is: "other" }]);
  const end = origins.beginCarrier();
  assert.equal(origins.carries("b.md"), true);
  end();
  assert.equal(origins.carries("b.md"), false);
});

test("origin is honest: unknown or carrier edits are never marked as typed", () => {
  const world = new World(5);
  const device = new Device(world, []);
  const origins = new OriginTracker(device.clock);

  assert.deepEqual(origins.consume("a.md", "changed"), { is: "other" });
  assert.deepEqual(origins.consume("a.md", "created"), { is: "other" });

  origins.markOrbit("b.md", { person: "me" }, "tasks");
  assert.deepEqual(origins.consume("b.md", "changed"), { is: "orbit", by: { person: "me" }, module: "tasks" });

  const retire = origins.markOrbit("aborted.txt", { person: "me" }, "tasks", "created");
  assert.deepEqual(origins.consume("aborted.txt", "changed"), { is: "other" });
  retire();
  assert.deepEqual(origins.consume("aborted.txt", "created"), { is: "other" });

  const endCarrier = origins.beginCarrier();
  assert.deepEqual(origins.consume("c.md", "changed"), { is: "carrier" });
  endCarrier();
  assert.deepEqual(origins.consume("d.md", "changed"), { is: "other" });

  const collapsed = coalesceFileEvents([
    { kind: "created", path: "tmp.md", folder: false, bytes: 1, changed: 1, origin: { is: "other" } },
    { kind: "deleted", path: "tmp.md", folder: false, bytes: 1, origin: { is: "other" } },
  ]);
  assert.equal(collapsed, null);
});

test("a note is made only by the document model, and only where none is; nobody writes over one", async () => {
  const world = new World(5), stop = new AbortController(), mem = new MemoryFiles({ clock: new Device(world, []).clock, emit: () => {}, signal: stop.signal });
  const as = (module: string) => mem.provider.for({ by: { person: "ada" }, module, signal: stop.signal });
  for (const module of ["task", "host"]) await assert.rejects(as(module).write("Orbit-Ob/Tasks.md", null, "x"), { code: "forbidden" });
  assert.equal(await as("docmodel").write("Orbit-Ob/Tasks.md", null, "first"), true);
  assert.equal(await as("docmodel").write("Orbit-Ob/Tasks.md", null, "second"), false);
  await assert.rejects(as("docmodel").write("Orbit-Ob/Tasks.md", "first", "second"), { code: "forbidden" });
  await assert.rejects(as("docmodel").write("../Tasks.md", null, "x"), { code: "invalid" });
  assert.equal(await mem.service.read("Orbit-Ob/Tasks.md"), "first");
  for (const target of ["Orbit-Ob/log/1.md", "Orbit-Ob/private/Tasks.md", "ORBIT-OB/Tasks.md", ".obsidian/Tasks.md"]) {
    await assert.rejects(as("docmodel").write(target, null, "x"), { code: "forbidden" });
  }
  stop.abort();
});

test("file access rejects absolute, UNC, drive, traversal, control and protected paths across read, bytes, write, move and trash", { tags: ["host.safe-path"] }, async () => {
  const mem = new MemoryFiles({
    clock: new Device(new World(34), []).clock,
    emit: () => {},
    signal: new AbortController().signal,
  });
  mem.seed("Notes/ok.txt", "ok");
  mem.seed("Notes/Why?.md", "local-punctuation");
  mem.seed("Private/diary.md", "local-private");
  mem.seed(".obsidian/app.json", "{}");
  mem.seed(".git/config", "[core]");
  mem.seed("Orbit-Ob/log/1.jsonl", "{}");

  assert.equal(await mem.service.read("Notes/Why?.md"), "local-punctuation");
  assert.equal(await mem.service.read("Private/diary.md"), "local-private");
  assert.equal(mem.service.get(".obsidian/app.json"), undefined);
  assert.equal(mem.service.get(".git/config"), undefined);
  assert.equal(mem.service.get("Orbit-Ob/log/1.jsonl"), undefined);
  assert.equal([...mem.service.all()].some(item => item.path.startsWith(".obsidian") || item.path.startsWith(".git") || item.path.startsWith("Orbit-Ob")), false);

  for (const invalid of ["/etc/passwd", "\\Windows\\win.ini", "\\\\server\\share\\a.txt", "//server/share/a.txt", "C:a.txt", "C:\\a.txt", "../outside.txt", "Notes/a\0b.txt", "Notes/a:stream"]) {
    await assert.rejects(mem.service.read(invalid), { code: "invalid" }, invalid);
    await assert.rejects(mem.service.bytes(invalid), { code: "invalid" }, invalid);
    await assert.rejects(mem.service.write(invalid, null, "x"), { code: "invalid" }, invalid);
    await assert.rejects(mem.service.move("Notes/ok.txt", invalid), { code: "invalid" }, invalid);
    await assert.rejects(mem.service.move(invalid, "Notes/dest.txt"), { code: "invalid" }, invalid);
    await assert.rejects(mem.service.trash(invalid), { code: "invalid" }, invalid);
  }
  for (const hidden of [".obsidian/app.json", ".OBSIDIAN./app.json", ".git/config", "sub/.git/HEAD", "Orbit-Ob/log/1.jsonl", "ORBIT-OB /Tasks.md"]) {
    await assert.rejects(mem.service.read(hidden), { code: "forbidden" }, hidden);
    await assert.rejects(mem.service.bytes(hidden), { code: "forbidden" }, hidden);
    await assert.rejects(mem.service.write(hidden, null, "x"), { code: "forbidden" }, hidden);
    await assert.rejects(mem.service.move("Notes/ok.txt", hidden), { code: "forbidden" }, hidden);
    await assert.rejects(mem.service.move(hidden, "Notes/dest.txt"), { code: "forbidden" }, hidden);
    await assert.rejects(mem.service.trash(hidden), { code: "forbidden" }, hidden);
  }
});
