import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { readFile, writeFile, stat } from "node:fs/promises";
import { lab, all, openLocalGit as openGit } from "./lab.ts";
import { requireVersion } from "../../../../src/platform/desktop/git/index.ts";

test("older versions fail explicitly instead of using a path protocol that splits on newlines", () => {
  assert.throws(() => requireVersion("git version 2.45.2"), { kind: "too-old" });
  requireVersion("git version 2.46.0");
});

test("worktrees are detached outside the vault, populated without repository commands and not overwritten", async t => {
  const { root, home, write, commit, git, at } = await lab(t);
  const file = "中文\nnew.md";
  await write(file, "before\n");
  const base = await commit();
  await write(file, "after\n");
  await write(".gitattributes", "*.md diff=driver filter=driver\n");
  const head = await commit();
  const remote = join(home, "remote");
  await at(home, "clone", "-q", "--bare", root, remote);
  const marker = join(home, "marker");
  const cmd = (name: string) => "echo " + name + " >> '" + marker + "'";
  for (const name of ["core.fsmonitor", "core.sshCommand", "diff.external", "diff.driver.textconv",
    "filter.driver.clean", "filter.driver.smudge", "filter.driver.process", "gpg.program"]) await git("config", name, cmd(name));
  for (const hook of ["post-checkout", "pre-push", "reference-transaction", "post-index-change"]) {
    await writeFile(join(root, ".git/hooks", hook), "#!/bin/sh\n" + cmd(hook) + "\n", { mode: 0o755 });
  }
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const path = join(home, "copy\noutside");
  await assert.rejects(repo.addWorktree(join(root, "copy"), head), { kind: "invalid-input" });
  await repo.addWorktree(path, head);
  const worktrees = await all(repo.worktrees());
  const found = worktrees.find(entry => entry.path === path);
  assert.equal(found?.head, head);
  assert.equal(found?.branch, null);
  assert.equal(worktrees.find(entry => entry.path === root)?.branch, "refs/heads/main");
  assert.equal(await readFile(join(path, file), "utf8"), "after\n");
  assert.equal(await at(path, "-c", "core.fsmonitor=false", "show", ":" + file), "after");
  await writeFile(join(path, file), "keep this");
  await assert.rejects(repo.addWorktree(path, base), { kind: "invalid-input" });
  assert.equal(await readFile(join(path, file), "utf8"), "keep this");
  assert.equal((await all(repo.diff(base, head))).length, 2);
  assert.equal((await all(repo.history(head))).length, 2);
  assert.deepEqual(await repo.ignored([file]), []);
  const next = await repo.build(head, [{ path: file, bytes: Buffer.from("third") }],
    { author: { name: "A", email: "a@example.invalid" }, message: "record" });
  assert.ok(next);
  await repo.push(remote, "main", next);
  assert.equal(await repo.fetch(remote, "main"), next);
  assert.equal(await readFile(marker, "utf8").catch(err => { if (err.code === "ENOENT") return ""; throw err; }), "");
});

test("a shell's Git repository, tracing and config cannot redirect reads or receive edits", { tags: ["git.own-repository"] }, async t => {
  const { root, home, write, commit, at } = await lab(t);
  await write("file", "right");
  const current = await commit();
  const other = join(home, "other");
  await at(home, "init", "-q", "-b", "main", other);
  const trace = join(home, "trace");
  const settings = { GIT_DIR: join(other, ".git"), GIT_INDEX_FILE: join(other, ".git/index"), GIT_TRACE: trace,
    GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.worktree", GIT_CONFIG_VALUE_0: other };
  for (const [key, value] of Object.entries(settings)) {
    const before = process.env[key];
    t.after(() => { if (before === undefined) delete process.env[key]; else process.env[key] = before; });
    process.env[key] = value;
  }
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.head(), current);
  await repo.updateRef("refs/heads/new", current, null);
  assert.equal(await at(root, "rev-parse", "refs/heads/new"), current);
  assert.equal(await at(other, "for-each-ref"), "");
  await assert.rejects(stat(trace), { code: "ENOENT" });
});

test("Git from the user's PATH is checked, a too-old one is skipped and the vault never supplies Git", { tags: ["git.program"], skip: process.platform === "win32" }, async t => {
  const { home, root, write } = await lab(t);
  const old = process.env.PATH;
  process.env.PATH = [root, home, old].join(":");
  t.after(() => { process.env.PATH = old; });
  const marker = join(home, "checked");
  await writeFile(join(home, "git"), '#!/bin/sh\necho home >> "' + marker + '"\necho git version 2.37.1\n', { mode: 0o755 });
  await writeFile(join(root, "git"), '#!/bin/sh\necho vault >> "' + marker + '"\n', { mode: 0o755 });
  await write("file", "body");
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  assert.equal(await repo.head(), null);
  assert.equal(await readFile(marker, "utf8"), "home\n");
});

test("LFS stays byte-for-byte, a linked branch is protected and a trusted local remote controls its hooks", async t => {
  const { home, root, write, commit, git, at } = await lab(t);
  const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:" + "a".repeat(64) + "\nsize 9\n";
  await write("image.png", pointer);
  await write(".gitattributes", "*.png filter=lfs diff=lfs merge=lfs -text\n");
  const base = await commit();
  await git("worktree", "add", "-q", "-b", "linked", join(home, "linked"), base);
  const repo = await openGit(root);
  t.after(() => repo.dispose());
  const folder = join(home, "copy");
  await repo.addWorktree(folder, base);
  assert.equal(await readFile(join(folder, "image.png"), "utf8"), pointer);
  const pages = [{ path: "image.png", bytes: Buffer.from("real png!") }];
  assert.equal((await repo.changed(base, pages)).length, 1);
  const next = await repo.build(base, pages, { author: { name: "A", email: "a@example.invalid" }, message: "record" });
  assert.ok(next);
  assert.equal(await git("show", next + ":image.png"), "real png!");
  await assert.rejects(repo.updateRef("refs/heads/linked", next, base), { kind: "checked-out" });
  const remote = join(home, "local.git");
  await at(home, "clone", "-q", "--bare", root, remote);
  await writeFile(join(remote, "hooks/post-receive"), "#!/bin/sh\necho ran > hook-result\n", { mode: 0o755 });
  await repo.push(remote, "main", next);
  assert.equal(await readFile(join(remote, "hook-result"), "utf8"), "ran\n");
});
