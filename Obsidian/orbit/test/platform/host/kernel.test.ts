import { strict as assert } from "node:assert";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { getIdentity, identityModule, identitySeed, listDevices, renewDevice, thisDevice, type SigningPurpose } from "../../../src/contracts/identity.ts";
import { drive, words } from "../../kernel/review/desk.ts";
import { Orbit, collection, contract, implement, settings, switchModule, text, type Context, type Module } from "../../../src/kernel/index.ts";
import { phone, watched, type Disk } from "../../../src/platform/host/disk.ts";
import { clock } from "../../../src/platform/host/clock.ts";
import { computer } from "../../../src/platform/desktop/disk.ts";
import { deviceServices, kernel, type Host } from "../../../src/platform/host/kernel.ts";
import { device, hash, person, random, type HostRenewal } from "../../../src/platform/host/device.ts";
import { offline, projection } from "../../../src/platform/host/storage.ts";
import { memoryProfile } from "./profile.ts";
import { logRoot } from "../../../src/shared/orbit-root.ts";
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
  const names = await readdir(join(root, "Orbit-Ob/log", host.device.id));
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
  await assert.rejects(mine.renew("copied" as never), { code: "forbidden" });
  await assert.rejects(mine.renew("team" as never), { code: "forbidden" });
  assert.equal(mine.key, host.device.key);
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
  const beforeSwitch = two.out;
  await two.orbit.me.call(renewDevice, { before: "other" }, { press: two.orbit.press() });
  await two.orbit.still();
  await two.orbit.close();
  two = await open(pad, "iPad");
  assert.notEqual(two.out.key, beforeSwitch.key);
  assert.notEqual(two.out.person, beforeSwitch.person);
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
  const reasons: HostRenewal[] = [];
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

async function member(t: TestContext, folder: Awaited<ReturnType<typeof vault>>, kind: "team" | "solo" = "team", from?: Host) {
  const host = await folder.computerHost(), renewals: HostRenewal[] = [];
  if (from) await host.local.write(await from.local.read(["device"]));
  const own = await device(host.local, async (_, why) => { renewals.push(why); });
  const mine = { ...host, device: own, person: { id: "ann", name: "Ann" } }, logs = join(folder.root, logRoot, own.id);
  const open = async () => {
    const orbit = await Orbit.open(kernel(mine), modules, { ...new Device(new World(), modules, "ann").setup(), workspace: { kind, name: "" } });
    await orbit.settled;
    await orbit.store.load(tasks);
    return orbit;
  };
  let orbit = await open();
  t.after(() => orbit.close());
  return {
    host: mine, renewals, logs,
    get orbit() { return orbit; },
    async restart() { await orbit.close(); orbit = await open(); },
    write: async (title: string) => (await orbit.me.call(createTask, { title })).out.id,
    row: (id: string) => orbit.me.get(tasks, id),
    texts: async () => Promise.all((await readdir(logs)).filter(name => name.endsWith(".jsonl")).map(async name => ({ name, text: await readFile(join(logs, name), "utf8") }))),
    async receive(text: string, name?: string) {
      const file = name ?? "joined." + (await hash(text)).slice(0, 20) + ".jsonl";
      await mkdir(logs, { recursive: true });
      await writeFile(join(logs, file), text);
      await orbit.store.look("log/" + own.id + "/" + file);
      await orbit.still();
    },
  };
}

async function foreignGroup(text: string, title: string, seal: (lines: string) => Promise<{ seal: string; sig?: string }>) {
  const act = JSON.parse(text.split("\n")[0]!), id = "task:" + title.replaceAll(" ", "-"), writer = (await hash(title)).slice(0, 12);
  const [made] = act.do;
  const lines = JSON.stringify({ ...act, act: writer + ".1", n: 1, after: undefined, req: undefined, sum: undefined, out: undefined, do: [{ ...made, id, set: { ...made.set, title } }] }) + "\n";
  return { id, text: lines + JSON.stringify({ of: 1, sum: (await hash(lines)).slice(0, 20), ...await seal(lines) }) + "\n" };
}

for (const [how, sealOf] of [
  ["unsigned", async () => ({ seal: "" })],
  ["signed with another key", async (lines: string) => { const other = await device(memoryProfile()("other")); return { seal: other.key!, sig: (await other.sign("log", lines)).signature }; }],
  ["with a broken signature of this device", async (lines: string, own: Host["device"]) => ({ seal: own.key!, sig: (await own.sign("log", lines + " ")).signature })],
] as const) test("a team act " + how + " that names this device is read as unproven and never renews the device", { tags: ["store.device-id", "identity.trust"] }, async t => {
  const ann = await member(t, await vault(t)), { key } = ann.host.device;
  const first = await ann.write("before");
  const forged = await foreignGroup((await ann.texts())[0]!.text, "forged words", lines => sealOf(lines, ann.host.device));
  await ann.receive(forged.text);
  for (const start of ["at once", "after a restart"]) {
    assert.deepEqual(ann.renewals, [], start);
    assert.equal(ann.row(forged.id)?.title, "forged words", start);
    assert.notEqual(ann.row(forged.id)!.$.made.key, key, start);
    const next = await ann.write("written " + start);
    assert.equal(ann.row(next)!.$.made.key, key, start);
    assert.equal(ann.row(first)!.$.made.key, key, start);
    await ann.restart();
  }
  assert.deepEqual(ann.renewals, []);
});

for (const kind of ["team", "solo"] as const) test("a true copy of this device in a " + kind + " workspace still renews it", { tags: ["store.device-id"] }, async t => {
  const folder = await vault(t), first = await member(t, folder, kind);
  await first.write("written by the original");
  const copy = await member(t, folder, kind, first.host);
  assert.equal(copy.host.device.id === first.host.device.id, false);
  assert.deepEqual(copy.renewals, ["copied"]);
});

test("an unsigned stranger in a device's folder still counts as a copy while one works alone", { tags: ["store.device-id"] }, async t => {
  const ann = await member(t, await vault(t), "solo");
  await ann.write("before");
  await ann.receive((await foreignGroup((await ann.texts())[0]!.text, "stranger", async () => ({ seal: "" }))).text);
  assert.deepEqual(ann.renewals, ["copied"]);
});

test("this device's own signed groups come back from the history under another name without renewing it", { tags: ["store.device-id", "store.erase-shared"] }, async t => {
  const ann = await member(t, await vault(t));
  const id = await ann.write("first words"), [old] = await ann.texts();
  const markers = async () => (await ann.host.local.keys("")).filter(key => key.includes("kernel/origin."));
  assert.ok((await markers()).length > 0);
  await ann.write("later words");
  await ann.receive(old!.text);
  assert.deepEqual(ann.renewals, [], "its marker is still there");
  await ann.restart();
  await ann.restart();
  assert.deepEqual(await markers(), [], "the markers have gone into the saved state");
  await ann.receive(old!.text + (await ann.texts()).find(one => one.name !== old!.name && !one.name.startsWith("joined."))!.text);
  assert.deepEqual(ann.renewals, [], "the saved state knows its own writers");
  ann.orbit.store.log.rights = { allows: () => true, maintains: () => true, vouches: (key, _, person) => key === ann.host.device.key && person === "ann" };
  await ann.orbit.store.erase({ scope: "shared", by: { person: "ann" }, targets: [{ in: tasks.id, id }], revisions: new Map([[tasks.id + "/" + id, ann.row(id)!.$.revision]]) });
  const rewritten = await ann.texts(), left = rewritten.filter(one => one.text.includes("first words"));
  assert.ok(rewritten.some(one => one.text.includes('"redacted"')), "the erase has written its own copy");
  await Promise.all(left.map(one => rm(join(ann.logs, one.name))));
  await ann.restart();
  await ann.receive(old!.text, old!.name);
  await ann.restart();
  assert.deepEqual(ann.renewals, [], "an erased group is still its own");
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

function lockableAdapter(files: Map<string, { text: string; mtime: number }>, blockedPrefix: () => string | null) {
  const err = () => Object.assign(new Error("EBUSY: resource busy or locked"), { code: "EBUSY" });
  const folders = () => {
    const set = new Set<string>(["Orbit-Ob"]);
    for (const key of files.keys()) {
      const segs = key.split("/");
      for (let i = 1; i < segs.length; i++) set.add(segs.slice(0, i).join("/"));
    }
    return set;
  };
  return {
    async stat(path: string) {
      const b = blockedPrefix();
      if (b && (path === b || path.startsWith(b + "/"))) throw err();
      const f = files.get(path);
      if (f) return { type: "file" as const, size: Buffer.byteLength(f.text), mtime: f.mtime, ctime: f.mtime };
      if (folders().has(path)) return { type: "folder" as const, size: 0, mtime: 1000, ctime: 1000 };
      return null;
    },
    async list(dir: string) {
      const b = blockedPrefix();
      if (b && (dir === b || dir.startsWith(b + "/"))) throw err();
      const prefix = dir ? dir + "/" : "", outFiles: string[] = [], outFolders = new Set<string>();
      for (const key of files.keys()) {
        if (!key.startsWith(prefix)) continue;
        const rest = key.slice(prefix.length), slash = rest.indexOf("/");
        if (slash < 0) outFiles.push(key); else outFolders.add(prefix + rest.slice(0, slash));
      }
      return { files: outFiles, folders: [...outFolders] };
    },
    async read(path: string) {
      const b = blockedPrefix();
      if (b && (path === b || path.startsWith(b + "/"))) throw err();
      const f = files.get(path);
      if (!f) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return f.text;
    },
    async write(path: string, content: string) { files.set(path, { text: content, mtime: 3_000 }); },
    async rename(from: string, to: string) { const f = files.get(from)!; files.delete(from); files.set(to, f); },
    async mkdir() {},
    async remove(path: string) { files.delete(path); },
  };
}

test("a transient folder lock during scan never deletes tracked log files or loses records after retry and restart", { tags: ["store.busy-retry"] }, async () => {
  const items = collection({ id: "scan.items", feature: "scan.items", key: { id: text(80) }, fields: { title: text(200) } });
  const part = contract({ id: "scan", name: { en: "Scan", zh: "扫描" }, what: { en: "Scan", zh: "扫描" }, collections: [items] });
  const mod: Module = { of: part, load: async () => ({ default: implement(part, () => ({})) }) };
  const vaultFiles = new Map<string, { text: string; mtime: number }>();
  let locked: string | null = null;
  async function openDevice(localMem = projection(), time = new Time()) {
    const disk: Disk = watched(phone(lockableAdapter(vaultFiles, () => locked), () => {}), time, () => {});
    const dev = await device(localMem);
    const orbit = await Orbit.open(kernel({
      person: { id: "alice", name: "Alice" }, disk, carrier: offline(disk).carrier, local: localMem, device: dev,
      clock: time, lacks: null, form: "computer", hash, random,
    }), [mod], { workspace: { kind: "solo", name: "Vault" }, person: "alice", language: "en" });
    await orbit.settled;
    return { orbit, dev };
  }
  const dev2 = await openDevice();
  await dev2.orbit.store.load(items);
  await dev2.orbit.store.commit({ by: { person: "alice" }, via: "window", op: "scan.create", do: [dev2.orbit.store.table(items).change("item-1", { title: "Words from device 2" }, true)] });
  await dev2.orbit.close();

  const local1 = projection(), clock1 = new Time();
  const dev1 = await openDevice(local1, clock1);
  locked = "Orbit-Ob/log/" + dev2.dev.id;
  await dev1.orbit.store.look();
  assert.equal(dev1.orbit.store.log.files.size, 1);
  await dev1.orbit.store.load(items);
  locked = null;
  clock1.advance(2_000);
  await new Promise(resolve => setImmediate(resolve));
  await dev1.orbit.still();
  assert.equal([...dev1.orbit.store.table(items).all()].length, 1);
  await dev1.orbit.close();

  const restarted = await openDevice(local1);
  await restarted.orbit.store.load(items);
  assert.equal([...restarted.orbit.store.table(items).all()].length, 1);
  await restarted.orbit.close();
});

test("this device's own unreadable file stays marked in log.unread during a scan", { tags: ["store.busy-retry"] }, async () => {
  const items = collection({ id: "scan.own", feature: "scan.own", key: { id: text(80) }, fields: { title: text(200) } });
  const part = contract({ id: "scanown", name: { en: "Scan", zh: "扫描" }, what: { en: "Scan", zh: "扫描" }, collections: [items] });
  const mod: Module = { of: part, load: async () => ({ default: implement(part, () => ({})) }) };
  const vaultFiles = new Map<string, { text: string; mtime: number }>();
  let locked: string | null = null;
  const localMem = projection(), time = new Time();
  const disk = watched(phone(lockableAdapter(vaultFiles, () => locked), () => {}), time, () => {});
  const dev = await device(localMem);
  const orbit = await Orbit.open(kernel({
    person: { id: "alice", name: "Alice" }, disk, carrier: offline(disk).carrier, local: localMem, device: dev,
    clock: time, lacks: null, form: "computer", hash, random,
  }), [mod], { workspace: { kind: "solo", name: "Vault" }, person: "alice", language: "en" });
  await orbit.settled;
  await orbit.store.load(items);
  await orbit.store.commit({ by: { person: "alice" }, via: "window", op: "scanown.create", do: [orbit.store.table(items).change("own-1", { title: "Own" }, true)] });
  const [ownPath] = [...orbit.store.log.files.keys()];
  locked = "Orbit-Ob/" + ownPath;
  await orbit.store.look();
  assert.equal(orbit.store.log.files.has(ownPath!), true);
  assert.equal(orbit.store.log.unread.has(ownPath!), true);
  await orbit.close();
});

test("a host that only takes whole writes rejects flush asynchronously so .catch handles it", async t => {
  const { computerHost } = await vault(t);
  const k = kernel(await computerHost());
  const outcome = (run: Promise<void>) => run.then(() => "resolved", (error: unknown) => error instanceof Error && /only accepts whole writes/.test(error.message) ? "rejected" : "wrong error");
  assert.equal(await outcome(k.local.flush("kernel")), "rejected");
  assert.equal(await outcome(k.local.rename("a", "b")), "rejected");
});
