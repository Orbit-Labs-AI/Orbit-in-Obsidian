import assert from "node:assert/strict";
import { test } from "node:test";
import { archiveProject, createProject, deleteProject, getProject, listProjects, projectModule, projects, restoreProject, updateProject } from "../../../src/contracts/project.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Hub } from "../../kit/world/carriers.ts";

const module = { of: projectModule, load: () => import("../../../src/modules/project/index.ts") };

test("the key survives changes of name and archive; a current name takes priority over a former one", async () => {
  const world = new World(), device = new Device(world, [module], "ada");
  const { me } = await device.open();
  const { out: { project } } = await world.finish(me.call(createProject, { name: "Spring Guide" }));
  await assert.rejects(world.finish(me.call(createProject, { name: "Ｓpring  Guide" })), { code: "name-taken" });
  await world.finish(me.call(updateProject, { project, set: { name: "Summer" } }));
  const called = async (called: string) => (await world.finish(me.call(listProjects, { called }))).out.projects.map(row => row.key);
  assert.deepEqual(await called("spring GUIDE"), [project]);
  await assert.rejects(world.finish(me.call(createProject, { name: "spring guide" })), { code: "former-name" });
  const { out } = await world.finish(me.call(createProject, { name: "Spring Guide", again: true }));
  assert.deepEqual(await called("Spring Guide"), [out.project]);
  await world.finish(me.call(createProject, { name: project }));
  assert.deepEqual(await called(project), [project]);
  await world.finish(me.call(archiveProject, { project }));
  assert.deepEqual(await called("Summer"), []);
  const archived = (await world.finish(me.call(getProject, { project }))).out;
  assert.deepEqual([archived.name, archived.formerNames, archived.archived], ["Summer", ["Spring Guide"], true]);
  await world.finish(me.call(restoreProject, { project }, { expect: me.get(projects, project)!.$.revision }));
  await world.finish(me.call(deleteProject, { project }, { expect: me.get(projects, project)!.$.revision }));
  await world.finish(me.call(restoreProject, { project }, { expect: device.orbit.store.table(projects).revision(project) }));
  assert.equal(me.get(projects, project)?.name, "Summer");
  await device.close();
});

test("offline projects with the same name do not combine, even beside a name with a numeric suffix", async () => {
  const world = new World(9), hub = new Hub(world);
  const devices = [new Device(world, [module], "ada"), new Device(world, [module], "bob")];
  for (const device of devices) {
    const orbit = await device.open();
    await world.finish(orbit.me.call(createProject, { name: "Guide" }));
  }
  await world.finish(devices[0]!.orbit.me.call(createProject, { name: "Guide#2" }));
  for (let i = 0; i < 2; i++) for (const device of devices) await world.finish(hub.meet(device, "sync"));
  for (const device of devices) {
    const { out } = await world.finish(device.orbit.me.call(listProjects, { called: "Guide" }));
    assert.equal(new Set(out.projects.map(p => p.key)).size, 2);
    assert.equal([...device.orbit.me.all(projects)].length, 3);
    await device.close();
  }
});
