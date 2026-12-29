import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import type { Clock } from "../../../../src/kernel/index.ts";
import type { GitChoice } from "../../../../src/contracts/git-backup.ts";
import { GitCarrier } from "../../../../src/platform/desktop/git-carrier/index.ts";
import { RemoteChecks } from "../../../../src/platform/desktop/git-carrier/timing.ts";
import { simpleGuard } from "./simple-guard.ts";
import { shared, type Side } from "./two.ts";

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

async function settle({ carrier }: Side) {
  if (carrier.state.phase === "working") await new Promise<void>(resolve => {
    const done = carrier.watch(() => {
      if (carrier.state.phase !== "working") { done(); resolve(); }
    });
  });
  assert.equal(carrier.state.phase, "settled");
}

test("a quiet hour starts no program; activity checks at the selected interval", { tags: ["git.idle-cost", "git.check-interval", "sync.wake"] }, async t => {
  const { add } = await shared(t), { clock, pass } = handClock();
  const ann = await add("Ann", { clock });
  await ann.now();
  const quiet = ann.carrier.processes;
  ann.carrier.touched("Collaboration/log/staging/event.json.tmp");
  ann.carrier.touched("Collaboration/state/accounts/me/read.json");
  ann.carrier.touched("Orbit/log/me/.part.tmp");
  await pass(3_600_000);
  assert.equal(ann.carrier.processes, quiet);
  const attend = async (ms: number) => {
    await pass(ms);
    ann.carrier.attended();
    await pass(0);
    await settle(ann);
    return ann.carrier.processes;
  };
  const first = await attend(0);
  assert.ok(first > quiet);
  assert.equal(await attend(9_999), first);
  assert.ok(await attend(1) > first);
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
  const paused = Promise.withResolvers<void>();
  const unwatch = ann.carrier.watch(() => { if (phase() === "paused") paused.resolve(); });
  await ann.carrier.hold({ zh: "整理", en: "Tidying" }, stop.signal);
  await paused.promise;
  unwatch();
  await pass(60_000);
  assert.deepEqual([phase(), ann.carrier.state.waiting, await there("Plan.md")], ["paused", 1, "one"]);
  stop.abort();
});

test("a page goes out three seconds after the last key, and after fifteen while somebody goes on writing", { tags: ["git.auto-cycle"] }, async t => {
  const { add, there } = await shared(t), { clock, pass } = handClock();
  const ann = await add("Ann", { clock });
  await ann.now();
  await ann.write("Plan.md", "two\n");
  ann.carrier.touched("Plan.md");
  await pass(2_999);
  assert.equal(await there("Plan.md"), "one");
  await pass(1);
  await settle(ann);
  assert.equal(await there("Plan.md"), "two");
  for (let second = 1; second <= 15; second++) {
    await ann.write("Plan.md", "three " + second + "\n");
    ann.carrier.touched("Plan.md");
    await pass(1_000);
  }
  await settle(ann);
  assert.equal(await there("Plan.md"), "three 15");
});

test("four record windows run fast in a rolling minute; a fifth or a mixed edit waits like a page", { tags: ["git.fast-records", "git.auto-cycle"] }, async t => {
  const { add } = await shared(t), { clock, pass } = handClock();
  const ann = await add("Ann", { clock });
  await ann.now();
  const start = clock.now();
  const after = async (ms: number) => {
    const before = ann.states.length;
    await pass(ms - 1);
    assert.equal(ann.states.length, before, "no early attempt");
    await pass(1);
    assert.ok(ann.states.length > before);
    await settle(ann);
  };
  for (let n = 0; n < 5; n++) {
    ann.carrier.touched("Orbit/log/other/latest.jsonl");
    await pass(100);
    ann.carrier.nudge();
    await after(n < 4 ? 300 : 3_000);
  }
  await pass(start + 60_400 - clock.now());
  ann.carrier.nudge();
  await after(400);
  ann.carrier.nudge();
  await pass(100);
  ann.carrier.touched("Plan.md");
  await after(3_000);
});

test("internal state takes the first applicable deadline and can ride with a note", { tags: ["git.quiet-state"] }, async t => {
  const { add } = await shared(t), { clock, pass } = handClock();
  const ann = await add("Ann", { clock });
  await ann.now();
  for (const [name, ms] of [
    ["Orbit/state/devices/me.json", 60_000],
    ["Orbit/state/accounts/me/read.json", 600_000],
    ["Orbit/log/diagnostics/2026-11/example.jsonl", 14_400_000],
  ] as const) {
    const first = ann.carrier.processes;
    ann.carrier.touched(name);
    await pass(1_000);
    ann.carrier.touched(name);
    await pass(ms - 1_001);
    assert.equal(ann.carrier.processes, first, name);
    await pass(1);
    await settle(ann);
    assert.ok(ann.carrier.processes > first, name);
  }
  ann.carrier.touched("Orbit/state/accounts/me/read.json");
  ann.carrier.touched("Plan.md");
  await pass(3_000);
  await settle(ann);
  const before = ann.carrier.processes;
  await pass(600_000);
  assert.equal(ann.carrier.processes, before);
});

test("a sync request before the device choice cannot start Git; switching drains an interrupted send", { tags: ["git.auto-cycle"] }, async t => {
  const { folder, there } = await shared(t), { root, device } = await folder("Ann");
  const { clock, pass } = handClock(), life = new AbortController();
  const choice: GitChoice = { sync: true, backup: false, branch: "", program: "", interval: 120, runner: "orbit", probe: null };
  const built = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  let opens = 0;
  const carrier = new GitCarrier({
    root, configDir: ".obsidian", clock, deviceDir: async () => { opens++; return device; },
    async passed(step) { if (step === "built") { built.resolve(); await release.promise; } },
  });
  await carrier.configure(null);
  const ended = carrier.start({ brought() {}, clashed() {}, proven() {} }, life.signal);
  t.after(async () => { release.resolve(); life.abort(); await ended; });
  carrier.use(true, simpleGuard);
  for (const denied of [null, { ...choice, backup: true }, { ...choice, runner: "obsidian-git" as const }, { ...choice, interval: 0 }]) {
    await carrier.configure(denied);
    carrier.nudge();
    carrier.online();
    carrier.attended(true);
    await pass(120_000);
    assert.equal(carrier.kind, "folder");
    assert.equal(opens, 0);
  }
  await carrier.configure(choice);
  await carrier.now(life.signal);
  const before = carrier.processes;
  await pass(119_999);
  carrier.attended();
  await pass(0);
  assert.equal(carrier.processes, before);
  await pass(1);
  carrier.attended();
  await pass(0);
  assert.equal(carrier.state.phase, "working");
  await carrier.now(life.signal);
  await writeFile(join(root, "Plan.md"), "mine\n");
  const sent = carrier.now(life.signal);
  await built.promise;
  let closed = false;
  const drained = carrier.configure({ ...choice, sync: false, backup: true }).then(() => { closed = true; });
  await pass(0);
  assert.equal(closed, false);
  carrier.use(true, simpleGuard);
  assert.equal(carrier.kind, "folder");
  release.resolve();
  await Promise.all([sent, drained]);
  assert.equal(await there("Plan.md"), "one");
  assert.equal(opens, 1);
});

test("six sync races keep the newer remote and leave my page here for the next round", { tags: ["git.auto-cycle"] }, async t => {
  const { add, there, seed, at } = await shared(t), { clock } = handClock();
  let tries = 0;
  const ann = await add("Ann", {
    clock: { ...clock, wait: (ms, signal) => ms <= 3_250 ? Promise.resolve() : clock.wait(ms, signal) },
    async passed(step) {
      if (step !== "built") return;
      await at(seed, "commit", "-q", "--allow-empty", "-m", "other " + ++tries);
      await at(seed, "push", "-q", "origin", "main");
    },
  });
  await ann.now();
  await ann.write("Plan.md", "two\n");
  assert.equal((await ann.now()).cause, "rejected");
  assert.equal(tries, 6);
  assert.equal(await there("Plan.md"), "one");
  assert.equal(await ann.read("Plan.md"), "two\n");
});

test("an unchanged GitHub hint saves Git launches, never the regular check or a changed tip", { tags: ["git.ask-github", "git.check-interval"] }, async () => {
  const { clock, pass } = handClock(), signal = new AbortController().signal;
  const tip = "a".repeat(40), calls: string[] = [];
  let answer: string | null = tip;
  const probe = async (repository: string, branch: string) => {
    calls.push(repository + ":" + branch);
    return answer;
  };
  const remote = { fetch: "git@github.com:somebody/notes.git", branch: "team/writing" };
  const checks = new RemoteChecks(clock, remote, { probe, interval: 10 });
  checks.checked(false);
  await pass(1_999);
  assert.ok(!checks.due());
  await pass(1);
  assert.ok(checks.due());
  assert.ok(!await checks.fetch(tip, signal));
  assert.deepEqual(calls, ["somebody/notes:team/writing"]);
  assert.ok(!checks.due());
  await pass(2_000);
  answer = "b".repeat(40);
  assert.ok(await checks.fetch(tip, signal));
  checks.checked(false);
  await pass(10_000);
  answer = tip;
  assert.ok(await checks.fetch(tip, signal));
  checks.checked(false);
  await pass(2_000);
  answer = null;
  assert.ok(await checks.fetch(tip, signal));
  checks.checked(false);
  await pass(2_000);
  assert.ok(!checks.due(), "no answer restores the normal interval");
  await pass(8_000);
  assert.ok(checks.due());
  for (const fetch of ["https://github.com.invalid/me/notes", "https://example.org/me/notes", "/path/to/notes", "git@github.com:me/../notes"]) {
    const other = new RemoteChecks(clock, { ...remote, fetch }, { probe, interval: 120 });
    other.checked(false);
    await pass(2_000);
    assert.ok(!other.due(), fetch);
  }
});

test("a slow, refused or cancelled hint cannot park the carrier or wake it after disable", { tags: ["git.ask-github"] }, async () => {
  const { clock, pass } = handClock(), life = new AbortController();
  const remote = { fetch: "https://github.com/team/project.git", branch: "main" };
  const tip = "a".repeat(40);
  let cancelled = 0;
  const stuck = new RemoteChecks(clock, remote, { interval: 10, probe: (_repository, _branch, signal) => new Promise(() => {
    signal.addEventListener("abort", () => { cancelled++; }, { once: true });
  }) });
  stuck.checked(false);
  await pass(2_000);
  const timed = stuck.fetch(tip, life.signal);
  await pass(3_000);
  assert.ok(await timed);
  assert.equal(cancelled, 1);
  for (const probe of [() => { throw new Error("unavailable"); }, () => Promise.reject(new Error("offline"))]) {
    const refused = new RemoteChecks(clock, remote, { interval: 10, probe });
    refused.checked(false);
    await pass(2_000);
    assert.ok(await refused.fetch(tip, life.signal));
  }
  const stopped = stuck.fetch(tip, life.signal);
  life.abort();
  assert.ok(!await stopped);
  assert.equal(cancelled, 2);
});

test("active checks adapt to writing and recent incoming work, then return to the chosen interval", { tags: ["git.check-interval"] }, async () => {
  const { clock, pass } = handClock();
  const checks = new RemoteChecks(clock, { fetch: "/local/backup", branch: "main" }, { probe: null, interval: 60 });
  checks.edited();
  checks.checked(false);
  await pass(2_999);
  assert.ok(!checks.due());
  await pass(1);
  assert.ok(checks.due());
  await pass(15_000);
  checks.checked(true);
  await pass(4_999);
  assert.ok(!checks.due());
  await pass(1);
  assert.ok(checks.due());
  await pass(120_000);
  checks.checked(false);
  await pass(5_000);
  assert.ok(!checks.due());
  await pass(55_000);
  assert.ok(checks.due());
});
