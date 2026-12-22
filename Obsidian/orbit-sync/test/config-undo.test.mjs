import test from "node:test";
import assert from "node:assert/strict";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createTeam, file, release, syncFile, APP, SYNC } from "./held-device.mjs";

const original = '{"team":true}', edited = '{"team":false}';

async function fixture(t, files = {}) {
  const team = createTeam({ [SYNC]: syncFile(["maint"]), [APP]: original, ...files });
  t.after(() => team.cleanup());
  const device = team.device("member"), { config } = device;
  await config.readSync();
  async function undo(text) {
    device.write(APP, text);
    const result = await config.filterCommit([APP]);
    if (result.revert.includes(APP)) {
      device.write(APP, original);
      await config.afterRevert([APP]);
    }
    return device.read(APP);
  }
  return { team, device, config, undo };
}

test("separate edits to the same team file are each undone, even in a long session", async t => {
  const { config, undo } = await fixture(t);
  for (let n = 1; n <= 5; n++) assert.equal(await undo(JSON.stringify({ n })), original);
  assert.equal(config.problems.has(`loop-${APP}`), false);
});

test("a proposed undo does not count until the engine reports success", async t => {
  const { config, device, undo } = await fixture(t);
  device.write(APP, edited);
  for (let n = 0; n < 4; n++) assert.deepEqual((await config.filterCommit([APP])).revert, [APP]);
  assert.equal(await undo(edited), original);
});

test("a repeated undo pauses only that change for ten minutes", async t => {
  const { config, undo } = await fixture(t);
  const clock = createClock();
  t.mock.method(Date, "now", clock.now);
  for (let n = 0; n < 3; n++) assert.equal(await undo(edited), original);
  assert.equal(await undo(edited), edited);
  assert.ok(config.problems.has(`loop-${APP}`));
  await clock.advance(600000);
  assert.equal(await undo(edited), original);
  assert.equal(config.problems.has(`loop-${APP}`), false);
  for (let n = 0; n < 2; n++) assert.equal(await undo(edited), original);
  assert.equal(await undo(edited), edited);
  assert.equal(await undo('{"other":true}'), original);
});

test("putting a held build back three times does not stop the next distinct repair", async t => {
  const p = file("alpha");
  const { team, device, config } = await fixture(t, release({ alpha: "v1" }));
  const blob = () => team.s.git(device.dir, "rev-parse", `HEAD:${p}`).trim(), disk = blob();
  team.push("new release", release({ alpha: "v2" }));
  device.pullOnly();
  await config.settleConfig();
  await config.held.put([[p, { head: blob(), disk, reason: "load-failed", app: device.appVersion }]]);
  for (let n = 1; n <= 4; n++) {
    device.write(p, `a different install ${n}`);
    await config.settleConfig();
    assert.equal(device.read(p), "alpha v1\n");
  }
});
