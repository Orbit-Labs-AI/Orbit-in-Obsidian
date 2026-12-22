import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createGitLab } from "../../orbit-testkit/git.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { gitIgnores } = loader.createSandbox().source("orbit-core/node/git-ignores.js");
const SILENT = /Git could not say whether it ignores the history packs, so nothing was removed\./;
const packs = "Collaboration/log/packs/history";
const pair = name => [`${packs}/${name}.json`, `${packs}/${name}.index.json`];

function vaultWith(t, ignore = "") {
  const lab = createGitLab(t, { files: { "README.md": "init\n", ".gitignore": ignore } });
  return { lab, folder: lab.clone("bob") };
}

function program(t, lab, name, script) {
  const file = path.join(lab.root, name);
  writeFileSync(file, `#!/bin/sh\n${script}\n`);
  chmodSync(file, 0o755);
  return file;
}

describe("asking Git whether it ignores history packs", () => {
  it("one ignored file among many shared ones is enough, wherever it stands in the list", async t => {
    const { folder } = vaultWith(t, "**/packs/history/b.*\n");
    assert.equal(await gitIgnores(folder, pair("a")), false);
    assert.equal(await gitIgnores(folder, pair("b")), true);
    assert.equal(await gitIgnores(folder, [...pair("a"), ...pair("c"), pair("b")[1]]), true);
  });

  it("names with spaces, brackets and Chinese characters are taken as they are", async t => {
    const { folder } = vaultWith(t, "/协作 \\[team\\]/packs/\n");
    assert.equal(await gitIgnores(folder, ["协作 [team]/packs/a.json"]), true);
    assert.equal(await gitIgnores(folder, ["协作 t/packs/a.json", "协作 [team]/log/a.json"]), false);
  });

  it("a rule that takes the packs back out of an ignored folder counts as shared", async t => {
    const { folder } = vaultWith(t, "Collaboration/log/*\n!Collaboration/log/packs/\n");
    assert.equal(await gitIgnores(folder, pair("a")), false);
    assert.equal(await gitIgnores(folder, ["Collaboration/log/other/a.json"]), true);
  });

  it("more packs than fit into one command line are all asked about", async t => {
    const { folder } = vaultWith(t, "**/packs/history/last.json\n");
    const many = Array.from({ length: 20_000 }, (_, n) => pair(`00000000-0000-4000-8000-${String(n).padStart(12, "0")}`)).flat();
    assert.equal(await gitIgnores(folder, many), false);
    assert.equal(await gitIgnores(folder, [...many, `${packs}/last.json`]), true);
  });

  it("the answer is about the vault's own repository even when another one is inherited", async t => {
    const { folder } = vaultWith(t, "**/packs/\n"), other = createGitLab(t).clone("carol"), before = process.env.GIT_DIR;
    process.env.GIT_DIR = path.join(other, ".git");
    try { assert.equal(await gitIgnores(folder, pair("a")), true); }
    finally { if (before === undefined) delete process.env.GIT_DIR; else process.env.GIT_DIR = before; }
  });

  for (const [what, prepare] of [
    ["the vault has no folder on this disk", () => ["", {}]],
    ["the vault is not a repository", ({ lab }) => { const at = path.join(lab.root, "plain"); mkdirSync(at); return [at, {}]; }],
    ["the repository is damaged", ({ folder }) => { rmSync(path.join(folder, ".git", "HEAD")); return [folder, {}]; }],
    ["Git is missing", ({ lab, folder }) => [folder, { binary: path.join(lab.root, "no-git") }]],
    ["the stand-in for Git fails with the code that means no", ({ t, lab, folder }) => [folder, { binary: program(t, lab, "git-shim", "echo 'xcrun: error: invalid active developer path' >&2; exit 1") }]],
    ["Git ends before it has answered for every file", ({ t, lab, folder }) => [folder, { binary: program(t, lab, "git-cut", "cat >/dev/null; printf '\\0\\0\\0first.json\\0'; exit 1") }]],
    ["Git takes too long", ({ t, lab, folder }) => [folder, { binary: program(t, lab, "git-slow", "exec sleep 20"), timeoutMs: 200 }]],
  ]) {
    it(`no answer is an error, never a no: ${what}`, { skip: process.platform === "win32" && "uses shell scripts" }, async t => {
      const { lab, folder } = vaultWith(t), [base, options] = prepare({ t, lab, folder });
      await assert.rejects(gitIgnores(base, pair("a"), options), SILENT);
    });
  }

  it("an empty question has no answer", async t => {
    const { folder } = vaultWith(t);
    await assert.rejects(gitIgnores(folder, []), SILENT);
  });
});
