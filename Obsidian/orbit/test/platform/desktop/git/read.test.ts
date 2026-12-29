import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, rename, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { lab, all } from "./lab.ts";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";

test("the root must be a repository of its own; an unborn, packed and detached HEAD can all be read", { tags: ["git.repository-forms"] }, async t => {
  const { home, root, git, commit, write } = await lab(t);
  await assert.rejects(openGit(home), { kind: "not-repository" });
  await write("dir/first", "file");
  await assert.rejects(openGit(join(root, "dir")), { kind: "subfolder" });
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.head(), null);
  const first = await commit();
  await git("pack-refs", "--all");
  assert.equal(await repo.head(), first);
  assert.ok((await all(repo.refs())).some(ref => ref.name === "refs/heads/main" && ref.oid === first));
  await git("switch", "--detach");
  assert.equal((await all(repo.refs())).find(ref => ref.name === "HEAD")?.target, null);
  await write("dir/first", "changed");
  const second = await commit();
  assert.equal(await repo.head(), second);
  assert.equal(await repo.mergeBase(first, second), first);
  const abort = AbortSignal.abort();
  await assert.rejects(repo.head(abort), { kind: "cancelled" });
});

test("a linked worktree hears the shared nested ref and its own HEAD, without polling Git", { tags: ["git.repository-forms"], timeout: 15000 }, async t => {
  const { home, git, write, commit, at } = await lab(t);
  await write("x.md", "x");
  await commit();
  const linked = join(home, "other");
  await git("worktree", "add", "-qb", "topic/deep", linked);
  const repo = await openGit(linked);
  t.after(() => repo.dispose());
  const count = repo.stats.starts;
  const abort = new AbortController();
  let announce!: () => void;
  const changed = new Promise<void>(resolve => { announce = resolve; });
  const unwatch = await repo.watch(announce, abort.signal);
  await writeFile(join(linked, "x.md"), "y");
  await at(linked, "commit", "-qam", "local");
  await changed;
  abort.abort();
  unwatch();
  assert.equal(repo.stats.starts, count);
  assert.equal(await repo.head(), await git("rev-parse", "topic/deep"));
});

for (const [format, refs] of [["sha1", "files"], ["sha256", "reftable"]] as const) {
  test(format + " and " + refs + ": objects, literal tree paths, renames, arbitrary bytes and missing names share batches", { tags: ["git.repository-forms"] }, async t => {
    const { root, git, write, commit } = await lab(t, "--object-format=" + format, "--ref-format=" + refs);
    await git("config", "core.precomposeUnicode", "false");
    const names = ["-x", "空 白/文\n件", "tab\t[ab]*", "UPPER.md", "lower.md", "é.md", "e\u0301-other.md", "@marker"];
    for (const name of names) await write(name, name);
    const bytes = Buffer.concat([Buffer.alloc(170000, 170), Buffer.from("\0\n中")]);
    await write("raw", bytes);
    const base = await commit();
    const repo = await openGit(root);
    t.after(() => repo.dispose());
    assert.equal(repo.objectFormat, format);
    assert.equal(repo.refFormat, refs);
    assert.equal(await repo.head(), base);
    const entries = await all(repo.tree(base));
    assert.deepEqual(entries.map(x => x.path).sort(), [...names, "raw"].sort());
    const start = repo.stats.starts;
    const objects = await all(repo.objects([...names, "raw", "missing"].map(path => ({ oid: base, path }))));
    assert.equal(repo.stats.starts - start, 1);
    assert.deepEqual(objects.slice(0, names.length).map(item => item?.bytes.toString()), names);
    assert.ok(objects.at(-2)?.bytes.equals(bytes));
    assert.equal(objects.at(-1), null);
    await git("mv", "--", names[1]!, "moved\n文");
    const head = await commit();
    const changes = await all(repo.diff(base, head));
    assert.deepEqual(changes.map(x => [x.status, x.oldPath, x.path]), [["R", names[1], "moved\n文"]]);
    const [previous] = await all(repo.objects([{ oid: head, parent: true, path: names[1]! }], { maxBytes: 3 }));
    assert.equal(previous?.bytes.length, 3);
    assert.equal(previous?.truncated, true);
    await assert.rejects(all(repo.objects([{ oid: "--help" }])), { kind: "invalid-input" });
    await assert.rejects(all(repo.objects([{ oid: base, path: "../elsewhere" }])), { kind: "invalid-input" });
    await assert.rejects(all(repo.objects([{ oid: base, path: "bad\0input" }])), { kind: "invalid-input" });
  });
}

test("a broken branch is not an unborn branch, and a cancelled batch stops even with the next blob buffered", async t => {
  const { root, write, commit } = await lab(t);
  await write("x", "first");
  const head = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const controller = new AbortController();
  const stream = repo.objects([{ oid: head, path: "x" }, { oid: head, path: "x" }], { signal: controller.signal });
  assert.equal((await stream.next()).value?.bytes.toString(), "first");
  controller.abort();
  await assert.rejects(stream.next(), { kind: "cancelled" });
  const branch = join(root, ".git/refs/heads/main");
  await writeFile(branch, "8".repeat(40) + "\n");
  await assert.rejects(repo.head(), { kind: "damaged" });
  await writeFile(branch, "broken\n");
  await assert.rejects(repo.head(), { kind: "damaged" });
});

test("a shallow boundary cannot be reported as the original author", async t => {
  const { root, home, at, write, commit } = await lab(t);
  await write("a", "first");
  await commit();
  await write("a", "second");
  await commit();
  const shallow = join(home, "shallow");
  await at(home, "clone", "-q", "--depth=1", "file://" + root, shallow);
  await assert.rejects(openGit(shallow), { kind: "shallow" });
});

test("an old timestamp and equal size cannot conceal changed bytes, even when git status is clean (core-01)", async t => {
  const { root, write, commit, git, home, at } = await lab(t);
  const when = Math.floor(Date.now() / 1000) - 3600;
  const path = "note.md", file = join(root, path);
  const save = async (value: string) => {
    await write(path, value);
    await utimes(file, when, when);
  };
  await save("bob works on still\n");
  const oid = await commit();
  await git("status", "--porcelain");
  await save("the folder is back\n");
  const status = await git("status", "--porcelain");
  t.diagnostic("status saw the edit: " + Boolean(status));
  const repo = await openGit(root, undefined, { deviceDir: home });
  t.after(() => repo.dispose());
  const changed = await repo.changed(oid, [
    { path, bytes: await readFile(file) }, { path: "deleted", bytes: null }, { path: "new", bytes: Buffer.alloc(0) },
  ]);
  assert.deepEqual(changed.map(item => item.path), [path, "new"]);
  const remote = join(home, "backup");
  await at(home, "clone", "-q", "--bare", root, remote);
  const next = await repo.build(oid, changed, { message: "copy", author: { name: "A", email: "a@example.invalid" } });
  assert.ok(next);
  await repo.push(remote, "main", next);
  assert.equal(await at(remote, "show", "HEAD:" + path), "the folder is back");
  assert.equal(await git("show", ":" + path), "bob works on still");
  assert.equal((await repo.changed(oid, [{ path, bytes: Buffer.from("bob works on still\n") }])).length, 0);
});

test("ignore batches keep literal names, exceptions and tracked files, and fail closed behind links", async t => {
  const { root, write, commit, home } = await lab(t);
  await write("tracked.bin", "x");
  await commit();
  await write(".gitignore", "*.bin\n!open.bin\n:!private\n");
  await symlink(home, join(root, "link"), "dir");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const names = ["中文 空 [x]\n.bin", "open.bin", "tracked.bin", "link/many/a", "link/many/b", ":!private", "ok"];
  assert.deepEqual(await repo.ignored(names), [names[0], names[3], names[4], names[5]]);
  assert.deepEqual(await repo.ignored(["tracked.bin"], { noIndex: true }), ["tracked.bin"]);
});

test("three simultaneous walks can read objects before yielding their next commits", async t => {
  const { root, write, commit } = await lab(t);
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    await write("n.md", String(i));
    ids.push(await commit("x".repeat(30000)));
  }
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const signal = AbortSignal.timeout(3000);
  const walk = async () => {
    const answers = [];
    for await (const c of repo.history(ids[4]!, { paths: ["n.md"], signal })) {
      for await (const row of repo.objects([{ oid: c.oid, path: "n.md" }], { signal })) answers.push(row?.bytes.toString());
    }
    assert.deepEqual(answers, ["4", "3", "2", "1", "0"]);
  };
  await Promise.all([walk(), walk(), walk()]);
  assert.ok(repo.stats.peak <= 4);
});

test("missing commit, root tree, subtree and blob are damage, not an absent page or a successful deletion", async t => {
  const { root, home, git, write, commit } = await lab(t);
  await write("dir/n.md", "text\n");
  const head = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const path = "dir/n.md";
  for (const rev of ["HEAD", "HEAD^{tree}", "HEAD:dir", "HEAD:" + path]) {
    const id = await git("rev-parse", rev);
    const file = join(root, ".git/objects", id.slice(0, 2), id.slice(2));
    const moved = join(home, "missing");
    await rename(file, moved);
    try {
      await assert.rejects(all(repo.objects([{ oid: head, path }])), { kind: "damaged" });
      await assert.rejects(repo.changed(head, [{ path, bytes: null }]), { kind: "damaged" });
    } finally { await rename(moved, file); }
  }
  await assert.rejects(all(repo.objects([{ oid: "a".repeat(40) }])), { kind: "damaged" });
  assert.deepEqual(await all(repo.objects(["dir/missing", "absent/n", "dir/n.md/child"].map(path => ({ path, oid: head })))), [null, null, null]);
});

test("a filtered clone never presents an unfetched old blob as a deletion", async t => {
  const { root, home, at, write, commit, git } = await lab(t);
  await write("dir/note", "before");
  const old = await commit();
  await write("dir/note", "after");
  await commit();
  await git("config", "uploadpack.allowFilter", "true");
  const part = join(home, "filtered");
  const blob = await git("rev-parse", old + ":dir/note");
  const source = join(home, "source");
  await rename(root, source);
  await at(home, "clone", "-q", "--no-checkout", "--no-local", "--filter=blob:none", "file://" + source, part);
  const missing = () => at(part, "rev-list", "--objects", "--all", "--missing=print");
  assert.ok((await missing()).includes("?" + blob));
  const repo = await openGit(part);
  t.after(() => repo.dispose());
  await assert.rejects(all(repo.objects([{ oid: old, path: "dir/note" }])), { kind: "damaged" });
  assert.ok((await missing()).includes("?" + blob));
});

test("names read from Git are independent of the local filesystem's reserved characters", async t => {
  const { pathOf } = await import("../../../../src/platform/desktop/git/format.ts");
  const descriptor = Object.getOwnPropertyDescriptor(process, "platform")!;
  Object.defineProperty(process, "platform", { value: "win32" });
  t.after(() => { Object.defineProperty(process, "platform", descriptor); });
  assert.equal(pathOf("Meeting 10:30.md"), "Meeting 10:30.md");
  assert.throws(() => pathOf("Meeting 10:30.md", true), { kind: "invalid-input" });
});

test("the vault disappeared, not the Git executable", async t => {
  const { root, home } = await lab(t);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  await rename(root, join(home, "away"));
  await assert.rejects(repo.head(), { kind: "not-repository" });
});

test("a tree walk can read each blob and its consumer can ask for HEAD", async t => {
  const { root, write, commit } = await lab(t);
  await write("note", "body".repeat(64000));
  const head = await commit();
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const signal = AbortSignal.timeout(2000);
  for await (const row of repo.tree(head, signal)) {
    for await (const item of repo.objects(Array(6).fill({ oid: row.oid }), { signal })) {
      assert.equal(item?.bytes.length, 256000);
      assert.equal(await repo.head(signal), head);
      break;
    }
  }
});
