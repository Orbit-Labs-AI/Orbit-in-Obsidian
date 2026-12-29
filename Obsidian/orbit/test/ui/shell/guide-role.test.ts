import assert from "node:assert/strict";
import { test } from "node:test";
import { Orbit, updateSettings, type Setup } from "../../../src/kernel/index.ts";
import { guideEnvFor } from "../../../src/ui/guide-help.ts";
import { Device, World } from "../../kit/world/world.ts";

async function open(setup: Setup) {
  const world = new World(7), mac = new Device(world, []);
  const orbit = await world.finish(Orbit.open(mac.host(), [], { ...mac.setup(), ...setup }));
  return { world, orbit };
}

test("guide context calls a team member a maintainer only when the kernel role says so", async () => {
  const workspace = { kind: "team", name: "Studio" } as const;

  const member = await open({ workspace });
  assert.equal(member.orbit.me.may(updateSettings, { set: {}, for: "team" }).yes, true);
  assert.deepEqual(guideEnvFor(member.orbit.me), { workspace: "team", role: undefined });
  await member.world.finish(member.orbit.close());

  const maintainer = await open({ workspace, environment: { role: "maintainer" } });
  assert.equal(maintainer.orbit.me.may(updateSettings, { set: {}, for: "team" }).yes, true);
  assert.deepEqual(guideEnvFor(maintainer.orbit.me), { workspace: "team", role: "maintainer" });
  await maintainer.world.finish(maintainer.orbit.close());

  const solo = await open({ workspace: { kind: "solo", name: "" }, environment: { role: "maintainer" } });
  assert.deepEqual(guideEnvFor(solo.orbit.me), { workspace: "solo", role: undefined });
  await solo.world.finish(solo.orbit.close());
});
