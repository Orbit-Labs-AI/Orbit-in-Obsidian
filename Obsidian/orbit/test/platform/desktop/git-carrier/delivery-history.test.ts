import assert from "node:assert/strict";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { shared, type Side } from "./two.ts";

async function firstStart(t: TestContext) {
  const { home, seed, at, open } = await shared(t);
  const server = join(home, "empty.git"), root = join(home, "First");
  await at(home, "init", "-q", "--bare", "-b", "main", server);
  await at(home, "clone", "-q", server, root);
  await at(root, "symbolic-ref", "HEAD", "refs/heads/main");
  await mkdir(join(home, "First device"));
  await at(root, "config", "user.name", "First");
  await at(root, "config", "user.email", "first@example.invalid");
  await at(root, "config", "commit.gpgSign", "false");
  await at(root, "config", "branch.main.remote", "origin");
  await at(root, "config", "branch.main.merge", "refs/heads/main");
  await writeFile(join(root, "Welcome.md"), "our first page\n");
  await at(root, "add", "Welcome.md");
  await at(root, "commit", "-qm", "a first local note");
  await writeFile(join(root, ".git/info/exclude"), "Journal.md\n");
  await writeFile(join(root, "Journal.md"), "personal thought\n");
  const refs = () => at(server, "for-each-ref", "--format=%(refname) %(objectname)");
  return { start: () => open("First"), server, seed, at, refs };
}

async function absent(side: Side, file: string, objects: string) {
  const oid = await side.git("hash-object", file);
  assert.ok(!objects.split("\n").includes(oid), file + " must not reach the object store");
}

test("a verified empty remote can start once but its lost branch cannot be initialized again", { tags: ["git.first-push", "git.fixed-branch"] }, async t => {
  const { start, at, server, refs } = await firstStart(t);
  assert.equal(await refs(), "");
  const first = await start();
  await first.now();
  await first.stop();
  assert.equal(await at(server, "show", "main:Welcome.md"), "our first page");
  await absent(first, "Journal.md", await at(server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)"));
  await at(server, "update-ref", "-d", "refs/heads/main");
  assert.equal(await refs(), "");
  await first.write("Later.md", "not a fresh repository\n");
  const again = await start();
  const state = await again.now();
  assert.equal(await refs(), "");
  assert.ok(state.says || state.cause);
  await absent(again, "Later.md", await at(server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)"));
});

test("the first carrier round may not create main on a remote with only an archival tag", { tags: ["git.first-push"] }, async t => {
  const { start, at, server, seed, refs } = await firstStart(t);
  await at(server, "fetch", "-q", seed, "refs/heads/main:refs/tags/archive");
  const before = await refs();
  assert.match(before, /^refs\/tags\/archive /);
  const a = await start();
  const index = await a.git("ls-files", "--stage"), head = await a.git("rev-parse", "HEAD");
  const state = await a.now();
  assert.equal(await refs(), before);
  assert.ok(state.says || state.cause);
  assert.equal(await a.git("ls-files", "--stage"), index);
  assert.equal(await a.git("rev-parse", "HEAD"), head);
  await absent(a, "Welcome.md", await at(server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)"));
});

test("a restart cannot silently repin a different checkout, upstream branch or repository at the same commit", { tags: ["git.fixed-branch"] }, async t => {
  const { add, open, home, at, server, there } = await shared(t);
  const a = await add("Anne");
  await a.now();
  await a.stop();
  const original = await a.git("remote", "get-url", "origin"), other = join(home, "other.git");
  await at(home, "clone", "--bare", "-q", server, other);
  await at(server, "branch", "parallel", "main");
  await a.write("Unsent.md", "only for the pinned branch\n");
  async function stillHere(remote: string) {
    const again = await open("Anne");
    const state = await again.now();
    await again.stop();
    await absent(again, "Unsent.md", await at(remote, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)"));
    assert.ok(state.says || state.cause);
    assert.equal(await again.read("Unsent.md"), "only for the pinned branch\n");
  }
  await a.git("switch", "-qc", "another", "--track", "origin/main");
  await stillHere(server);
  await a.git("switch", "-q", "main");
  await a.git("config", "branch.main.merge", "refs/heads/parallel");
  await stillHere(server);
  await a.git("config", "branch.main.merge", "refs/heads/main");
  await a.git("remote", "set-url", "origin", other);
  await stillHere(other);
  await a.git("remote", "set-url", "origin", original);
  const back = await open("Anne");
  await back.now();
  assert.equal(await there("Unsent.md"), "only for the pinned branch");
});

async function move(side: Side, from: string, to: string) {
  await rename(join(side.root, from), join(side.root, to));
  await side.carrier.renamed(from, to);
}

test("a blocked tail keeps the whole rename chain and a replacement at its old name local across restart", { tags: ["git.half-moves"] }, async t => {
  const { folder, open, there } = await shared(t, { "A.md": "alpha\n", "B.md": "beta\n" });
  const { root } = await folder("Anne");
  await writeFile(join(root, ".git/info/exclude"), "C.md\n");
  const a = await open("Anne");
  await a.now();
  await move(a, "B.md", "C.md");
  await move(a, "A.md", "B.md");
  await a.write("A.md", "a new note occupying A\n");
  await a.write("C.md", "edited after the move\n");
  await a.write("Progress.md", "an unrelated page\n");
  const names = ["A.md", "B.md", "C.md", "Progress.md"];
  const check = async (side: Side) => {
    await side.now();
    assert.deepEqual(await Promise.all(names.map(there)), ["alpha", "beta", null, "an unrelated page"]);
    assert.deepEqual(await Promise.all(names.map(side.read)), [
      "a new note occupying A\n", "alpha\n", "edited after the move\n", "an unrelated page\n",
    ]);
  };
  await check(a);
  await a.stop();
  await check(await open("Anne"));
});

test("a known move has its own exact tree before the note is rewritten and the old path reused", { tags: ["git.renames-known"] }, async t => {
  const { add, server, at, there } = await shared(t, { "Before.md": "original\n" });
  const a = await add("Anne");
  await a.now();
  const base = await at(server, "rev-parse", "main");
  await move(a, "Before.md", "After.md");
  await a.write("After.md", "nothing like the earlier words\n");
  await a.write("Before.md", "a replacement\n");
  await a.write("Extra.md", "not part of the move\n");
  await a.now();
  await a.now();
  const commits = (await at(server, "rev-list", "--reverse", "--first-parent", base + "..main")).split("\n");
  assert.ok(commits.length >= 2, "the first tree must show just the move");
  assert.equal(await at(server, "ls-tree", "-r", "--name-only", commits[0]!), "After.md");
  assert.equal(await at(server, "show", commits[0] + ":After.md"), "original");
  assert.deepEqual(await Promise.all(["After.md", "Before.md", "Extra.md"].map(there)), [
    "nothing like the earlier words", "a replacement", "not part of the move",
  ]);
});
