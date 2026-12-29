import assert from "node:assert/strict";
import { test } from "node:test";
import { createProject, getProject, listProjects, projectFields, projectModule, setPeople, updateProject } from "../../../src/contracts/project.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as Team } from "../task/fixture.ts";

const projectMod = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };

test("project.people names lead and members to ask across devices, gives a member no right, and stays hidden in solo", { tags: ["project.people"] }, async () => {
  const world = new World(23), hub = new Hub(world);
  const devices = ["gh-ada", "gh-bob"].map(person => new Team(world, [projectMod], person));
  for (const device of devices) {
    await device.open();
    await world.finish(device.orbit.part("project").start());
  }
  const [ada, bob] = devices as [Team, Team];
  const meet = async () => { for (let turn = 0; turn < 2; turn++) for (const device of devices) await world.finish(hub.meet(device, "sync")); };
  try {
    const { out: { project } } = await world.finish(ada.orbit.me.call(createProject, { name: "Harbour plan" }));
    await meet();
    await world.finish(ada.orbit.me.call(setPeople, { project, set: { lead: "gh-ada", members: { add: ["gh-bob"] } } }));
    await meet();

    for (const device of devices) {
      const read = (await world.finish(device.orbit.me.call(getProject, { project }))).out;
      assert.deepEqual([read.lead, [...read.members].sort()], ["gh-ada", ["gh-bob"]]);
    }

    await assert.rejects(world.finish(bob.orbit.me.call(updateProject, { project, set: { name: "Bob rename" } })), { code: "not-allowed" });
    await assert.rejects(world.finish(bob.orbit.me.call(setPeople, { project, set: { lead: "gh-bob" } })), { code: "not-allowed" });
    const still = (await world.finish(bob.orbit.me.call(getProject, { project }))).out;
    assert.deepEqual([still.name, still.lead], ["Harbour plan", "gh-ada"]);

    await world.finish(ada.orbit.me.call(setPeople, { project, set: { lead: "gh-bob" } }));
    await meet();
    assert.equal((await world.finish(bob.orbit.me.call(getProject, { project }))).out.lead, "gh-bob");
    await world.finish(bob.orbit.me.call(updateProject, { project, set: { name: "Harbour lead plan" } }));
    await meet();
    assert.equal((await world.finish(ada.orbit.me.call(getProject, { project }))).out.name, "Harbour lead plan");
  } finally {
    for (const device of devices) await device.close();
  }

  assert.equal(projectFields.lead.shown, "team");
  assert.equal(projectFields.members.shown, "team");
  const soloWorld = new World(24), solo = new Device(soloWorld, [projectMod], "ada");
  const local = await solo.open();
  try {
    await world.finish(local.part("project").start());
    const { out: { project } } = await world.finish(local.me.call(createProject, { name: "Solo guide" }));
    const read = (await world.finish(local.me.call(getProject, { project }))).out;
    assert.deepEqual([read.lead, read.members], [null, []]);
    assert.equal(local.me.may(setPeople, { project, set: { members: { add: ["ada"] } } }).yes, false);
    await assert.rejects(Promise.resolve(local.me.call(setPeople, { project, set: { lead: "ada" } })));
  } finally {
    await solo.close();
  }
});
