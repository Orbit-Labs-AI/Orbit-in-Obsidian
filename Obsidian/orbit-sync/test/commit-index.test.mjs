import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import { createGitLab } from "../../orbit-testkit/git.mjs";

const require = createRequire(import.meta.url);
const { CommitIndex, BEHIND_LINK, IS_LINK, TOO_LARGE, UNREADABLE } = require("../src/commit-index.js");
const { createGit } = require("../src/git.js");
const FILES = { "README.md": "init\n", "a.md": "a\n", "b.md": "b\n", "folder/c.md": "c\n" }, LIMIT = 100;

function open(t, begin = {}, prepare = () => {}) {
  const lab = createGitLab(t, { files: FILES }), folder = lab.clone("bob"), at = name => path.join(folder, ...name.split("/"));
  prepare((...args) => lab.git(folder, ...args), lab.head(folder));
  const git = createGit({ execFile, cwd: folder, binary: "git", env: lab.env });
  const index = new CommitIndex({ fs: fs.promises, git, root: folder, source: at(".git/index"), file: at(".git/orbit-sync-index-test"), maxBytes: LIMIT });
  index.begin({ parent: lab.head(folder), ...begin });
  const write = (name, text) => { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); };
  const byHand = (...args) => lab.git(folder, ...args);
  return { lab, folder, at, index, write, byHand, remove: name => fs.rmSync(at(name), { recursive: true }), textIn: (tree, name) => byHand("show", `${tree}:${name}`) };
}
const changesOf = ({ entries }) => Object.fromEntries(entries.map(e => [e.path, e.now ? e.now.mode : null]));

describe("the index of one commit", () => {
  it("reads each file once, so nothing that is saved or staged later is in the commit", async t => {
    const { index, write, byHand, textIn } = open(t);
    write("a.md", "checked\n");
    const [first] = (await index.take(["a.md"])).values();
    write("a.md", "saved later\n");
    byHand("add", "a.md");
    write("b.md", "read with the second call\n");
    assert.deepEqual((await index.take(["a.md", "b.md"])).get("a.md"), first);
    const made = await index.treeOf(["a.md", "b.md"]);
    assert.equal(textIn(made.tree, "a.md"), "checked\n");
    assert.equal(textIn(made.tree, "b.md"), "read with the second call\n");
    assert.deepEqual(made.modified, ["a.md", "b.md"]);
  });

  it("gives the parent's tree with exactly the named changes, whatever lies in the vault's index, and leaves that index alone", async t => {
    const { index, write, remove, byHand } = open(t, { staged: new Set(["b.md"]), deleted: new Set(["folder/c.md"]) });
    write("b.md", "staged before the status\n");
    byHand("add", "b.md");
    write("late.md", "staged after the status\n");
    byHand("add", "late.md");
    write("a.md", "checked\n");
    remove("folder/c.md");
    const staged = byHand("diff", "--cached", "--name-only");
    assert.deepEqual([...await index.take(["a.md", "folder/c.md"])].map(([name, entry]) => [name, Boolean(entry)]), [["a.md", true], ["folder/c.md", false]]);
    assert.deepEqual(changesOf(await index.treeOf(["a.md", "folder/c.md", "late.md"])), { "a.md": "100644", "folder/c.md": null });
    assert.deepEqual([...index.left.keys()], ["late.md"], "only what nobody could have checked is reported");
    assert.equal(byHand("diff", "--cached", "--name-only"), staged);
  });

  it("does not hold a file that was taken only to be judged", async t => {
    const { index, write } = open(t);
    write("a.md", "refused\n");
    write("b.md", "fine\n");
    await index.take(["a.md", "b.md"]);
    assert.deepEqual(changesOf(await index.treeOf(["b.md"])), { "b.md": "100644" });
    assert.equal(index.left.size, 0);
  });

  it("leaves out what is no longer as the status said: a deletion that came back, a file that vanished, grew or became a link", async t => {
    const { index, write, remove, at } = open(t, { deleted: new Set(["a.md"]) });
    write("a.md", "back again\n");
    remove("b.md");
    write("README.md", "x".repeat(LIMIT + 1));
    remove("folder/c.md");
    fs.symlinkSync("../a.md", at("folder/c.md"));
    write("new.md", "x".repeat(LIMIT));
    assert.deepEqual([...(await index.take([...Object.keys(FILES), "new.md"])).keys()], ["new.md"]);
    assert.deepEqual(Object.fromEntries(index.left), { "a.md": "", "b.md": "", "README.md": TOO_LARGE, "folder/c.md": IS_LINK });
    assert.deepEqual(changesOf(await index.treeOf([...Object.keys(FILES), "new.md"])), { "new.md": "100644" });
  });

  it("takes files that belong together as they were checked, or none of them", async t => {
    const { index, write, lab, folder } = open(t);
    const group = async (...names) => ({ head: lab.head(folder), blobs: new Map([...await index.take(names)].map(([name, entry]) => [name, entry.sha])) });
    for (const name of ["a.md", "b.md", "folder/c.md", "new.md"]) write(name, `${name} changed\n`);
    const [whole, broken] = [await group("a.md"), await group("b.md", "folder/c.md")];
    broken.blobs.set("b.md", whole.blobs.get("a.md"));
    assert.deepEqual(Object.keys(changesOf(await index.treeOf([...index.taken], [whole, broken]))), ["a.md"]);
    assert.deepEqual([...index.left.keys()], ["b.md", "folder/c.md"]);
  });

  it("drops the rest of a group when one of its files is withdrawn after the first try", async t => {
    const { index, write, lab, folder } = open(t);
    for (const name of ["a.md", "b.md", "new.md"]) write(name, `${name} changed\n`);
    const now = await index.take(["a.md", "b.md", "new.md"]), groups = [{ head: lab.head(folder), blobs: new Map(["a.md", "b.md"].map(name => [name, now.get(name).sha])) }];
    assert.deepEqual(Object.keys(changesOf(await index.treeOf(["a.md", "b.md", "new.md"], groups))), ["a.md", "b.md", "new.md"]);
    assert.deepEqual(Object.keys(changesOf(await index.treeOf(["b.md", "new.md"], groups))), ["new.md"]);
  });

  it("shows itself to a hook only as a copy, so a hook cannot change the commit", async t => {
    const { index, write, byHand, at } = open(t);
    write("a.md", "checked\n");
    write("b.md", "nobody checked this\n");
    await index.take(["a.md"]);
    const before = await index.treeOf(["a.md"]);
    const seen = await index.lend(async env => {
      const names = await index.git.text(["diff", "--cached", "--name-only"], { env });
      await index.git.run(["add", "b.md"], { env });
      return names;
    });
    assert.equal(seen, "a.md\n");
    assert.equal((await index.treeOf(["a.md"])).tree, before.tree);
    assert.equal(byHand("diff", "--cached", "--name-only"), "", "the vault's index is as it was");
    await index.close();
    assert.deepEqual(fs.readdirSync(at(".git")).filter(name => name.startsWith("orbit-sync-index-")), []);
  });

  it("keeps a page whose deletion was not allowed when a folder has taken its place", async t => {
    const { index, write, remove, textIn } = open(t, { deleted: new Set(["a.md"]) });
    remove("a.md");
    write("a.md/inside.md", "inside\n");
    write("b.md", "fine\n");
    await index.take(["a.md", "a.md/inside.md", "b.md"]);
    const made = await index.treeOf(["a.md/inside.md", "b.md"]);
    assert.equal(textIn(made.tree, "a.md"), "a\n");
    assert.deepEqual(changesOf(made), { "b.md": "100644" });
  });

  it("does so also when only what lies in the folder was read", async t => {
    const { index, write, remove, textIn } = open(t, { deleted: new Set(["a.md"]) });
    remove("a.md");
    write("a.md/inside.md", "inside\n");
    write("b.md", "fine\n");
    await index.take(["a.md/inside.md", "b.md"]);
    const made = await index.treeOf(["a.md/inside.md", "b.md"]);
    assert.equal(textIn(made.tree, "a.md"), "a\n");
    assert.deepEqual(changesOf(made), { "b.md": "100644" });
  });

  it("goes on without the files that cannot be read and those behind a link, and names the reason", { skip: process.platform === "win32" || process.getuid() === 0 }, async t => {
    const { index, write, remove, at } = open(t, { deleted: new Set(["folder/c.md"]) });
    for (const name of ["a.md", "b.md", "locked.bin"]) write(name, `${name} changed\n`);
    fs.chmodSync(at("locked.bin"), 0o000);
    remove("folder");
    fs.symlinkSync("..", at("folder"));
    assert.deepEqual([...(await index.take(["a.md", "locked.bin", "folder/c.md", "b.md"])).keys()], ["a.md", "b.md"]);
    assert.deepEqual(Object.fromEntries(index.left), { "locked.bin": UNREADABLE, "folder/c.md": BEHIND_LINK });
    assert.deepEqual(changesOf(await index.treeOf(["a.md", "locked.bin", "folder/c.md", "b.md"])), { "a.md": "100644", "b.md": "100644" });
  });

  it("does not blame a file for an error that is not its own", async t => {
    const { index, write } = open(t), { run } = index.git;
    write("a.md", "changed\n");
    index.git.run = (args, options) => (args[0] === "update-index" ? Promise.reject(new Error("No space left on device")) : run(args, options));
    await assert.rejects(index.take(["a.md"]), /No space left/);
    assert.equal(index.left.size, 0);
  });

  it("does not sweep a submodule along that Git is told to ignore", async t => {
    const { index, write, byHand } = open(t, {}, (git, commit) => {
      for (const [key, value] of [["path", "lib"], ["url", "../lib.git"], ["ignore", "all"]]) git("config", "-f", ".gitmodules", `submodule.lib.${key}`, value);
      git("add", ".gitmodules");
      git("update-index", "--add", "--cacheinfo", `160000,${commit},lib`);
      git("commit", "-q", "-m", "a submodule");
    });
    byHand("update-index", "--cacheinfo", `160000,${index.parent},lib`);
    write("a.md", "checked\n");
    await index.take(["a.md"]);
    assert.deepEqual(changesOf(await index.treeOf(["a.md"])), { "a.md": "100644" });
    assert.deepEqual([...index.left.keys()], ["lib"]);
  });

  it("starts from nothing on a branch without a commit", async t => {
    const { index, textIn } = open(t, { parent: "" });
    assert.deepEqual([...(await index.take(["a.md"])).keys()], ["a.md"]);
    const made = await index.treeOf(["a.md"]);
    assert.deepEqual(made.added, ["a.md"]);
    assert.equal(textIn(made.tree, "a.md"), "a\n");
  });
});
