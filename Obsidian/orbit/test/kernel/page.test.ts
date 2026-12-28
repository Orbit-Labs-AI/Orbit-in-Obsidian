import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { changeTask, createTask, deleteTask, tasks, takeOverTasks } from "../kit/world/contracts/tasks.ts";
import type { Orbit, Rec } from "../../src/kernel/index.ts";
import { modules } from "../kit/world/modules/index.ts";
import { INTRO, taskPage } from "../kit/world/modules/tasks/page.ts";
import { Hub, type Merge } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const SEEDS = Math.ceil(25 * Number(process.env["ORBIT_MORE"] ?? 1)), FROM = Number(process.env["ORBIT_FROM"] ?? 1);
const garble: Merge = (_, ours, theirs, world) => {
  const [a, b] = [ours.split("\n"), theirs.split("\n")];
  return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => {
    const [x = "", y = ""] = [a[i], b[i]], cut = world.below(Math.min(x.length, y.length) + 1);
    return world.pick([x, y, x.slice(0, cut) + y.slice(cut), y.slice(0, cut) + x.slice(cut)]);
  }).join("\n");
};
const wanted = async ({ store }: Orbit): Promise<string[]> => {
  const rows = [...store.table(tasks).all()] as Rec<typeof tasks>[], texts = new Map<string, string>();
  for (const { id, body } of rows) if (body) texts.set(id, (await store.log.find(body))?.do.find(change => change.id === id)?.set["body"] as string);
  return taskPage(rows, texts);
};

for (const kind of ["git", "sync", "cloud"] as const) test(`tasks can be read without Orbit: the page tells the records again on every device, however its merges garble it (${kind})`, async context => {
  let garbled = 0, written = 0;
  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    const world = new World(seed), hub = new Hub(world, garble), devices = ["ada", "ben"].map(person => new Device(world, modules, person)), ids: string[] = [];
    for (const device of devices) { await device.open(); await world.finish(device.orbit.part("tasks").start()); }
    for (let i = 0; i < 12; i++) {
      const device = world.pick(devices), { me, store } = device.orbit, id = world.pick(ids), here = id !== undefined && store.table(tasks).get(id) !== undefined;
      if (!here) ids.push((await world.finish(me.call(createTask, { title: `Task ${i}`, people: [device.person], ...(i % 3 ? {} : { body: `Line one of ${i}\nLine two` }) }))).out.id);
      else await world.finish(world.pick([() => me.call(changeTask, { id: id!, status: world.pick(["open", "doing", "done"] as const) }), () => me.call(changeTask, { id: id!, title: `Task ${i}` }), () => me.call(deleteTask, { id: id! })])());
      if (world.random() < 0.4) await world.finish(hub.meet(world.pick(devices), kind));
    }
    for (let i = 0; i < 5; i++) for (const device of devices) { await world.finish(hub.meet(device, kind)); await world.run(); }
    garbled += hub.clashes.length;
    deepStrictEqual(hub.clashes.filter(name => name !== "Tasks.md"), []);
    for (const device of devices) {
      const page = device.disk.peek("Tasks.md")!, lines = await world.finish(wanted(device.orbit));
      deepStrictEqual(page.split("\n").slice(0, lines.length), lines, `${kind}, seed ${seed}: ${device.person}`);
      written += device.disk.count.write;
    }
    strictEqual(devices[0]!.disk.peek("Tasks.md"), devices[1]!.disk.peek("Tasks.md"));
    const quiet = devices.map(device => device.disk.count.write).join();
    for (const device of devices) await world.finish(hub.meet(device, kind));
    await world.run();
    strictEqual(devices.map(device => device.disk.count.write).join(), quiet, "two devices do not go on correcting each other");
  }
  ok(garbled >= SEEDS / 5);
  context.diagnostic(`${SEEDS} lives, ${garbled} garbled pages`);
});

test("what a person types into the page without Orbit stays in it, and a note with checkboxes is left alone", async () => {
  const world = new World(1), mac = new Device(world, modules), note = "- [ ] buy milk\n- [x] 📅 2026-12-29 call Ada\n";
  mac.disk.put("Diary.md", note);
  const orbit = await mac.open();
  await world.finish(orbit.me.call(createTask, { title: "First" }));
  await world.run();
  const page = mac.disk.peek("Tasks.md")!;
  ok(page.includes(INTRO) && page.includes("- [ ] First ^t-"), page);
  mac.disk.put("Tasks.md", page.replace("- [ ] First", "- [x] First").replace("## Open", "## Open\n\nAsk Ben about this one"));
  await world.finish(orbit.me.call(createTask, { title: "Second" }));
  await world.run();
  const now = mac.disk.peek("Tasks.md")!;
  ok(now.includes("- [ ] First ^t-") && now.includes("- [ ] Second ^t-") && now.trimEnd().endsWith("Ask Ben about this one"), now);
  strictEqual(mac.disk.peek("Diary.md"), note);
});

const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const oldPage = (rows: readonly [n: number, status: "todo" | "in-progress" | "done", title: string, due?: string][]): string => ["# 任务与待办", "", "<!-- orbit-tasks:begin -->",
  ...["backlog", "todo", "in-progress", "in-review", "done", "canceled"].flatMap(section => [`## ${section} <!-- orbit-status-section:${section} -->`, "", ...rows.filter(row => row[1] === section).flatMap(([n, , title, due]) => [
    `<!-- orbit-task:${JSON.stringify({ assignees: ["ada"], blockedBy: [], createdAt: "2026-12-01T08:00:00.000Z", createdBy: "ada", ...(due ? { due } : {}), id: uuid(n), links: [], priority: "medium", title })} -->`,
    `- [${section === "done" ? "x" : " "}] ${title} ^orbit-${uuid(n)}`, "负责：@ada <!-- orbit-meta -->", `<!-- orbit-task:end ${uuid(n)} -->`, ""])]),
  "<!-- orbit-tasks:end -->", ""].join("\n");

test("an old task page is taken over by two devices at once, while an old device goes on writing it", async () => {
  const world = new World(2), hub = new Hub(world), [mac, mini] = [new Device(world, modules, "ada"), new Device(world, modules, "ben")] as const;
  await mac.open(); await mini.open();
  const meet = async (): Promise<void> => { for (const device of [mac, mini, mac, mini]) { await world.finish(hub.meet(device, "sync")); await world.finish(device.orbit.still()); } };
  const take = async (page: string): Promise<number[]> => { const taken = []; for (const device of [mac, mini]) taken.push((await world.finish(device.orbit.me.call(takeOverTasks, { page }))).out.taken); return taken; };
  deepStrictEqual(await take(oldPage([[1, "todo", "Plan"], [2, "in-progress", "Build", "2027-01-10"], [3, "done", "Ask"]])), [3, 3]);
  await meet();
  const row = (device: Device, n: number): unknown[] => { const task = device.orbit.store.table(tasks).get(uuid(n))!; return [task.title, task.status, task.due, task.people]; };
  for (const device of [mac, mini]) {
    deepStrictEqual([1, 2, 3].map(n => row(device, n)), [["Plan", "open", undefined, ["ada"]], ["Build", "doing", "2027-01-10", ["ada"]], ["Ask", "done", undefined, ["ada"]]]);
    deepStrictEqual([1, 2, 3].flatMap(n => device.orbit.store.table(tasks).rivals(uuid(n))), [], "two devices that take over agree");
  }
  await world.finish(mac.orbit.me.call(changeTask, { id: uuid(1), title: "Plan it well" }));
  await meet();
  deepStrictEqual(await take(oldPage([[1, "done", "Plan"], [2, "in-progress", "Build", "2027-01-10"], [3, "done", "Ask"], [4, "todo", "New on the old Mac"]])), [2, 2]);
  await meet();
  for (const device of [mac, mini]) deepStrictEqual([row(device, 1), row(device, 4)], [["Plan it well", "done", undefined, ["ada"]], ["New on the old Mac", "open", undefined, ["ada"]]], "both the new title and the old device's tick are there");
  deepStrictEqual(await take(oldPage([[1, "done", "Plan"], [4, "todo", "New on the old Mac"]])), [0, 0], "nothing is taken twice");
});
