import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert";
import { test } from "node:test";
import { commentToTask, comments, postComment } from "../kit/world/contracts/comments.ts";
import { changeTask, createTask, moveBranch, tasks } from "../kit/world/contracts/tasks.ts";
import type { Orbit } from "../../src/kernel/index.ts";
import { writeWhole } from "../../src/kernel/store/host.ts";
import { modules } from "../kit/world/modules/index.ts";
import { carrier } from "../kit/world/carriers.ts";
import { Device, World, type Cut } from "../kit/world/world.ts";

const FROM = Number(process.env["ORBIT_FROM"] ?? 1), MORE = Number(process.env["ORBIT_MORE"] ?? 1);
interface Said { readonly made: Set<string>; readonly done: Set<string>; readonly linked: Map<string, string>; moved: boolean }

async function days(world: World, orbit: Orbit, said: Said): Promise<void> {
  const { me } = orbit;
  const { out: { id: root } } = await me.call(createTask, { title: "Release" });
  said.made.add(root);
  for (let i = 0; i < 5; i++) said.made.add((await me.call(createTask, { title: `Step ${i}`, parent: root })).out.id);
  for (let i = 0; i < 4; i++) {
    const { out: { id } } = await me.call(postComment, { on: "page:plan", text: `Remark ${i}` });
    const { out: { task } } = await me.call(commentToTask, { id });
    said.linked.set(id, task);
    await me.call(changeTask, { id: task, status: "done" });
    said.done.add(task);
  }
  await orbit.still();
  await me.call(moveBranch, { id: root, due: "2027-01-31" });
  said.moved = true;
  await orbit.store.saveNow();
  await world.pause(25 * 3_600_000);
  said.made.add((await me.call(createTask, { title: "Next day" })).out.id);
  await orbit.store.saveNow();
}

test("reopening after a split device save removes only the interrupted private staging copy", { tags: ["store.atomic-staging"] }, async () => {
  const world = new World(), device = new Device(world, modules), local = device.local;
  const path = "kernel/device.agent.requests", other = "kernel/.device.agent.requests.backup.part";
  local.put(path, "{}");
  local.put(other, "keep");
  local.rename = async () => { throw new Error("interrupted"); };
  await rejects(world.finish(writeWhole(local, path, "private question")), /interrupted/);
  device.cut("killed");
  ok(device.local.names("kernel").some(name => device.local.peek(name) === "private question"));
  await device.open();
  deepStrictEqual(device.local.names("kernel").filter(name => device.local.peek(name) === "private question"), []);
  strictEqual(device.local.peek(path), "{}");
  strictEqual(device.local.peek(other), "keep");
  await device.close();
});

test("one failed directory flush cannot lose an acknowledged comment on a power cut", { tags: ["store.atomic-staging"] }, async () => {
  const world = new World(1), mac = new Device(world, modules, "me");
  const orbit = await mac.open(), disk = mac.disk, flush = disk.flush.bind(disk);
  let attempts = 0;
  disk.flush = path => {
    if (path === "log/" + orbit.store.device && ++attempts === 1) disk.fails = 1;
    return flush(path);
  };
  const { out: { id } } = await world.finish(orbit.me.call(postComment, { on: "page:plan", text: "Keep this" }));
  mac.cut("power");
  const fresh = new Device(world, modules, "me");
  for (const path of mac.disk.names("log")) fresh.disk.put(path, mac.disk.peek(path)!);
  const again = await fresh.open();
  await world.finish(again.part("comments").start());
  strictEqual(again.me.get(comments, id)?.text, "Keep this");
  strictEqual(attempts, 2);
});

async function trial(seed: number, cut: Cut, at: number): Promise<number | undefined> {
  const world = new World(seed), mac = new Device(world, modules, "me", { carrier: carrier(() => true) }), said: Said = { made: new Set(), done: new Set(), linked: new Map(), moved: false };
  mac.fuse.left = at;
  let ended = false, device = "";
  void (async () => {
    const orbit = mac.orbit = await (await import("../../src/kernel/index.ts")).Orbit.open(mac.host(), modules, mac.setup());
    device = orbit.store.device;
    await orbit.caughtUp();
    await days(world, orbit, said);
    ended = true;
  })();
  await world.run();
  if (ended && !mac.fuse.dead) {
    ok(mac.disk.names("log").length <= 3 && mac.disk.count.remove >= 16, "the small files were joined and have gone");
    return undefined;
  }
  const { used } = mac.fuse;
  mac.cut(cut);
  const again = await mac.open();
  const where = `seed ${seed}, ${cut} at step ${at}`;
  if (device) strictEqual(again.store.device, device, `${where}: the device lost its memory`);
  await world.finish(again.part("comments").start());
  await world.finish(again.still());
  const rows = again.store.table(tasks), notes = again.store.table(comments);
  for (const id of said.made) ok(rows.get(id), `${where}: a saved task is gone`);
  for (const id of said.done) strictEqual(rows.get(id)?.status, "done", `${where}: a saved change is gone`);
  for (const [id, task] of said.linked) strictEqual(notes.get(id)?.task, task, `${where}: a saved link is gone`);
  for (const note of notes.all()) {
    if (note.task) ok(rows.get(note.task), `${where}: half an act`);
    if (note.task && rows.get(note.task)?.status === "done") strictEqual(note.solved, true, `${where}: what had to follow did not happen`);
  }
  const titles = [...rows.all()].map(task => task.title);
  strictEqual(new Set(titles).size, titles.length, `${where}: something happened twice`);
  const dues = new Set([...rows.all()].filter(task => task.title === "Release" || task.title.startsWith("Step")).map(task => task.due));
  ok(dues.size <= 1, `${where}: half a branch moved`);
  if (said.moved) deepStrictEqual([...dues], ["2027-01-31"], where);

  match((await world.finish(again.me.call(createTask, { title: "After" }))).out.id, /^task:[a-z0-9]{16}$/);
  await world.finish(again.still());
  deepStrictEqual(mac.disk.names("log").filter(name => name.endsWith(".part")), [], `${where}: leftovers`);
  const fresh = new Device(world, modules);
  for (const name of mac.disk.names()) fresh.disk.put(name, mac.disk.peek(name)!);
  const other = await fresh.open();
  await world.finish(other.part("comments").start());
  await world.finish(other.still());
  strictEqual(other.store.state(), again.store.state(), `${where}: the image differs from the files`);
  deepStrictEqual((await world.finish(other.store.check())).missing, [], where);
  deepStrictEqual(again.problems, [], where);
  return used;
}

for (const cut of ["killed", "power"] as const) test(`a program that ends at any step of the disk (${cut}) loses nothing it had confirmed and shows no half act`, async context => {
  let trials = 0, steps = 0;
  for (let seed = FROM; seed < FROM + MORE; seed++) for (let at = 0; ; at++) {
    if (await trial(seed, cut, at) === undefined) { steps = at; break; }
    trials++;
  }
  context.diagnostic(`${trials} trials, one at each of ${steps} steps`);
});
