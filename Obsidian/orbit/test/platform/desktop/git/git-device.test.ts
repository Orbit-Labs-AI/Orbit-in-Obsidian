import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, open, readdir, readFile, realpath, rename, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { openGit } from "../../../../src/platform/desktop/git/index.ts";
import { IndexLock } from "../../../../src/platform/desktop/git/index-lock.ts";
import { shared } from "../git-carrier/two.ts";
import { lab, openLocalGit } from "./lab.ts";

test("an explicit missing Git or directory is not replaced by PATH, and a native Git works under a spaced Chinese path", async t => {
  const { home, root, git } = await lab(t);
  const name = process.platform === "win32" ? "git.exe" : "git";
  const bin = join(home, "本机 Git"), folder = join(bin, "folder", name);
  await mkdir(folder, { recursive: true });
  for (const gitPath of [join(bin, "absent", name), folder]) {
    await assert.rejects(openGit(root, t.signal, { gitPath }), { kind: "no-git" });
  }
  if (process.platform === "darwin") {
    await assert.rejects(openGit(root, t.signal, { gitPath: "/usr/bin/git" }), { kind: "no-git" });
  }
  const native = await realpath(process.platform === "linux"
    ? (await promisify(execFile)("which", ["git"], { timeout: 5000 })).stdout.trim()
    : join(await git("--exec-path"), name));
  const gitPath = process.platform === "win32" ? native : join(bin, name);
  if (gitPath !== native) await symlink(native, gitPath);
  const opened = await openGit(root, t.signal, { gitPath });
  try { assert.equal(await opened.head(t.signal), null); }
  finally { await opened.dispose(); }
});

test("index lock offers respect nine and eleven minutes, an active writer and a clock falling back", async t => {
  const { root } = await lab(t);
  const folder = join(root, ".git"), file = join(folder, "index.lock");
  let idle = true;
  const lock = new IndexLock(folder, async () => idle);
  const age = (minutes: number) => {
    const time = new Date(Date.now() - minutes * 60_000);
    return utimes(file, time, time);
  };
  await writeFile(file, "held", { flag: "wx" });
  await age(9);
  assert.equal(await lock.offer(t.signal), null);
  await age(11);
  idle = false;
  assert.equal(await lock.offer(t.signal), null);
  idle = true;
  const offered = await lock.offer(t.signal);
  assert.ok(offered);
  assert.equal(await readFile(file, "utf8"), "held");
  await age(-2);
  assert.equal(await lock.clear(offered, t.signal), false);
  assert.equal(await readFile(file, "utf8"), "held");
});

test("another index lock with the same size and timestamp survives confirmation of its predecessor", async t => {
  const { root } = await lab(t);
  const folder = join(root, ".git"), file = join(folder, "index.lock");
  const time = new Date(Date.now() - 11 * 60_000);
  const lock = new IndexLock(folder, async () => true);
  await writeFile(file, "first", { flag: "wx" });
  await utimes(file, time, time);
  const offered = await lock.offer(t.signal);
  assert.ok(offered);
  await rename(file, file + ".prior");
  await writeFile(file, "later", { flag: "wx" });
  await utimes(file, time, time);
  assert.equal(await lock.clear(offered, t.signal), false);
  assert.equal(await readFile(file, "utf8"), "later");
  const fresh = await lock.offer(t.signal);
  assert.ok(fresh);
  assert.equal(await lock.clear(fresh, t.signal), true);
  await assert.rejects(stat(file), { code: "ENOENT" });
});

test("a held file does not block its neighbors, and a later local edit survives reopening", async t => {
  const s = await shared(t, { "Busy.txt": "old", "Wait.txt": "old", "Other.md": "old" });
  const a = await s.add("Reader");
  await a.now();
  const held = await open(join(a.root, "Busy.txt"), "r");
  const waiting = await open(join(a.root, "Wait.txt"), "r");
  try {
    for (const path of ["Busy.txt", "Wait.txt", "Other.md"]) await writeFile(join(s.seed, path), "incoming");
    await s.at(s.seed, "commit", "-qam", "send files");
    await s.at(s.seed, "push", "-q", "origin", "main");
    await a.now();
    assert.equal(await a.read("Other.md"), "incoming");
    for (const path of ["Busy.txt", "Wait.txt"]) {
      assert.equal(await a.read(path), "old");
      assert.equal(a.carrier.place(path)?.why, "busy");
    }
    await a.stop();
  } finally {
    await Promise.all([held.close(), waiting.close()]);
  }
  await a.write("Busy.txt", "my edit");
  const back = await s.open("Reader");
  await back.now();
  assert.equal(await back.read("Busy.txt"), "my edit");
  assert.equal(await back.read("Wait.txt"), "incoming");
});

test("a folder and note change case together in both directions without losing a sibling or changing line endings", async t => {
  const text = "一\r\n二\r\n";
  const s = await shared(t, { "Work/Note.md": text, "Work/side.txt": "sibling" });
  const a = await s.add("Reader");
  await a.now();
  for (const [folder, file, to, name] of [
    ["Work", "Note.md", "work", "note.md"], ["work", "note.md", "Work", "Note.md"],
  ] as const) {
    await s.at(s.seed, "mv", folder, "Transit");
    await s.at(s.seed, "mv", "Transit/" + file, "Transit/temporary.md");
    await s.at(s.seed, "mv", "Transit/temporary.md", "Transit/" + name);
    await s.at(s.seed, "mv", "Transit", to);
    await s.at(s.seed, "commit", "-qm", "change spelling");
    await s.at(s.seed, "push", "-q", "origin", "main");
    await a.now();
    assert.deepEqual((await readdir(a.root)).filter(n => n.toLowerCase() === "work"), [to]);
    assert.deepEqual((await readdir(join(a.root, to))).sort(), [name, "side.txt"].sort());
    assert.equal(await a.read(to + "/" + name), text);
    assert.equal(await a.read(to + "/side.txt"), "sibling");
    assert.equal(await a.git("status", "--porcelain"), "");
  }
});

test("an empty clone and a linked SHA-256 reftable worktree can be inspected without changing the primary index", async t => {
  const { home, root, at, git, write, commit } = await lab(t, "--object-format=sha256", "--ref-format=reftable");
  const clone = join(home, "Empty clone"), remote = join(home, "empty.git");
  await at(home, "init", "-q", "--bare", "-b", "main", remote);
  await at(home, "clone", "-q", remote, clone);
  const empty = await openLocalGit(clone);
  try { assert.equal(await empty.head(t.signal), null); }
  finally { await empty.dispose(); }
  await write("Plan.md", "original");
  const first = await commit();
  const linked = join(home, "第二个 工作区");
  await git("worktree", "add", "-qb", "another", linked, first);
  const index = join(root, ".git", "index"), before = await readFile(index);
  const repo = await openLocalGit(linked);
  try {
    assert.equal(repo.refFormat, "reftable");
    assert.equal(repo.objectFormat, "sha256");
    assert.equal(await repo.head(t.signal), first);
    assert.notEqual(repo.folder, repo.common);
  } finally { await repo.dispose(); }
  assert.deepEqual(await readFile(index), before);
  assert.equal(await git("rev-parse", "HEAD"), first);
});

test("opening a vault below an unrelated repository leaves the parent's index and branch alone", async t => {
  const { root, write, commit, git } = await lab(t);
  await write("Vault/Note.md", "inside");
  await write("Outside.md", "outside");
  const first = await commit();
  const index = join(root, ".git", "index"), before = await readFile(index);
  await assert.rejects(openGit(join(root, "Vault"), t.signal), { kind: "subfolder" });
  assert.deepEqual(await readFile(index), before);
  assert.equal(await git("rev-parse", "HEAD"), first);
  assert.deepEqual(await readdir(join(root, "Vault")), ["Note.md"]);
});

test("a dead window releases its turn; only one live window publishes the edit", async t => {
  const s = await shared(t);
  const { root } = await s.folder("Window");
  await promisify(execFile)(process.execPath, [join(import.meta.dirname, "exit-with-lease.mjs"), join(root, ".git")], {
    timeout: 7000, signal: t.signal,
  });
  const first = await s.open("Window");
  await first.now();
  const second = await s.open("Window");
  assert.equal((await second.now()).phase, "paused");
  await first.write("Plan.md", "after restart");
  await first.now();
  assert.equal(await s.there("Plan.md"), "after restart");
  const revision = await s.at(s.home, "--git-dir", s.server, "rev-parse", "main");
  await first.stop();
  await second.now();
  assert.equal(await second.read("Plan.md"), "after restart");
  assert.equal(await s.at(s.home, "--git-dir", s.server, "rev-parse", "main"), revision);
});
