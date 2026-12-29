import assert from "node:assert/strict";
import { mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { openLocalGit } from "../git/lab.ts";
import { shared } from "./two.ts";

test("conflicting remote folder spellings stop the whole pull, list both names and let a repaired tip through", { tags: ["git.name-clash"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  const repo = await openLocalGit(s.seed);
  t.after(() => repo.dispose());
  const head = await repo.head();
  assert.ok(head);
  const meta = { author: { name: "Writer", email: "writer@example.invalid" }, message: "Two spellings" };
  const paths = ["Docs/A.md", "docs/B.md"];
  const bad = await repo.build(head, [...paths, "Also.md"].map(path => ({ path, bytes: Buffer.from(path) })), meta);
  assert.ok(bad);
  await repo.push(s.server, "main", bad, { expected: head });
  const status = await a.now();
  assert.equal(status.phase, "stopped");
  assert.match(status.says!.en, /name/i);
  assert.match(status.says!.zh, /名/);
  const held = new Map(a.carrier.held());
  for (const path of paths) assert.equal(held.get(path), "name");
  assert.equal(await a.read("Also.md"), null);
  assert.equal(await a.git("rev-parse", "HEAD"), head);
  const good = await repo.build(bad, [{ path: "docs/B.md", bytes: null }], meta);
  assert.ok(good);
  await repo.push(s.server, "main", good, { expected: bad });
  await a.now();
  assert.equal(await a.read("Also.md"), "Also.md");
  assert.equal(await a.read("Docs/A.md"), "Docs/A.md");
  assert.equal(new Map(a.carrier.held()).has("Docs/A.md"), false);
});

test("a linked folder is not a deletion or a source for Git while its neighbour still goes out", { tags: ["git.linked-folder"] }, async t => {
  const s = await shared(t, { "Docs/Plan.md": "old" }), a = await s.add("A");
  await a.now();
  const outside = join(s.home, "outside");
  await mkdir(outside);
  await writeFile(join(outside, "Plan.md"), "outside");
  await rm(join(a.root, "Docs"), { recursive: true });
  await symlink(outside, join(a.root, "Docs"), process.platform === "win32" ? "junction" : "dir");
  await a.write("Here.md", "local");
  await a.now();
  assert.equal(await s.there("Docs/Plan.md"), "old");
  assert.equal(await a.read("Docs/Plan.md"), "outside");
  assert.equal(await s.there("Here.md"), "local");
});

test("a sync title gives a time with its zone and the number of files, never a note name", { tags: ["git.commit-message"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  await a.write("Plan.md", "rewritten");
  await a.write("Another.md", "new");
  await a.now();
  assert.match(await s.at(s.server, "log", "-1", "--format=%s", "main"),
    /^docs\(sync\): \d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} [+-]\d{2}:\d{2} · 2 files$/);
});
