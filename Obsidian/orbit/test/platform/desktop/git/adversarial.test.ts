import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, symlink, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lab, all } from "./lab.ts";
import { GitError, openGit } from "../../../../src/platform/desktop/git/index.ts";
import { openLocalGit as openGit } from "./lab.ts";

const who = { name: "Recorder", email: "recorder@example.invalid" };
const meta = (message: string) => ({ author: who, message });

test("a file-to-symlink type change in history does not break raw changes or line attribution", async t => {
  const { root, write, commit } = await lab(t);
  await write("note.md", "keep line 1\n");
  await write("thing", "regular file\n");
  const first = await commit("first");
  await unlink(join(root, "thing"));
  await symlink("note.md", join(root, "thing"));
  await commit("replace file with symlink");
  await write("note.md", "keep line 1\nadded line 2\n");
  const head = await commit("edit note");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal((await all(repo.history(head)))[1]?.diffs[0]?.changes[0]?.status, "T");
  const credits = await all(repo.lineAuthors(head, new Map([["note.md", [1, 2]]])));
  assert.equal(credits.find(c => c.line === 1)?.oid, first);
  assert.equal(credits.find(c => c.line === 2)?.oid, head);
});

test("editing and copying a note in the same commit keeps the original history and line authors", async t => {
  const { root, write, commit } = await lab(t);
  const body = Array.from({ length: 40 }, (_, i) => "line " + (i + 1)).join("\n") + "\n";
  await write("orig.md", body);
  const first = await commit("first", "Alice");
  await write("orig.md", body + "extra line\n");
  await write("copy.md", body);
  const head = await commit("edit and copy", "Bob");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.deepEqual((await all(repo.history(head, { paths: ["orig.md"] }))).map(c => c.oid), [head, first]);
  const credits = await all(repo.lineAuthors(head, new Map([["orig.md", [1, 41]]])));
  assert.equal(credits.find(c => c.line === 1)?.oid, first);
  assert.equal(credits.find(c => c.line === 41)?.oid, head);
});

test("disposing a repository while private recorder setup is in flight does not reject dispose", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("a.md", "a\n");
  await commit("init");
  const remote = join(home, "remote.git");
  await at(home, "clone", "-q", "--bare", root, remote);
  for (const ms of [0, 1, 2, 5]) {
    const repo = await openGit(root);
    const pending = repo.fetch(remote, "main").catch(err => err);
    if (ms > 0) await new Promise(resolve => setTimeout(resolve, ms));
    await repo.dispose();
    const err = await pending;
    assert.ok(err instanceof GitError && err.kind === "disposed");
  }
});

test("paths inside a nested repository count as ignored without failing the batch", async t => {
  const { root, home, at, git, write, commit } = await lab(t);
  await write("ok.md", "ok\n");
  await write(".gitignore", "skip.md\n");
  await commit("init");
  const sub = join(home, "sub.git");
  await at(home, "clone", "-q", "--bare", root, sub);
  await git("clone", "-q", sub, "Module");
  await git("add", "Module");
  await write("Module/One.md", "nested\n");
  await git("update-index", "--add", "--cacheinfo", "160000," + await git("rev-parse", "HEAD") + ",Unbuilt");
  await git("init", "-q", "Nested");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const paths = ["Module/One.md", "ok.md", "skip.md", "Unbuilt/a", "Nested/sub/page"];
  assert.deepEqual(await repo.ignored(paths), paths.filter(p => p !== "ok.md"));
});

test("a held reftable lock reports locked and leaves the lock file intact", async t => {
  const { root, write, commit } = await lab(t, "--ref-format=reftable");
  await write("a.md", "one\n");
  const base = await commit("base");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const next = await repo.build(base, [{ path: "a.md", bytes: Buffer.from("two\n") }], meta("two"));
  assert.ok(next);
  await repo.updateRef("refs/heads/record", base, null);
  const lock = join(root, ".git/reftable/tables.list.lock");
  await writeFile(lock, "other-writer");
  await assert.rejects(repo.updateRef("refs/heads/record", next, base), { kind: "locked" });
  assert.equal(await readFile(lock, "utf8"), "other-writer");
});

test("user log.showRoot and diff.submodule settings cannot drop root diffs or break walks", async t => {
  const { root, home, at, git, write, commit } = await lab(t);
  await write("a.md", "line 1\nline 2\n");
  const first = await commit("root");
  const remote = join(home, "sub.git");
  await at(home, "clone", "-q", "--bare", root, remote);
  await git("clone", "-q", remote, "sub");
  await git("add", "sub");
  await write("a.md", "line 1\nline 2 edited\n");
  const head = await commit("edit and add submodule");
  await git("config", "log.showRoot", "false");
  await git("config", "diff.submodule", "log");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const hist = await all(repo.history(head));
  assert.equal(hist.length, 2);
  assert.ok((hist.at(-1)?.diffs[0]?.changes.length ?? 0) >= 1);
  const credits = await all(repo.lineAuthors(head, new Map([["a.md", [1, 2]]])));
  assert.equal(credits.find(c => c.line === 1)?.oid, first);
  assert.equal(credits.find(c => c.line === 2)?.oid, head);
});

test("three consecutive push refusals rebuild on the latest remote tip without touching the user state", async t => {
  const { root, home, at, git, write, commit } = await lab(t);
  await write("base.md", "base\n");
  const base = await commit("base");
  const remote = join(home, "remote.git");
  await at(home, "clone", "-q", "--bare", root, remote);
  await write("base.md", "staged\n");
  await git("add", "base.md");
  await write("base.md", "unstaged\n");
  const indexBefore = await readFile(join(root, ".git/index"));
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  let remoteTip = base;
  let parent = base;
  for (let round = 1; round <= 4; round++) {
    const ours = await repo.build(parent, [{ path: "mine.md", bytes: Buffer.from("mine\n") }], meta("mine " + round));
    assert.ok(ours);
    if (round <= 3) {
      const peer = await repo.build(remoteTip, [{ path: "peer-" + round + ".md", bytes: Buffer.from("peer " + round + "\n") }], meta("peer " + round));
      assert.ok(peer);
      await repo.push(remote, "main", peer);
      remoteTip = peer;
      await assert.rejects(repo.push(remote, "main", ours), { kind: "rejected" });
      const tip = await repo.fetch(remote, "main");
      assert.ok(tip);
      parent = tip;
    } else {
      await repo.push(remote, "main", ours);
    }
  }
  assert.equal(await at(remote, "show", "main:mine.md"), "mine");
  assert.equal(await at(remote, "show", "main:peer-3.md"), "peer 3");
  assert.equal(await repo.head(), base);
  assert.ok((await readFile(join(root, ".git/index"))).equals(indexBefore));
  assert.equal(await readFile(join(root, "base.md"), "utf8"), "unstaged\n");
});
