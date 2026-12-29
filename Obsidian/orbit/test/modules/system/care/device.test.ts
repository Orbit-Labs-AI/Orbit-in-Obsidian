import { deepStrictEqual, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { diagnostic, systemModule } from "../../../../src/contracts/system.ts";
import { careContract, cleanDevice } from "../../../../src/contracts/system-care.ts";
import { contract, implement, type Setup } from "../../../../src/kernel/index.ts";
import { careHandlers } from "../../../../src/modules/system/care/index.ts";
import { deviceCare } from "../../../../src/platform/services/system-care.ts";
import { createTask, taskPart, tasks } from "../../../kit/world/contracts/tasks.ts";
import { Device, World } from "../../../kit/world/world.ts";

const of = contract({ id: "system", name: systemModule.name, signals: [diagnostic], ...careContract });

async function start() {
  const world = new World();
  class Here extends Device {
    override setup(): Setup {
      const setup = super.setup();
      return { ...setup, services: [...setup.services!, deviceCare(() => this.orbit)] };
    }
  }
  const device = new Here(world, [
    { of, load: async () => ({ default: implement(of, careHandlers) }) },
    { of: taskPart, load: () => import("../../../kit/world/modules/tasks/index.ts") },
  ]);
  const orbit = await device.open();
  const task = (await world.finish(orbit.me.call(createTask, { title: "written by a person" }))).out;
  await world.finish(orbit.part(of.id).start());
  await world.finish(orbit.store.saveNow());
  const disk = device.disk, local = device.local;
  disk.put("Notes/MARK.md", "written by a person");
  disk.put("Orbit/index/old.json", "not disposable");
  disk.put(".git/orbit-kept/backup", "pending");
  local.put("kernel/unknown.json", "not disposable");
  local.put("kernel/device.settings", "keep");
  const image = () => local.names("kernel/tasks.").find(path => path.endsWith(".json"))!;
  const clean = () => world.finish(orbit.me.call(cleanDevice, {}));
  return { world, device, orbit, task, disk, local, image, clean };
}

test("one call rebuilds without a preview, confirmation or caller path and reports records read and elapsed time", {
  tags: ["system.clean-device-and-rebuild"],
}, async () => {
  const { device, orbit, world, task, local, disk, image, clean } = await start();
  const before = image();
  equal(cleanDevice.input.check({ path: "Notes/MARK.md" }).ok, false);
  equal(cleanDevice.agent, "may");
  const { out } = await clean();
  ok(out.read > 0 && out.ms >= 0);
  ok(image() && image() !== before);
  equal(local.peek(before), undefined);
  equal(orbit.me.get(tasks, task.id)?.title, "written by a person");
  equal(local.peek("kernel/device.settings"), "keep");
  equal(local.peek("kernel/unknown.json"), "not disposable");
  deepStrictEqual(["Notes/MARK.md", "Orbit/index/old.json", ".git/orbit-kept/backup"].map(p => disk.peek(p)),
    ["written by a person", "not disposable", "pending"]);
  await device.close();
  const restarted = await device.open();
  await world.finish(restarted.part(taskPart.id).start());
  equal(restarted.me.get(tasks, task.id)?.title, "written by a person");
  await device.close();
});

test("one press still refuses unknown local files instead of erasing them", {
  tags: ["system.clean-device-and-rebuild"],
}, async () => {
  const { device, local, image, clean } = await start();
  const before = image();
  local.put(before, "somebody else's words");
  await rejects(clean(), { code: "stale" });
  equal(local.peek(before), "somebody else's words");
  await device.close();
});
