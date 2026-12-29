import { deepStrictEqual, doesNotMatch, equal, ok, rejects } from "node:assert/strict";
import { test } from "node:test";
import { diagnostic, systemModule } from "../../../../src/contracts/system.ts";
import { careContract, cleanDevice, inspectCleanup } from "../../../../src/contracts/system-care.ts";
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
  const inspect = async () => (await world.finish(orbit.me.call(inspectCleanup, {}))).out;
  const clean = (preview: string) => world.finish(orbit.me.call(cleanDevice, { preview }, { press: orbit.press() }));
  return { world, device, orbit, task, disk, local, image, inspect, clean };
}

test("review and cancel leave files alone; no caller path, agent or clickless cleanup", { tags: ["system.clean-device-and-rebuild"] }, async () => {
  const { device, orbit, world, disk, local, image, inspect } = await start();
  const before = image(), removes = local.count.remove;
  const summary = await inspect();
  ok(summary.indexes > 0);
  equal(summary.bytes, Buffer.byteLength(local.peek(before)!));
  doesNotMatch(JSON.stringify(summary), /MARK|written by|tasks\.|kernel\//);
  equal(cleanDevice.input.check({ preview: summary.preview, path: "Notes/MARK.md" }).ok, false);
  await rejects(world.finish(orbit.me.call(cleanDevice, { preview: summary.preview })), { code: "person-only" });
  equal(orbit.as({ person: "me", agent: { id: "bot" } }, "agent").may(cleanDevice).yes, false);
  equal(image(), before);
  equal(local.count.remove, removes);
  equal(disk.peek("Notes/MARK.md"), "written by a person");
  await device.close();
});

test("replace just the approved index once, preserving notes, settings, pending work and records after restart", { tags: ["system.clean-device-and-rebuild"] }, async () => {
  const { device, orbit, world, task, local, disk, image, inspect, clean } = await start();
  const before = image(), { preview } = await inspect();
  await clean(preview);
  ok(image() && image() !== before);
  equal(local.peek(before), undefined);
  await rejects(clean(preview), { code: "stale" });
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

test("a second edit, a replaced file or a stale preview must not remove a different set", { tags: ["system.clean-device-and-rebuild"] }, async () => {
  const { device, orbit, world, local, image, inspect, clean } = await start();
  const first = await inspect();
  await world.finish(orbit.me.call(createTask, { title: "a later change" }));
  await rejects(clean(first.preview), { code: "stale" });
  const old = await inspect();
  await world.run(world.now + 300_000);
  await rejects(clean(old.preview), { code: "stale" });
  const last = await inspect(), before = image();
  local.put(before, "somebody else's words");
  await rejects(clean(last.preview));
  equal(local.peek(before), "somebody else's words");
  await device.close();
});
