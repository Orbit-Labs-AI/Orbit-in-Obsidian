import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { shared, type Side } from "./two.ts";

const file = join(import.meta.dirname, "killed.ts");
const killed = (side: Pick<Side, "root" | "device">, step: string, nth = 1) => new Promise<string | null>((resolve, reject) => {
  const child = spawn(process.execPath, [file, side.root, side.device, step, String(nth)], { stdio: ["ignore", "ignore", "inherit"] });
  child.once("error", reject);
  child.once("exit", (_, signal) => resolve(signal));
});

for (const [step, nth] of [["fetched", 1], ["written", 1], ["landed", 1], ["landed", 2], ["brought", 1], ["built", 1], ["pushed", 1], ["saved", 1], ["saved", 2]] as const) {
  test(`killed at ${step} ${nth}, the next start goes on and nobody loses a word`, { tags: ["sync.exact-commit"], skip: process.platform === "win32" }, async t => {
    const { add, open, there } = await shared(t, { "Plan.md": "one\n", "Old.md": "old\n", "Mine.md": "mine\n" });
    const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
    await Promise.all([ann.now(), ben.now()]);
    await ben.stop();
    await ann.write("Plan.md", "Ann's\n");
    await ann.write("Orbit/log/a/one.jsonl", "act\n");
    await ann.remove("Old.md");
    await ann.now();
    await ben.write("Mine.md", "Ben's\n");
    await ben.write("Ben.md", "new\n");
    assert.equal(await killed(ben, step, nth), "SIGKILL");
    const again = await open("Ben");
    assert.equal((await again.now()).phase, "settled");
    await ann.now();
    for (const side of [ann, again]) {
      assert.deepEqual(await Promise.all(["Plan.md", "Orbit/log/a/one.jsonl", "Old.md", "Mine.md", "Ben.md"].map(side.read)), ["Ann's\n", "act\n", null, "Ben's\n", "new\n"]);
      assert.deepEqual([side.clashes, side.carrier.state.waiting], [[], 0]);
    }
    assert.deepEqual((await readdir(again.root)).sort(), [".git", "Ben.md", "Mine.md", "Orbit", "Plan.md"]);
    assert.equal(await there("Ben.md"), "new");
    assert.deepEqual((await readdir(join(again.root, ".git"))).filter(name => name.startsWith("orbit")), []);
  });
}
