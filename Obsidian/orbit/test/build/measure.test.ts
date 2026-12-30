import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { combineIdle, summarize } from "../../scripts/measure/summary.ts";
import { probe } from "../../scripts/measure/idle.ts";
import { measured, type TraceEntry } from "../../scripts/measure/trace.ts";
import { taskPage, titles } from "../../scripts/measure/tasks.ts";
import { compileBundle } from "../../scripts/build.ts";
import { fixture } from "./fixture.ts";
import { largestInputs, productSource, sourceLines } from "../../scripts/measure/size.ts";
import { range, Quiet } from "../../scripts/measure/sample.ts";
import { Background, BusySample, untilBusy } from "../../scripts/measure/machine.ts";

test("a competing app, suite or burst of work invalidates the sample, not our profile or the gate", () => {
  const row = (pid: number, ppid: number, command: string, cpuSeconds = 0) => ({ pid, ppid, command, cpuSeconds, rssBytes: 0 });
  const ours = [row(5, 1, "node gate"), row(6, 5, "node measure"), row(7, 1, "/MacOS/Obsidian --user-data-dir=/tmp/one"), row(8, 7, "git")];
  const other = [row(9, 1, "/MacOS/Obsidian --user-data-dir=/tmp/one-more"), row(10, 5, "node --test"), row(11, 1, "python", 1)];
  assert.deepEqual(new Background([row(11, 1, "python", 0.8)], "/tmp/one", 6).observe([...ours, ...other]), [9, 10, 11]);
  const hosts = [row(20, 1, "node permanent", 102), row(21, 1, "npm", 22), row(22, 1, "/MacOS/Obsidian --user-data-dir=/tmp/two", 3)];
  const idle = hosts.map(host => ({ ...host, cpuSeconds: host.cpuSeconds + 0.04 }));
  const background = new Background(hosts, "/tmp/one", 6);
  assert.deepEqual(background.observe([...idle, ...ours, row(30, 1, "/usr/bin/tool", 1)]), []);
  assert.deepEqual(background.usage, { samples: 1, cpuMs: 120, peakMs: 40, systemMs: 1000 });
  assert.deepEqual(background.observe(idle.map(host => ({ ...host, cpuSeconds: host.cpuSeconds + 0.18 }))), [20, 21, 22]);
  assert.deepEqual(background.observe([]), []);
  assert.deepEqual(background.observe(idle), [20, 21, 22]);
  const check = row(12, 1, "/bin/node -e console.log(JSON.stringify((function probe(available, countProcesses) {", 0.02);
  const probe = new Background(ours, "/tmp/one", 6);
  assert.deepEqual(probe.observe([...ours, check]), []);
  assert.deepEqual(probe.observe([...ours, check]), [12]);
});

test("count source once, including authored style sheets but not generated copies or test tools", () => {
  for (const file of ["orbit/src/module.ts", "orbit/src/unwired.css", "orbit-core/storage/record.js", "orbit-collab-core/access.js", "orbit-board/styles/10-board.css", "orbit-sync/styles.css", "diagrams/src/plugin.js"]) {
    assert.ok(productSource(file), file);
  }
  for (const file of ["orbit-board/main.js", "orbit-comments/styles.css", "orbit-board/styles.css", "orbit-core/test/tool.js", "orbit/test/thing.ts", "orbit/scripts/build.ts", "orbit-collab-core/e2e/host.mjs", "orbit-personal/src/thing.js"]) {
    assert.ok(!productSource(file), file);
  }
  assert.equal(sourceLines("first\n\nsecond\n"), 3);
  assert.equal(sourceLines("one"), 1);
  assert.equal(sourceLines(""), 0);
});

test("a comparison has a median and both extremes, or no claim at all", () => {
  assert.equal(range([700, 800]), null);
  assert.equal(range([700, NaN, 800]), null);
  assert.deepEqual(range([9, 0, 4]), { count: 3, min: 0, median: 4, max: 9 });
  assert.deepEqual(range([9, 0, 4, 2]), { count: 4, min: 0, median: 3, max: 9 });
});

test("startup work is over at the start of a sustained quiet window, not the next periodic Git check", () => {
  const quiet = new Quiet();
  for (let at = 0; at < 10_000; at += 500) {
    const busy = at === 1000 || at === 3500;
    const git = at === 2500 || at === 9000;
    const observed = quiet.observe({ at, busyMs: busy ? 240 : 10, childMs: git ? 200 : 0 });
    if (at < 6500) assert.equal(observed, undefined);
    else if (at < 9000) assert.equal(observed, 3500);
  }
  assert.equal(quiet.observe({ at: 10_000, busyMs: 0, childMs: 0 }), undefined);
});

test("measure the visible frame and the longest in-window task on its renderer thread, including blocks shorter than 50 ms", () => {
  const mark = (name: string, ts: number, dur = 0): TraceEntry => ({ name, ts, dur, tid: 1, pid: 2 });
  const block = mark("RunTask", 10100, 12000);
  const events = [mark("RunTask", 0, 9600), mark("cost:board:start", 10000), block, { ...block, tid: 3, dur: 20000 },
    { ...block, pid: 4, dur: 30000 }, mark("cost:board:end", 41000)];
  assert.deepEqual(measured(events, "board"), { visibleMs: 31, blockMs: 12 });
  assert.throws(() => measured(events, "task"), /mark/);
  assert.throws(() => measured(events.filter(entry => entry !== block), "board"), /RunTask/);
});

test("the dev.23 reader sees exactly the same thousand task names as the new task operation", () => {
  const tasks = taskPage();
  assert.equal(titles.length, 1000);
  assert.equal(new Set(titles).size, 1000);
  assert.deepEqual(tasks.names.toSorted(), titles.toSorted());
  assert.ok(Buffer.byteLength(tasks.text) < 1024 * 1024);
});

test("budgets compare the worst paired increase, not the difference of medians, and never accept one sample", () => {
  const values = (variant: "legacy" | "candidate" | "bare", ms: number) => ({ variant, values: { ready: ms } });
  const rows = [1, 2, 3].flatMap(n => [values("legacy", 100 * n + 100), values("candidate", 100 * n + (n === 1 ? 50 : 0)), values("bare", 100 * n)]);
  const limits = { ready: { overBare: 40 } };
  const measured = summarize(rows, limits)["ready"]!;
  assert.equal(measured.candidate?.median, 200);
  assert.equal(measured.worst, 50);
  assert.equal(measured.passed, false);
  assert.equal(summarize(rows.slice(0, 3), limits)["ready"]!.passed, null);
  assert.equal(summarize(rows.slice(0, 8), limits)["ready"]!.passed, null);
  assert.equal(summarize(rows, { ready: { absolute: 300 } })["ready"]!.passed, true);
});

test("bundle byte attribution describes exactly the production file, not unreachable source", async t => {
  const root = fixture(t, {
    "manifest.json": "{}",
    "src/main.ts": "export const key = 'visible'",
    "src/other.ts": "export const key = 'absent'",
    "src/workers/offline.ts": "postMessage('raw worker code')",
  });
  const { files, metafiles } = await compileBundle(root);
  const output = metafiles[0]!.outputs["dist/main.js"]!;
  assert.equal(files.get("main.js")!.length, output.bytes);
  assert.deepEqual(Object.keys(output.inputs), ["src/main.ts"]);
  assert.ok(metafiles[1]!.outputs["workers/offline.js"]!.bytes > 0);
  assert.deepEqual(largestInputs(metafiles), [{ path: "src/main.ts", bytes: output.inputs["src/main.ts"]!.bytesInOutput }]);
});

test("idle counters ignore setup, catch a previously scheduled callback, and count programs and reads without logging paths", () => {
  const calls: string[] = [];
  const fs = { readFileSync: (path: string) => calls.push(path), promises: {} };
  const children = { ChildProcess: { prototype: { spawn() { return 1; } } } };
  const w: any = { require: (name: string) => name === "child_process" ? children : fs, setTimeout: (action: () => void) => action };
  runInNewContext(probe, { window: w });
  assert.equal(w.orbitCost.ready, true);
  const callback = w.setTimeout(() => fs.readFileSync("private.md"), 2000);
  callback();
  w.orbitCost.active = true;
  callback();
  children.ChildProcess.prototype.spawn();
  assert.equal(w.orbitCost.reads, 1);
  assert.equal(w.orbitCost.programs, 1);
  assert.equal(w.orbitCost.timers["host setTimeout 2000"], 1);
  assert.equal(calls.length, 2);
  assert.ok(!JSON.stringify(w.orbitCost).includes("private.md"));
  const missing: any = { require: (name: string) => name === "child_process" ? children : { promises: {} } };
  assert.throws(() => runInNewContext(probe, { window: missing }), /counter/);
  assert.notEqual(missing.orbitCost.ready, true);
});

test("a five-minute observation cannot supply the tenth minute or be counted twice", () => {
  const file = (time: number, variant: "candidate" | "legacy" | "bare", minutes = 5) => ({
    time, corpus: "same", machine: { model: "one" }, plan: { minutes, mode: "closed" },
    sizes: { candidate: { sha256: "head" } }, observations: [{ variant, values: { cpuMs: 10 } }],
    rows: [{ warm: { version: "one" }, quiet: { elapsedMs: minutes * 60000 } }],
  } as const);
  const first = file(1, "legacy"), second = file(2, "candidate"), third = file(3, "bare");
  assert.throws(() => combineIdle([first, second, file(3, "bare", 10)]), /different/);
  assert.throws(() => combineIdle([first, second, third, first]), /duplicate/);
  assert.equal(combineIdle([first, second, third]).summary["cpuMs"]!.passed, null);
  const samples = Array.from({ length: 3 }, (_, i) => [file(i * 3 + 1, "legacy"), file(i * 3 + 2, "candidate"), file(i * 3 + 3, "bare")]).flat();
  assert.equal(combineIdle(samples).summary["cpuMs"]!.passed, true);
});

test("a spoiled trial preserves earlier clean receipts, fails the run, and does not swallow other failures", async () => {
  const collected: number[] = [];
  const rejection = await untilBusy(async () => {
    collected.push(1);
    throw new BusySample("Discarding run; other jobs: 21");
  });
  assert.deepEqual(collected, [1]);
  assert.equal(rejection, "Discarding run; other jobs: 21");
  assert.equal(await untilBusy(async () => {}), undefined);
  await assert.rejects(() => untilBusy(async () => { throw new Error("app did not exit"); }), /app did not exit/);
});
