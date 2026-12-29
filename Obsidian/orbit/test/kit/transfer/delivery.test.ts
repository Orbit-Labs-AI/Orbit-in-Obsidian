import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { test } from "node:test";

import { DeviceFolder } from "./delivery.ts";

test("Git replaces a file in one step; Sync can expose a gap by delivering the deletion first", () => {
  const source = new DeviceFolder();
  const git = new DeviceFolder();
  const sync = new DeviceFolder();
  const old = "records/old";
  const next = "records/new";
  source.write(old, Uint8Array.of(1));
  const initial = source.capture([old]);
  initial.git(git);
  initial.git(sync);

  source.write(old, null);
  source.write(next, new Uint8Array());
  const batch = source.capture([next, old]);
  source.write(old, Uint8Array.of(2));
  assert.deepEqual(git.paths(), [old]);
  assert.equal(batch.git(git), "delivered");
  assert.deepEqual(git.paths(), [next]);
  assert.equal(git.bytes(old), null);
  assert.deepEqual(git.bytes(next), new Uint8Array());

  assert.deepEqual(sync.paths(), [old]);
  assert.equal(batch.file(sync, old), "delivered");
  assert.deepEqual(sync.paths(), []);
  assert.equal(sync.bytes(next), null);
  assert.equal(batch.file(sync, next), "delivered");
  assert.deepEqual(sync.bytes(next), new Uint8Array());
});

test("Input views, returned bytes and later edits cannot change a captured file or another device", () => {
  const source = new DeviceFolder();
  const laptop = new DeviceFolder();
  const phone = new DeviceFolder();
  const path = "笔记/原文.md";
  const input = Buffer.from([1, 255, 0, 254, 2]).subarray(1, 4);
  source.write(path, input);
  input.fill(0);
  const batch = source.capture([path]);
  source.write(path, Uint8Array.of(3));
  batch.git(laptop);
  laptop.bytes(path)?.fill(4);
  assert.deepEqual(laptop.bytes(path), Uint8Array.of(255, 0, 254));
  assert.equal(phone.bytes(path), null);
  laptop.write(path, null);
  batch.file(phone, path);
  assert.deepEqual(phone.bytes(path), Uint8Array.of(255, 0, 254));
  assert.equal(laptop.bytes(path), null);
  assert.deepEqual(source.bytes(path), Uint8Array.of(3));
});

test("A caller can replay late and duplicate edits in the same order, even over a local change", () => {
  const source = new DeviceFolder();
  const path = "note.md";
  source.write(path, Uint8Array.of(1));
  const older = source.capture([path]);
  source.write(path, Uint8Array.of(2));
  const newer = source.capture([path]);

  function replay() {
    const target = new DeviceFolder();
    return [newer, older, older, newer].map((edit, step) => {
      if (step === 2) target.write(path, Uint8Array.of(3));
      edit.file(target, path);
      return target.bytes(path);
    });
  }

  const observations = replay();
  assert.deepEqual(observations, [2, 1, 1, 2].map(n => Uint8Array.of(n)));
  assert.deepEqual(replay(), observations);
});

test("Offline and sleeping devices resume only on explicit retries, even after the sender disconnects", () => {
  const sender = new DeviceFolder();
  sender.write("a", Uint8Array.of(1));
  const batch = sender.capture(["a", "b"]);
  sender.state = "offline";
  sender.write("a", Uint8Array.of(3));

  for (const state of ["offline", "sleeping"] as const) {
    const target = new DeviceFolder();
    target.write("b", Uint8Array.of(2));
    target.state = state;
    assert.equal(batch.git(target), state);
    assert.equal(batch.file(target, "a"), state);
    assert.throws(() => target.capture(["b"]), new RegExp(state));
    target.state = "online";
    assert.deepEqual(target.paths(), ["b"]);
    assert.equal(batch.file(target, "a"), "delivered");
    assert.deepEqual(target.bytes("a"), Uint8Array.of(1));
    assert.deepEqual(target.paths(), ["a", "b"]);
    assert.equal(batch.git(target), "delivered");
    assert.deepEqual(target.paths(), ["a"]);
  }
});

test("An unselected file is neither delivered nor treated as a deletion", () => {
  const source = new DeviceFolder();
  const target = new DeviceFolder();
  target.write("private", Uint8Array.of(1));
  const selected = ["public"];
  const batch = source.capture(selected);
  selected.push("private");
  assert.throws(() => batch.file(target, "private"), /not captured/);
  batch.git(target);
  assert.deepEqual(target.bytes("private"), Uint8Array.of(1));
});

test("Outside paths cannot enter a device or a batch, even after a valid deletion", () => {
  const source = new DeviceFolder();
  const target = new DeviceFolder();
  const keep = "records/keep";
  target.write(keep, Uint8Array.of(1));
  const invalid = [
    "../escape", "dir/../../escape", "/escape", "C:/escape", "C:escape", "..\\escape",
    "", "dir/", "dir//file", "./file", "dir/../file", "bad\0name",
  ];
  for (const path of invalid) {
    assert.throws(() => source.capture([keep, path]).git(target), /path/i);
    assert.throws(() => source.write(path, Uint8Array.of(2)), /path/i);
    assert.throws(() => source.write(path, null), /path/i);
    assert.throws(() => source.bytes(path), /path/i);
  }
  assert.deepEqual(source.paths(), []);
  assert.deepEqual(target.paths(), [keep]);
  assert.deepEqual(target.bytes(keep), Uint8Array.of(1));
});

test("Empty bytes, missing files and deletions stay distinct across overwrites and deletes", () => {
  const source = new DeviceFolder();
  const target = new DeviceFolder();
  target.write("filled", Uint8Array.of(1, 2));
  target.write("empty", new Uint8Array());
  target.write("unselected", Uint8Array.of(9));

  source.write("filled", new Uint8Array());
  source.write("empty", null);
  source.write("ghost", null);
  source.write("created-empty", new Uint8Array());

  const batch = source.capture(["filled", "empty", "ghost", "created-empty"]);
  assert.equal(batch.git(target), "delivered");
  assert.deepEqual(target.paths(), ["created-empty", "filled", "unselected"]);
  assert.deepEqual(target.bytes("filled"), new Uint8Array());
  assert.deepEqual(target.bytes("created-empty"), new Uint8Array());
  assert.equal(target.bytes("empty"), null);
  assert.equal(target.bytes("ghost"), null);
  assert.deepEqual(target.bytes("unselected"), Uint8Array.of(9));
});

test("Multi-hop capture, typed views and read outputs do not alias across devices or replays", () => {
  const a = new DeviceFolder();
  const b = new DeviceFolder();
  const c = new DeviceFolder();
  const path = "notes/relay.bin";

  const shared = new SharedArrayBuffer(5);
  const sharedBytes = new Uint8Array(shared);
  sharedBytes.set([9, 10, 20, 30, 9]);
  a.write(path, sharedBytes.subarray(1, 4));
  sharedBytes.fill(0);

  const beforeCapture = a.bytes(path);
  assert.ok(beforeCapture);
  beforeCapture.fill(7);
  const listed = a.paths();
  listed.push("fake");
  assert.deepEqual(a.paths(), [path]);

  const hop1 = a.capture([path]);
  assert.equal(hop1.git(b), "delivered");
  const hop2 = b.capture([path]);

  a.write(path, null);
  b.write(path, Uint8Array.of(88));
  assert.equal(hop2.file(c, path), "delivered");

  const read1 = c.bytes(path);
  const read2 = c.bytes(path);
  assert.ok(read1 && read2);
  assert.notEqual(read1.buffer, read2.buffer);
  assert.equal(Object.getPrototypeOf(read1), Uint8Array.prototype);
  read1[0] = 99;
  assert.deepEqual(c.bytes(path), Uint8Array.of(10, 20, 30));

  assert.equal(hop1.git(b), "delivered");
  assert.deepEqual(b.bytes(path), Uint8Array.of(10, 20, 30));
});

test("Mid-sync offline and sleeping gaps preserve existing bytes until explicit deterministic replay", () => {
  function runScenario(unavailable: "offline" | "sleeping") {
    const sender = new DeviceFolder();
    const gitTarget = new DeviceFolder();
    const syncTarget = new DeviceFolder();
    sender.write("old", Uint8Array.of(1));
    sender.write("shared", Uint8Array.of(10));
    const base = sender.capture(["old", "shared"]);
    base.git(gitTarget);
    base.git(syncTarget);

    sender.write("old", null);
    sender.write("added", Uint8Array.of(2));
    sender.write("shared", Uint8Array.of(20));
    const update = sender.capture(["old", "added", "shared"]);
    sender.state = unavailable;
    sender.write("shared", Uint8Array.of(99));

    assert.equal(update.git(gitTarget), "delivered");
    assert.deepEqual(gitTarget.paths(), ["added", "shared"]);

    assert.equal(update.file(syncTarget, "added"), "delivered");
    const overlapPaths = syncTarget.paths();

    syncTarget.state = unavailable;
    assert.equal(update.file(syncTarget, "shared"), unavailable);
    assert.equal(update.git(syncTarget), unavailable);
    assert.deepEqual(syncTarget.bytes("shared"), Uint8Array.of(10));
    syncTarget.write("local", Uint8Array.of(5));

    syncTarget.state = "online";
    assert.deepEqual(syncTarget.bytes("shared"), Uint8Array.of(10));
    assert.equal(update.file(syncTarget, "old"), "delivered");
    assert.equal(update.file(syncTarget, "shared"), "delivered");
    assert.equal(base.file(syncTarget, "shared"), "delivered");
    assert.equal(update.git(syncTarget), "delivered");

    const snap = syncTarget.capture(["added", "shared", "local"]);
    syncTarget.write("shared", Uint8Array.of(77));
    assert.equal(snap.git(syncTarget), "delivered");

    return {
      overlapPaths,
      finalPaths: syncTarget.paths(),
      shared: [...(syncTarget.bytes("shared") ?? [])],
      local: [...(syncTarget.bytes("local") ?? [])],
      senderOfflineShared: [...(sender.bytes("shared") ?? [])],
    };
  }

  for (const state of ["offline", "sleeping"] as const) {
    const first = runScenario(state);
    const second = runScenario(state);
    assert.deepEqual(first, second);
    assert.deepEqual(first.overlapPaths, ["added", "old", "shared"]);
    assert.deepEqual(first.finalPaths, ["added", "local", "shared"]);
    assert.deepEqual(first.shared, [20]);
    assert.deepEqual(first.local, [5]);
    assert.deepEqual(first.senderOfflineShared, [99]);
  }
});

test("Path containment rejects lowercase drives, dot segments and uncaptured invalid reads while allowing hidden and special names", () => {
  const source = new DeviceFolder();
  const target = new DeviceFolder();
  const allowed = [
    ".obsidian/plugins/orbit/data.json",
    "笔记/会议 2026.md",
    "dir/.../file",
    "__proto__",
    "constructor",
    "toString",
  ];
  for (const [i, name] of allowed.entries()) source.write(name, Uint8Array.of(i + 1));
  const batch = source.capture(allowed);

  const rejected = [".", "..", "dir/./file", "dir/.", "c:/escape", "z:escape", "\\escape", "file:///etc/passwd"];
  for (const bad of rejected) {
    assert.throws(() => source.write(bad, Uint8Array.of(1)), /path/i);
    assert.throws(() => source.bytes(bad), /path/i);
    assert.throws(() => source.capture([bad]), /path/i);
    assert.throws(() => batch.file(target, bad), /not captured/i);
    target.state = "offline";
    assert.throws(() => batch.file(target, bad), /not captured/i);
    target.state = "online";
  }

  assert.equal(batch.git(target), "delivered");
  assert.deepEqual(target.paths(), [...allowed].sort());
  assert.deepEqual(target.bytes("__proto__"), Uint8Array.of(4));
  assert.deepEqual(target.bytes("toString"), Uint8Array.of(6));
});

test("A file path and its descendant cannot coexist on one device, while git replaces one with the other atomically", () => {
  const source = new DeviceFolder();
  const target = new DeviceFolder();
  target.write("records/state", Uint8Array.of(1));
  assert.throws(() => target.write("records/state/entry.json", Uint8Array.of(2)), /conflicts/);
  target.write("records/other/entry.json", Uint8Array.of(3));
  assert.throws(() => target.write("records/other", Uint8Array.of(4)), /conflicts/);
  assert.deepEqual(target.paths(), ["records/other/entry.json", "records/state"]);

  source.write("records/state/entry.json", Uint8Array.of(5));
  const add = source.capture(["records/state/entry.json"]);
  assert.throws(() => add.file(target, "records/state/entry.json"), /conflicts/);
  assert.deepEqual(target.paths(), ["records/other/entry.json", "records/state"]);

  source.write("records/state", null);
  const swap = source.capture(["records/state/entry.json", "records/state"]);
  assert.equal(swap.git(target), "delivered");
  assert.deepEqual(target.paths(), ["records/other/entry.json", "records/state/entry.json"]);
  assert.deepEqual(target.bytes("records/state/entry.json"), Uint8Array.of(5));
  assert.equal(target.bytes("records/state"), null);

  source.write("records/state/entry.json", null);
  source.write("records/state", Uint8Array.of(6));
  const back = source.capture(["records/state", "records/state/entry.json"]);
  assert.equal(back.git(target), "delivered");
  assert.deepEqual(target.paths(), ["records/other/entry.json", "records/state"]);
  assert.deepEqual(target.bytes("records/state"), Uint8Array.of(6));
});
