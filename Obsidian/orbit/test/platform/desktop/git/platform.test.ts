import assert from "node:assert/strict";
import fs, { link, mkdir, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";
import { GitProcess } from "../../../../src/platform/desktop/git/process.ts";
import { shared } from "../git-carrier/two.ts";
import { lab } from "./lab.ts";

test("a Git alias in the vault cannot make an executable outside it trusted", { tags: ["git.program"], skip: process.platform === "win32" }, async t => {
  const { root, home } = await lab(t);
  const marker = join(home, "used"), file = join(home, "tool");
  await writeFile(file, '#!/bin/sh\necho used > "' + marker + '"\necho git version 2.37.0\n', { mode: 0o755 });
  await fs.symlink(file, join(root, "git"));
  const path = process.env.PATH;
  process.env.PATH = root + ":" + path;
  try {
    const repo = await openGit(root, t.signal);
    await repo.dispose();
  } finally { process.env.PATH = path; }
  await assert.rejects(stat(marker), { code: "ENOENT" });
});

test("an explicit Git choice never runs a wrapper or silently falls back to another version", { tags: ["git.program"], skip: process.platform === "win32" }, async t => {
  const { root, home } = await lab(t);
  const folder = join(home, "工具 程序"), file = join(folder, "git"), marker = join(home, "wrapper-used");
  await mkdir(folder);
  const path = process.env.PATH;
  process.env.PATH = folder + ":" + path;
  try {
    await assert.rejects(openGit(root, t.signal, { gitPath: file }), { kind: "no-git" });
    await mkdir(file);
    await assert.rejects(openGit(root, t.signal, { gitPath: file }), { kind: "no-git" });
    await rm(file, { recursive: true });
    await writeFile(file, '#!/bin/sh\necho used > "' + marker + '"\necho git version 2.37.0\n', { mode: 0o755 });
    await assert.rejects(openGit(root, t.signal, { gitPath: file }), { kind: "no-git" });
    await assert.rejects(stat(marker), { code: "ENOENT" });
  } finally { process.env.PATH = path; }
});

test("missing and old Git give different stop reasons", { tags: ["git.program"], skip: process.platform === "win32" }, async t => {
  const { root, home } = await lab(t);
  const path = process.env.PATH;
  const actual = fs.realpath;
  const old = join(home, "git");
  await writeFile(old, "#!/bin/sh\necho git version 2.35.1\n", { mode: 0o755 });
  const mock = t.mock.method(fs, "realpath", async (file: string) => {
    if (file.endsWith("/git") && file !== old) throw Object.assign(new Error("missing"), { code: "ENOENT" });
    return actual(file);
  });
  try {
    syncBuiltinESMExports();
    process.env.PATH = "";
    await assert.rejects(openGit(root, t.signal), { kind: "no-git" });
    process.env.PATH = home;
    await assert.rejects(openGit(root, t.signal), { kind: "too-old" });
  } finally {
    process.env.PATH = path;
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test("an old index lock is an offer, not permission to remove a changed lock", { tags: ["git.stale-lock"] }, async t => {
  const { root } = await lab(t);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const file = join(repo.folder, "index.lock");
  assert.equal(await repo.staleLock(t.signal), null);
  await writeFile(file, "held");
  assert.equal(await repo.staleLock(t.signal), null);
  const { IndexLock } = await import("../../../../src/platform/desktop/git/index-lock.ts");
  let clear = false;
  const lock = new IndexLock(repo.folder, async () => clear);
  await utimes(file, 1, 1);
  assert.equal(await lock.offer(t.signal), null);
  clear = true;
  const approved = await lock.offer(t.signal);
  assert.ok(approved);
  await rename(file, file + ".old");
  await writeFile(file, "held");
  await utimes(file, 1, 1);
  assert.equal(await lock.clear(approved, t.signal), false);
  assert.equal(await readFile(file, "utf8"), "held");
  const next = await lock.offer(t.signal);
  assert.ok(next);
  clear = false;
  assert.equal(await lock.clear(next, t.signal), false);
  clear = true;
  assert.equal(await lock.clear(next, t.signal), true);
  await assert.rejects(stat(file), { code: "ENOENT" });
  assert.equal(await readFile(file + ".old", "utf8"), "held");
  await link(file + ".old", file);
  assert.equal(await lock.offer(t.signal), null);
});

test("the isolated view works without Windows symlink privilege and refreshes packed refs", { tags: ["git.repository-forms"] }, async t => {
  const { root, write, commit, git } = await lab(t);
  await write("Plan.md", "first");
  const first = await commit("first");
  await git("pack-refs", "--all");
  const proc = new GitProcess(root), dir = join(root, ".git");
  t.after(() => proc.dispose());
  const original = fs.symlink, platform = process.platform;
  try {
    Object.defineProperty(process, "platform", { value: "win32" });
    fs.symlink = async (from, to, type) => {
      if (type !== "junction") throw Object.assign(new Error("requires privilege"), { code: "EPERM" });
      await original(from, to, type);
    };
    syncBuiltinESMExports();
    await proc.bind(dir, dir, "sha1", "files");
  } finally {
    fs.symlink = original;
    Object.defineProperty(process, "platform", { value: platform });
    syncBuiltinESMExports();
  }
  assert.equal(await proc.text(["rev-parse", "HEAD"]), first);
  assert.doesNotMatch(await readFile(join(proc.commonView, "config"), "utf8"), /user|hooks|alias/);
  await write("Plan.md", "second");
  const second = await commit("second");
  await git("pack-refs", "--all");
  assert.equal(await proc.text(["rev-parse", "HEAD"]), second);
  await proc.dispose();
  assert.equal(await git("rev-parse", "HEAD"), second);
});

for (const [from, to] of [["spec.docx", "Spec.docx"], ["draft/spec.docx", "Draft/spec.docx"]] as const) {
  test("an ordinary file follows the spelling from " + from + " to " + to + " with changed bytes", { tags: ["git.letter-case-rename", "git.busy-files"] }, async t => {
    const s = await shared(t, { [from]: "old\r\n", "Other.txt": "before" }), a = await s.add("A");
    await a.now();
    await s.at(s.seed, "mv", from, "temporary");
    if (to.includes("/")) {
      await rm(join(s.seed, "draft"), { recursive: true });
      await mkdir(join(s.seed, "Draft"));
    }
    await s.at(s.seed, "mv", "temporary", to);
    await writeFile(join(s.seed, to), "new\r\n");
    await writeFile(join(s.seed, "Other.txt"), "after");
    await s.at(s.seed, "commit", "-qam", "new spelling");
    await s.at(s.seed, "push", "-q", "origin", "main");
    await a.now();
    assert.equal(await a.read("Other.txt"), "after");
    assert.equal(await a.read(to), "new\r\n");
    const names = await readdir(a.root);
    assert.ok(names.includes(to.split("/")[0]!));
    assert.ok(!names.includes(from.split("/")[0]!));
    assert.equal(await a.git("status", "--short"), "");
  });
}

test("an unavailable lock inspection is never proof that Git stopped", { tags: ["git.stale-lock"] }, async t => {
  const { root } = await lab(t);
  const { IndexLock } = await import("../../../../src/platform/desktop/git/index-lock.ts");
  const file = join(root, ".git/index.lock");
  await writeFile(file, "work");
  await utimes(file, 1, 1);
  const lock = new IndexLock(join(root, ".git"), async () => { throw new Error("cannot inspect process list"); });
  await assert.rejects(lock.offer(t.signal), /cannot inspect process list/);
  assert.equal(await readFile(file, "utf8"), "work");
});
