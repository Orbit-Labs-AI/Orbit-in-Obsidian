import assert from "node:assert/strict";
import fs, { truncate } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { join } from "node:path";
import { test } from "node:test";
import { simpleGuard } from "./simple-guard.ts";
import { shared, type Side } from "./two.ts";

const guard = {
  ...simpleGuard,
  async going(...args: Parameters<typeof simpleGuard.going>) {
    const held = new Map(await simpleGuard.going(...args));
    for (const { path } of args[0]) if (path === "Private.md") held.set(path, "private");
    return held;
  },
};

async function commit(side: Side, message: string, ...args: string[]) {
  await side.git("add", "-A");
  await side.git("commit", "-qm", message, "--author=Agent <agent@example.invalid>", ...args);
  return side.git("rev-parse", "HEAD");
}

for (const format of ["sha1", "sha256"] as const) {
  test(format + ": even a private file removed in the second of three commits keeps all three off the server", { tags: ["sync.exact-commit"] }, async t => {
    const s = await shared(t, undefined, format), a = await s.add("A", { guard });
    await a.now();
    await a.write("Private.md", "never share");
    const first = await commit(a, "private");
    const secret = await a.git("rev-parse", "HEAD:Private.md");
    await a.remove("Private.md");
    await a.write("Plan.md", "middle");
    const second = await commit(a, "remove private");
    await a.write("Plan.md", "public");
    const third = await commit(a, "ready");
    const state = await a.now();
    assert.equal(await s.there("Plan.md"), "public");
    const objects = new Set((await s.at(s.server, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)")).split("\n"));
    for (const id of [first, second, third, secret]) assert.equal(objects.has(id), false, id);
    assert.equal(await a.git("rev-parse", "HEAD"), third);
    assert.equal(state.ownCommits?.reason, "private");
    assert.match(state.says?.en ?? "", /commits of its own/);
  });

  test(format + ": an agent's three commits and a colleague's update meet without changing the final tree", { tags: ["sync.exact-commit"] }, async t => {
    const s = await shared(t, undefined, format), a = await s.add("A"), b = await s.add("B");
    await Promise.all([a.now(), b.now()]);
    const tips = [];
    for (const note of ["A", "B", "C"]) {
      await a.write(note + ".md", note);
      tips.push(await commit(a, "Agent wrote " + note));
    }
    await b.write("Plan.md", "peer");
    await b.now();
    const peer = await b.git("rev-parse", "HEAD");
    await a.write("C.md", "further edit");
    await a.now();
    assert.equal(await s.at(s.server, "show", "-s", "--format=%P", "main"), peer + " " + tips[2]);
    for (const id of tips) assert.equal(await s.at(s.server, "cat-file", "commit", id), await a.git("cat-file", "commit", id));
    assert.equal(await s.there("C.md"), "further edit");
    assert.equal(await a.read("Plan.md"), "peer");
    assert.equal(await a.git("status", "--short"), "");
    await b.now();
    assert.equal(await b.git("rev-parse", "HEAD"), await a.git("rev-parse", "HEAD"));
    assert.equal(await b.read("C.md"), "further edit");
  });
}

test("two devices commit during the same proposal and retry with the new shared parent", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), b = await s.add("B");
  let race = false;
  const a = await s.add("A", { passed: async step => {
    if (step === "built" && race) { race = false; await b.now(); }
  } });
  await Promise.all([a.now(), b.now()]);
  await a.write("A.md", "one");
  await b.write("B.md", "two");
  const one = await commit(a, "one"), two = await commit(b, "two");
  race = true;
  await a.now();
  assert.equal(race, false);
  assert.equal(await s.at(s.server, "rev-parse", "main^2", "main^1^2"), one + "\n" + two);
  await b.now();
  assert.equal(await a.read("B.md"), "two");
  assert.equal(await b.read("A.md"), "one");
  assert.equal(await a.git("status", "--short"), "");
  assert.equal(await b.git("status", "--short"), "");
});

test("keep stays listed across restart; follow saves the private branch, not one file is changed", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A", { guard });
  await a.now();
  await a.write("Private.md", "only here");
  const head = await commit(a, "private");
  const state = await a.now();
  assert.deepEqual(state.ownCommits, { head, reason: "private", kept: false });
  assert.equal(await s.there("Private.md"), null);
  assert.equal(await a.carrier.keepBranch(head, t.signal), true);
  assert.equal(a.carrier.state.ownCommits?.kept, true);
  assert.doesNotMatch(a.carrier.state.says?.en ?? "", /commits of its own/);
  assert.equal(a.carrier.place("Private.md")?.why, "private");
  await a.stop();
  const again = await s.open("A", { guard });
  assert.deepEqual((await again.now()).ownCommits, { head, reason: "private", kept: true });
  await again.write("Plan.md", "unsent");
  assert.equal(await again.carrier.followAgain(head, t.signal), true);
  assert.equal(await again.git("rev-parse", "HEAD"), await s.at(s.server, "rev-parse", "main"));
  assert.equal(await again.git("write-tree"), await again.git("rev-parse", "HEAD^{tree}"));
  assert.equal(await again.git("for-each-ref", "--format=%(objectname)", "refs/heads/orbit-kept-*"), head);
  assert.equal(await again.read("Private.md"), "only here");
  assert.equal(await again.read("Plan.md"), "unsent");
  assert.equal(await s.there("Plan.md"), "one");
  assert.equal(again.carrier.state.ownCommits, undefined);
});

test("even a discard not yet scanned at Follow again waits for a version-bound answer after restart", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A", { guard }), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await a.write("Private.md", "local only");
  const hand = await commit(a, "unshared");
  await b.write("Plan.md", "peer");
  await b.write("Peer.md", "new");
  await b.now();
  await a.now();
  await a.git("restore", "Plan.md");
  await a.remove("Peer.md");
  assert.equal(await a.carrier.followAgain(hand, t.signal), true);
  await a.stop();
  const again = await s.open("A", { guard });
  await again.now();
  await again.now();
  assert.equal(await s.there("Plan.md"), "peer");
  assert.equal(await s.there("Peer.md"), "new");
  for (const path of ["Plan.md", "Peer.md"]) {
    assert.equal(again.carrier.place(path)?.why, "checkout");
    const choice = again.carrier.choices(path)!;
    assert.equal(await again.carrier.choose(path, choice.version, "take", t.signal), true);
  }
  assert.equal(await again.read("Plan.md"), "peer");
  assert.equal(await again.read("Peer.md"), "new");
});

test("an interruption after installing the index recovers the reviewed tip and saves the original commit", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A", { guard });
  await a.now();
  await a.write("Private.md", "local only");
  const head = await commit(a, "not for sharing");
  await a.now();
  const rename = fs.rename;
  try {
    fs.rename = async (from, to) => {
      await rename(from, to);
      if (to === join(a.root, ".git/index")) throw new Error("interrupted");
    };
    syncBuiltinESMExports();
    assert.equal(await a.carrier.followAgain(head, t.signal), false);
  } finally { fs.rename = rename; syncBuiltinESMExports(); }
  await a.stop();
  assert.equal(await a.git("rev-parse", "HEAD"), head);
  assert.equal(await a.git("ls-files"), "Plan.md");
  const again = await s.open("A", { guard });
  await again.now();
  assert.equal(await again.git("rev-parse", "HEAD"), await s.at(s.server, "rev-parse", "main"));
  assert.equal(await again.git("for-each-ref", "--format=%(objectname)", "refs/heads/orbit-kept-*"), head);
  assert.equal(await again.read("Private.md"), "local only");
});

test("a private commit merged away on a side branch is still part of the history to inspect", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A", { guard });
  await a.now();
  await a.git("switch", "-qc", "draft");
  await a.write("Private.md", "not in the merge tree");
  const privateTip = await commit(a, "side");
  await a.git("switch", "-q", "main");
  await a.write("Plan.md", "shared");
  const first = await commit(a, "main");
  await a.git("merge", "-q", "--no-edit", "-s", "ours", "draft");
  const merge = await a.git("rev-parse", "HEAD");
  assert.equal((await a.now()).ownCommits?.reason, "private");
  for (const id of [first, privateTip, merge]) await assert.rejects(s.at(s.server, "cat-file", "-e", id));
  assert.equal(await s.there("Plan.md"), "shared");
});

test("staging after a proposal is built postpones manual history and preserves the real index", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t);
  let armed = false;
  const a = await s.add("A", { passed: async step => {
    if (armed && step === "built") {
      armed = false;
      await a.write("Late.md", "staged");
      await a.git("add", "Late.md");
    }
  } });
  await a.now();
  await a.write("Plan.md", "hand");
  const head = await commit(a, "by hand");
  armed = true;
  await a.now();
  assert.equal(armed, false);
  assert.equal(await a.git("show", ":Late.md"), "staged");
  assert.equal(await a.git("rev-parse", "HEAD"), head);
  await assert.rejects(s.at(s.server, "cat-file", "-e", head));
  await a.git("reset", "-q");
  await a.now();
  assert.equal(await s.at(s.server, "rev-parse", "main^2"), head);
  assert.equal(await a.git("status", "--short"), "");
});

test("neither a stale decision nor staged work grants permission to change branch or index", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A", { guard });
  await a.now();
  await a.write("Private.md", "secret");
  const first = await commit(a, "private");
  await a.now();
  const second = await commit(a, "new message", "--amend");
  assert.equal(await a.carrier.followAgain(first, t.signal), false);
  await a.now();
  await a.write("Plan.md", "staged");
  await a.git("add", "Plan.md");
  assert.equal(await a.carrier.followAgain(second, t.signal), false);
  assert.equal(await a.git("rev-parse", "HEAD"), second);
  assert.equal(await a.git("show", ":Plan.md"), "staged");
  assert.equal(await a.git("for-each-ref", "--format=%(refname)", "refs/heads/orbit-kept-*"), "");
});

test("intermediate ignored, unknown, oversized, and unsupported files cannot ride an otherwise empty merge", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t, { "Plan.md": "one", ".gitignore": "Ignored.md\n" });
  for (const [name, reason] of [["Ignored.md", "excluded"], ["Unknown.md", "unknown"], ["Big.bin", "too-large"], ["aux.md", "name"]] as const) {
    const a = await s.add(reason, { guard: { ...simpleGuard, privacy: path => path === "Unknown.md" ? "unknown" : "shared" } });
    await a.now();
    await a.write(name, "not shared");
    if (name === "Big.bin") await truncate(join(a.root, name), 50 * 1024 * 1024 + 1);
    await a.git("add", "-f", name);
    const first = await commit(a, "intermediate");
    await a.remove(name);
    await commit(a, "gone");
    assert.equal((await a.now()).ownCommits?.reason, reason);
    await assert.rejects(s.at(s.server, "cat-file", "-e", first));
    await a.stop();
  }
});

test("a new ignore rule after a proposal was built also covers a path found only in its history", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t);
  let armed = false;
  const a = await s.add("A", { passed: async step => {
    if (armed && step === "built") { armed = false; await a.write(".gitignore", "Gone.md\n"); }
  } });
  await a.now();
  await a.write("Gone.md", "hidden later");
  const first = await commit(a, "temporary");
  await a.remove("Gone.md");
  await a.write("Plan.md", "public");
  await commit(a, "ready");
  armed = true;
  await a.now();
  assert.equal(armed, false);
  await assert.rejects(s.at(s.server, "cat-file", "-e", first));
  assert.equal((await a.now()).ownCommits?.reason, "excluded");
  assert.equal(await s.there("Plan.md"), "public");
});

test("an amended commit with identical contents joins once even without a file to send", { tags: ["sync.exact-commit"] }, async t => {
  const s = await shared(t), a = await s.add("A");
  await a.now();
  await a.write("Plan.md", "sent");
  const original = await commit(a, "first");
  await a.now();
  const first = await s.at(s.server, "rev-parse", "main");
  const amended = await commit(a, "corrected", "--amend");
  await a.now();
  const tip = await s.at(s.server, "rev-parse", "main");
  assert.equal(await s.at(s.server, "rev-parse", "main^1", "main^2", "main^1^2"), [first, amended, original].join("\n"));
  await a.now();
  assert.equal(await s.at(s.server, "rev-parse", "main"), tip);
  assert.equal(await a.git("rev-parse", "HEAD"), tip);
});
