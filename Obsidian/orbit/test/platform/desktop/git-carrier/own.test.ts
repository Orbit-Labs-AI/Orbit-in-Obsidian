import assert from "node:assert/strict";
import { test } from "node:test";
import { simpleGuard } from "./simple-guard.ts";
import { shared, type Side } from "./two.ts";

const tags = ["sync.exact-commit"];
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
  test(format + ": even a private file removed in the second of three commits keeps all three off the server", { tags }, async t => {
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

  test(format + ": an agent's three commits and a colleague's update meet without changing the final tree", { tags }, async t => {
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

test("two devices commit during the same proposal and retry with the new shared parent", { tags }, async t => {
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

test("an amended commit with identical contents joins once even without a file to send", { tags }, async t => {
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
