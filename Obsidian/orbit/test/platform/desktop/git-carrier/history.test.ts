import assert from "node:assert/strict";
import fs, { readFile, readdir, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { shared } from "./two.ts";
import { simpleGuard } from "./simple-guard.ts";

test("one window owns a vault; the other cannot publish an undo", { tags: ["sync.second-window-lock"] }, async t => {
  const s = await shared(t), first = await s.add("A");
  await first.now();
  const second = await s.open("A");
  assert.equal((await second.now()).phase, "paused");
  await first.write("Plan.md", "first");
  await first.now();
  await second.write("Plan.md", "one\n");
  await second.now();
  assert.deepEqual([await first.read("Plan.md"), await s.there("Plan.md")], ["one\n", "first"]);
  await first.stop();
  await second.now();
  assert.equal(second.carrier.place("Plan.md")?.why, "restored");
});

test("Git restore and reset to the old checkout do not publish a rollback", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  for (const verb of [["restore", "Plan.md"], ["reset", "--hard", "HEAD"]]) {
    await a.write("Plan.md", verb[0]!);
    await a.now();
    await a.git(...verb);
    await a.now();
    assert.equal(await s.there("Plan.md"), verb[0]);
    assert.equal(await a.read("Plan.md"), "one\n");
    assert.equal(a.carrier.place("Plan.md")?.why, "restored");
  }
});

test("a new exclusion in either copy never enters even the private snapshot", { tags: ["sync.skipped-files"] }, async t => {
  const s = await shared(t);
  let armed = false;
  const a = await s.add("A", { guard: { ...simpleGuard, async going(files, signal) {
    if (armed) {
      armed = false;
      await a.write(".gitignore", "local.txt\n");
      await a.write("local.txt", "new draft");
    }
    const held = new Map(await simpleGuard.going(files, signal));
    if (files.some(file => file.path === "restricted.txt")) held.set("restricted.txt", "private");
    return held;
  } } });
  await a.now();
  await writeFile(join(s.seed, ".gitignore"), "server.txt\n");
  await s.at(s.seed, "add", ".gitignore");
  await s.at(s.seed, "commit", "-qm", "exclude");
  await s.at(s.seed, "push", "-q", "origin", "main");
  const names = ["local.txt", "server.txt", "restricted.txt", "Orbit/private/a.txt"];
  for (const path of names) await a.write(path, path);
  armed = true;
  await a.now();
  const objects = await a.git("rev-list", "--objects", "--all");
  for (const path of names) {
    assert.equal(await s.there(path), null);
    assert.equal(objects.includes(" " + path), false);
  }
});

test("a zero-filled canvas and a note stripped down to properties do not replace good versions", { tags: ["sync.emptied-files"] }, async t => {
  const s = await shared(t, { "a.canvas": "draw", "b.md": "words" }), side = await s.folder("A");
  await writeFile(join(side.root, "a.canvas"), Buffer.alloc(9));
  await writeFile(join(side.root, "b.md"), "---\ncolor: red\n---\n");
  const a = await s.open("A");
  await a.now();
  assert.deepEqual([await s.there("a.canvas"), await s.there("b.md")], ["draw", "words"]);
  assert.equal(a.carrier.place("a.canvas")?.why, "emptied");
});

test("unsupported names are held on every platform", { tags: ["sync.skipped-files"], skip: process.platform === "win32" }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  await a.write("NUL.txt", "local");
  await a.now();
  assert.equal(await s.there("NUL.txt"), null);
  assert.equal(a.carrier.place("NUL.txt")?.why, "name");
});

for (const boundary of ["displace", "install"]) test("a save at " + boundary + " stays on disk and the peer keeps its version", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t, { "work.txt": "base" }), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.write("work.txt", "peer");
  await b.now();
  const file = join(a.root, "work.txt"), rename = fs.rename, link = fs.link;
  let wrote = false;
  try {
    if (boundary === "displace") fs.rename = async (from, to) => {
      if (from === file && !wrote) { wrote = true; await writeFile(file, "unsent"); }
      return rename(from, to);
    };
    else fs.link = async (from, to) => {
      if (to === file && !wrote) { wrote = true; await writeFile(file, "unsent"); }
      return link(from, to);
    };
    syncBuiltinESMExports();
    await a.now();
  } finally { fs.rename = rename; fs.link = link; syncBuiltinESMExports(); }
  assert.ok(wrote);
  assert.deepEqual([await a.read("work.txt"), await s.there("work.txt")], ["unsent", "peer"]);
  const pending = join(a.root, ".git/.orbit-landing");
  const [id] = await readdir(pending);
  assert.equal(await readFile(join(pending, id!, ".orbit-git-next.part"), "utf8"), "peer");
  await a.stop();
  const again = await s.open("A");
  assert.equal((await again.now()).phase, "stopped");
  assert.equal(await again.read("work.txt"), "unsent");
});
