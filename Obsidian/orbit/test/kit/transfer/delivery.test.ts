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
