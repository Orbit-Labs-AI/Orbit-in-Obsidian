import assert from "node:assert/strict";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fixture } from "../../build/fixture.ts";
import * as engine from "../../../scripts/test-run.ts";
import { appLimits, treeMiB, type Check } from "../../../scripts/apps.ts";

test("a 220 second founding and a 5 GiB split view fit their next run; cold files retain a floor", () => {
  assert.deepEqual(engine.limits({ durationMs: 220_000, peakMiB: 5120 }, 60_000), { ms: 660_000, mib: 7680 });
  assert.deepEqual(engine.limits({ durationMs: 5, peakMiB: 25 }, 60_000), { ms: 30_000, mib: 2048 });
});

test("the limit follows this scenario, counting its Obsidian children but not a neighbour", () => {
  const one = { file: "test/modules/split/obsidian.app.check.ts", part: "scale" };
  const peakMiB = treeMiB(10, [
    { pid: 15, ppid: 14, rssBytes: 3 * 1024 ** 3 },
    { pid: 10, ppid: 1, rssBytes: 1024 ** 3 },
    { pid: 14, ppid: 10, rssBytes: 1024 ** 3 },
    { pid: 20, ppid: 1, rssBytes: 1024 ** 3 },
  ]);
  const limit = appLimits([{ ...one, state: "passed", why: null, tries: [
    { seconds: 220, peakMiB, signal: null, timedOut: false, exit: 0, log: "", pictures: [] },
  ] }]);
  assert.deepEqual(limit(one), { ms: 660_000, mib: 7680 });
  assert.ok(limit({ ...one, part: "found" }).ms > 220_000);
});

test("empty vaults on both Macs receive the same three files, even with different checkout roots", async t => {
  const { stagePeerBuild, peerBuildPath } = await import("../../kit/two-host/seed.ts");
  const root = fixture(t, {
    "package/manifest.json": JSON.stringify({ id: "orbit", version: "test" }),
    "package/styles.css": "test styles", "package/main.js": "candidate bytes",
  });
  const here = join(root, "here"), mini = join(root, "mini");
  const folder = join(here, "peer-stage");
  mkdirSync(folder, { recursive: true });
  const staged = await stagePeerBuild(join(root, "package"), folder);
  cpSync(here, mini, { recursive: true });
  for (const checkout of [here, mini]) {
    const path = await peerBuildPath(checkout, staged);
    assert.equal(readFileSync(join(path, "main.js"), "utf8"), "candidate bytes");
  }
  writeFileSync(join(mini, "peer-stage", "styles.css"), "changed");
  await assert.rejects(peerBuildPath(mini, staged), /differ/);
  await assert.rejects(peerBuildPath(root, staged));
});

test("a direct release forwards the complete explicit trio; a community build carries no receiver", async () => {
  const { releaseBuildArgs } = await import("../../../scripts/release-proof.ts");
  const receiver = "https://receiver.invalid/ingest";
  assert.deepEqual(releaseBuildArgs({}), []);
  assert.deepEqual(releaseBuildArgs({ distribution: "direct", usage: true, receiver }),
    ["--distribution=direct", "--usage", "--receiver=" + receiver]);
  for (const options of [{ receiver }, { usage: true }, { distribution: "direct", usage: true },
    { distribution: "direct", receiver }, { distribution: "community", receiver, usage: true }]) {
    assert.throws(() => releaseBuildArgs(options), /direct/);
  }
});

test("a package that only starts on retry cannot pass a ten-update release", async () => {
  const { upgrades, appRow } = await import("../../../scripts/release-proof.ts");
  assert.equal(upgrades.length, 10);
  const checks: Check[] = upgrades.map(one => ({
    file: "Obsidian/orbit/" + one.file, part: one.part, state: "passed", why: null, tries: [],
  }));
  assert.equal(appRow(checks, upgrades).passed, true);
  checks[3]!.state = "moody";
  checks[3]!.why = "Orbit lost access to device storage";
  const row = appRow(checks, upgrades);
  assert.equal(row.passed, false);
  assert.match(row.detail, /moody.*upgrade/);
  assert.equal(appRow(checks.slice(4), upgrades).passed, false);
});
