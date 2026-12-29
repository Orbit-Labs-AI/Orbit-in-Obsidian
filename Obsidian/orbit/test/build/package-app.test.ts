import assert from "node:assert/strict";
import { test } from "node:test";
import { planPackage, summarize } from "../../scripts/package-plan.ts";
import { evidenceFromLog } from "../../scripts/package-report.ts";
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
