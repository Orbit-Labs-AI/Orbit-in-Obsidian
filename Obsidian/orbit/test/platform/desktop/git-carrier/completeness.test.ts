import assert from "node:assert/strict";
import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { simpleGuard } from "./simple-guard.ts";
import { shared, type Side } from "./two.ts";

async function empty(t: TestContext) {
  const s = await shared(t), server = join(s.home, "empty.git"), root = join(s.home, "First");
  await s.at(s.home, "init", "-q", "--bare", "-b", "main", server);
  await s.at(s.home, "clone", "-q", server, root);
  await s.at(root, "config", "user.name", "First");
  await s.at(root, "config", "user.email", "first@example.invalid");
  await mkdir(root + " device");
  return { ...s, server, root };
}

test("an empty clone sends allowed bytes once and never recreates a deleted upstream", { tags: ["git.first-push", "git.fixed-branch"] }, async t => {
  const s = await empty(t), a = await s.open("First");
  await a.write("Plan.md", "first");
  await a.write("Orbit-Ob/private/secret.json", "private");
  const state = await a.now();
  assert.equal(state.phase, "settled", state.says?.en);
  assert.equal(await s.at(s.server, "ls-tree", "--name-only", "main"), "Plan.md");
  assert.equal(await a.git("rev-parse", "HEAD"), await s.at(s.server, "rev-parse", "main"));
  assert.equal(await a.git("status", "--short", "Plan.md"), "");
  await a.stop();
  await s.at(s.server, "update-ref", "-d", "refs/heads/main");
  const again = await s.open("First");
  await again.write("Later.md", "wait");
  assert.equal((await again.now()).cause, "no-branch");
  assert.equal(await s.at(s.server, "for-each-ref", "--format=%(refname)"), "");
});

test("a tag-only server and a vanished tracked tip are not an empty first start", { tags: ["git.first-push", "git.fixed-branch"] }, async t => {
  const s = await empty(t);
  await s.at(s.seed, "push", "-q", s.server, "HEAD:refs/tags/only");
  const a = await s.open("First");
  await a.write("Mine.md", "here");
  assert.equal((await a.now()).cause, "no-branch");
  assert.equal(await s.at(s.server, "for-each-ref", "--format=%(refname)"), "refs/tags/only");
  const other = await shared(t);
  await other.folder("New");
  await other.at(other.server, "update-ref", "-d", "refs/heads/main");
  const b = await other.open("New");
  await b.write("Mine.md", "here");
  assert.equal((await b.now()).cause, "no-branch");
  assert.equal(await other.at(other.server, "for-each-ref", "--format=%(refname)"), "");
});

test("a wrong pinned branch cannot send; a first publication leaves staging alone", { tags: ["git.first-push", "git.fixed-branch"] }, async t => {
  const s = await empty(t), a = await s.open("First", { branch: "review" });
  await a.write("Draft.md", "staged");
  await a.git("add", "Draft.md");
  assert.equal((await a.now()).cause, "moved");
  await a.stop();
  const b = await s.open("First");
  await b.write("Draft.md", "later");
  await b.now();
  assert.equal(await b.git("show", ":Draft.md"), "staged");
  await assert.rejects(b.git("rev-parse", "--verify", "HEAD"));
  await b.git("rm", "--cached", "-f", "Draft.md");
  await b.now();
  assert.equal(await s.at(s.server, "show", "main:Draft.md"), "later");
});

async function move(a: Side, from: string, to: string) {
  await rename(join(a.root, from), join(a.root, to));
  a.carrier.renamed(from, to);
}

test("a rename into a path requiring a signature cannot publish just the deletion", { tags: ["git.half-moves"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  const base = await a.git("rev-parse", "HEAD");
  t.mock.method(a.carrier.team, "prepare", async () => ({ required: new Set(["Moved.md"]) }));
  await move(a, "Plan.md", "Moved.md");
  await a.now();
  assert.equal(await s.at(s.server, "rev-parse", "main"), base);
  assert.equal(await s.there("Plan.md"), "one");
  assert.equal(await a.read("Moved.md"), "one\n");
  assert.equal(new Map(a.carrier.held()).get("Moved.md"), "unsigned");
});

test("a known rename travels before an unrelated edit and new work at the old name", { tags: ["git.renames-known"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  const base = await a.git("rev-parse", "HEAD");
  await move(a, "Plan.md", "Moved.md");
  await a.write("Moved.md", "different words");
  await a.write("Plan.md", "replacement");
  await a.now();
  assert.equal(await s.at(s.server, "rev-parse", "main^^"), base);
  assert.equal(await s.at(s.server, "show", "main^:Moved.md"), "one");
  await assert.rejects(s.at(s.server, "show", "main^:Plan.md"));
  assert.equal(await s.there("Moved.md"), "different words");
  assert.equal(await s.there("Plan.md"), "replacement");
  assert.equal(await a.git("status", "--short"), "");
});

test("one blocked destination holds the whole chain and a replacement across restart", { tags: ["git.half-moves", "git.renames-known"] }, async t => {
  const s = await shared(t, { "A.md": "first", "B.md": "second" }), a = await s.add("A");
  await a.now();
  await a.write(".gitignore", "C.md\n");
  await move(a, "B.md", "C.md");
  await move(a, "A.md", "B.md");
  await a.write("A.md", "replacement");
  await a.write("C.md", "edited after rename");
  await a.write("Other.md", "travels");
  await a.now();
  assert.equal(await s.there("Other.md"), "travels");
  assert.deepEqual(await Promise.all(["A.md", "B.md", "C.md"].map(s.there)), ["first", "second", null]);
  await a.stop();
  const again = await s.open("A");
  await again.now();
  assert.equal(await s.there("A.md"), "first");
  await again.remove(".gitignore");
  await again.now();
  assert.deepEqual(await Promise.all(["A.md", "B.md", "C.md"].map(s.there)), ["replacement", "first", "edited after rename"]);
  assert.equal(await s.at(s.server, "show", "main^:C.md"), "second");
});

test("the untracked file is protected before landing and listed beside it on restart", { tags: ["git.set-aside-copies", "git.interrupted-pull"] }, async t => {
  const s = await shared(t), kept: string[] = [];
  const a = await s.add("A", { guard: { ...simpleGuard, async beforeWrite(path, bytes) { kept.push(path + ":" + Buffer.from(bytes).toString()); } } });
  const b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await a.write("New.txt", "local");
  await b.write("New.txt", "other");
  await b.now();
  await a.now();
  assert.equal(await a.read("New.txt"), "other");
  assert.deepEqual(kept, ["New.txt:local"]);
  const copies = [...a.carrier.held()].filter(([, why]) => why === "kept-copy");
  assert.equal(copies.length, 1);
  const name = copies[0]![0];
  assert.match(name, /^New \(Orbit kept [a-f0-9-]{36}\)\.txt$/);
  assert.equal(await a.read(name), "local");
  await a.stop();
  const again = await s.open("A");
  await again.now();
  assert.deepEqual([...again.carrier.held()], copies);
  assert.equal(await s.there(name), null);
  await again.remove(name);
  await again.now();
  assert.deepEqual([...again.carrier.held()], []);
});

test("a staged obstruction stays staged; declining its guard backup displaces nothing", { tags: ["git.set-aside-copies", "git.interrupted-pull"] }, async t => {
  const s = await shared(t), a = await s.add("A", { guard: { ...simpleGuard, async beforeWrite() { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } } });
  const b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await a.write("New.txt", "staged");
  await a.git("add", "New.txt");
  await b.write("New.txt", "peer");
  await b.now();
  await a.now();
  assert.equal(await a.read("New.txt"), "staged");
  assert.equal(await a.git("show", ":New.txt"), "staged");
  await a.git("reset", "-q");
  await a.now();
  assert.equal(await a.read("New.txt"), "staged");
  assert.equal(a.carrier.place("New.txt")?.why, "full");
});
