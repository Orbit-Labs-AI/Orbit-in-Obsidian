import { strict as assert } from "node:assert";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { Orbit, settings, switchModule } from "../../../src/kernel/index.ts";
import { clock } from "../../../src/platform/host/clock.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { device, hash, random } from "../../../src/platform/host/device.ts";
import { offline, projection } from "../../../src/platform/host/storage.ts";
import { Time } from "../../kernel/store/disk.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createTask, deleteTask, tasks } from "../../kit/world/contracts/tasks.ts";

async function vault(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "orbit-work-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  let scans = 0;
  async function computerHost(): Promise<Host> {
    const local = projection(), files = computer(root);
    const disk = { ...files, async list(...args: Parameters<typeof files.list>) { scans++; return files.list(...args); }, watch() {} };
    return { random, hash, local, ...offline(disk), device: await device(local), clock: new Time(), lacks: null, form: "computer" };
  }
  return { root, computerHost, get scans() { return scans; } };
}

const solo = { workspace: { kind: "solo", name: "" } } as const;

test("two windows use one image; another profile reconstructs its view from real acts", async t => {
  const folder = await vault(t), { root, computerHost } = folder;
  const host = { ...await computerHost(), person: { id: "me", name: "Me" } }, one = await Orbit.open(kernel(host), [], solo), two = await Orbit.open(kernel(host), [], solo);
  assert.ok(one === two);
  await one.settled;
  assert.equal(folder.scans, 1);
  assert.equal(one.store.device, host.device.id);
  await one.close();
  const done = await two.me.call(switchModule, { module: "demo", on: false, for: "person" }, { press: two.press() });
  assert.ok(done.act);
  assert.equal((await two.me.travel(done.act)).is, "on-its-way");
  assert.equal(await two.store.log.proven(done.act), true);
  const names = await readdir(join(root, "Orbit/log", host.device.id));
  assert.equal(names.length, 1);
  await host.disk.read("log/" + host.device.id + "/" + names[0]!);
  assert.equal((await two.me.travel(done.act)).is, "on-its-way");
  const expected = two.me.get(settings, "orbit@me");
  assert.ok(expected);
  await two.close();
  const other = await computerHost(), three = await Orbit.open(kernel(other), [], solo);
  assert.notEqual(three.store.device, host.device.id);
  await three.settled;
  assert.deepEqual(three.me.get(settings, "orbit@me"), expected);
  assert.deepEqual((await three.health()).aside, []);
  assert.equal(await three.store.log.proven(done.act), false);
  await three.close();
});

test("the real host clock makes no new waits or scans in the quiet hour after a save", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: Date.UTC(2026, 0) });
  const folder = await vault(t), host = await folder.computerHost();
  const life = new AbortController(), page = new EventTarget();
  const time = clock(new EventTarget(), page, life.signal);
  const waits = t.mock.method(time, "wait");
  const orbit = await Orbit.open(kernel({ ...host, clock: { ...time, frame: host.clock.frame, idle: host.clock.idle } }), [], solo);
  await orbit.settled;
  await orbit.me.call(switchModule, { module: "quiet", on: false, for: "person" }, { press: orbit.press() });
  await orbit.still();
  t.mock.timers.tick(300_000);
  await orbit.still();
  const before = { waits: waits.mock.callCount(), scans: folder.scans };
  assert.equal(orbit.count().timers, 0);
  t.mock.timers.tick(3_600_000);
  await orbit.still();
  assert.deepEqual({ waits: waits.mock.callCount(), scans: folder.scans }, before);
  await orbit.close();
  life.abort();
});

test("a copied profile sees an unfamiliar writer, renews its key and reopens under the new device", async t => {
  const { computerHost } = await vault(t);
  const first = await computerHost(), copy = await computerHost();
  await copy.local.write(await first.local.read(["device"]));
  const writer = await Orbit.open(kernel(first), [], solo);
  await writer.settled;
  await writer.me.call(switchModule, { module: "profile", on: false, for: "person" }, { press: writer.press() });
  await writer.close();
  const reasons: string[] = [];
  const copied = await device(copy.local, async (_, why) => { reasons.push(why); });
  assert.equal(copied.id, first.device.id);
  const detected = await Orbit.open(kernel({ ...copy, device: copied }), [], solo);
  await detected.settled;
  await detected.close();
  assert.deepEqual(reasons, ["copied"]);
  const renewed = await device(copy.local);
  assert.notEqual(renewed.key, first.device.key);
  assert.notEqual(renewed.id, first.device.id);
  const reopened = await Orbit.open(kernel({ ...copy, device: renewed }), [], solo);
  await reopened.settled;
  assert.equal(reopened.store.device, renewed.id);
  assert.ok((await reopened.me.call(switchModule, { module: "profile", on: true, for: "person" }, { press: reopened.press() })).act);
  await reopened.close();
});

test("a repeated request cannot recreate a deleted task after a fresh disk-only start", async t => {
  const { computerHost } = await vault(t);
  async function open() {
    const host = await computerHost();
    const orbit = await Orbit.open(kernel(host), modules, new Device(new World(), modules).setup());
    await orbit.settled;
    await orbit.store.load(tasks);
    return orbit;
  }
  const one = await open();
  const request = { title: "work" }, options = { key: "ticket" };
  const first = await one.me.call(createTask, request, options);
  await one.me.call(deleteTask, { id: first.out.id });
  await one.close();
  const fresh = await open();
  const again = await fresh.me.call(createTask, request, options);
  assert.equal(again.out.id, first.out.id);
  assert.equal(fresh.store.table(tasks).fate(first.out.id), "deleted");
  await fresh.close();
});

test("reading back a local file never proves delivery to another device", async () => {
  const disk = { ...computer("."), async read() { return "乔"; }, watch() {} };
  const { carrier, disk: view } = offline(disk);
  const piece = { path: "log/group", bytes: 3, sum: (await hash("乔")).slice(0, 20) };
  assert.notEqual(carrier.arrived(piece), "yes");
  await view.read(piece.path);
  assert.equal(carrier.kind, "folder");
  assert.equal(carrier.arrived(piece), "not-yet");
  assert.notEqual(carrier.arrived({ ...piece, bytes: 1 }), "yes");
  assert.notEqual(carrier.arrived({ ...piece, sum: "a".repeat(20) }), "yes");
});
