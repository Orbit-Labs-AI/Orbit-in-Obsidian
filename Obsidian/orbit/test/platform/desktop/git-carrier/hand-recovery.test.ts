import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { promisify } from "node:util";
import { shared, type Side } from "./two.ts";

const run = promisify(execFile);
const tip = (side: Side) => side.git("rev-parse", "HEAD");
const index = (side: Side) => side.git("ls-files", "--stage");

async function writeByHand(side: Side) {
  await side.write("Hand.md", "words from a person\n");
  await side.git("add", "Hand.md");
  await side.git("commit", "-qm", "my first chapter");
  return tip(side);
}

async function stageTwoVersions(side: Side) {
  await side.write("Index.md", "only the index knows this version\n");
  await side.git("add", "Index.md");
  await side.write("Index.md", "another paragraph on disk\n");
  return { head: await tip(side), staged: await index(side) };
}

async function untouched(side: Side, before: { head: string; staged: string }, when: string) {
  assert.equal(await tip(side), before.head, when + ": local branch");
  assert.equal(await index(side), before.staged, when + ": index");
  assert.equal(await side.read("Index.md"), "another paragraph on disk\n", when);
}

test("a refused push discards its proposal without moving the branch or consuming a later staged edit", { tags: ["sync.exact-commit"] }, async t => {
  const { add, at, server, open, there } = await shared(t);
  const a = await add("Anne");
  await a.now();
  const sharedBefore = await at(server, "rev-parse", "main");
  const original = await writeByHand(a);
  const staged = await index(a);
  await at(server, "config", "receive.hideRefs", "refs/heads/main");
  const refused = await a.now();
  await a.stop();
  assert.equal(await at(server, "rev-parse", "main"), sharedBefore);
  assert.equal(await tip(a), original);
  assert.equal(await index(a), staged);
  assert.ok(refused.says || refused.cause, "the refusal is visible");
  await at(server, "config", "--unset", "receive.hideRefs");
  const pending = await stageTwoVersions(a);
  const recovered = await open("Anne");
  await recovered.now();
  await untouched(recovered, pending, "retry after refusal");
  await recovered.git("restore", "--staged", "--", "Index.md");
  await recovered.now();
  assert.equal(await there("Hand.md"), "words from a person");
  assert.equal(await there("Index.md"), "another paragraph on disk");
  assert.equal(await at(server, "log", "--format=%H", "--grep=^my first chapter$", "main"), original);
});

test("a restart at each hand-commit boundary retains staged bytes and publishes the original history only once", {
  tags: ["sync.exact-commit"], skip: process.platform === "win32",
}, async t => {
  const { add, open, at, server, seed, there } = await shared(t);
  const a = await add("Anne");
  await a.now();
  await a.stop();
  for (const [step, nth] of [["built", 1], ["pushed", 1], ["indexed", 1], ["saved", 1], ["saved", 2]] as const) {
    const when = step + " " + nth;
    await a.write("Hand.md", "chapter " + when + "\n");
    await a.git("add", "Hand.md");
    await a.git("commit", "-qm", "chapter " + when);
    const original = await tip(a);
    if (nth === 2) {
      await at(seed, "pull", "-q", "--ff-only", "origin", "main");
      await writeFile(join(seed, "Peer.md"), "a paragraph from Ben\n");
      await at(seed, "add", "Peer.md");
      await at(seed, "commit", "-qm", "Ben sends a paragraph");
      await at(seed, "push", "-q", "origin", "main");
    }
    await assert.rejects(run(process.execPath, [join(import.meta.dirname, "killed.ts"), a.root, a.device, step, String(nth)], {
      timeout: 10_000,
    }), { signal: "SIGKILL" }, when);
    const before = step === "pushed" ? await stageTwoVersions(a) : null;
    const again = await open("Anne");
    await again.now();
    if (before) {
      await untouched(again, before, when);
      await again.git("restore", "--staged", "--", "Index.md");
      await again.now();
    }
    assert.equal(await there("Hand.md"), "chapter " + when, when);
    assert.equal(await at(server, "log", "main", "--format=%H", "--grep=^chapter " + when + "$"), original, when);
    const parents = await at(server, "rev-list", "--first-parent", "--parents", "main");
    assert.equal(parents.split("\n").filter(line => line.split(" ").slice(1).includes(original)).length, 1, when);
    assert.equal(await tip(again), await at(server, "rev-parse", "main"), when);
    await again.stop();
  }
  assert.equal(await there("Peer.md"), "a paragraph from Ben");
  assert.equal(await a.read("Peer.md"), "a paragraph from Ben\n");
});

test("a running operation, a staged edit, another checkout or a linked worktree keeps ownership of the branch and index", { tags: ["sync.exact-commit"] }, async t => {
  const { add, home, open, at } = await shared(t);
  const a = await add("Anne");
  await a.now();
  await a.stop();
  await a.git("switch", "-qc", "topic");
  await a.write("Plan.md", "topic version\n");
  await a.git("commit", "-qam", "topic plan");
  await a.git("switch", "-q", "main");
  await a.write("Plan.md", "main version\n");
  await a.git("commit", "-qam", "main plan");
  const problems: string[] = [];
  for (const kind of ["merge", "cherry-pick", "rebase", "bisect", "detached", "other", "staged", "linked"]) {
    let finish: string[];
    if (kind === "merge" || kind === "cherry-pick" || kind === "rebase") {
      await assert.rejects(a.git(kind, "topic"), { code: 1 });
      await a.git("restore", "--source=HEAD", "--staged", "--worktree", "--", "Plan.md");
      finish = [kind, "--abort"];
    } else if (kind === "bisect") {
      await a.git("bisect", "start");
      finish = ["bisect", "reset"];
    } else if (kind === "staged") {
      await stageTwoVersions(a);
      finish = ["restore", "--staged", "--", "Index.md"];
    } else if (kind === "linked") {
      await a.git("worktree", "add", "-q", "--force", join(home, "same branch"), "main");
      finish = ["worktree", "remove", "--force", join(home, "same branch")];
    } else {
      if (kind === "detached") await a.git("switch", "--detach", "-q");
      else await a.git("switch", "-qc", "personal");
      finish = ["switch", "-q", "main"];
    }
    await a.write("New.md", "an edit while Git is busy: " + kind + "\n");
    const head = await tip(a), staged = await index(a), branch = await a.git("branch", "--show-current");
    const active = await open("Anne");
    const state = await active.now();
    await active.stop();
    if (kind === "linked" && await at(join(home, "same branch"), "rev-parse", "HEAD") !== head)
      problems.push("linked: the other checkout now has a different HEAD");
    if (await tip(a) !== head) problems.push(kind + ": moved HEAD");
    if (await index(a) !== staged) problems.push(kind + ": changed the index");
    if (await a.git("branch", "--show-current") !== branch) problems.push(kind + ": changed checkout");
    if (!state.says && !state.cause && !state.ownCommits) problems.push(kind + ": no explanation");
    await a.git(...finish);
  }
  assert.deepEqual(problems, []);
});
