import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import { comments, postComment, sections } from "../kit/world/contracts/comments.ts";
import { createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { collection, contract, implement, operation, Refusal, shape, signal, switchModule, text, type Module } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const reason = (wanted: string) => (error: unknown): boolean => { strictEqual((error as Refusal).reason, wanted, String(error)); return true; };

test("a part starts on first need, and switched off it leaves nothing behind", async () => {
  const world = new World(3), mac = new Device(world, modules), orbit = await mac.open();
  await world.finish(orbit.me.call(createTask, { title: "Before" }));
  await world.finish(orbit.part("orbit").start());
  await world.finish(orbit.still());
  strictEqual(orbit.part("comments").state, "idle", "nobody needed it yet");
  const before = orbit.count(), watchers = mac.disk.watchers;

  for (let round = 0; round < 3; round++) {
    await world.finish(orbit.me.call(postComment, { on: "page:x", text: `Round ${round}` }));
    await world.finish(orbit.still());
    ok(orbit.count()["lives"]! > before["lives"]!, "it runs and listens");
    await world.finish(orbit.me.call(switchModule, { module: "comments", on: false, for: "person" }, { press: orbit.press() }));
    await world.finish(orbit.still());
    strictEqual(orbit.part("comments").state, "off");
    deepStrictEqual({ ...orbit.count(), gifts: before["gifts"]! - 1 }, { ...before, gifts: before["gifts"]! - 1 }, "same numbers as before, without its own gift");
    strictEqual(orbit.count()["gifts"], before["gifts"]! - 1);
    strictEqual(mac.disk.watchers, watchers);
    strictEqual(world.waiting, 0);
    await rejects(world.finish(orbit.me.call(postComment, { on: "page:x", text: "No" })), reason("off"));
    await world.finish(orbit.me.call(switchModule, { module: "comments", on: true, for: "person" }, { press: orbit.press() }));
    await world.finish(orbit.still());
    deepStrictEqual(orbit.count(), before);
  }
  await world.finish(orbit.part("comments").start());
  deepStrictEqual([...orbit.store.table(comments).all()].map(one => one.text).sort(), ["Round 0", "Round 1", "Round 2"]);
  deepStrictEqual(orbit.problems, []);
});

test("what arrives while a part is off is there when it is on again, and its switch holds on the other device", async () => {
  const world = new World(4), hub = new Hub(world), [mac, mini] = [new Device(world, modules), new Device(world, modules)] as const;
  await mac.open(); await mini.open();
  const meet = async (): Promise<void> => { for (const device of [mac, mini, mac]) { await world.finish(hub.meet(device, "sync")); await world.finish(device.orbit.still()); } };
  await world.finish(mac.orbit.me.call(switchModule, { module: "comments", on: false, for: "team" }, { press: mac.orbit.press() }));
  await world.finish(mini.orbit.me.call(postComment, { on: "page:x", text: "Written while it was off elsewhere" }));
  await meet();
  strictEqual(mini.orbit.part("comments").state, "off", "a switch for all is a record like any other");
  await mac.close(); await mac.open();
  strictEqual(mac.orbit.part("comments").state, "off", "it stays off after a restart");
  await world.finish(mac.orbit.me.call(switchModule, { module: "comments", on: true, for: "team" }, { press: mac.orbit.press() }));
  await world.finish(mac.orbit.still());
  await world.finish(mac.orbit.part("comments").start());
  deepStrictEqual([...mac.orbit.store.table(comments).all()].map(one => one.text), ["Written while it was off elsewhere"]);
});

const notes = collection({ id: "notes", feature: "notes.write", key: { id: text(40) }, fields: { text: text(50) } });
const write = operation({ name: "notes.write", does: "write", words: { en: "Write", zh: "写" }, input: shape({ text: text(50) }) });
const part = contract({ id: "notes", words: { en: "Notes", zh: "笔记" }, collections: [notes], operations: { write } });
const notesPart = (code: Module["load"]): Module => ({ of: part, load: code });
const works = implement(part, () => ({ operations: { write: { do: (tx, input) => { tx.create(notes, input); } } } }));

test("a part that throws, forgets an operation or never ends does not touch the others", async () => {
  for (const [code, says] of [
    [() => { throw new Error("no such thing"); }, /could not start: no such thing/],
    [() => ({}), /notes\.write is declared, but nothing does it/],
  ] as const) {
    const world = new World(5), mac = new Device(world, [...modules, notesPart(async () => ({ default: code }))]), orbit = await mac.open();
    await rejects(world.finish(orbit.me.call(write, { text: "x" })), error => { match(String(error), says); return reason("failed")(error); });
    strictEqual(orbit.part("notes").state, "failed");
    await world.finish(orbit.me.call(createTask, { title: "Still works" }));
    strictEqual([...orbit.store.table(tasks).all()].length, 1);
  }
  const world = new World(6), mac = new Device(world, [...modules, notesPart(async () => ({ default: implement(part, context => {
    void context.work.run({ lane: "now" }, () => new Promise(() => undefined)).catch(error => strictEqual(error.code, "too-long"));
    context.defer(() => { throw new Error("fails while leaving"); });
    return { operations: { write: { do: (tx, input) => { tx.create(notes, input); } } } };
  }) }))]), orbit = await mac.open();
  await world.finish(orbit.me.call(write, { text: "x" }));
  await world.finish(orbit.me.call(switchModule, { module: "notes", on: false, for: "person" }, { press: orbit.press() }));
  await world.run();
  strictEqual(orbit.part("notes").state, "off", "a job that never ends holds nobody up");
  match(String(orbit.problems[0]?.error), /fails while leaving/);
});

test("a part that ends the whole program while it starts stays off after the second time", async () => {
  const world = new World(7);
  let kill = true;
  const mac = new Device(world, [...modules, notesPart(async () => { if (kill) { mac.fuse.dead = true; await new Promise(() => undefined); } return { default: works }; })]);
  for (let time = 1; time <= 2; time++) {
    await mac.open();
    strictEqual(mac.orbit.part("notes").state, "idle");
    void mac.orbit.me.call(write, { text: "x" }).then(() => undefined, () => undefined);
    await world.run();
    mac.cut("killed");
  }
  kill = false;
  const orbit = await mac.open();
  strictEqual(orbit.part("notes").state, "failed");
  await rejects(world.finish(orbit.me.call(write, { text: "x" })), reason("failed"));
  await world.finish(orbit.me.call(createTask, { title: "The rest runs" }));
  orbit.retry("notes");
  await world.finish(orbit.me.call(write, { text: "x" }));
});

test("a part that needs another one goes and comes with it", async () => {
  const upper = contract({ id: "upper", words: { en: "Upper", zh: "上" }, needs: [part], operations: { ring: operation({ name: "upper.ring", does: "read", words: { en: "Ring", zh: "响" }, input: shape({}) }) } });
  const world = new World(8), mac = new Device(world, [notesPart(async () => ({ default: works })), { of: upper, load: async () => ({ default: implement(upper, () => ({ operations: { ring: { do: () => undefined } } })) }) }]);
  const orbit = await mac.open();
  await world.finish(orbit.me.call(upper.operations.ring, {}));
  strictEqual(orbit.part("notes").state, "running");
  await world.finish(orbit.me.call(switchModule, { module: "notes", on: false, for: "person" }, { press: orbit.press() }));
  await world.finish(orbit.still());
  strictEqual(orbit.part("upper").state, "off");
  await rejects(world.finish(orbit.me.call(upper.operations.ring, {})), reason("off"));
  await world.finish(orbit.me.call(switchModule, { module: "notes", on: true, for: "person" }, { press: orbit.press() }));
  await world.finish(orbit.me.call(upper.operations.ring, {}));
});

test("contributions and signals end with their part, and a dead part cannot act", async () => {
  const bell = signal<number>("bell"), seen: string[][] = [], heard: number[] = [];
  let late: (() => void) | undefined;
  const world = new World(9), mac = new Device(world, [...modules, notesPart(async () => ({ default: implement(part, context => {
    context.give(sections, { title: "Notes", place: 9, count: () => 0 });
    late = () => context.emit(bell, 1);
    return { operations: { write: { do: (tx, input) => { tx.create(notes, input); } } } };
  }) }))]), orbit = await mac.open();
  const end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  stay.items(sections, items => seen.push(items.map(item => item.title)));
  stay.on(bell, value => heard.push(value));
  await world.finish(orbit.me.call(write, { text: "x" }));
  await world.run();
  late!();
  await world.finish(orbit.me.call(switchModule, { module: "notes", on: false, for: "person" }, { press: orbit.press() }));
  await world.run();
  deepStrictEqual([seen.at(-2), seen.at(-1)], [["Discussion", "Notes"], ["Discussion"]]);
  let refused: unknown;
  try { late!(); } catch (error) { refused = error; }
  strictEqual((refused as Refusal).reason, "off");
  deepStrictEqual(heard, [1]);
  end.abort();
  strictEqual(orbit.count()["hears"]! + orbit.count()["watching"]!, 0);
});
