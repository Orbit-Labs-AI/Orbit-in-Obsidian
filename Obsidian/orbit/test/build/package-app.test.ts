import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { planPackage, summarize } from "../../scripts/package-plan.ts";
import { evidenceFromLog, publish } from "../../scripts/package-report.ts";
import { fixture } from "./fixture.ts";

test("edited views, including an imported helper, lead the plan once; unchanged modules wait for their round", t => {
  const dir = fixture(t, {
    "test/modules/board/note.app.check.ts": "import './open.ts'",
    "test/modules/board/open.ts": "",
    "test/modules/task/dialog.app.check.ts": "",
    "test/modules/card/list.app.check.ts": "",
    "src/modules/task/dialog.ts": "",
  });
  const plan = planPackage(dir, ["src/modules/task/dialog.ts", "test/modules/board/open.ts"]);
  assert.deepEqual(plan.changed.map(item => item.file).sort(), [
    "test/modules/board/note.app.check.ts", "test/modules/task/dialog.app.check.ts",
  ]);
  assert.deepEqual(plan.unchanged.map(item => item.file), ["test/modules/card/list.app.check.ts"]);
  assert.deepEqual(plan.walks.filter(item => item.file.endsWith("/look.ts")).map(item => item.part).sort(), [
    "en-desktop", "en-phone", "en-tablet", "zh-desktop", "zh-phone", "zh-tablet",
  ]);
});

test("a stale expectation reports the actual buttons and test location, not an unrelated trailing message", () => {
  const detail = {
    expected: "Open the board", actual: { view: "orbit-inbox.main", buttons: ["Start"] },
    at: "test/e2e/package/look.ts:50:3", name: "wrong-board",
  };
  assert.deepEqual(evidenceFromLog("FAIL no board\nORBIT_RED " + JSON.stringify(detail) + "\nshutdown"), detail);
  assert.equal(evidenceFromLog("✖ phone\n  the title is cut off\n  at test/modules/detail/touch.ts:34")?.at,
    "test/modules/detail/touch.ts:34");
  assert.equal(evidenceFromLog("✔ good\n"), undefined);
});

test("missing, repeated red and moody remain distinct for the board and the file coverage map", () => {
  const file = "test/e2e/touch.app.check.ts";
  const result = summarize([
    { file, part: "phone", state: "moody", durationMs: 160, why: "missed once" },
    { file, part: "tablet", state: "passed", durationMs: 40, why: null },
    { file, part: "split", state: "failed", durationMs: 80, why: "clipped" },
    { file: "test/kit/two-host/run.ts", part: null, state: "missing", durationMs: 0, why: "no slot" },
  ]);
  assert.deepEqual(result.files.map(one => [one.file, one.status, one.durationMs]),
    [[file, "fail", 280], ["test/kit/two-host/run.ts", "skip", 0]]);
  assert.equal(result.moody, 1);
  assert.equal(result.failed, 1);
  assert.equal(result.missing, 1);
  assert.equal(result.ready, false);
  assert.equal(summarize([]).ready, false);
  const once = summarize([{ file, part: "phone", state: "moody", durationMs: 160, why: "missed once" }]);
  assert.equal(once.files[0]?.status, "slow");
  assert.equal(once.ready, true);
});

test("publish merges active windows without queue wait, names deferred work and blames the failing module", t => {
  const dir = fixture(t, {
    "src/modules/board/view.ts": "export const board = 1;\n",
    "src/platform/sync.ts": "export const sync = 1;\n",
  });
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  git("add", ".");
  git("commit", "-m", "feat(board): initial board");
  const commit = git("rev-parse", "HEAD");
  const out = join(dir, "out");
  mkdirSync(join(out, "logs"), { recursive: true });
  writeFileSync(join(out, "pair-1.log"), '{\n  "word": "failed"\n}\n');
  writeFileSync(join(out, "logs/touch.txt"), [
    "ORBIT_RED " + JSON.stringify({
      expected: "long press opens only menu",
      message: "+   selection: 'rings'",
      at: "test/modules/board/touch.ts:41",
    }),
    "SKIP dialog/export-pdf 390: unavailable on phone",
  ].join("\n") + "\n");
  const ready = publish({
    output: out, dir, commit, base: commit, start: 1000, changed: ["src/modules/board/view.ts"], unchanged: [],
    times: [
      { lane: "mini", start: 1000, end: 11_000, activeMs: 8000 },
      { lane: "here", start: 1000, end: 12_000, activeMs: 6000 },
      { lane: "pair-1", start: 1000, end: 25_000, activeMs: 5000 },
    ],
    checks: [{
      file: "test/e2e/touch.app.check.ts", part: "tablet", host: "mini", state: "failed", why: "selection",
      durationMs: 2000, tries: [{ seconds: 2, exit: 1, signal: null, timedOut: false, log: "logs/touch.txt", pictures: [] }],
    }, {
      file: "test/kit/two-host/run.ts", part: "paragraphs", host: "pair", state: "failed", why: "maint lost bob's paragraph",
      durationMs: 5000, tries: [{ seconds: 5, exit: 1, signal: null, timedOut: false, log: "pair-1.log", pictures: [] }],
    }],
  });
  assert.equal(ready, false);
  const report = JSON.parse(readFileSync(join(out, "round.json"), "utf8"));
  assert.equal(report.activeMs, 14_000);
  assert.deepEqual(report.skipped, ["test/e2e/touch.app.check.ts tablet: dialog/export-pdf 390: unavailable on phone"]);
  assert.ok(report.deferred.some((item: string) => item.includes("Android")));
  assert.ok(report.deferred.some((item: string) => item.includes("day-of-work")));
  assert.equal(report.checks[0].evidence.page, "src/modules/board");
  assert.equal(report.checks[0].evidence.kind, "person");
  assert.match(report.checks[0].evidence.lastChange, /feat\(board\): initial board/);
  const md = readFileSync(join(out, "round.md"), "utf8");
  assert.equal(report.checks[1].evidence.actual, "maint lost bob's paragraph");
  assert.equal(report.checks[1].evidence.kind, "person");
  assert.equal(report.checks[1].evidence.page, "src/platform");
  assert.match(md, /14s active · 2 person · 0 check · 0 unresolved/);
  assert.match(md, /## Deferred/);
});
