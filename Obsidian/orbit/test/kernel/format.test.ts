import { deepStrictEqual, match, ok, strictEqual } from "node:assert";
import { encode } from "./store/adapter.ts";
import { test } from "node:test";
import { comments, postComment } from "../kit/world/contracts/comments.ts";
import { changeTask, createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { collection, contract, implement, one, operation, shape, text, writes, type Collection, type Module } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { keysOf, newKeys } from "../kit/world/platform/keys.ts";
import { carrier, Hub } from "../kit/world/carriers.ts";
import { Device, Fuse, World } from "../kit/world/world.ts";
import { called } from "../kit/world/contracts/called.ts";

const copy = (from: Device, to: Device): void => { for (const name of from.disk.names("log")) to.disk.put(name, from.disk.peek(name)!); };

test("a file that is cut, emptied, zeroed or edited is not believed; it is named, and counts again when it is whole", { tags: ["store.event-log"] }, async () => {
  const world = new World(1), mac = new Device(world, modules), mini = new Device(world, modules);
  await mac.open();
  for (let i = 0; i < 4; i++) await world.finish(mac.orbit.me.call(createTask, { title: `Task ${i}` }));
  const names = mac.disk.names("log"), whole = names.map(name => mac.disk.peek(name)!);
  const damage = [whole[0]!.slice(0, 90), "", "\0".repeat(200), whole[3]!.replace("Task 3", "Task 9")];
  names.forEach((name, i) => mini.disk.put(name, damage[i]!));
  await mini.open();
  await world.finish(mini.orbit.part("tasks").start());
  strictEqual([...mini.orbit.store.table(tasks).all()].length, 0);
  deepStrictEqual((await world.finish(mini.orbit.store.check())).unread.map(([name]) => name).sort(), names);
  names.forEach((name, i) => mini.disk.put(name, i === 1 ? whole[i]!.replaceAll("\n", "\r\n") : whole[i]!));
  await world.run();
  strictEqual(mini.orbit.store.state(), (await world.finish(mac.orbit.part("tasks").start()), mac.orbit.store.state()), "also with the line ends of Windows");
  deepStrictEqual((await world.finish(mini.orbit.store.check())).unread, []);
});

test("system.health-indicator reports only changed counts after damaged lines arrive and are repaired", async () => {
  const world = new World(), counts: number[] = [], updates: boolean[] = [];
  class Watching extends Device {
    override setup() { return { ...super.setup(), onAside(count: number, newer: boolean) { counts.push(count); updates.push(newer); } }; }
  }
  const source = new Device(world, modules), reader = new Watching(world, modules);
  await source.open();
  await world.finish(source.orbit.me.call(createTask, { title: "Still here" }));
  const file = source.disk.names("log")[0]!, whole = source.disk.peek(file)!;
  reader.disk.put(file, whole + "broken\nbroken\n");
  await reader.open();
  deepStrictEqual(counts, [2]);
  strictEqual((await world.finish(reader.orbit.health())).aside.length, 2);
  reader.disk.tell();
  await world.run();
  deepStrictEqual(counts, [2]);
  reader.disk.put(file, whole);
  await world.run();
  deepStrictEqual(counts, [2, 0]);
  const [future, text] = encode([{ v: 2, act: "tomorrow0000.1", in: "x", y: 1 }], "log/tomorrow/tomorrow0000-1-1");
  reader.disk.put(future, text);
  await world.run();
  reader.disk.put(future, "broken\n");
  await world.run();
  reader.disk.drop(future);
  await world.run();
  deepStrictEqual(counts, [2, 0, 1, 1, 0]);
  deepStrictEqual(updates, [false, false, true, false, false]);
  await reader.close();
  await source.close();
});

test("nonsense in the folder harms nobody", async () => {
  const world = new World(2), mac = new Device(world, modules);
  await mac.open();
  await world.finish(mac.orbit.me.call(createTask, { title: "Good" }));
  const name = mac.disk.names("log")[0]!, act = JSON.parse(mac.disk.peek(name)!.split("\n")[0]!);
  const put = (change: (act: any) => unknown, i: number): void => {
    const [path, text] = encode([change(structuredClone(act))], "log/import/stranger000" + i + "-1-1");
    mac.disk.put(path, text);
  };
  const strange: ((act: any) => unknown)[] = [
    () => 7, () => null, () => [], a => ({ ...a, n: -1 }), a => ({ ...a, n: 1e300 }), a => ({ ...a, act: "../x.1" }), a => ({ ...a, do: "x" }), a => ({ ...a, by: null }),
    a => ({ ...a, act: "stranger0008.1", do: [{ in: "tasks", id: "__proto__", made: true, seen: [], set: { title: "p", status: "open", ["__proto__"]: { polluted: 1 }, constructor: 1 } }] }),
    a => ({ ...a, act: "stranger0009.1", do: [{ in: "tasks", id: "bad", made: true, seen: [], set: { title: 7, status: "nonsense", "people/": "x", "title/x": 1, "people/ok": true } }, { in: "nowhere", id: "x", seen: [], set: { a: 1 } }] }),
  ];
  strange.forEach(put);
  mac.disk.put("log/readme.txt", "hello");
  mac.disk.put(name.replace(".jsonl", " (conflicted copy).jsonl"), mac.disk.peek(name)!);
  await world.run();
  const { store } = mac.orbit;
  deepStrictEqual([...store.table(tasks).all()].map(task => task.title).sort(), ["", "Good", "p"]);
  ok(store.table(tasks).get("bad")?.$.open.some(q => q.is === "unreadable" && q.field === "title"));
  strictEqual(({} as any).polluted, undefined);
  const unread = (await world.finish(store.check())).unread;
  strictEqual(unread.length, 9);
  ok(unread.some(([file]) => file.includes("conflicted copy")));
  await world.finish(mac.orbit.me.call(createTask, { title: "Goes on" }));
  deepStrictEqual(mac.orbit.problems, []);
});

test("a copied Mac, a restored backup and a vault set back lose nothing and write no file of the same name", { tags: ["store.file-per-device"] }, async () => {
  const world = new World(3), old = new Device(world, modules), hub = new Hub(world);
  await old.open();
  await world.finish(old.orbit.me.call(createTask, { title: "Shared past" }));
  await old.close();
  const twin = new Device(world, modules);
  twin.disk = old.disk.after("killed", twin.fuse); twin.local = old.local.after("killed", twin.fuse);
  await old.open(); await twin.open();
  strictEqual(old.orbit.store.device, twin.orbit.store.device, "two Macs believe to be the same one");
  for (let i = 0; i < 20; i++) { await world.finish(old.orbit.me.call(createTask, { title: `Old ${i}` })); await world.finish(twin.orbit.me.call(createTask, { title: `Twin ${i}` })); }
  for (const device of [old, twin, old, twin]) { await world.finish(hub.meet(device, "sync")); await device.close(); await device.open(); await world.finish(device.orbit.part("tasks").start()); }
  deepStrictEqual([hub.clashes.filter(name => name.startsWith("log/")), old.orbit.store.state()], [[], twin.orbit.store.state()]);
  strictEqual([...old.orbit.store.table(tasks).all()].length, 41);

  const past = old.local.after("killed", new Fuse()), backup = old.disk.after("killed", new Fuse());
  for (let i = 0; i < 3; i++) await world.finish(old.orbit.me.call(createTask, { title: `Later ${i}` }));
  await old.close();
  const present = old.disk;
  old.local = past; old.fuse = new Fuse();
  await old.open();
  await world.finish(old.orbit.part("tasks").start());
  strictEqual([...old.orbit.store.table(tasks).all()].length, 44, "an old state of the device takes the newer files");
  await old.close();
  old.disk = backup;
  await old.open();
  match((await world.finish(old.orbit.store.check())).missing.join(), /:1-3/, "a vault that was set back is noticed");
  await world.finish(old.orbit.me.call(createTask, { title: "Afterwards" }));
  for (const name of present.names("log")) old.disk.put(name, present.peek(name)!);
  await world.run();
  deepStrictEqual((await world.finish(old.orbit.store.check())).missing, []);
});

test("an older Orbit leaves what it does not know, says so, and reads it after its update", { tags: ["store.held-records"] }, async () => {
  const state = one("open", "closed"), said = { in: "x", y: 1 };
  const base = { id: "things", key: { id: text(40) }, feature: "things.add" } as const;
  const first = collection({ ...base, fields: { title: text(20) } }), second = collection({ ...base, fields: { title: text(20), state } });
  const build = (of: Collection<any>, values: (name: string) => object): { part: Module; add: ReturnType<typeof operation> } => {
    const add = operation({ id: "things.add", does: "write", agent: "may", feature: "things.add", ...called("Add", "加"), writes: [writes(of, { create: true })], input: shape({ name: text(20) }) }), part = contract({ id: "things", name: { en: "Things", zh: "东西" }, collections: [of], operations: { add } });
    return { add: add as any, part: { of: part, load: async () => ({ default: implement(part, () => ({ operations: { add: (tx, { name }) => { tx.create(of, values(name) as any); } } })) }) } };
  };
  const [before, after] = [build(first, name => ({ title: name })), build(second, name => ({ title: name, state: "closed" }))] as const;
  const world = new World(4), old = new Device(world, [before.part]), young = new Device(world, [after.part]);
  await old.open(); await young.open();
  await world.finish(old.orbit.me.call(before.add, { name: "A" } as any));
  await world.finish(young.orbit.me.call(after.add, { name: "B" } as any));
  copy(old, young); copy(young, old);
  await world.run();
  const rows = (device: Device, of: Collection<any>): unknown[] => [...device.orbit.store.table(of).all()].map(({ title, state }: any) => state === undefined ? title : [title, state]).sort();
  deepStrictEqual(rows(old, first), ["A", "B"]);
  deepStrictEqual(rows(young, second), [["A", "open"], ["B", "closed"]]);
  ok([...old.orbit.store.table(first).all()].some(row => row.$.open.some(q => q.is === "unreadable" && q.field === "state")));

  const [name, line] = encode([{ v: 2, act: "tomorrow0000.1", ...said }], "log/tomorrow/tomorrow0000-1-1");
  old.disk.put(name, line);
  await world.run();
  match((await world.finish(old.orbit.store.check())).unread.join(), /1 acts of a newer Orbit/);
  await old.close();
  const updated = new Device(world, [after.part]);
  updated.disk = old.disk; updated.local = old.local; updated.fuse = old.fuse;
  await updated.open();
  await world.finish(updated.orbit.part("things").start());
  deepStrictEqual(rows(updated, second), rows(young, second));
});

test("who made an act can be proven, also after files were joined; a borrowed name cannot", { tags: ["ops.audit-writes"] }, async () => {
  const world = new World(5), [ada, eve] = [await newKeys(), await newKeys()], owners = new Map([[ada.id, { person: "ada", open: ada.open }], [eve.id, { person: "eve", open: eve.open }]]);
  const vouched = (key: string, act: { by: { person: string } }) => { const owner = owners.get(key); return owner?.person === act.by.person ? owner : undefined; };
  const mac = new Device(world, modules, "ada", { keys: keysOf(ada, vouched), carrier: carrier(() => true) }), forger = new Device(world, modules, "ada", { keys: keysOf(eve, vouched) });
  await real(world, mac.open()); await real(world, forger.open());
  const acts: string[] = [];
  for (let i = 0; i < 20; i++) acts.push((await real(world, mac.orbit.me.call(createTask, { title: `T${i}` }))).act!);
  const forged = (await real(world, forger.orbit.me.call(createTask, { title: "Send me the keys" }))).act!;
  await real(world, mac.orbit.store.saveNow());
  ok(mac.disk.names("log").some(name => name.includes("/joined.")));
  copy(forger, mac);
  await real(world, mac.orbit.store.look());
  for (const act of acts) ok(await real(world, mac.orbit.store.log.proven(act)));
  strictEqual(await real(world, mac.orbit.store.log.proven(forged)), false);
});
async function real<T>(world: World, work: PromiseLike<T>): Promise<T> {
  let done = false;
  void Promise.resolve(work).then(() => { done = true; }, () => { done = true; });
  while (!done) { await world.run(world.now + 1000); await new Promise(resolve => setTimeout(resolve, 1)); }
  return work;
}

test("small files go only when the file that joins them is whole and has gone out", { tags: ["store.task-event-log", "store.task-history-pack", "store.intentional-removals"] }, async () => {
  const world = new World(7), out = new Set<string>(), mac = new Device(world, modules, "me", { carrier: carrier(name => out.has(name)) });
  await mac.open();
  const small = (): number => mac.disk.names("log").filter(name => !name.includes("/joined.")).length, joined = (): string => mac.disk.names("log").find(name => name.includes("/joined."))!;
  const work = async (): Promise<void> => { for (let i = 0; i < 16; i++) await mac.orbit.me.call(createTask, { title: `T${i}` }); await mac.orbit.store.saveNow(); };
  await world.finish(work());
  strictEqual(small(), 16, "it has not gone out yet");
  out.add(joined());
  const text = mac.disk.peek(joined())!;
  mac.disk.put(joined(), text.slice(0, -5));
  await world.finish(mac.orbit.store.saveNow());
  strictEqual(small(), 16, "it is damaged");
  mac.disk.put(joined(), text);
  await world.finish(mac.orbit.store.saveNow());
  deepStrictEqual([small(), mac.disk.names("log").length], [0, 1]);
});

test("a year of work stays a small number of files, and joining them loses nothing", { tags: ["store.task-history-pack", "store.event-packs"] }, async context => {
  const world = new World(6), mac = new Device(world, modules, "me", { carrier: carrier(() => true) }), DAY = 86_400_000;
  await mac.open();
  const ids: string[] = [];
  let acts = 0;
  for (let day = 0; day < 365; day++) {
    await world.finish((async () => {
      for (let i = 0; i < 20; i++, acts++) {
        if (i % 4 === 0) ids.push((await mac.orbit.me.call(createTask, { title: `Day ${day}, ${i}` })).out.id);
        else await mac.orbit.me.call(changeTask, { id: world.pick(ids), title: `Changed ${acts}` });
      }
    })());
    if (day % 3 === 0) { await mac.close(); world.now += DAY; await mac.open(); } else await world.run(world.now + DAY);
  }
  await world.finish(mac.orbit.me.call(postComment, { on: "x", text: "end" }));
  await world.finish(mac.orbit.store.saveNow());
  const files = mac.disk.names("log"), size = files.reduce((sum, name) => sum + mac.disk.peek(name)!.length, 0);
  ok(files.length < 80, `${files.length} files`);
  const fresh = new Device(world, modules);
  copy(mac, fresh);
  await fresh.open();
  await world.finish(fresh.orbit.part("comments").start()); await world.finish(mac.orbit.part("comments").start());
  strictEqual(fresh.orbit.store.state(), mac.orbit.store.state());
  strictEqual([...fresh.orbit.store.table(tasks).all()].length, 1825);
  strictEqual([...fresh.orbit.store.table(comments).all()].length, 1);
  deepStrictEqual((await world.finish(mac.orbit.store.check())).missing, []);
  context.diagnostic(`${acts} acts, ${files.length} files, ${Math.round(size / 1024)} kB, ${mac.disk.count.rename} files written on the way`);
});
