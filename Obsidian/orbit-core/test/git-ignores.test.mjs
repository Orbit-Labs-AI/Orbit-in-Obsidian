import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { createGitLab } from "../../orbit-testkit/git.mjs";
import loader from "../../orbit-testkit/loader.cjs";

const { gitIgnores, ignoredAmong } = loader.createSandbox().source("orbit-core/node/git-ignores.js");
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
      if (base) await assert.rejects(ignoredAmong(base, pair("a"), options));
    });
  }

  it("a page that Git cannot judge counts as ignored and never stops the answer for the others", { skip: process.platform === "win32" && "uses symbolic links" }, async t => {
    const { lab, folder } = vaultWith(t, "Scratch/\n"), outside = path.join(lab.root, "outside");
    mkdirSync(path.join(outside, "Deep"), { recursive: true });
    symlinkSync(outside, path.join(folder, "Linked"));
    mkdirSync(path.join(folder, "Notes"));
    symlinkSync(outside, path.join(folder, "Notes", "Linked"));
    lab.git(folder, "clone", "-q", path.join(lab.root, "remote.git"), "Module");
    lab.git(folder, "add", "Module");
    const stays = ["Linked/Far.md", "Linked/Deep/Far.md", "Notes/Linked/Far.md", "Module/One.md", "Scratch/One.md"], shared = ["Notes/One.md", "Linked.md", "Notes/Two.md"];
    for (const paths of [[...stays, ...shared], [...shared, ...stays], [stays[0], shared[0], stays[2], stays[4], shared[1], stays[3], stays[1], shared[2]]]) {
      assert.deepEqual(await ignoredAmong(folder, paths), paths.filter(p => stays.includes(p)));
    }
    assert.deepEqual(await ignoredAmong(folder, [stays[0]]), [stays[0]]);
    assert.deepEqual(await ignoredAmong(folder, []), []);
  });

  it("a linked folder with many folders in it takes three questions to Git, not one for each folder", { skip: process.platform === "win32" && "uses symbolic links" }, async t => {
    const { lab, folder } = vaultWith(t, "Scratch/\n"), calls = path.join(lab.root, "calls");
    symlinkSync(lab.root, path.join(folder, "Linked"));
    const binary = program(t, lab, "git-counted", `echo call >> '${calls}'; exec git "$@"`);
    const far = Array.from({ length: 300 }, (_, n) => `Linked/${n}/Far.md`);
    assert.deepEqual(await ignoredAmong(folder, [...far, "Notes/One.md", "Scratch/One.md"], { binary }), [...far, "Scratch/One.md"]);
    assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 3);
  });

  it("an empty question has no answer", async t => {
    const { folder } = vaultWith(t);
    await assert.rejects(gitIgnores(folder, []), SILENT);
  });
});
