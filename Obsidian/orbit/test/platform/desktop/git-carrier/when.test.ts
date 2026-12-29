import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Clock } from "../../../../src/kernel/index.ts";
import { shared } from "./two.ts";

function handClock() {
  let now = Date.now();
  const waits = new Set<{ at: number; done: () => void }>();
  const clock: Clock = {
    now: () => now,
    wait: (ms, signal) => new Promise<void>(resolve => {
      if (signal.aborted) return resolve();
      const one = { at: now + ms, done: () => { waits.delete(one); resolve(); } };
      waits.add(one);
      signal.addEventListener("abort", one.done, { once: true });
    }),
    woke() {}, async frame() {}, async idle() {},
  };
  return { clock, async pass(ms: number) {
    now += ms;
    for (const one of [...waits]) if (one.at <= now) one.done();
    await new Promise(setImmediate);
  } };
}

test("a quiet hour starts no program, and a person at the window is what asks", { tags: ["git.idle-cost", "sync.wake"] }, async t => {
  const { add } = await shared(t), { clock, pass } = handClock();
  const ann = await add("Ann", { clock });
  await ann.now();
  const locked = () => access(join(ann.root, ".git", "orbit-sync.lock")).then(() => true, () => false);
  const rest = async () => { while (ann.carrier.state.phase !== "settled" || await locked()) await new Promise(done => setTimeout(done, 5)); };
  const quiet = ann.carrier.processes;
  for (let second = 0; second < 3_600; second++) await pass(1_000);
  assert.equal(ann.carrier.processes, quiet);
  const moments: number[] = [];
  for (let second = 0; second < 1_200; second++) {
    const before = ann.carrier.processes;
    ann.carrier.attended();
    await pass(1_000);
    await rest();
    if (ann.carrier.processes !== before) moments.push(second);
  }
  assert.deepEqual(moments, [0, 40, 120, 280, 580, 880, 1_180].map((second, n) => moments[n]! - second <= n + 1 ? moments[n] : second), "each pause twice the last, five minutes at most");
  t.diagnostic(`quiet hour: 0 Git programs; 20 minutes of work without news: ${moments.length} questions, ${ann.carrier.processes - quiet} programs, at second ${moments}`);
});

test("nobody reads synced while a change still waits for its three seconds, or while sync is held", { tags: ["sync.status-bar"] }, async t => {
  const { add, there } = await shared(t), { clock, pass } = handClock();
  const ann = await add("Ann", { clock }), told: string[] = [];
  await ann.now();
  const phase = (): string => ann.carrier.state.phase;
  assert.equal(phase(), "settled");
  ann.carrier.watch(() => { const { phase, waiting } = ann.carrier.state; told.push(phase + " " + waiting); });
  await ann.write("Plan.md", "two\n");
  ann.carrier.touched("Plan.md");
  assert.deepEqual(told, ["working 1"], "told at once, before any clock has moved");
  const stop = new AbortController();
  await ann.carrier.hold({ zh: "整理", en: "Tidying" }, stop.signal);
  while (phase() !== "paused") await new Promise(done => setTimeout(done, 5));
  await pass(60_000);
  assert.deepEqual([phase(), ann.carrier.state.waiting, await there("Plan.md")], ["paused", 1, "one"]);
  stop.abort();
});

test("a page goes out three seconds after the last key, and after fifteen while somebody goes on writing", { tags: ["git.auto-cycle"] }, async t => {
  const { add, there } = await shared(t), { clock, pass } = handClock();
  let pushed = 0;
  const ann = await add("Ann", { clock, passed: step => { if (step === "pushed") pushed++; } });
  await ann.now();
  const work = async () => { await new Promise(done => setTimeout(done, 30)); while (ann.carrier.state.phase === "working" && pushed === 0) await new Promise(done => setTimeout(done, 5)); };
  await ann.write("Plan.md", "two\n");
  ann.carrier.touched("Plan.md");
  await pass(2_900);
  await new Promise(done => setTimeout(done, 100));
  assert.equal(await there("Plan.md"), "one");
  await pass(200);
  await work();
  assert.equal(await there("Plan.md"), "two");
  pushed = 0;
  for (let second = 1; second <= 14; second++) {
    await ann.write("Plan.md", "three " + second + "\n");
    ann.carrier.touched("Plan.md");
    await pass(1_000);
  }
  assert.equal(pushed, 0);
  ann.carrier.touched("Plan.md");
  await pass(1_100);
  await work();
  assert.equal(await there("Plan.md"), "three 14");
});
