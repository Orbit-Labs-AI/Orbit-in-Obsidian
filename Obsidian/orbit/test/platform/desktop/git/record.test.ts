import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFile, writeFile, stat } from "node:fs/promises";
import { lab, all } from "./lab.ts";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";

const who = { name: "Writer", email: "writer@example.invalid" };
const meta = { message: "记录\n\nAn isolated commit", author: who };
const page = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });

for (const format of ["sha1", "sha256"]) test(format + ": only the bytes checked are recorded; private staging leaves the real index, refs and files untouched", async t => {
  const { root, git, write, commit } = await lab(t, "--object-format=" + format);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const born = await repo.build(null, [page("first", "start")], meta);
  assert.ok(born);
  assert.equal(await git("show", born + ":first"), "start");
  assert.equal(await repo.head(), null);
  await write("leave", "base");
  await write("gone", "remove");
  await write("note", "checked");
  const base = await commit();
  await write("leave", "staged in someone else's index");
  await git("add", "leave");
  await write("note", "saved later");
  const index = join(root, ".git/index"), before = await readFile(index);
  const checked = page("note", "checked bytes");
  const name = "-名字\n[2]\t\".md";
  const call = repo.build(base, [checked, { path: "gone", bytes: null }, page(name, "line one\n\0last")], meta);
  checked.bytes.fill(120);
  const result = await call;
  assert.ok(result);
  assert.equal(await git("show", result + ":note"), "checked bytes");
  assert.equal(await git("show", result + ":leave"), "base");
  assert.equal(await git("rev-parse", result + "^"), base);
  assert.equal(await git("log", "-1", "--format=%an:%ae:%B", result), "Writer:writer@example.invalid:" + meta.message);
  assert.equal(await git("show", result + ":" + name), "line one\n\0last");
  assert.equal((await all(repo.tree(result))).some(row => row.path === "gone"), false);
  assert.equal(await repo.build(result, [page("note", "checked bytes"), { path: "gone", bytes: null }], meta), null);
  assert.ok((await readFile(index)).equals(before));
  assert.equal(await repo.head(), base);
  assert.equal(await readFile(join(root, "note"), "utf8"), "saved later");
  assert.equal((await all(repo.refs())).length, 2);
});

test("a private tree preserves names distinguished only by case or by Unicode representation on a folding disk", async t => {
  const { root } = await lab(t);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const paths = ["Case.md", "case.md", "é.md", "e\u0301.md", ":!one", "-dash.md", "line\nwith\ttab.md"];
  const id = await repo.build(null, paths.map((path, i) => page(path, "version " + i)), meta);
  assert.ok(id);
  assert.deepEqual((await all(repo.tree(id))).map(row => row.path).sort(), [...paths].sort());
  const edit = await repo.build(id, [page(paths[2]!, "changed"), { path: paths[0]!, bytes: null }], meta);
  assert.ok(edit);
  const rows = await all(repo.objects(paths.map(path => ({ oid: edit, path }))));
  assert.deepEqual(rows.map(row => row?.bytes.toString()), [undefined, "version 1", "changed", "version 3", "version 4", "version 5", "version 6"]);
});

test("a tree update cannot silently remove a file to make a directory, replace a directory or record a duplicate", async t => {
  const { root, write, commit } = await lab(t);
  await write("x", "held");
  await write("folder/a", "keep");
  const base = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  await assert.rejects(repo.build(base, [page("x/y", "new")], meta), { kind: "invalid-input" });
  await assert.rejects(repo.build(base, [page("folder", "new")], meta), { kind: "invalid-input" });
  await assert.rejects(repo.build(base, [page("x", "old"), page("x", "new")], meta), { kind: "invalid-input" });
  const result = await repo.build(base, [{ path: "x", bytes: null }, page("x/y", "new")], meta);
  assert.ok(result);
  assert.deepEqual((await all(repo.tree(result))).map(row => row.path), ["folder/a", "x/y"]);
});

test("a refused recorder push is rebuilt on the new remote tree without ever moving the vault branch", async t => {
  const { root, home, at, git, write, commit } = await lab(t);
  await write("note", "first");
  const base = await commit();
  const remote = join(home, "bare remote");
  await at(home, "clone", "-q", "--bare", root, remote);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const peer = await repo.build(base, [page("peer", "elsewhere")], meta);
  assert.ok(peer);
  const start = repo.stats.starts;
  const ours = await repo.build(base, [page("note", "new")], meta);
  assert.ok(ours);
  const progress: number[] = [];
  await repo.push(remote, "main", peer, { progress: percent => progress.push(percent) });
  assert.ok(repo.stats.starts - start <= 6);
  assert.ok(progress.length && progress.every(percent => percent >= 0 && percent <= 100));
  await assert.rejects(repo.push(remote, "main", ours), { kind: "rejected" });
  const latest = await repo.fetch(remote, "main");
  assert.equal(latest, peer);
  const retried = await repo.build(latest, [page("note", "new")], meta);
  assert.ok(retried);
  await repo.push(remote, "main", retried);
  assert.equal(await at(remote, "show", "HEAD:peer"), "elsewhere");
  assert.equal(await at(remote, "show", "HEAD:note"), "new");
  assert.equal(await repo.head(), base);
  assert.equal(await git("show", ":note"), "first");
  await assert.rejects(repo.push("https://u:secret@example.invalid/repo", "main", retried),
    error => error instanceof Error && !String(error).includes("secret") && String(error).includes("invalid-input"));
  await assert.rejects(repo.fetch(remote, "--upload-pack=anything"), { kind: "invalid-input" });
});

test("a fetch from another clone makes the new objects available, without changing FETCH_HEAD", async t => {
  const { root, git, home, at, write, commit } = await lab(t);
  await write("a", "a");
  const base = await commit();
  const remote = join(home, "other");
  await at(home, "clone", "-q", root, remote);
  await writeFile(join(remote, "a"), "changed");
  await at(remote, "commit", "-qam", "remote");
  const tip = await at(remote, "rev-parse", "HEAD");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.fetch(remote, "main"), tip);
  assert.equal(await git("show", tip + ":a"), "changed");
  assert.equal(await repo.head(), base);
  await assert.rejects(stat(join(root, ".git/FETCH_HEAD")), { code: "ENOENT" });
});

test("ref updates compare the expected tip, wait for Git locks and never unlink somebody else's lock", async t => {
  const { root, write, commit } = await lab(t);
  await write("a", "a");
  const base = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const next = await repo.build(base, [page("a", "b")], meta);
  assert.ok(next);
  await assert.rejects(repo.updateRef("refs/heads/main", next, base), { kind: "checked-out" });
  await repo.updateRef("refs/heads/record", base, null);
  await repo.updateRef("refs/heads/record", next, base);
  await assert.rejects(repo.updateRef("refs/heads/record", base, base), { kind: "rejected" });
  const lock = join(root, ".git/refs/heads/record.lock");
  await writeFile(lock, "owned elsewhere");
  await assert.rejects(repo.updateRef("refs/heads/record", base, next), { kind: "locked" });
  assert.equal(await readFile(lock, "utf8"), "owned elsewhere");
  assert.equal(await repo.head(), base);
});
