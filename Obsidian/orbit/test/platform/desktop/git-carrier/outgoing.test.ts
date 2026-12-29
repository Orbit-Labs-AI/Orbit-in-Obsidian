import assert from "node:assert/strict";
import { lstat, mkdir, mkdtemp, rename, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Folder } from "../../../../src/platform/desktop/git-carrier/folder.ts";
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

test("restoring a linked folder reconciles a remote deletion instead of holding it as checkout", { tags: ["git.linked-folder"] }, async t => {
  const s = await shared(t, { "pictures/one.txt": "1\n", "pictures/two.txt": "2\n" });
  const a = await s.add("A"), b = await s.add("B");
  await a.now(); await b.now();
  await b.remove("pictures/two.txt");
  await b.now();
  assert.equal(await s.there("pictures/two.txt"), null);
  const outside = join(s.home, "outside");
  await mkdir(outside);
  await rm(join(a.root, "pictures"), { recursive: true });
  await symlink(outside, join(a.root, "pictures"), process.platform === "win32" ? "junction" : "dir");
  await a.now();
  await rm(join(a.root, "pictures"));
  await mkdir(join(a.root, "pictures"));
  await writeFile(join(a.root, "pictures/one.txt"), "1\n");
  await writeFile(join(a.root, "pictures/two.txt"), "2\n");
  await a.now();
  assert.equal(await a.read("pictures/two.txt"), null);
  assert.equal(new Map(a.carrier.held()).get("pictures/two.txt"), undefined);
});

test("a touched path is read again even when its cached stat stamp matches", { tags: ["sync.exact-commit"] }, async t => {
  const root = await mkdtemp(join(tmpdir(), "orbit-folder-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "Note.md"), "aaaa");
  const folder = new Folder(root, "sha1", join(root, ".git"), join(root, ".git"));
  const signal = new AbortController().signal;
  assert.deepEqual(await folder.look(["Note.md"], signal), ["Note.md"]);
  await writeFile(join(root, "Note.md"), "bbbb");
  const info = await lstat(join(root, "Note.md"), { bigint: true });
  const seen = folder.files.get("Note.md")!;
  folder.files.set("Note.md", { ...seen, stamp: [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(":") });
  assert.deepEqual(await folder.look(["Note.md"], signal), [], "a matching stamp is trusted without the rule");
  const changed = await folder.look(["Note.md"], signal, undefined, undefined, new Set(["Note.md"]));
  assert.deepEqual(changed, ["Note.md"]);
  assert.notEqual(folder.files.get("Note.md")?.oid, seen.oid);
});

test("after restoring a linked folder, a same-length edit sharing the prior whole-second time still reaches the remote", { tags: ["git.linked-folder"] }, async t => {
  const initial = "bob works on still\n", finalText = "the folder is back\n";
  const s = await shared(t, {
    "note.md": "note\n",
    "pictures/one.txt": "1\n",
    "pictures/deep/three.txt": "3\n",
  });
  const [ann, bob] = await Promise.all([s.add("Ann"), s.add("Bob")]);
  await Promise.all([ann.now(), bob.now()]);
  const pic = join(bob.root, "pictures"), away = join(s.home, "another disk");
  await rename(pic, away);
  await symlink(away, pic, process.platform === "win32" ? "junction" : "dir");
  bob.carrier.touched("pictures", { folder: true });
  await bob.write("note.md", "bob works on\n");
  bob.carrier.touched("note.md");
  await bob.now();
  await ann.write("pictures/one.txt", "1 by the team\n");
  await ann.now();
  const oldSec = Math.floor(Date.now() / 1000) - 10;
  const notePath = join(bob.root, "note.md");
  await writeFile(notePath, initial);
  await utimes(notePath, oldSec, oldSec + 0.028);
  bob.carrier.touched("note.md");
  await bob.now();
  assert.equal(await s.there("note.md"), "bob works on still");
  const before = await lstat(notePath, { bigint: true });
  await rm(pic);
  await rename(away, pic);
  bob.carrier.touched("pictures/one.txt");
  await writeFile(notePath, finalText);
  await utimes(notePath, oldSec, oldSec + 0.071);
  const after = await lstat(notePath, { bigint: true });
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeNs / 1_000_000_000n, before.mtimeNs / 1_000_000_000n);
  if (process.platform !== "win32") assert.equal(after.ino, before.ino);
  bob.carrier.touched("note.md");
  const state = await bob.now();
  assert.equal(state.phase, "settled");
  assert.deepEqual([...bob.carrier.held()], []);
  assert.equal(await bob.read("note.md"), finalText);
  assert.equal(await s.there("note.md"), "the folder is back");
  assert.equal(await bob.git("show", "HEAD:note.md"), "the folder is back");
  assert.equal(await bob.read("pictures/one.txt"), "1 by the team\n");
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
