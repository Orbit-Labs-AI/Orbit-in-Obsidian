import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { describe, it, type TestContext } from "node:test";
import { guardModule, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import {
  layoutHost, layoutModule, listDeviceTabs, openDeviceTabs, saveTabHandoff, setStartupViews, startupConfig, tabHandoff,
} from "../../../src/contracts/layout.ts";
import { collection, contract, implement, key, offer, operation, Orbit, Refusal, shape, text, writes, type Act, type Module } from "../../../src/kernel/index.ts";
import { SCRUBBED, withoutCollections } from "../../../src/kernel/store/scrub-legacy.ts";
import guard from "../../../src/modules/guard/index.ts";
import layout from "../../../src/modules/layout/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";

const sharedMarks = collection({
  id: "ui117.marks", feature: "ui117.mark",
  name: { zh: "标记", en: "Marks" },
  key: { id: key("mark") }, fields: { target: text(200) },
});
const writeMark = operation({
  id: "ui117.mark", feature: "ui117.mark", does: "write", agent: "may",
  name: { zh: "写入标记", en: "Write mark" }, what: { zh: "写入共享测试标记。", en: "Writes a shared test mark." },
  input: shape({ target: text(200) }), writes: [writes(sharedMarks, { create: true })],
  says: ({ target }) => target,
});
const markContract = contract({
  id: "ui117mark", name: { zh: "标记", en: "Mark" },
  collections: [sharedMarks], operations: { writeMark },
});
const modules: readonly Module[] = [
  { of: guardModule, load: async () => ({ default: guard }) },
  { of: layoutModule, load: async () => ({ default: layout }) },
  { of: markContract, load: async () => ({ default: implement(markContract, () => ({ operations: { writeMark: (tx, { target }) => { tx.create(sharedMarks, { target }); } } })) }) },
];
const first = "Notes/Salary review.md", second = "Notes/未发布预算.md", hidden = "Private/Care plan.md";
const deviceName = "Studio laptop";
const tabDetails = /Salary review|未发布预算|Care plan|Studio laptop|layout\.(?:save-tab-handoff|tab-handoff)/;

async function start(t: TestContext, device: Device, options: {
  team?: string; carrier?: "git" | "obsidian-sync"; hub?: Hub; paths?: string[]; doomed?: boolean;
} = {}) {
  const { world } = device, { team, carrier = "obsidian-sync", paths = [], doomed = false } = options;
  const opened: string[] = [];
  const orbit = await world.finish(Orbit.open({
    ...device.host(),
    carrier: {
      kind: carrier, most: 5_000_000, nudge() {}, carries: () => ({ yes: true }),
      arrived({ path, bytes, sum }) {
        if (carrier !== "git") return "yes";
        const raw = options.hub?.files.get(path);
        return raw !== undefined && Buffer.byteLength(raw) === bytes && createHash("sha256").update(raw).digest("hex").slice(0, 20) === sum ? "yes" : "not-yet";
      },
    },
    privacy: { tell() {} },
  }, modules, {
    workspace: { kind: team ? "team" : "solo", name: "Desk" }, person: team ?? device.person,
    environment: { device: "computer", carrier },
    services: [offer(layoutHost, {
      desktop: true, deviceName, statusBarCapacity: () => 0, renderStatusBar() {}, clearStatusBar() {},
      hasStoredWorkspace: async () => true,
      getOpenMarkdownTabs: () => ({ paths, active: paths.at(-1) ?? null }),
      openMarkdownTabs: async files => { opened.push(...files); return { opened: files.length, skippedMissing: 0 }; },
    })],
  }));
  if (!doomed) t.after(async () => { await world.finish(orbit.close()); });
  await world.finish(orbit.part("guard").start());
  await world.finish(orbit.part("layout").start());
  await world.finish(orbit.part("ui117mark").start());
  await world.finish(orbit.still());
  return {
    orbit, opened,
    leave: async () => { await world.finish(orbit.leaving()); await world.finish(orbit.still()); },
    offers: async () => (await world.finish(orbit.me.call(listDeviceTabs, {}))).out.snapshots,
    resume: (snapshotKey: string) => world.finish(orbit.me.call(openDeviceTabs, { snapshotKey }, { press: orbit.press() })),
    save: (path: string) => world.finish(orbit.me.call(saveTabHandoff, {
      deviceName, form: "computer", paths: [path], active: path,
    }, { press: orbit.press() })),
  };
}

function log(device: Device, folder = "log/") {
  return device.disk.names(folder).map(name => device.disk.peek(name)).join("\n");
}

async function oldSnapshot(world: World, orbit: Orbit, device: string) {
  return (await world.finish(oldAct(orbit, device))).key;
}

async function oldAct(orbit: Orbit, device: string) {
  const person = orbit.person, key = `${person}--${device}`;
  await orbit.store.commit({
    by: { person }, via: "sync", op: saveTabHandoff.id,
    do: [{ in: tabHandoff.id, id: key, made: true, seen: [], set: {
      key, person, device, deviceName, form: "computer", paths: [first], active: first, savedAt: new Date(0).toISOString(),
    } }],
  });
  return { key };
}

function acts(device: Device): Act[] {
  return device.disk.names("log/").filter(name => !name.includes("/.")).flatMap(name => device.disk.peek(name)!.split("\n"))
    .filter(line => line.includes('"act"')).map(line => JSON.parse(line) as Act).sort((a, b) => a.n - b.n);
}

async function mixedHistory(world: World, orbit: Orbit) {
  const mark = (target: string) => orbit.me.call(writeMark, { target }, { press: orbit.press() });
  await world.finish(Promise.all([mark("Welcome.md"), oldAct(orbit, "oldphone"), mark("Index.md"), oldAct(orbit, "oldtablet"), mark("Plan.md")]));
  await world.finish(orbit.still());
}

describe("tab handoff stays personal when the vault changes hands", { tags: ["layout.account-tabs"] }, () => {
  it("creating and replacing a handoff add neither words nor sequence gaps to shared history", async t => {
    const world = new World(117), laptop = new Device(world, modules);
    const { orbit, save } = await start(t, laptop);
    const mark = (target: string) => world.finish(orbit.me.call(writeMark, { target }, { press: orbit.press() }));
    await mark("Welcome.md");
    await save(first);
    await save(second);
    await mark("Index.md");
    const shared = log(laptop);
    assert.doesNotMatch(shared, tabDetails);
    const marks = shared.split("\n").filter(Boolean).map(line => JSON.parse(line) as Act)
      .filter(act => act.op === writeMark.id).map(act => act.n).sort((a, b) => a - b);
    assert.equal(marks.length, 2);
    assert.equal(marks[1], marks[0]! + 1);
    const mine = log(laptop, "private/log/");
    assert.ok(mine.includes(first) && mine.includes(second));
  });

  it("leaving twice offers only the current non-private tabs, even on a fresh solo installation", async t => {
    const world = new World(118), hub = new Hub(world);
    const laptop = new Device(world, modules, "a".repeat(32)), phone = new Device(world, modules, "b".repeat(32));
    const paths = [first], source = await start(t, laptop, { paths });
    await source.leave();
    paths.push(hidden, second);
    await source.leave();
    await world.finish(hub.meet(laptop, "sync"));
    await world.finish(hub.meet(phone, "sync"));
    const other = await start(t, phone), offers = await other.offers();
    assert.deepEqual(offers.map(row => [row.paths, row.active]), [[[first, second], second]]);
    await other.resume(offers[0]!.snapshotKey);
    assert.deepEqual(other.opened, [first, second]);
    assert.doesNotMatch(log(phone), tabDetails);
    assert.doesNotMatch(log(phone, "private/log/"), /Care plan/);
  });

  it("a solo handoff survives Sync for its owner but is not handed to a later teammate", async t => {
    const world = new World(119), hub = new Hub(world);
    const laptop = new Device(world, modules), phone = new Device(world, modules), peer = new Device(world, modules);
    const source = await start(t, laptop, { paths: [first] });
    await source.leave();
    await world.finish(hub.meet(laptop, "sync"));
    await world.finish(hub.meet(phone, "sync"));
    const mine = await start(t, phone), [offer] = await mine.offers();
    assert.deepEqual(offer?.paths, [first]);
    await world.finish(mine.orbit.close());
    const joined = await start(t, phone, { team: "alice", paths: [second] });
    await joined.leave();
    assert.deepEqual(await joined.offers(), []);
    await world.finish(hub.meet(phone, "sync"));
    await world.finish(hub.meet(peer, "sync"));
    const colleague = await start(t, peer, { team: "bob" });
    assert.deepEqual(await colleague.offers(), []);
    assert.equal(colleague.orbit.me.get(tabHandoff, offer!.snapshotKey), undefined);
    assert.doesNotMatch(log(peer), tabDetails);
  });

  it("an old shared snapshot cannot be resumed by a teammate from a stale selection", async t => {
    const world = new World(120), hub = new Hub(world);
    const laptop = new Device(world, modules), peer = new Device(world, modules);
    const { orbit } = await start(t, laptop);
    const key = await oldSnapshot(world, orbit, "oldphone");
    assert.ok(log(laptop).includes(first), "the older build wrote the private path into shared history");
    await world.finish(hub.meet(laptop, "git"));
    const published = [...hub.files].some(([name, raw]) => name.startsWith("log/") && raw.includes(first));
    await world.finish(hub.meet(peer, "git"));
    const arrived = log(peer).includes(first);
    const colleague = await start(t, peer, { team: "bob" });
    assert.deepEqual(await colleague.offers(), []);
    await assert.rejects(() => colleague.resume(key), Refusal);
    assert.deepEqual(colleague.opened, []);
    assert.deepEqual({ published, arrived, opened: log(peer).includes(first) }, { published: false, arrived: false, opened: false });
  });

  it("joining a team with a previous build's shared handoff does not send old paths to a new peer", async t => {
    const world = new World(124), hub = new Hub(world);
    const source = new Device(world, modules), peer = new Device(world, modules);
    const solo = await start(t, source);
    const key = await oldSnapshot(world, solo.orbit, "oldphone");
    assert.ok(log(source).includes(first));
    await world.finish(solo.orbit.close());
    const joined = await start(t, source, { team: "alice", paths: [second] });
    await joined.leave();
    await world.finish(hub.meet(source, "sync"));
    const published = [...hub.files].some(([name, raw]) => name.startsWith("log/") && raw.includes(first));
    await world.finish(hub.meet(peer, "sync"));
    const arrived = log(peer).includes(first);
    const colleague = await start(t, peer, { team: "bob" });
    assert.deepEqual(await colleague.offers(), []);
    await assert.rejects(() => colleague.resume(key), Refusal);
    assert.deepEqual(colleague.opened, []);
    assert.equal(log(peer).includes(second), false, "open team tabs stay on their device");
    assert.deepEqual({ published, arrived, opened: log(peer).includes(first) }, { published: false, arrived: false, opened: false });
  });

  it("restoring a vault with an older shared row does not publish the next note on leave", async t => {
    const world = new World(121), laptop = new Device(world, modules);
    const { orbit, leave } = await start(t, laptop, { paths: [second] });
    await oldSnapshot(world, orbit, orbit.store.device);
    assert.ok(log(laptop).includes(first));
    await leave();
    assert.ok(!log(laptop).includes(second));
  });

  it("after switching to Git alone even a previously synced handoff is no longer offered", async t => {
    const world = new World(122), hub = new Hub(world);
    const laptop = new Device(world, modules), phone = new Device(world, modules);
    await (await start(t, laptop, { paths: [first] })).leave();
    await world.finish(hub.meet(laptop, "sync"));
    await world.finish(hub.meet(phone, "sync"));
    const offline = await start(t, phone, { carrier: "git", paths: [second] });
    assert.deepEqual(await offline.offers(), []);
    await offline.leave();
    assert.doesNotMatch(log(phone), tabDetails);
  });

  it("a full disk during a save and a subsequent retry never redirect the edit to the shared log", async t => {
    const world = new World(123), laptop = new Device(world, modules);
    const { save } = await start(t, laptop);
    await save(first);
    laptop.disk.fails = 1;
    await assert.rejects(() => save(second), Refusal);
    await save(second);
    assert.doesNotMatch(log(laptop), tabDetails);
    assert.ok(log(laptop, "private/log/").includes(second));
  });
});

const keyed = (id: string) => ({ keys: {
  id, sign: async (text: string) => createHash("sha256").update(id + text).digest("base64url"),
  check: async (text: string, seal: { readonly sig: string }) => createHash("sha256").update(id + text).digest("base64url") === seal.sig,
} });
const others = (list: Act[]) => list.filter(act => act.op !== saveTabHandoff.id && act.op !== SCRUBBED);
const carried = (hub: Hub) => [...hub.files].filter(([name]) => name.startsWith("log/")).map(([, raw]) => raw).join("\n");

describe("shared history from earlier builds loses its tab handoffs before it travels", { tags: ["layout.account-tabs"] }, () => {
  it("a mixed shared file keeps every other act, leaves no sequence gap and replays the same", async t => {
    const world = new World(125), laptop = new Device(world, modules);
    const first = await start(t, laptop);
    await first.save(second);
    await mixedHistory(world, first.orbit);
    assert.match(log(laptop), tabDetails);
    const before = acts(laptop), shown = JSON.stringify([...first.orbit.me.all(startupConfig)]);
    await world.finish(laptop.disk.leave());
    assert.doesNotMatch(log(laptop), tabDetails);
    assert.deepEqual(others(acts(laptop)), others(before));
    assert.deepEqual(acts(laptop).map(act => [act.act, act.n]), before.map(act => [act.act, act.n]));
    assert.ok(log(laptop, "private/log/").includes(second));
    await world.finish(first.orbit.close());
    const again = await start(t, laptop);
    assert.equal(JSON.stringify([...again.orbit.me.all(startupConfig)]), shown);
    assert.deepEqual((await world.finish(again.orbit.store.health())).missing, []);
    assert.deepEqual([...again.orbit.store.log.unread], []);
  });

  it("a power cut at any step of the scrub leaves whole files, all other acts, and finishes on restart", async t => {
    let cuts = 0;
    for (let nth = 0; ; nth++) {
      const world = new World(300 + nth), laptop = new Device(world, modules);
      const first = await start(t, laptop, { doomed: true });
      await mixedHistory(world, first.orbit);
      const kept = others(acts(laptop));
      laptop.fuse.left = nth;
      void laptop.disk.leave().catch(() => {});
      await world.run(world.now + 60_000);
      if (!laptop.fuse.dead) {
        laptop.fuse.left = Infinity;
        assert.doesNotMatch(log(laptop), tabDetails);
        await world.finish(first.orbit.close());
        break;
      }
      cuts++;
      laptop.cut("power");
      const again = await start(t, laptop);
      assert.doesNotMatch(log(laptop), tabDetails, `cut at step ${nth}`);
      assert.deepEqual(others(acts(laptop)), kept, `cut at step ${nth}`);
      assert.deepEqual([...again.orbit.store.log.unread], [], `cut at step ${nth}`);
    }
    assert.ok(cuts > 2);
  });

  it("Git carries no old handoff that appears while Orbit runs, and a peer sees no gap", async t => {
    const world = new World(126), hub = new Hub(world);
    const laptop = new Device(world, modules), phone = new Device(world, modules);
    const { orbit } = await start(t, laptop, { carrier: "git" });
    await mixedHistory(world, orbit);
    const kept = others(acts(laptop));
    await world.finish(hub.meet(laptop, "git"));
    assert.doesNotMatch(carried(hub), tabDetails);
    await world.finish(hub.meet(phone, "git"));
    assert.deepEqual(others(acts(phone)), kept);
    const mine = await start(t, phone, { carrier: "git" });
    assert.deepEqual((await world.finish(mine.orbit.store.health())).missing, []);
  });

  it("an own signed group keeps a valid signature on every act it keeps", async t => {
    const world = new World(128), laptop = new Device(world, modules, "me", keyed("k1"));
    const { orbit } = await start(t, laptop);
    await mixedHistory(world, orbit);
    const kept = others(acts(laptop));
    assert.ok(await world.finish(orbit.store.log.proven(kept[0]!.act)));
    await world.finish(laptop.disk.leave());
    assert.doesNotMatch(log(laptop), tabDetails);
    for (const act of kept) assert.ok(await world.finish(orbit.store.log.proven(act.act)), act.act);
  });

  it("Git sends an unrelated edit without touching a colleague's signed mixed log already upstream", async t => {
    const world = new World(139), hub = new Hub(world);
    const carol = new Device(world, modules, "carol", keyed("k1")), ann = new Device(world, modules, "ann", keyed("k2"));
    const writer = await start(t, carol, { team: "carol" });
    await mixedHistory(world, writer.orbit);
    await world.finish(hub.meet(carol, "sync"));
    const original = new Map(hub.files);
    assert.match(carried(hub), tabDetails);
    await world.finish(hub.meet(ann, "git"));
    const { orbit } = await start(t, ann, { team: "ann", carrier: "git", hub });
    await world.finish(orbit.me.call(writeMark, { target: "Minutes.md" }, { press: orbit.press() }));
    await world.finish(hub.meet(ann, "git"));
    for (const [path, raw] of original) {
      assert.equal(ann.disk.peek(path), raw);
      assert.equal(hub.files.get(path), raw);
    }
    const added = [...hub.files].filter(([path]) => !original.has(path)).map(([, raw]) => raw).join("\n");
    assert.match(added, /Minutes\.md/);
    assert.doesNotMatch(added, tabDetails);
  });

  for (const carrier of ["git", "obsidian-sync"] as const) {
    it(`Git refuses a first upload of a group signed by another key even when using ${carrier}`, async t => {
      const world = new World(129), hub = new Hub(world), laptop = new Device(world, modules, "me", keyed("k1"));
      const first = await start(t, laptop);
      await mixedHistory(world, first.orbit);
      await world.finish(first.orbit.close());
      const later = new Device(world, modules, "me", keyed("k2"));
      later.disk = laptop.disk; later.local = laptop.local;
      await start(t, later, { carrier, hub });
      const before = log(later);
      await assert.rejects(world.finish(hub.meet(later, "git")), Refusal);
      assert.equal(log(later), before);
      assert.doesNotMatch(carried(hub), tabDetails);
    });
  }

  it("a forged group that claims this device's key is never signed by it", async t => {
    const world = new World(138), hub = new Hub(world), laptop = new Device(world, modules, "me", keyed("k1"));
    const { orbit } = await start(t, laptop, { carrier: "git" });
    const at = new Date(0).toISOString(), by = { person: "me" }, base = { v: 1, at, by, device: "otherdev01", via: "sync" };
    const lines = [
      { ...base, act: "forgedwriter.1", n: 1, op: saveTabHandoff.id, do: [{ in: tabHandoff.id, id: "me--forged", made: true, seen: [], set: {
        key: "me--forged", person: "me", device: "forged", deviceName, form: "computer", paths: [first], active: first, savedAt: at } }] },
      { ...base, act: "forgedwriter.2", n: 2, op: setStartupViews.id, do: [{ in: startupConfig.id, id: "person:me", made: true, seen: [], set: {
        entries: [{ kind: "note", target: "Forged.md", place: "tab" }] } }] },
    ].map(act => JSON.stringify(act) + "\n").join("");
    const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);
    const text = lines + JSON.stringify({ seal: "k1", of: 2, sum: short(lines), sig: "forged" }) + "\n";
    const name = `log/otherdev01/forgedwriter-1-2.${short(text)}.jsonl`;
    laptop.disk.put(name, text);
    await assert.rejects(world.finish(hub.meet(laptop, "git")), Refusal);
    assert.equal(laptop.disk.peek(name), text);
    assert.equal(laptop.disk.names("log/").filter(other => other.startsWith("log/otherdev01/")).length, 1);
    assert.doesNotMatch(carried(hub), tabDetails);
    assert.equal(await world.finish(orbit.store.log.proven("forgedwriter.2")), false);
  });

  it("an unreadable shared log stops Git from sending instead of being skipped", async t => {
    const world = new World(130), hub = new Hub(world), laptop = new Device(world, modules);
    const { orbit } = await start(t, laptop, { carrier: "git" });
    await mixedHistory(world, orbit);
    const read = laptop.disk.read.bind(laptop.disk);
    laptop.disk.read = async path => { if (path.startsWith("log/")) throw new Error("EBUSY: resource busy"); return read(path); };
    await assert.rejects(world.finish(hub.meet(laptop, "git")), /EBUSY/);
    assert.doesNotMatch(carried(hub), tabDetails);
    laptop.disk.read = read;
    await world.finish(hub.meet(laptop, "git"));
    assert.doesNotMatch(carried(hub), tabDetails);
  });

  it("a handoff read from shared history at a cold start never enters the tables", async t => {
    const world = new World(131), laptop = new Device(world, modules);
    const first = await start(t, laptop);
    const key = await oldSnapshot(world, first.orbit, "oldphone");
    await world.finish(first.orbit.close());
    const again = await start(t, laptop);
    assert.equal(again.orbit.me.get(tabHandoff, key), undefined);
    assert.doesNotMatch(log(laptop), tabDetails);
    await world.finish(again.orbit.close());
    const third = await start(t, laptop);
    assert.equal(third.orbit.me.get(tabHandoff, key), undefined);
  });

  it("with Obsidian Sync, a running peer scrubs an old build's file when it arrives, and the next round removes it from the carrier", async t => {
    const world = new World(132), hub = new Hub(world);
    const old = new Device(world, modules), peer = new Device(world, modules);
    const colleague = await start(t, peer, { team: "bob" });
    const writer = await start(t, old);
    const key = await oldSnapshot(world, writer.orbit, "oldphone");
    await world.finish(hub.meet(old, "sync"));
    assert.match(carried(hub), tabDetails, "Obsidian Sync carries what an old build wrote: there is no hook before upload");
    await world.finish(hub.meet(peer, "sync"));
    await world.finish(colleague.orbit.still());
    assert.doesNotMatch(log(peer), tabDetails);
    assert.deepEqual(await colleague.offers(), []);
    await assert.rejects(() => colleague.resume(key), Refusal);
    await world.finish(hub.meet(peer, "sync"));
    assert.doesNotMatch(carried(hub), tabDetails);
  });

  it("with Obsidian Sync, a peer that opens after an old build's file arrived scrubs it before it reads", async t => {
    const world = new World(133), hub = new Hub(world);
    const old = new Device(world, modules), peer = new Device(world, modules);
    const writer = await start(t, old);
    const key = await oldSnapshot(world, writer.orbit, "oldphone");
    await world.finish(hub.meet(old, "sync"));
    await world.finish(hub.meet(peer, "sync"));
    assert.match(log(peer), tabDetails);
    const colleague = await start(t, peer, { team: "bob" });
    assert.doesNotMatch(log(peer), tabDetails);
    assert.equal(colleague.orbit.me.get(tabHandoff, key), undefined);
    assert.deepEqual(await colleague.offers(), []);
    await assert.rejects(() => colleague.resume(key), Refusal);
    assert.deepEqual(colleague.opened, []);
  });

  it("a scrub and new writes at the same time lose no file", async t => {
    for (const seed of [134, 135, 136, 137]) {
      const world = new World(seed), laptop = new Device(world, modules);
      const { orbit } = await start(t, laptop);
      await mixedHistory(world, orbit);
      const mark = (target: string) => orbit.me.call(writeMark, { target }, { press: orbit.press() });
      await world.finish(Promise.all([laptop.disk.leave(), mark("A.md"), mark("B.md"), laptop.disk.leave()]));
      await world.finish(orbit.still());
      assert.doesNotMatch(log(laptop), tabDetails, String(seed));
      assert.deepEqual([...orbit.store.log.unread], [], String(seed));
      assert.equal(others(acts(laptop)).filter(act => act.op === writeMark.id).length, 5, String(seed));
    }
  });
});
describe("the guard takes the scrub of old tabs for a scrub", { tags: ["layout.account-tabs"] }, () => {
  it("the scrubbed file explains the one it replaces, going and coming", async t => {
    const world = new World(900), laptop = new Device(world, modules, "me", keyed("k1"));
    const started = await start(t, laptop, { carrier: "git" });
    let g: Guard | undefined;
    started.orbit.me.items(transferGuard, items => { g = items.find(item => item.module === "guard")?.code; });
    await mixedHistory(world, started.orbit);
    const pieces = () => new Map(laptop.disk.names("log/").filter(n => !n.includes("/.")).map(n => ["Orbit-Ob/" + n, laptop.disk.peek(n)!] as const));
    const before = pieces();
    await world.finish(laptop.disk.leave());
    const after = pieces();
    const removed = new Map([...before].filter(([n]) => !after.has(n)));
    assert.ok(removed.size > 0);
    const gone = [...removed.keys()].map(path => ({ path, gone: true, tracked: true, ignored: false, version: "old" }));
    const files = [...gone, { path: "Deleted by me.md", gone: true, tracked: true, ignored: false, version: "note" }];
    const signal = new AbortController().signal;
    const out: Record<string, unknown> = {};
    for (const way of ["going", "coming"] as const) out[way] = [...await world.finish(g![way](files, signal, { removed, kept: after }))].map(([p, w]) => [p.replace(/.*\//, "").slice(0, 24), w]);
    assert.deepEqual(out, { going: [], coming: [] });
  });
});

describe("a signed group keeps a signature that holds on the text that replaces it", { tags: ["layout.account-tabs"] }, () => {
  const short = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 20);
  const lines = (text: string) => text.split("\n").filter(Boolean);
  const resealed = (text: string, sig?: string) => lines(text).map(line => {
    const seal = JSON.parse(line);
    if (!("seal" in seal)) return line;
    const { sig: was, ...rest } = seal;
    return JSON.stringify(sig ? { ...rest, sig } : rest);
  }).join("\n") + "\n";

  it("a signature taken away, forged, or taken away with the tabs is held, going and coming", async t => {
    const world = new World(901), laptop = new Device(world, modules, "me", keyed("k1"));
    const started = await start(t, laptop, { carrier: "git" });
    let g: Guard | undefined;
    started.orbit.me.items(transferGuard, items => { g = items.find(item => item.module === "guard")?.code; });
    await mixedHistory(world, started.orbit);
    const pieces = () => new Map(laptop.disk.names("log/").filter(n => !n.includes("/.")).map(n => ["Orbit-Ob/" + n, laptop.disk.peek(n)!] as const));
    const before = pieces();
    await world.finish(laptop.disk.leave());
    const after = pieces();
    const removed = new Map([...before].filter(([n]) => !after.has(n)));
    const [oldPath, oldText] = [...removed][0]!;
    const [newPath, newText] = [...after].find(([n]) => !before.has(n))!;
    const prefix = newPath.slice(0, newPath.length - 26);
    const signal = new AbortController().signal;
    const files = [{ path: oldPath, gone: true, tracked: true, ignored: false, version: "old" }];
    const ask = async (text: string) => {
      const kept = new Map([[prefix + short(text) + ".jsonl", text]]);
      const out: Record<string, string | undefined> = {};
      for (const way of ["going", "coming"] as const) out[way] = (await world.finish(g![way](files, signal, { removed, kept }))).get(oldPath);
      return out;
    };
    assert.deepEqual(await ask(newText), { going: undefined, coming: undefined });
    assert.deepEqual(await ask(resealed(oldText)), { going: "unexpected", coming: "unexpected" });
    assert.deepEqual(await ask(resealed(oldText, "Zm9yZ2Vk")), { going: "unexpected", coming: "unexpected" });
    assert.deepEqual(await ask(resealed(newText)), { going: "unexpected", coming: "unexpected" });
    assert.deepEqual(await ask(resealed(newText, "Zm9yZ2Vk")), { going: "unexpected", coming: "unexpected" });
  });

  it("a group of nothing but tabs leaves a tombstone without a signature", async t => {
    const world = new World(902), laptop = new Device(world, modules, "me", keyed("k1"));
    const started = await start(t, laptop, { carrier: "git" });
    let g: Guard | undefined;
    started.orbit.me.items(transferGuard, items => { g = items.find(item => item.module === "guard")?.code; });
    const at = new Date(0).toISOString(), by = { person: "me" }, device = started.orbit.store.device, key = "me--oldphone";
    const act = { v: 1, act: "tabwriter0001.1", n: 1, at, by, device, via: "sync", op: saveTabHandoff.id,
      do: [{ in: tabHandoff.id, id: key, made: true, seen: [], set: { key, person: "me", device: "oldphone", deviceName, form: "computer", paths: [first], active: first, savedAt: at } }] };
    const line = JSON.stringify(act) + "\n";
    const signed = line + JSON.stringify({ seal: "k1", of: 1, sum: short(line), sig: await keyed("k1").keys.sign("orbit/log/1\n" + line) }) + "\n";
    const stone = JSON.stringify(withoutCollections(new Set([tabHandoff.id]))(act as Act)) + "\n";
    const text = stone + JSON.stringify({ seal: "", of: 1, sum: short(stone) }) + "\n";
    const prefix = "Orbit-Ob/log/" + device + "/tabwriter0001-1-1.";
    const removed = new Map([[prefix + short(signed) + ".jsonl", signed]]);
    const kept = new Map([[prefix + short(text) + ".jsonl", text]]);
    const files = [{ path: prefix + short(signed) + ".jsonl", gone: true, tracked: true, ignored: false, version: "old" }];
    const signal = new AbortController().signal;
    for (const way of ["going", "coming"] as const) assert.deepEqual([...await world.finish(g![way](files, signal, { removed, kept }))], []);
  });
});
