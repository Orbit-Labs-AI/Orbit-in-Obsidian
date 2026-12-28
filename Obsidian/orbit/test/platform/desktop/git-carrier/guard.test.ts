import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Guard, GuardReason, Moving } from "../../../../src/contracts/guard.ts";
import { shared } from "./two.ts";

const pages = Object.fromEntries(Array.from({ length: 120 }, (_, n) => [`Old/${n}.md`, "page " + n + "\n"]));
const asked = (answer: (file: Moving, way: "going" | "coming") => GuardReason | undefined) => {
  const seen: { going: Moving[][]; coming: Moving[][] } = { going: [], coming: [] };
  const say = (way: "going" | "coming"): Guard["going"] => async files => {
    seen[way].push([...files]);
    return new Map(files.flatMap(file => { const why = answer(file, way); return why ? [[file.path, why] as const] : []; }));
  };
  return { seen, guard: { going: say("going"), coming: say("coming") } satisfies Guard };
};

test("more than 100 deletions wait on both sides, and everything else goes on", { tags: ["sync.skipped-files"] }, async t => {
  const { add, there } = await shared(t, pages);
  const ann = await add("Ann");
  await ann.now();
  await Promise.all(Object.keys(pages).map(path => ann.remove(path)));
  await ann.write("New.md", "new\n");
  await ann.now();
  assert.equal(await there("Old/7.md"), "page 7");
  assert.equal(await there("New.md"), "new");
  assert.deepEqual(ann.carrier.place("Old/7.md"), { at: "held-back", why: "many" });
  const { guard } = asked(() => undefined), ben = await add("Ben"), all = await add("All", { guard });
  await Promise.all([ben.now(), all.now()]);
  await Promise.all(Object.keys(pages).map(path => all.remove(path)));
  await all.now();
  assert.equal(await there("Old/7.md"), null);
  await ben.now();
  assert.equal((await readdir(join(ben.root, "Old"))).length, 120);
});

test("the guard brings back what vanished here, and sends again what vanished there", async t => {
  const { add, there } = await shared(t, { "Kept.md": "kept\n", "Both.md": "both\n" });
  const back = asked(({ gone }) => gone ? "restore" : undefined), free = asked(() => undefined);
  const ann = await add("Ann", { guard: back.guard }), ben = await add("Ben", { guard: free.guard });
  await Promise.all([ann.now(), ben.now()]);
  await ann.remove("Kept.md");
  await ann.now();
  assert.equal(await ann.read("Kept.md"), "kept\n");
  await ben.remove("Both.md");
  await ben.now();
  assert.equal(await there("Both.md"), null);
  await ann.now();
  assert.deepEqual([await ann.read("Both.md"), await there("Both.md")], ["both\n", "both"]);
  assert.equal(ann.carrier.state.says, null);
});

test("the guard is asked in every round, and sees what Orbit itself removed and which version goes", async t => {
  const { add, open, there } = await shared(t, { "Orbit/log/a/1.jsonl": "act\n", "Plan.md": "one\n", ".gitignore": "*.tmp\n" });
  const { seen, guard } = asked(({ path }) => path.startsWith("Later") ? "unknown" : undefined);
  const ann = await add("Ann", { guard });
  await ann.now();
  assert.ok(seen.going.length && seen.coming.length);
  await ann.remove("Orbit/log/a/1.jsonl");
  ann.carrier.touched("Orbit/log/a/1.jsonl", { byOrbit: true });
  await ann.stop();
  await ann.remove("Plan.md");
  await ann.write("Later.tmp", "x\n");
  const from = seen.going.length, again = await open("Ann", { guard });
  await again.now();
  const [first] = seen.going.slice(from) as [Moving[]];
  assert.deepEqual(first.map(({ version, ...file }) => [file, version?.length]), [
    [{ path: "Later.tmp", gone: false, ignored: true, tracked: false }, undefined],
    [{ path: "Orbit/log/a/1.jsonl", gone: true, ignored: false, tracked: true, byOrbit: true }, 40],
    [{ path: "Plan.md", gone: true, ignored: false, tracked: true }, 40],
  ]);
  assert.deepEqual([await there("Plan.md"), await there("Later.tmp")], [null, null]);
  assert.deepEqual(again.carrier.place("Later.tmp"), { at: "held-back", why: "unknown" });
});

test("a private folder stays here even if the guard says nothing about it", async t => {
  const { add, there } = await shared(t);
  const ann = await add("Ann", { guard: asked(() => undefined).guard });
  await ann.now();
  for (const path of ["Orbit/private/a.json", "Work/私有/b.md"]) await ann.write(path, "secret\n");
  await ann.now();
  assert.deepEqual([await there("Orbit/private/a.json"), await there("Work/私有/b.md")], [null, null]);
  assert.deepEqual(ann.carrier.place("Orbit/private/a.json"), { at: "held-back", why: "private" });
});
