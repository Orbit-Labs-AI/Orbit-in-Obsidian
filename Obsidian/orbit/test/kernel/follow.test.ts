import { deepStrictEqual, match, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { commentToTask, comments, postComment, solveComment } from "../kit/world/contracts/comments.ts";
import { changeTask, completed, created, createTask, tasks } from "../kit/world/contracts/tasks.ts";
import { contract, event, implement, switchModule, type Follow, type Handlers, type Module } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { Hub, type Kind } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

type Hear = NonNullable<Handlers["follows"]>[string];
const listener = (id: string, follow: Follow<any>, hear: Hear, more = {}): Module => {
  const of = contract({ id, name: { en: id, zh: id }, follows: { hear: follow }, ...more });
  return { of, load: async () => ({ default: implement(of, () => ({ follows: { hear } })) }) };
};

test("what has to follow an act happens once, wherever the program ends in between", { tags: ["events.workspace-stream", "store.delivery-receipts"] }, async context => {
  let steps = 0;
  for (const cut of ["killed", "power"] as const) for (let at = 0, over = false; !over; at++) {
    const world = new World(at + 1), rang: string[] = [];
    const mac = new Device(world, [...modules, listener("bell", { event: completed, runs: "everywhere", feature: "task.edit" }, ({ act }) => { rang.push(act.act); }), listener("rule", { event: completed, runs: "once", feature: "task.edit" }, async (_, speaker) => { await speaker.call(createTask, { title: "Next" }); })]);
    await mac.open();
    const { out: { id } } = await world.finish(mac.orbit.me.call(postComment, { on: "page:x", text: "Do it" }));
    const { out: { task } } = await world.finish(mac.orbit.me.call(commentToTask, { id }));
    await world.finish(mac.orbit.still());
    mac.fuse.left = at;
    let saved = false;
    void mac.orbit.me.call(changeTask, { id: task, status: "done" }).then(() => { saved = true; });
    await world.run();
    over = !mac.fuse.dead;
    mac.cut(cut);
    const orbit = await mac.open();
    await world.finish(orbit.part("comments").start());
    await world.finish(orbit.still());
    const done = orbit.store.table(tasks).get(task)?.status === "done";
    ok(done || !saved, "a saved act is there");
    strictEqual(orbit.store.table(comments).get(id)?.solved ?? false, done, `${cut} at step ${at}: the comment follows the task`);
    const acts = (await world.finish(orbit.store.history(comments, id))).filter(act => act.op === "comments.settle");
    strictEqual(acts.length, done ? 1 : 0, `${cut} at step ${at}: exactly once`);
    strictEqual([...orbit.store.table(tasks).all()].filter(one => one.title === "Next").length, done ? 1 : 0, `${cut} at step ${at}: exactly one more task`);
    ok(!done || rang.length >= 1, "at least once for what is not an act");
    steps++;
  }
  context.diagnostic(`${steps} places to end the program`);
});

test("after a restart nobody acts before all files are read, in whatever order the disk names them", { tags: ["store.collection-readiness"] }, async () => {
  for (let seed = 1; seed <= 40; seed++) {
    const world = new World(seed), mac = new Device(world, [...modules, listener("rule", { event: completed, runs: "once", feature: "task.edit" }, async (_, speaker) => { await speaker.call(createTask, { title: "Next" }); })]);
    await mac.open();
    await world.finish((async () => {
      const { me } = mac.orbit, { out: { id } } = await me.call(createTask, { title: "First" });
      await me.call(changeTask, { id, status: "done" });
      for (let i = 0; i < 40; i++) await me.call(createTask, { title: `Other ${i}` });
      mac.fuse.dead = true;
    })());
    mac.cut("killed");
    mac.disk.slow = 30;
    await mac.open();
    await world.finish(mac.orbit.still());
    const next = [...mac.orbit.store.table(tasks).all()].filter(one => one.title === "Next");
    strictEqual(next.length, 1);
    strictEqual((await world.finish(mac.orbit.store.history(tasks, next[0]!.id))).length, 1, `seed ${seed}: done again`);
  }
});

test("a device that lost its memory is a new one: it knows everything again and repeats nothing", { tags: ["store.delivery-receipts"] }, async () => {
  const world = new World(25), rang: string[] = [];
  const mac = new Device(world, [...modules, listener("bell", { event: completed, runs: "everywhere", feature: "task.edit" }, () => { rang.push("bell"); }), listener("rule", { event: completed, runs: "once", feature: "task.edit" }, async (_, speaker) => { await speaker.call(createTask, { title: "Next" }); })]);
  await mac.open();
  const { out: { id } } = await world.finish(mac.orbit.me.call(createTask, { title: "First" }));
  await world.finish(mac.orbit.me.call(changeTask, { id, status: "done" }));
  await world.finish(mac.orbit.still());
  const state = mac.orbit.store.state(), device = mac.orbit.store.device;
  await mac.close();
  mac.local.put("kernel/head.json", "{ torn");
  await mac.open();
  await world.finish(mac.orbit.still());
  strictEqual(rang.length, 1);
  await mac.close();
  for (const name of mac.local.names()) await world.finish(mac.local.remove(name));
  await mac.open();
  for (const name of ["tasks", "comments"]) await world.finish(mac.orbit.part(name).start());
  await world.finish(mac.orbit.still());
  deepStrictEqual([mac.orbit.store.state(), rang.length, mac.orbit.store.device === device], [state, 1, false]);
});

test("a rule runs on the device where the act was made, a bell rings on every device, and old acts ring nowhere", { tags: ["events.workspace-stream", "store.delivery-receipts"] }, async () => {
  for (const kind of ["git", "sync", "cloud"] as Kind[]) {
    const world = new World(21), hub = new Hub(world), rang: string[] = [];
    const device = (name: string): Device => new Device(world, [...modules, listener("bell", { event: completed, runs: "everywhere", feature: "task.edit" }, () => { rang.push(name); }), listener("rule", { event: completed, runs: "once", feature: "task.edit" }, async ({ id }, speaker) => { await speaker.call(createTask, { title: `After ${id}` }); })], "ada");
    const [mac, mini] = [device("mac"), device("mini")] as const;
    await mac.open(); await mini.open();
    const { out: { id } } = await world.finish(mac.orbit.me.call(createTask, { title: "First" }));
    await world.finish(mac.orbit.me.call(changeTask, { id, status: "done" }));
    for (const one of [mac, mini, mac, mini]) { await world.finish(hub.meet(one, kind)); await world.finish(one.orbit.still()); }
    deepStrictEqual(rang.sort(), ["mac", "mini"]);
    await world.finish(mini.orbit.part("tasks").start());
    const after = [...mini.orbit.store.table(tasks).all()].filter(task => task.title.startsWith("After"));
    strictEqual(after.length, 1);
    strictEqual((await world.finish(mini.orbit.store.history(tasks, after[0]!.id))).length, 1, "one act by one device, seen by both");
    const third = device("new Mac");
    await third.open();
    await world.finish(hub.meet(third, kind));
    await world.finish(third.orbit.still());
    ok(rang.length <= 3, "history that is taken over is no news");
  }
});

test("a part catches up with everything it missed, if it asks for the past", { tags: ["events.workspace-stream"] }, async () => {
  const world = new World(22), index = new Set<string>();
  const mac = new Device(world, [...modules, listener("index", { event: created, runs: "everywhere", feature: "task.create", past: true }, ({ id }) => { index.add(id); })]);
  await mac.open();
  const add = async (count: number): Promise<void> => { for (let i = 0; i < count; i++) await world.finish(mac.orbit.me.call(createTask, { title: `T${i}` })); };
  await add(5);
  await world.finish(mac.orbit.still());
  strictEqual(index.size, 5);
  await world.finish(mac.orbit.me.call(switchModule, { module: "index", on: false, for: "person" }, { press: mac.orbit.press() }));
  await add(20);
  await mac.close(); await mac.open();
  await add(3);
  strictEqual(index.size, 5, "it is off");
  await world.finish(mac.orbit.me.call(switchModule, { module: "index", on: true, for: "person" }, { press: mac.orbit.press() }));
  await world.finish(mac.orbit.still());
  strictEqual(index.size, 28);
});

test("completing unrelated tasks produces no empty replies or extra files", async () => {
  const world = new World(), mac = new Device(world, modules), orbit = await mac.open();
  const made = await world.finish(orbit.me.call(createTask, { title: "no comment" }));
  const done = await world.finish(orbit.me.call(changeTask, { id: made.out.id, status: "done" }));
  await world.finish(orbit.still());
  const delivered = await world.finish((async () => {
    const ids: string[] = [];
    for await (const batch of orbit.store.log.all()) for (const act of batch) ids.push(act.act);
    return ids;
  })());
  deepStrictEqual(new Set(delivered), new Set([made.act, done.act]));
  await mac.close();
});

test("a follower on Ann's device credits Ann, not Bob who sent the news", async () => {
  const world = new World(), hub = new Hub(world), bob = new Device(world, modules, "bob");
  let reply: string | undefined;
  const ann = new Device(world, [...modules, listener("react", { event: completed, runs: "everywhere", feature: "task.edit" }, async (_, caller) => {
    reply = (await caller.call(postComment, { on: "bob", text: "read" })).act;
  })], "ann");
  await bob.open();
  await ann.open();
  const { out } = await world.finish(bob.orbit.me.call(createTask, { title: "ask" }));
  const changed = await world.finish(bob.orbit.me.call(changeTask, { id: out.id, status: "done" }));
  for (const device of [bob, ann]) await world.finish(hub.meet(device, "sync"));
  await world.finish(ann.orbit.still());
  ok(reply);
  const act = await world.finish(ann.orbit.store.log.find(reply));
  deepStrictEqual([act?.by.person, act?.via, act?.cause, act?.hops], ["ann", "automatic", changed.act, 1]);
});

test("a chain of automatic acts ends by itself, on one device and between two", async () => {
  const solved = event({ id: "comments.solved", feature: "comment.solve", name: { en: "Resolved", zh: "已解决" }, of: comments, is: "changed", fields: ["solved"] });
  const flip: Follow<typeof comments> = { event: solved, runs: "everywhere", feature: "comment.solve" };
  const world = new World(23), hub = new Hub(world);
  const toggler = (id: string, solved: boolean): Module => listener(id, flip, async (happened, speaker) => { if (happened.set.solved !== solved) await speaker.call(solveComment, { id: happened.id, solved }); });
  const one = new Device(world, [...modules, toggler("yes", true), toggler("no", false)]);
  await one.open();
  const { out: { id } } = await world.finish(one.orbit.me.call(postComment, { on: "x", text: "y" }));
  await world.finish(one.orbit.me.call(solveComment, { id, solved: true }));
  await world.run();
  const alone = await world.finish(one.orbit.store.history(comments, id));
  ok(alone.length <= 10, `${alone.length} acts`);
  match(String(one.orbit.problems[0]?.error), /automatic steps followed each other/);

  const [mac, mini] = [new Device(world, [...modules, toggler("yes", true)]), new Device(world, [...modules, toggler("no", false)])] as const;
  await mac.open(); await mini.open();
  const { out } = await world.finish(mac.orbit.me.call(postComment, { on: "x", text: "z" }));
  await world.finish(mac.orbit.me.call(solveComment, { id: out.id, solved: false }));
  for (let i = 0; i < 40; i++) for (const device of [mac, mini]) { await world.finish(hub.meet(device, "sync")); await world.finish(device.orbit.still()); }
  const both = await world.finish(mac.orbit.store.history(comments, out.id));
  ok(both.length <= 12, `${both.length} acts between two devices`);
  strictEqual(world.waiting, 0);
});

test("a follower that fails is tried again later, then named, and never stops the ones behind it", async () => {
  const world = new World(24), tried: string[] = [];
  const mac = new Device(world, [...modules, listener("weak", { event: created, runs: "once", feature: "task.create" }, ({ set }) => { tried.push(set.title!); if (set.title === "Bad" || tried.length < 3) throw new Error("not now"); })]);
  await mac.open();
  for (const title of ["Good", "Bad", "Later"]) await world.finish(mac.orbit.me.call(createTask, { title }));
  await world.finish(mac.orbit.still());
  await world.run();
  deepStrictEqual([tried.filter(one => one === "Bad").length, tried.at(-1)], [5, "Later"]);
  deepStrictEqual(mac.orbit.problems.map(one => one.where), ["weak.hear"]);
  strictEqual(world.waiting, 0);
});
