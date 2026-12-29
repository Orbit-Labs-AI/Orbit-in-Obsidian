import assert from "node:assert/strict";
import { chmod, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { clock, shared, withoutRetryDelay } from "./two.ts";

test("what was written while Orbit was closed goes out at the next start by itself", { tags: ["sync.offline-retry"] }, async t => {
  const { add, open, there } = await shared(t);
  const ann = await add("Ann");
  await ann.now();
  await ann.stop();
  await ann.write("Plan.md", "written, then closed\n");
  const settled = Promise.withResolvers<void>();
  await open("Ann", { passed: step => { if (step === "pushed") settled.resolve(); } });
  await settled.promise;
  assert.equal(await there("Plan.md"), "written, then closed");
});

test("one was offline for a week: his versions and those of the others all arrive", { tags: ["sync.offline-retry"] }, async t => {
  const { add, road, there } = await shared(t, { "Plan.md": "one\n", "Both.md": "both\n" });
  const [ann, ben] = await Promise.all([add("Ann"), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await road.close("Ann");
  for (let day = 1; day <= 7; day++) {
    await ann.write(`Orbit-Ob/log/a/${day}.jsonl`, "Ann ${day}\n");
    await ann.write("Ann.md", "day " + day + "\n");
    await ben.write(`Orbit-Ob/log/b/${day}.jsonl`, "Ben ${day}\n");
    await ben.write("Plan.md", "day " + day + "\n");
    const [away] = await Promise.all([ann.now(), ben.now()]);
    assert.equal(away.phase, "offline");
    assert.deepEqual(ann.carrier.place("Ann.md"), { at: "here", why: null });
  }
  await ann.write("Both.md", "Ann's\n");
  await ben.write("Both.md", "Ben's\n");
  await Promise.all([ann.now(), ben.now()]);
  await road.reopen("Ann");
  await ann.now();
  await ben.now();
  for (const side of [ann, ben]) {
    assert.equal(await side.read("Ann.md"), "day 7\n");
    assert.equal(await side.read("Plan.md"), "day 7\n");
    for (let day = 1; day <= 7; day++) assert.ok(await side.read(`Orbit-Ob/log/a/${day}.jsonl`) && await side.read(`Orbit-Ob/log/b/${day}.jsonl`));
  }
  assert.equal(await ann.read("Both.md"), "Ann's\n");
  assert.equal(await there("Both.md"), "Ben's");
  assert.equal(ann.clashes.length, 1);
});

test("a refused push leaves the work here, says so, and goes out when the server takes it", { tags: ["sync.offline-retry"] }, async t => {
  const { add, server, there } = await shared(t);
  const ann = await add("Ann"), hook = join(server, "hooks/pre-receive");
  await ann.now();
  await writeFile(hook, "#!/bin/sh\necho protected >&2\nexit 1\n");
  await chmod(hook, 0o755);
  await ann.write("Plan.md", "two\n");
  const now = await ann.now();
  assert.deepEqual([now.phase, now.waiting], ["stopped", 1]);
  assert.match(now.says!.en, /refused the push/);
  assert.deepEqual(ann.carrier.place("Plan.md"), { at: "here", why: null });
  await rm(hook);
  assert.equal((await ann.now()).phase, "settled");
  assert.equal(await there("Plan.md"), "two");
});

test("somebody else moves the branch ten times: nothing is forced, everything arrives", { tags: ["git.auto-cycle"] }, async t => {
  const { add, seed, at, server, there } = await shared(t);
  let advances = 0;
  const ann = await add("Ann", {
    clock: withoutRetryDelay(),
    async passed(step) {
      if (step !== "built" || advances === 10) return;
      await writeFile(join(seed, `other ${advances + 1}.md`), "words\n");
      await at(seed, "add", "-A");
      await at(seed, "commit", "-qm", "other");
      await at(seed, "push", "-q", "origin", "main");
      advances++;
    },
  });
  await ann.now();
  await ann.write("Mine.md", "mine\n");
  const first = await ann.now();
  assert.deepEqual([advances, first.cause], [6, "rejected"]);
  const next = await ann.now();
  assert.deepEqual([advances, next.phase, next.waiting, next.cause ?? null], [10, "settled", 0, null]);
  assert.equal(await there("Mine.md"), "mine");
  const names = (await at(server, "ls-tree", "--name-only", "main")).split("\n");
  assert.equal(names.length, 12);
  assert.equal(await at(server, "rev-list", "--count", "main"), "12");
  assert.equal((await readdir(ann.root)).filter(name => name.startsWith("other")).length, 10);
});

test("a clock two hours ahead changes nothing about who wins", async t => {
  const { add } = await shared(t);
  const [ann, ben] = await Promise.all([add("Ann", { clock: clock(7_200_000) }), add("Ben")]);
  await Promise.all([ann.now(), ben.now()]);
  await ann.write("Plan.md", "Ann's\n");
  await ann.now();
  await ben.now();
  await ben.write("Plan.md", "Ben's, later\n");
  await ben.now();
  await ann.now();
  assert.equal(await ann.read("Plan.md"), "Ben's, later\n");
  assert.deepEqual([ann.clashes, ben.clashes], [[], []]);
});
