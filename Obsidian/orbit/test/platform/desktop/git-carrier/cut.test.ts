import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { shared, type Side } from "./two.ts";

const file = join(import.meta.dirname, "killed.ts");
const killed = (side: Pick<Side, "root" | "device">, step: string, nth = 1, pane = "") => new Promise<string | null>((resolve, reject) => {
  const child = spawn(process.execPath, [file, side.root, side.device, step, String(nth), pane], { stdio: ["ignore", "ignore", "inherit"] });
  child.once("error", reject);
  child.once("exit", (_, signal) => resolve(signal));
});

for (const [pane, step] of [["closed", "displaced"], ["open", "installed"], ["typing", "written"], ["composing", "brought"]] as const) {
  test("Pages survives a kill at " + step + " with the note " + pane, { tags: ["sync.delivery-status"], skip: process.platform === "win32" }, async t => {
    const old = "one\n\ntwo\n", next = "one\n\ntwo from Ann\n";
    const s = await shared(t, { "Plan.md": old }), a = await s.add("A"), b = await s.add("B");
    await Promise.all([a.now(), b.now()]);
    await b.stop();
    await a.write("Plan.md", next);
    await a.now();
    assert.equal(await killed(b, step, 1, pane), "SIGKILL");
    assert.equal(await b.read("Plan.md"), step === "installed" ? next : step === "displaced" ? null : old);
    const again = await s.open("B");
    assert.equal((await again.now()).phase, "settled");
    assert.equal(await again.read("Plan.md"), next);
    assert.equal(await s.there("Plan.md"), next.trimEnd());
    assert.equal(await again.git("status", "--porcelain"), "");
  });
}

test("after a kill between installing a comparison and writing its record the original three versions still reach review", {
  tags: ["sync.conflict-records", "sync.merge-text"], skip: process.platform === "win32",
}, async t => {
  const { add, open, there } = await shared(t);
  const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await ben.stop();
  await ann.write("Plan.md", "Ann\n");
  await ann.now();
  await ben.write("Plan.md", "Ben\n");
  assert.equal(await killed(ben, "installed", 1, "comparison"), "SIGKILL");
  assert.equal(await ben.read("Plan.md"), "Provisional\n");
  assert.equal(await there("Plan.md"), "Ann");
  const before: string[] = [];
  const next = await open("Ben", {
    async join([one], _, turn) {
      assert.ok(one && turn);
      for (const version of [one.base, one.ours.bytes, one.theirs.bytes]) before.push(Buffer.from(version!).toString());
      const bytes = Buffer.from("Provisional\n");
      assert.ok(await turn.land(one.path, bytes));
      return [{ path: one.path, bytes, records: ["conflict:meeting"] }];
    },
  });
  await next.now();
  assert.deepEqual(before, ["one\n", "Ben\n", "Ann\n"]);
  assert.equal(await there("Plan.md"), "Provisional");
});

test("a kill after moving a note and before receiving its changed text resumes at the new name", { tags: ["document.pulled-renames"], skip: process.platform === "win32" }, async t => {
  const old = "one\n\ntwo\n\nthree\n\nfour\n\nfive\n", next = old + "six\n";
  const s = await shared(t, { "Plan.md": old }), a = await s.add("A"), b = await s.add("B");
  await Promise.all([a.now(), b.now()]);
  await b.stop();
  await a.remove("Plan.md");
  await a.write("Moved.md", next);
  await a.now();
  assert.equal(await killed(b, "renamed"), "SIGKILL");
  assert.equal(await b.read("Moved.md"), old);
  const again = await s.open("B", { async carriedMoves() { return assert.fail("move already landed"); } });
  assert.equal((await again.now()).phase, "settled");
  assert.equal(await again.read("Plan.md"), null);
  assert.equal(await again.read("Moved.md"), next);
  assert.equal(await s.there("Moved.md"), next.trimEnd());
  assert.equal(await again.git("status", "--porcelain"), "");
});

for (const boundary of ["planned", "displaced", "installed", "indexed"]) {
  test("restart recovers a kill at " + boundary + " without a person intervening", { tags: ["git.interrupted-pull", "sync.exact-commit"], skip: process.platform === "win32" }, async t => {
    const s = await shared(t, { "work.txt": "base" }), a = await s.add("A"), b = await s.add("B");
    await Promise.all([a.now(), b.now()]);
    await b.stop();
    await a.write("work.txt", "peer");
    await a.now();
    assert.equal(await killed(b, boundary), "SIGKILL");
    if (boundary === "indexed") { await a.write("next.txt", "later"); await a.now(); }
    const again = await s.open("B");
    assert.equal((await again.now()).phase, "settled");
    assert.equal(await again.read("work.txt"), "peer");
    assert.equal(await again.git("status", "--porcelain"), "");
    assert.equal(await again.git("rev-parse", "HEAD"), await s.at(s.server, "rev-parse", "main"));
  });
}

for (const step of ["displaced", "landed", "pushed"] as const) {
  test("an edit made after a kill at " + step + " survives reopening", { tags: ["sync.exact-commit"], skip: process.platform === "win32" }, async t => {
    const s = await shared(t, { "work.txt": "base" }), a = await s.add("A"), b = await s.add("B");
    await Promise.all([a.now(), b.now()]);
    await b.stop();
    const writer = step === "pushed" ? b : a;
    await writer.write("work.txt", "first edit");
    if (step !== "pushed") await writer.now();
    assert.equal(await killed(b, step), "SIGKILL");
    await b.write("work.txt", "later edit");
    const again = await s.open("B");
    const state = await again.now();
    assert.equal(await again.read("work.txt"), "later edit");
    if (step === "displaced") {
      assert.equal(state.phase, "settled");
      assert.equal(again.carrier.place("work.txt")?.why, "uncertain");
      assert.ok((await readdir(again.root)).some(name => name.includes("Orbit kept")));
      assert.equal(await s.there("work.txt"), "first edit");
    } else {
      assert.equal(state.phase, "settled");
      assert.equal(await s.there("work.txt"), "later edit");
    }
  });
}

for (const [step, nth] of [["fetched", 1], ["written", 1], ["landed", 1], ["landed", 2], ["brought", 1], ["built", 1], ["pushed", 1], ["saved", 1], ["saved", 2]] as const) {
  test(`killed at ${step} ${nth}, the next start goes on and nobody loses a word`, { tags: ["sync.exact-commit"], skip: process.platform === "win32" }, async t => {
    const { add, open, there } = await shared(t, { "Plan.md": "one\n", "Old.md": "old\n", "Mine.md": "mine\n" });
    const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
    await Promise.all([ann.now(), ben.now()]);
    await ben.stop();
    await ann.write("Plan.md", "Ann's\n");
    await ann.write("Orbit-Ob/log/a/one.jsonl", "act\n");
    await ann.remove("Old.md");
    await ann.now();
    await ben.write("Mine.md", "Ben's\n");
    await ben.write("Ben.md", "new\n");
    assert.equal(await killed(ben, step, nth), "SIGKILL");
    const again = await open("Ben");
    assert.equal((await again.now()).phase, "settled");
    await ann.now();
    for (const side of [ann, again]) {
      assert.deepEqual(await Promise.all(["Plan.md", "Orbit-Ob/log/a/one.jsonl", "Old.md", "Mine.md", "Ben.md"].map(side.read)), ["Ann's\n", "act\n", null, "Ben's\n", "new\n"]);
      assert.deepEqual([side.clashes, side.carrier.state.waiting], [[], 0]);
    }
    assert.deepEqual((await readdir(again.root)).sort(), [".git", "Ben.md", "Mine.md", "Orbit-Ob", "Plan.md"]);
    assert.equal(await there("Ben.md"), "new");
    assert.deepEqual((await readdir(join(again.root, ".git"))).filter(name => name.startsWith("orbit")), []);
  });
}
