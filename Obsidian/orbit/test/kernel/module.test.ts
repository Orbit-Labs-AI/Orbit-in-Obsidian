import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import { comments, postComment, sections } from "../kit/world/contracts/comments.ts";
import { createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { collection, contract, give, implement, key, operation, Orbit, Refusal, shape, signal, switchModule, text, whole, writes, type Module, type When } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";
import { called } from "../kit/world/contracts/called.ts";

const reason = (wanted: string) => (error: unknown): boolean => { strictEqual((error as Refusal).reason, wanted, String(error)); return true; };

test("an existing caller speaks the current language without reopening the kernel", async () => {
  let language: "zh" | "en" = "en";
  const world = new World(9), mac = new Device(world, modules);
  const orbit = await world.finish(Orbit.open(mac.host(), modules, { ...mac.setup(), language: () => language }));
  const words = { zh: "你好，{name}", en: "Hello, {name}" };
  strictEqual(orbit.me.say(words, { name: "Lin" }), "Hello, Lin");
  language = "zh";
  strictEqual(orbit.me.say(words, { name: "Lin" }), "你好，Lin");
  await world.finish(orbit.close());
});

test("a part starts on first need, and switched off it leaves nothing behind", { tags: ["runtime.local-readiness"] }, async () => {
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

test("what arrives while a part is off is there when it is on again, and its switch holds on the other device", { tags: ["runtime.switch-modules"] }, async () => {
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
const write = operation({ id: "notes.write", does: "write", agent: "may", feature: "notes.write", ...called("Write", "写"), writes: [writes(notes, { create: true })], input: shape({ text: text(50) }) });
const part = contract({ id: "notes", name: { en: "Notes", zh: "笔记" }, collections: [notes], operations: { write } });
const notesPart = (code: Module["load"]): Module => ({ of: part, load: code });
const works = implement(part, () => ({ operations: { write: (tx, input) => { tx.create(notes, input); } } }));

test("a part that throws, forgets an operation or never ends does not touch the others", { tags: ["runtime.local-readiness"] }, async () => {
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
    return { operations: { write: (tx, input) => { tx.create(notes, input); } } };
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

test("a clean start is durable: a power cut after it cannot bring back its starting marker", async () => {
  const world = new World(11), mac = new Device(world, [...modules, notesPart(async () => ({ default: works }))]);
  const cut = (): void => {
    const draw = world.random;
    (world as { random: () => number }).random = () => 0;
    mac.cut("power");
    (world as { random: () => number }).random = draw;
  };
  for (let round = 0; round < 2; round++) {
    const orbit = await mac.open();
    await world.finish(orbit.part("notes").start());
    strictEqual(orbit.part("notes").state, "running");
    cut();
  }
  const orbit = await mac.open();
  strictEqual(orbit.part("notes").state, "idle", "a module that started cleanly twice is not refused as ended while starting");
  await world.finish(orbit.part("notes").start());
  await world.finish(orbit.me.call(write, { text: "x" }));
  strictEqual([...orbit.store.table(notes).all()].length, 1);
});

test("a guarding part is started again even after crashes while it was starting", async () => {
  const shield = contract({ id: "shield", fixed: true, guards: true, name: { en: "Shield", zh: "盾" } });
  const shieldPart: Module = { of: shield, load: async () => ({ default: implement(shield, () => ({ guard: { may: () => ({ yes: true }), sees: () => true } })) }) };
  const world = new World(10), mac = new Device(world, [...modules, shieldPart]);
  mac.local.put("kernel/starting.shield", "2");
  const orbit = await mac.open();
  await world.run();
  strictEqual(orbit.part("shield").state, "running", "the marker must not hold back a part that guards");
  strictEqual(orbit.part("shield").failure, undefined);
  await world.finish(orbit.close());
});

test("a part that needs another one goes and comes with it", { tags: ["runtime.missing-provider"] }, async () => {
  const upper = contract({ id: "upper", name: { en: "Upper", zh: "上" }, needs: [part], operations: { ring: operation({ id: "upper.ring", does: "read", agent: "may", feature: "upper.ring", ...called("Ring", "响"), input: shape({}) }) } });
  const world = new World(8), mac = new Device(world, [notesPart(async () => ({ default: works })), { of: upper, load: async () => ({ default: implement(upper, () => ({ operations: { ring: () => undefined } })) }) }]);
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

async function placed() {
  const act = (id: string) => operation({ id, feature: "place.act", name: { zh: id, en: id }, what: { zh: id, en: id }, does: "read", agent: "may", input: shape({}) });
  const mine = act("place.mine"), theirs = { ...act("place.theirs"), when: { workspace: "team" } } as const, of = contract({ id: "place", operations: { mine, theirs } });
  const list = [{ of, load: async () => ({ default: implement(of, () => ({ operations: { mine: () => {}, theirs: () => {} } })) }) }];
  const world = new World(9), mac = new Device(world, list), orbit = await world.finish(Orbit.open(mac.host(), list, { ...mac.setup(), environment: { device: "computer" } }));
  return { mine, theirs, orbit, turn: (on: boolean) => world.finish(Promise.resolve(orbit.me.call(switchModule, { module: "place", on, for: "device" }, { press: orbit.press() }))) };
}

test("a module that is off is named by the answer about rights, a condition that does not hold is not", { tags: ["runtime.missing-provider"] }, async () => {
  const { mine, theirs, orbit, turn } = await placed(), named = (one: typeof mine) => { const may = orbit.me.may(one); return may.yes || [may.code, may.module]; };
  deepStrictEqual([named(mine), named(theirs)], [true, ["off", undefined]]);
  await turn(false);
  deepStrictEqual(named(mine), ["off", "place"]);
});

test("the first condition that does not hold here is said, and none where all hold", async () => {
  const { orbit, turn } = await placed();
  deepStrictEqual([undefined, {}, { device: "computer", workspace: "solo", module: { id: "place" } }, { device: "phone", workspace: "team" }, { device: "phone" }, { carrier: "git" }, { module: { id: "gone" } }].map(when => orbit.unmet(when as When)),
    [undefined, undefined, undefined, "workspace", "device", "carrier", "module"]);
  await turn(false);
  strictEqual(orbit.unmet({ module: { id: "place" } }), "module");
});

test("what needs somebody else is there for a person alone only while the module is on that brings him somebody", async () => {
  const { orbit, turn } = await placed(), alone = { alone: { id: "place" } };
  strictEqual(orbit.unmet(alone), undefined);
  await turn(false);
  strictEqual(orbit.unmet(alone), "alone");
  const team = new World(9), mac = new Device(team, []), ours = await team.finish(Orbit.open(mac.host(), [], { ...mac.setup(), workspace: { kind: "team", name: "Crew" } }));
  strictEqual(ours.unmet(alone), undefined);
});

test("a starting module sees declared contributions and module states immediately, and later changes on a frame", { tags: ["runtime.service-registry"] }, async () => {
  const world = new World(71), seen: string[][] = [], enabled: boolean[] = [];
  const mac = new Device(world, [...modules, notesPart(async () => ({ default: implement(part, context => {
    context.items(sections, items => seen.push(items.map(item => item.data.title)));
    context.modules(all => enabled.push(all.some(item => item.of.id === "comments" && item.state !== "off")));
    deepStrictEqual([seen, enabled], [[["Discussion"]], [true]]);
    return { operations: { write: (tx, input) => { tx.create(notes, input); } } };
  }) }))]);
  const orbit = await mac.open();
  await world.finish(orbit.part("notes").start());
  await world.finish(orbit.me.call(switchModule, { module: "comments", on: false, for: "person" }, { press: orbit.press() }));
  await world.run();
  deepStrictEqual([seen.at(-1), enabled.at(-1)], [[], false]);
  await mac.close();
});

test("an unopened collection reaches problems even when the caller handles the refusal", { tags: ["store.collection-readiness"] }, async () => {
  const world = new World(72), mac = new Device(world, modules), orbit = await mac.open();
  const caught: unknown[] = [];
  for (let i = 0; i < 100; i++) {
    try { [...orbit.me.all(notes)]; } catch (error) { caught.push(error); }
  }
  strictEqual(caught.length, 100);
  ok(caught.every(error => error instanceof Refusal && error.code === "failed"));
  const failures = orbit.problems.filter(problem => problem.where === notes.id);
  strictEqual(failures.length, 1);
  strictEqual(failures[0]?.error, caught[0]);
  await mac.close();
});

test("contributions and signals end with their part, and a dead part cannot act", { tags: ["runtime.service-registry"] }, async () => {
  const bell = signal<number>("bell"), seen: string[][] = [], heard: number[] = [];
  let late: (() => void) | undefined;
  const giving = { ...part, gives: [give(sections, { id: "notes.section", feature: "notes.write", data: { title: "Notes" } })] };
  const world = new World(9), mac = new Device(world, [...modules, { of: giving, load: async () => ({ default: implement(part, context => {
    late = () => context.emit(bell, 1);
    return { operations: { write: (tx, input) => { tx.create(notes, input); } } };
  }) }) }]), orbit = await mac.open();
  const end = new AbortController(), stay = orbit.stay(orbit.me, end.signal);
  stay.items(sections, items => seen.push(items.map(item => item.data.title)));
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

test("a part that starts again while its records still wait to be closed keeps them", { tags: ["runtime.local-readiness"] }, async () => {
  const title = { zh: "数", en: "Count" }, fields = { title: text(80) };
  const rows = collection({ id: "box.rows", feature: "box.rows", place: "device", key: { row: key("row") }, fields });
  const crates = Array.from({ length: 12 }, (_, i) => collection({ id: "crate.rows" + i, feature: "box.rows", place: "device", key: { row: key("row") }, fields }));
  const count = operation({ id: "box.count", feature: "box.rows", does: "read", agent: "may", name: title, what: title, input: shape({}), output: whole(0, 10) });
  const box = contract({ id: "box", collections: [rows], operations: { count } }), crate = contract({ id: "crate", collections: crates });
  let starts = 0;
  const world = new World(3), mac = new Device(world, [
    { of: crate, load: async () => ({ default: implement(crate, () => ({})) }) },
    { of: box, load: async () => {
      if (!starts) for (const of of crates) others.push(orbit.me.live(of, {}, () => undefined));
      await world.pause(2);
      return { default: implement(box, context => {
        if (!starts++) throw new Refusal("off", "not yet");
        return { operations: { count: () => [...context.all(rows)].length } };
      }) };
    } },
  ]), orbit = await mac.open(), others: (() => void)[] = [];
  await world.finish(orbit.part("box").start().then(() => ok(false, "the first start must fail"), error => { reason("off")(error); return orbit.part("box").start(); }));
  for (const stop of others) stop();
  await world.finish(orbit.still());
  strictEqual((await world.finish(orbit.me.call(count, {}))).out, 0);
  await mac.close();
});
