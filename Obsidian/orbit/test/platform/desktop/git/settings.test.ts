import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { lab, openLocalGit } from "./lab.ts";

test("the address, branch, author, signing and hooks of a repository are read as text", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("Plan.md", "one\n");
  await commit();
  for (const [key, value] of [
    ["core.ignorecase", "true"], ["core.filemode", "false"], ["core.precomposeunicode", "true"], ["core.autocrlf", "input"],
    ["user.name", "安 Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.hooksPath", ".git/hooks"],
    ["remote.Team.url", "https://example.invalid/team/vault.git"], ["branch.main.remote", "Team"], ["branch.main.merge", "refs/heads/shared"],
  ]) await git("config", key!, value!);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.deepEqual(await repo.settings(), {
    branch: "main", ignoreCase: true, fileMode: false, precomposeUnicode: true, crlf: "input", hooks: [], signs: false, author: { name: "安 Ann", email: "ann@example.invalid" },
    remote: { name: "Team", branch: "shared", fetch: "https://example.invalid/team/vault.git", push: "https://example.invalid/team/vault.git" },
  });

  await write(".git/hooks/pre-push", "#!/bin/sh\nexit 1\n");
  await write(".git/hooks/commit-msg.sample", "");
  await git("config", "commit.gpgSign", "true");
  await git("config", "remote.Team.pushurl", "https://example.invalid/fork.git");
  const changed = await repo.settings();
  assert.equal(changed.signs, true);
  assert.equal(changed.remote?.push, "https://example.invalid/fork.git");
  assert.deepEqual(changed.hooks.map(hook => [hook.name, hook.file?.endsWith(join(".git", "hooks", "pre-push"))]), [["pre-push", true]]);

  await git("checkout", "-q", "--detach");
  const detached = await repo.settings();
  assert.deepEqual([detached.branch, detached.remote], [null, null]);
});

test("files that a filter such as Git LFS converts are named", async t => {
  const { root, write } = await lab(t);
  await write(".gitattributes", "*.png filter=lfs diff=lfs merge=lfs -text\n");
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.deepEqual(await repo.converted(["图 1.png", "Plan.md"]), new Set(["图 1.png"]));
  await assert.rejects(repo.converted(["a\0b.png"]), { kind: "invalid-input" });
});

test("local includes and config hooks never cross the boundary; the person's own rewrite still works", async t => {
  const { home, root, write, git, at, commit } = await lab(t);
  await write("note", "hello");
  const base = await commit(), peer = join(home, "peer"), marker = join(home, "marker");
  await at(home, "clone", "-q", "--bare", root, peer);
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => { if (old === undefined) delete process.env.HOME; else process.env.HOME = old; });
  const hook = '[hook "gate"]\n\tevent = reference-transaction\n\tcommand = "echo ran >> \'' + marker + '\' #"\n';
  await writeFile(join(home, ".gitconfig"), hook + '[url "file://' + peer + '"]\n\tinsteadOf = work:team/vault\n');
  const extra = join(home, "extra");
  await writeFile(extra, hook + '[user]\n\tname = from-include\n\temail = bad@example.invalid\n');
  await git("config", "include.path", extra);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.notEqual((await repo.settings()).author?.name, "from-include");
  await writeFile(join(home, "own"), "[user]\n\tname = Alice\n\temail = alice@example.invalid\n[commit]\n\tgpgSign = true\n");
  await writeFile(join(home, ".gitconfig"), '[include]\n\tpath = own\n' + await readFile(join(home, ".gitconfig"), "utf8"));
  const personal = await repo.settings();
  assert.equal(personal.author?.name, "Alice");
  assert.equal(personal.signs, true);
  await repo.updateRef("refs/heads/test", base, null);
  await repo.addWorktree(join(home, "copy"), base);
  assert.equal(await repo.fetch("work:team/vault", "main"), base);
  await assert.rejects(readFile(marker), { code: "ENOENT" });
  assert.equal(await git("rev-parse", "test"), base);
});

test("control characters, option-like or password-bearing addresses and other protocols are refused", async t => {
  const { root, write, commit } = await lab(t);
  await write("note", "hello");
  const base = await commit();
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  for (const url of ["-work:repo", "work:repo\n", "http://127.0.0.1:1/r", "git://127.0.0.1:1/r", "ext::echo", "file:///not-a-remote", "https://name:secret@127.0.0.1:1/r", "ssh://name:secret@127.0.0.1:1/r"]) {
    await assert.rejects(repo.push(url, "main", base), { kind: "invalid-input" });
  }
});
