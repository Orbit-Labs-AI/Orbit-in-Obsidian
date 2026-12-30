import assert from "node:assert/strict";
import fs, { rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { shared } from "./two.ts";

const lock = (blocked: () => boolean, paths: readonly string[]) => {
  const open = fs.open;
  fs.open = async (path, ...args) => {
    if (blocked() && paths.includes(String(path))) throw Object.assign(new Error("busy"), { code: "EACCES" });
    return open(path, ...args);
  };
  syncBuiltinESMExports();
  return () => { fs.open = open; syncBuiltinESMExports(); };
};

test("a note edited while unreadable over several rounds with its old timestamp goes out once readable", { tags: ["sync.skipped-files", "git.busy-files"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  const file = join(a.root, "Plan.md"), old = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
  await utimes(file, old, old);
  await a.now();
  assert.equal(await s.there("Plan.md"), "one");
  const before = await stat(file);
  let locked = true;
  const unlock = lock(() => locked, [file]);
  t.after(unlock);
  await writeFile(file, "two\n");
  await utimes(file, before.atime, before.mtime);
  for (let i = 0; i < 3; i++) {
    await a.now();
    assert.equal(await s.there("Plan.md"), "one");
  }
  const changed = await stat(file);
  assert.equal(changed.size, before.size);
  assert.equal(changed.mtimeMs, before.mtimeMs);
  assert.equal(a.carrier.place("Plan.md")?.why, "busy");
  locked = false;
  await a.now();
  assert.equal(await s.there("Plan.md"), "two");
  assert.deepEqual([...a.carrier.held()], []);
});

test("a locked file that is deleted or comes back unchanged leaves nothing held", { tags: ["sync.skipped-files", "git.busy-files"] }, async t => {
  const s = await shared(t, { "Plan.md": "one\n", "Keep.md": "one\n" }), a = await s.add("A");
  await a.now();
  const head = await a.git("rev-parse", "HEAD");
  const plan = join(a.root, "Plan.md"), keep = join(a.root, "Keep.md");
  let locked = true;
  const unlock = lock(() => locked, [plan, keep]);
  t.after(unlock);
  await writeFile(plan, "two\n");
  await writeFile(keep, "one\n");
  await a.now();
  assert.deepEqual(new Map(a.carrier.held()), new Map([["Plan.md", "busy"], ["Keep.md", "busy"]]));
  await rm(plan);
  locked = false;
  await a.now();
  assert.equal(await s.there("Plan.md"), null);
  assert.equal(await s.there("Keep.md"), "one");
  assert.deepEqual([...a.carrier.held()], []);
  assert.notEqual(await a.git("rev-parse", "HEAD"), head);
  const settled = await a.git("rev-parse", "HEAD");
  await a.now();
  assert.equal(await a.git("rev-parse", "HEAD"), settled);
});

test("a rename whose destination cannot be read keeps the source until it can", { tags: ["git.half-moves"] }, async t => {
  const s = await shared(t, { "Old.md": "first\n", "Other.md": "keep\n" }), a = await s.add("A");
  await a.now();
  const dest = join(a.root, "New.md");
  await rename(join(a.root, "Old.md"), dest);
  a.carrier.renamed("Old.md", "New.md");
  let locked = true;
  const unlock = lock(() => locked, [dest]);
  t.after(unlock);
  await a.now();
  assert.equal(a.carrier.place("New.md")?.why, "busy");
  assert.equal(await s.there("Old.md"), "first");
  assert.equal(await s.there("New.md"), null);
  assert.equal(await a.read("Old.md"), null);
  assert.equal(await a.read("New.md"), "first\n");
  await a.write("Other.md", "changed\n");
  await a.now();
  assert.equal(await s.there("Other.md"), "changed");
  assert.equal(await s.there("Old.md"), "first");
  assert.equal(await s.there("New.md"), null);
  await a.now();
  assert.equal(await s.there("Old.md"), "first");
  assert.equal(await s.there("New.md"), null);
  locked = false;
  await a.now();
  assert.equal(await s.there("Old.md"), null);
  assert.equal(await s.there("New.md"), "first");
  assert.deepEqual([...a.carrier.held()], []);
});
