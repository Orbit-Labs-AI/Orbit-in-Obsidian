import { strict as assert } from "node:assert";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { getIdentity, identityModule, identitySeed, listDevices, renewDevice, thisDevice, type SigningPurpose } from "../../../src/contracts/identity.ts";
import { drive, words } from "../../kernel/review/desk.ts";
import { Orbit, settings, switchModule, type Context } from "../../../src/kernel/index.ts";
import { clock } from "../../../src/platform/host/clock.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { deviceServices, kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { device, hash, person, random } from "../../../src/platform/host/device.ts";
import { offline } from "../../../src/platform/host/storage.ts";
import { memoryProfile } from "./profile.ts";
import { Time } from "../../kernel/store/disk.ts";
import { modules } from "../../kit/world/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { createTask, deleteTask, tasks } from "../../kit/world/contracts/tasks.ts";

async function vault(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "orbit-work-"));
  t.after(() => rm(root, { force: true, recursive: true }));
  let scans = 0;
  async function computerHost(): Promise<Host> {
    const local = memoryProfile()("vault"), files = computer(root);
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

test("only identity and delivery can sign for themselves, not for the log or beyond their lifetime", { tags: ["identity.trust"] }, async t => {
  const { computerHost } = await vault(t), host = await computerHost();
  const first = { name: "Mac", form: "computer", called: "乔" } as const;
  const previous = host.device.key;
  await host.device.renew("removed");
  const contexts = new Map<string, Context>();
  const clients = ["identity", "delivery", "other"].map(id => drive({ id, name: words(id) }, ctx => {
    contexts.set(id, ctx);
    return {};
  }));
  const orbit = await Orbit.open(kernel(host), clients, { ...solo, services: deviceServices(host.device, first) });
  t.after(async () => { await orbit.close(); });
  for (const { of } of clients) await orbit.part(of.id).start();
  const other = contexts.get("other")!, identity = contexts.get("identity")!, delivery = contexts.get("delivery")!;
  assert.equal(other.has(thisDevice), false);
  assert.throws(() => other.use(thisDevice), { code: "off" });
  assert.equal(delivery.has(identitySeed), false);
  assert.deepEqual(identity.use(identitySeed), first);
  const mine = identity.use(thisDevice), send = delivery.use(thisDevice);
  assert.ok(Object.isFrozen(mine));
  assert.deepEqual([mine.id, mine.key, mine.name, mine.form], [host.device.id, host.device.key, "Mac", "computer"]);
  assert.ok(!("privateKey" in mine));
  assert.equal(Reflect.get(mine, "previous"), previous);
  assert.ok(!("previous" in send));
  const key = await crypto.subtle.importKey("raw", Buffer.from(mine.key!, "base64url"), "Ed25519", false, ["verify"]);
  for (const [handle, purpose] of [[mine, "identity"], [send, "delivery"]] as const) {
    const signed = await handle.sign(purpose, "乔");
    assert.equal(signed.key, mine.key);
    assert.equal(signed.line, "乔");
    assert.ok(await crypto.subtle.verify("Ed25519", key, Buffer.from(signed.signature, "base64url"), Buffer.from("orbit/" + purpose + "/1\n乔")));
    for (const bad of ["log", "other", "identity\nlog", purpose === "identity" ? "delivery" : "identity"]) {
      await assert.rejects(handle.sign(bad as SigningPurpose, "private"), { code: "forbidden" });
    }
  }
  await assert.rejects(send.renew("person"), { code: "forbidden" });
  await assert.rejects(mine.renew("person"), {
    code: "forbidden",
    says: { en: "You can’t switch people on this device yet.", zh: "这台设备暂时不能换人使用。" },
  });
  assert.equal(mine.key, host.device.key);
  await assert.rejects(mine.renew("copied"), { code: "forbidden" });
  await assert.rejects(mine.renew("team"), { code: "forbidden" });
  const stop = new AbortController(), scoped = delivery.use(thisDevice, orbit.as({ person: "me" }, "window", stop.signal));
  const pending = scoped.sign("delivery", "leaving");
  stop.abort();
  await assert.rejects(pending, { code: "over" });
  const broken = t.mock.method(host.device, "sign", async () => {
    throw Object.assign(new Error("private material"), { privateKey: "private material" });
  });
  await assert.rejects(mine.sign("identity", "private material"), error =>
    error instanceof Error && !("privateKey" in error) && !String(error).includes("private material"));
  broken.mock.restore();
  await orbit.part("delivery").stop();
  await assert.rejects(send.sign("delivery", "stopped"), { code: "over" });
  await orbit.part("delivery").start();
  const resumed = contexts.get("delivery")!.use(thisDevice);
  assert.equal((await resumed.sign("delivery", "next")).key, mine.key);
  await host.device.renew("copied");
  assert.equal(mine.key, null);
  assert.notEqual(mine.id, host.device.id);
  assert.equal(Reflect.get(mine, "previous"), undefined);
  assert.notEqual(resumed.key, mine.key);
  await assert.rejects(resumed.sign("delivery", "stale"), { code: "over" });
  await assert.rejects(mine.renew("person"), { code: "over" });
  await orbit.close();
  await assert.rejects(send.sign("delivery", "later"), { code: "over" });
  await assert.rejects(mine.renew("person"), { code: "over" });
});

test("two profiles over one folder have distinct people, signed cards and comparison codes; each renewal retires the old address for the same person", { tags: ["identity.devices", "identity.trust"] }, async t => {
  const { computerHost } = await vault(t);
  const [mac, pad] = await Promise.all([computerHost(), computerHost()]);
  const open = async (base: Host, name: string) => {
    const deviceHere = await device(base.local), author = await person(base.local, "", "en");
    const services = deviceServices(deviceHere, { name, form: base === mac ? "computer" : "tablet", called: "" });
    const orbit = await Orbit.open(kernel({ ...base, device: deviceHere, person: author }), [
      { of: identityModule, load: () => import("../../../src/modules/identity/index.ts") },
    ], { ...solo, person: author.id, services });
    t.after(async () => { await orbit.close(); });
    await orbit.settled;
    await orbit.part("identity").start();
    await orbit.still();
    const { out } = await orbit.me.call(getIdentity, {});
    assert.equal(out.key, deviceHere.key);
    assert.equal(out.name, name);
    assert.equal(out.person, author.id);
    assert.ok(out.code);
    return { orbit, out };
  };
  const one = await open(mac, "Mac");
  let two = await open(pad, "iPad");
  assert.notEqual(one.out.person, two.out.person);
  assert.notEqual(one.out.code, two.out.code);
  await assert.rejects(Promise.resolve(two.orbit.me.call(renewDevice, { before: "other" }, { press: two.orbit.press() })), { code: "forbidden" });
  await two.orbit.still();
  assert.equal((await two.orbit.me.call(getIdentity, {})).out.key, two.out.key);
  for (let round = 0; round < 2; round++) {
    await one.orbit.caughtUp();
    await one.orbit.still();
    const peer = (await one.orbit.me.call(listDevices, {})).out.find(row => row.source === two.out.key);
    assert.deepEqual([peer?.code, peer?.form, peer?.is], [two.out.code, "tablet", "waiting"]);
    const prior = two.out;
    await two.orbit.me.call(renewDevice, { before: "me" }, { press: two.orbit.press() });
    await two.orbit.still();
    await two.orbit.close();
    two = await open(pad, "iPad");
    assert.notEqual(two.out.key, prior.key);
    assert.notEqual(two.out.device, prior.device);
    assert.notEqual(two.out.code, prior.code);
    assert.equal(two.out.person, prior.person);
  }
  assert.deepEqual(one.orbit.problems.map(problem => problem.where), []);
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
  await one.me.call(deleteTask, { id: first.out.id }, { expect: one.me.get(tasks, first.out.id)!.$.revision });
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
