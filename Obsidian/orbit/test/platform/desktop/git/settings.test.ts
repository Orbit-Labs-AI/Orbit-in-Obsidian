import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { lab, openLocalGit } from "./lab.ts";

test("the address, branch, author, signing and hooks of a repository are read as text", async t => {
  const { root, git, write, commit } = await lab(t);
  await write("Plan.md", "one\n");
  await commit();
  for (const [key, value] of [
    ["user.name", "安 Ann"], ["user.email", "ann@example.invalid"], ["commit.gpgSign", "false"], ["core.hooksPath", ".git/hooks"],
    ["remote.Team.url", "https://example.invalid/team/vault.git"], ["branch.main.remote", "Team"], ["branch.main.merge", "refs/heads/shared"],
  ]) await git("config", key!, value!);
  const repo = await openLocalGit(root);
  t.after(() => repo.dispose());
  assert.deepEqual(await repo.settings(), {
    branch: "main", hooks: [], signs: false, author: { name: "安 Ann", email: "ann@example.invalid" },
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
});
