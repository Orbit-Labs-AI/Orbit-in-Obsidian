import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { createAdapter, normalizePath } from "../adapter.mjs";
import { createClock } from "../clock.mjs";
import { createFolderDisk, createMemoryDisk } from "../disk.mjs";

async function watched(t, files = {}, { platform, folder = false } = {}) {
  const clock = createClock({ platform });
  const disk = folder ? createFolderDisk(t, files, { clock }) : createMemoryDisk(files, { clock, platform });
  const adapter = createAdapter(disk, { clock });
  const events = [], raw = [];
  await clock.until(adapter.watch((kind, path, other) => {
    if (kind === "raw") raw.push(path);
    else events.push(kind === "renamed" ? `renamed ${other} -> ${path}` : `${kind} ${path}`);
  }));
  raw.length = 0;
  t.after(() => adapter.unwatch());
  const listed = events.splice(0);
  const on = work => clock.until(work);
  return { clock, disk, adapter, events, raw, listed, on };
}

describe("the adapter that plugins reach as app.vault.adapter (read in app.js of Obsidian 1.15.1)", () => {
  it("lists folders and files at the start and leaves out everything below a name that begins with a dot", async t => {
    const { listed, adapter, on } = await watched(t, { "a.md": "a", "Notes/b.md": "b", ".obsidian/app.json": "{}", "Notes/.hidden/c.md": "c" });
    assert.deepEqual(listed.sort(), ["file-created Notes/b.md", "file-created a.md", "folder-created Notes"]);
    assert.deepEqual(await on(adapter.list("")), { folders: [".obsidian", "Notes"], files: ["a.md"] });
    assert.equal(await on(adapter.read(".obsidian/app.json")), "{}");
  });

  it("reports its own writes before the write resolves, as created or modified", async t => {
    const { adapter, events, clock, on } = await watched(t, { "a.md": "a" });
    await clock.advance(5);
    await on(adapter.write("a.md", "changed"));
    await on(adapter.write("New/b.md", "b").catch(error => { events.push(error.code); }));
    await on(adapter.mkdir("New"));
    await on(adapter.write("New/b.md", "b"));
    await on(adapter.append("New/b.md", "+"));
    assert.deepEqual(events, ["modified a.md", "ENOENT", "folder-created New", "file-created New/b.md", "modified New/b.md"]);
  });

  it("stays silent when a write leaves time and size as they were, so an index that waits for the event misses it", async t => {
    const { adapter, events, disk, on } = await watched(t, { "a.md": "one" });
    await on(adapter.write("a.md", "two", { mtime: (await on(adapter.stat("a.md"))).mtime }));
    assert.deepEqual([disk.text("a.md"), events], ["two", []]);
  });

  it("runs every operation in one queue: a read waits for the write before it, and process() lets nothing in between", async t => {
    const { adapter, disk, clock, on } = await watched(t, { "a.md": "1" });
    const hold = disk.faults.hold("writeFile", { path: "a.md" });
    const seen = [];
    const add = adapter.process("a.md", text => `${text}2`).then(() => seen.push("process"));
    const write = adapter.append("a.md", "3").then(() => seen.push("append"));
    const read = adapter.read("a.md").then(text => seen.push(text));
    await hold.reached;
    await clock.advance(1000);
    assert.deepEqual(seen, [], "all three wait behind the held write");
    hold.release();
    await on(Promise.all([add, write, read]));
    assert.deepEqual(seen, ["process", "append", "123"]);
  });

  it("a rejected text read emits no raw event, but a rejected binary read queues a recheck", async t => {
    const path = "sync.json";
    const { adapter, disk, on, raw } = await watched(t, { [path]: "{}" }, { platform: "win32" });
    for (const method of ["read", "readBinary"]) {
      disk.faults.fail("readFile", { path, code: "EBUSY" });
      await assert.rejects(on(adapter[method](path)), { code: "EBUSY" });
      assert.equal(await on(adapter.read(path)), "{}");
      assert.deepEqual(raw, method === "read" ? [] : [path]);
    }
  });

  it("goes on after a failed operation, and gives one up that takes a minute while the disk still finishes it", async t => {
    const { adapter, disk, on } = await watched(t, { "a.md": "a" });
    await assert.rejects(on(adapter.read("missing.md")), { code: "ENOENT" });
    disk.faults.delay("writeFile", { ms: 70_000 });
    const slow = adapter.write("a.md", "late");
    const next = adapter.read("a.md");
    await assert.rejects(on(slow), /File system operation timed out/);
    assert.equal(await on(next), "a", "the next operation runs before the slow one has written");
    disk.faults.clear();
  });

  it("refuses to rename onto another file, renames a mere change of case, and reports a folder's files one by one", async t => {
    const { adapter, events, on } = await watched(t, { "Plan.md": "p", "Other.md": "o", "Notes/a.md": "a" });
    await assert.rejects(on(adapter.rename("Plan.md", "Other.md")), /Destination file already exists!/);
    await on(adapter.rename("Plan.md", "PLAN.md"));
    await on(adapter.rename("Notes", "Ideas"));
    assert.deepEqual(events, ["renamed Plan.md -> PLAN.md", "renamed Notes -> Ideas", "renamed Notes/a.md -> Ideas/a.md"]);
  });

  it("moves a file into the vault's .trash without overwriting an earlier one, and removes it from the list", async t => {
    const { adapter, disk, events, on } = await watched(t, { "a.md": "new", ".trash/a.md": "old" });
    await on(adapter.trashLocal("a.md"));
    assert.deepEqual([disk.text(".trash/a.md"), disk.text(".trash/a 2.md"), events], ["old", "new", ["file-removed a.md"]]);
  });

  it("answers null for the stat of a missing file and lets every other error through", async t => {
    const { adapter, disk, on } = await watched(t, { "a.md": "abc" });
    assert.equal(await on(adapter.stat("missing.md")), null);
    assert.equal((await on(adapter.stat("a.md"))).size, 3);
    disk.faults.fail("stat", { path: "a.md", code: "EACCES" });
    await assert.rejects(on(adapter.stat("a.md")), { code: "EACCES" });
    await assert.rejects(on(adapter.read("../outside.md")), /outside the vault/);
  });

  it("lets a plugin that wraps reconcileDeletion keep hidden items in the list, also when another program writes them", async t => {
    const { adapter, disk, events, on, clock } = await watched(t, { ".claude/notes.md": "text", ".env": "x" });
    const { reconcileDeletion } = adapter;
    adapter.reconcileDeletion = function (real, path, ...rest) {
      return path.startsWith(".claude") ? this.reconcileFileInternal(real, path) : reconcileDeletion.call(this, real, path, ...rest);
    };
    for (const path of [".claude", ".env"]) await on(adapter.queue(() => adapter.reconcileInternalFile(path)));
    disk.outside.write(".claude/later.md", "more");
    await clock.advance(200);
    assert.deepEqual(events.splice(0), ["folder-created .claude", "file-created .claude/notes.md", "file-created .claude/later.md"]);
    await on(adapter.queue(() => reconcileDeletion.call(adapter, adapter.getRealPath(".claude"), ".claude", true)));
    assert.deepEqual(events.sort(), ["file-removed .claude/later.md", "file-removed .claude/notes.md", "folder-removed .claude"]);
    assert.deepEqual(await adapter.fsPromises.readdir(adapter.getFullPath(".claude")), ["later.md", "notes.md"]);
  });

  it("gives paths back in composed form with plain spaces and forward slashes", () => {
    assert.equal(normalizePath("/Notes//cafe\u0301\u00a0au lait\\a.md/"), "Notes/café au lait/a.md");
    assert.equal(normalizePath(""), "/");
  });
});

describe("changes that another program makes", () => {
  it("reach the vault only through the watcher, and a deletion only after a second look", async t => {
    const { adapter, disk, clock, events, on } = await watched(t, { "a.md": "a", "b.md": "b" });
    await clock.advance(5);
    disk.outside.write("a.md", "pulled");
    disk.outside.remove("b.md");
    assert.equal(await on(adapter.read("a.md")), "pulled", "the disk is already changed");
    await clock.advance(19);
    assert.deepEqual(events, [], "the vault does not know yet");
    await clock.advance(1);
    assert.deepEqual(events, ["modified a.md"]);
    await clock.advance(120);
    assert.deepEqual(events, ["modified a.md", "file-removed b.md"]);
  });

  it("a file that is deleted and written again within the second look is reported as changed, never as gone", async t => {
    const { disk, clock, events } = await watched(t, { "a.md": "a" });
    await clock.advance(5);
    disk.outside.remove("a.md");
    await clock.advance(50);
    disk.outside.write("a.md", "again");
    await clock.advance(500);
    assert.deepEqual(events, ["modified a.md"]);
  });

  it("works over a real folder too", async t => {
    const { adapter, disk, events, on } = await watched(t, { "a.md": "a" }, { folder: true });
    await on(adapter.write("b.md", "b"));
    await on(adapter.rename("b.md", "c.md"));
    assert.deepEqual(events, ["file-created b.md", "renamed b.md -> c.md"]);
    assert.deepEqual(disk.tree(), { "a.md": "a", "c.md": "b" });
  });
});
