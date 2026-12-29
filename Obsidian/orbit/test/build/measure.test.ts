import assert from "node:assert/strict";
import { test } from "node:test";
import { productSource, sourceLines } from "../../scripts/measure/size.ts";
import { range, Quiet } from "../../scripts/measure/sample.ts";
import { competitors } from "../../scripts/measure/machine.ts";

test("a competing app, suite or burst of work invalidates the sample, not our profile or the gate", () => {
  const row = (pid: number, ppid: number, command: string, cpuSeconds = 0) => ({ pid, ppid, command, cpuSeconds, rssBytes: 0 });
  const ours = [row(5, 1, "node gate"), row(6, 5, "node measure"), row(7, 1, "/MacOS/Obsidian --user-data-dir=/tmp/one"), row(8, 7, "git")];
  const other = [row(9, 1, "/MacOS/Obsidian --user-data-dir=/tmp/one-more"), row(10, 5, "node --test"), row(11, 1, "python", 1)];
  assert.deepEqual(competitors([...ours, ...other], [row(11, 1, "python", 0.8)], "/tmp/one", 6), [9, 10, 11]);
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
