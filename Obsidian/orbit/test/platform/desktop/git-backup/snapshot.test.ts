import assert from "node:assert/strict";
import { mkdir, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { snapshot } from "../../../../src/platform/desktop/git-backup/snapshot.ts";
import { Folder } from "../../../../src/platform/desktop/git-carrier/folder.ts";
import { blobId } from "../../../../src/platform/desktop/git/index.ts";
import { simpleGuard } from "../git-carrier/simple-guard.ts";
import { lab, openLocalGit } from "../git/lab.ts";

const at = 1_800_000_000_000;
const author = { name: "Writer", email: "writer@example.invalid" };
const meta = { author, at, message: "Base" };
const page = (path: string, text: string) => ({ path, bytes: Buffer.from(text) });

async function fixture(t: TestContext) {
  const disk = await lab(t);
  const repo = await openLocalGit(disk.root);
  t.after(() => repo.dispose());
  const folder = new Folder(disk.root, repo.objectFormat, repo.folder, repo.common);
  const guard = { ...simpleGuard };
  const source = { repo, folder, guard };
  const id = (text: string) => blobId(repo.objectFormat, Buffer.from(text));
  const missing = async (text: string) => {
    const objects = await disk.git("cat-file", "--batch-all-objects", "--batch-check=%(objectname)");
    assert.equal(objects.split("\n").includes(id(text)), false, "the excluded bytes must not be in the object store");
  };
  return { ...disk, source, repo, guard, folder, id, missing };
}

test("both ignore trees, attributes, built-in privacy and guard refusals stay out of the objects and the title", { tags: ["git.commit-message", "sync.exact-commit"] }, async t => {
  const { write, guard, source, repo, git, missing } = await fixture(t);
  const policy = await repo.build(null, [page(".gitignore", "Remote.md\n"), page(".gitattributes", "Filter.md filter=external\n")], meta);
  assert.ok(policy);
  await write(".gitignore", "Here.md\n");
  const kept = ["Here.md", "Remote.md", "Filter.md", "Private/Words.md", "Orbit-Ob/private/log/a.jsonl", "Denied.md", "Unknown.md"];
  for (const path of kept) await write(path, "unique " + path);
  await write("Collaboration/legacy.json", "old release");
  await write("Plan.md", "shared");
  guard.going = async () => new Map([["Denied.md", "excluded"]]);
  guard.privacy = path => path === "Unknown.md" ? "unknown" : "shared";
  const result = await snapshot(source, { parent: null, policy, at }, t.signal);
  assert.deepEqual(result.pages.map(p => p.path), ["Plan.md"]);
  for (const path of kept) assert.ok(result.held.has(path), path);
  assert.match(result.message, /Plan/);
  assert.doesNotMatch(result.message, /Remote|Here|Filter|Words|Denied|Unknown/);
  assert.equal(await result.approve(), true);
  const commit = await repo.build(null, result.pages, { ...meta, message: result.message });
  assert.ok(commit);
  assert.equal(await git("show", commit + ":Plan.md"), "shared");
  for (const path of kept) await missing("unique " + path);
  await missing("old release");
});

test("a linked directory or an absent file cannot erase the last backup; explicit deletion needs the exact blob", { tags: ["git.linked-folder"] }, async t => {
  const { source, id, root, home, repo, write, git, missing } = await fixture(t);
  const parent = await repo.build(null, [page("Docs/Plan.md", "old"), page("Absent.md", "keep"), page("Gone.md", "delete")], meta);
  assert.ok(parent);
  const outside = join(home, "other");
  await mkdir(outside);
  await writeFile(join(outside, "Plan.md"), "outside");
  await symlink(outside, join(root, "Docs"), process.platform === "win32" ? "junction" : "dir");
  await write("New.md", "public");
  const removed = new Map([["Docs/Plan.md", id("old")], ["Absent.md", id("stale")], ["Gone.md", id("delete")]]);
  const result = await snapshot(source, { parent, policy: parent, at, removed }, t.signal);
  assert.deepEqual(result.pages.map(p => p.path).sort(), ["Gone.md", "New.md"]);
  assert.equal(await result.approve(), true);
  const commit = await repo.build(parent, result.pages, meta);
  assert.ok(commit);
  assert.equal(await git("show", commit + ":Docs/Plan.md"), "old");
  assert.equal(await git("show", commit + ":Absent.md"), "keep");
  assert.equal(await git("ls-tree", "--name-only", commit), "Absent.md\nDocs\nNew.md");
  await missing("outside");
});

test("same size and restored mtime do not hide an edit, and an edit during approval invalidates the frozen page", { tags: ["sync.exact-commit"] }, async t => {
  const { source, root, write, repo, git } = await fixture(t);
  const file = join(root, "Plan.md"), stamp = new Date(at);
  await write("Plan.md", "left");
  await utimes(file, stamp, stamp);
  const seed = await snapshot(source, { parent: null, policy: null, at }, t.signal);
  const parent = await repo.build(null, seed.pages, meta);
  assert.ok(parent);
  await write("Plan.md", "next");
  await utimes(file, stamp, stamp);
  const checked = await snapshot(source, { parent, policy: null, paths: ["Plan.md"], at }, t.signal);
  assert.equal(checked.pages[0]?.bytes?.toString(), "next");
  await write("Plan.md", "last");
  await utimes(file, stamp, stamp);
  assert.equal(await checked.approve(), false);
  assert.equal(await git("show", parent + ":Plan.md"), "left");
});

for (const change of ["guard", "ignore", "attributes"]) test("a new " + change + " policy before upload discards the quarantined backup", { tags: ["sync.exact-commit"] }, async t => {
  const { source, repo, write, home, guard, at: run, missing } = await fixture(t);
  const parent = await repo.build(null, [page("First.md", "old")], meta);
  assert.ok(parent);
  const remote = join(home, "remote");
  await run(home, "init", "-q", "--bare", remote);
  await repo.push(remote, "orbit/history", parent);
  await write("Plan.md", "no longer eligible");
  const result = await snapshot(source, { parent, policy: parent, at }, t.signal);
  assert.deepEqual(result.pages.map(p => p.path), ["Plan.md"]);
  const sent = await repo.build(parent, result.pages, meta, t.signal, {
    remote, branch: "orbit/history", expected: parent, async approve() {
      if (change === "guard") guard.generation++;
      else if (change === "ignore") await write(".gitignore", "Plan.md\n");
      else await write(".gitattributes", "Plan.md filter=other\n");
      return result.approve();
    },
  });
  assert.equal(sent, null);
  assert.equal(await run(remote, "rev-parse", "orbit/history"), parent);
  await missing("no longer eligible");
});

test("a rescan during review cannot replace the blob that the guard actually saw", { tags: ["sync.exact-commit"] }, async t => {
  const { source, guard, folder, write, id } = await fixture(t);
  await write("Plan.md", "checked");
  guard.going = async files => {
    assert.equal(files[0]?.version, id("checked"));
    await write("Plan.md", "not checked");
    await folder.look(["Plan.md"], t.signal);
    return new Map();
  };
  await assert.rejects(snapshot(source, { parent: null, policy: null, at }, t.signal), { kind: "policy" });
});

test("changing privacy mid-scan never returns an approved batch", { tags: ["sync.exact-commit"] }, async t => {
  const { guard, source, write, missing } = await fixture(t);
  await write("Plan.md", "held while changing policy");
  guard.going = async () => { guard.generation++; return new Map(); };
  await assert.rejects(snapshot(source, { parent: null, policy: null, at }, t.signal), { kind: "policy" });
  await missing("held while changing policy");
});
