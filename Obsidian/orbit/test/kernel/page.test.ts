import { deepStrictEqual, ok, strictEqual } from "node:assert";
import { test } from "node:test";
import { changeTask, createTask, deleteTask, tasks } from "../kit/world/contracts/tasks.ts";
import type { Orbit, Rec } from "../../src/kernel/index.ts";
import { region } from "../kit/world/shared/page.ts";
import { takeOver } from "../kit/world/shared/take-over.ts";
import { modules } from "../kit/world/modules/index.ts";
import { INTRO, taskPage } from "../kit/world/modules/tasks/page.ts";
import { Hub, type Merge } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";

const SEEDS = Math.ceil(25 * Number(process.env["ORBIT_MORE"] ?? 1)), FROM = Number(process.env["ORBIT_FROM"] ?? 1);
const garble: Merge = (_, ours, theirs, world) => {
  const [a, b] = [ours.trimEnd().split("\n").slice(1, -1), theirs.trimEnd().split("\n").slice(1, -1)];
  return ours.split("\n")[0] + "\n" + Array.from({ length: Math.max(a.length, b.length) }, (_, i) => {
    const [x = "", y = ""] = [a[i], b[i]], cut = world.below(Math.min(x.length, y.length) + 1);
    return world.pick([x, y, x.slice(0, cut) + y.slice(cut), y.slice(0, cut) + x.slice(cut)]);
  }).join("\n") + "\n<!-- orbit:end -->\n";
};
const wanted = async ({ store }: Orbit): Promise<string[]> => {
  const rows = [...store.table(tasks).all()] as Rec<typeof tasks>[];
  const texts = await store.archive.texts(tasks, rows.filter(r => r.body.length).map(r => r.id), "body");
  return taskPage(rows, texts);
};

for (const kind of ["git", "sync", "cloud"] as const) test(`tasks can be read without Orbit: the page tells the records again on every device, however its merges garble it (${kind})`, { tags: ["store.projection-warning"] }, async context => {
  let garbled = 0, written = 0;
  for (let seed = FROM; seed < FROM + SEEDS; seed++) {
    const world = new World(seed), hub = new Hub(world, garble), devices = ["ada", "ben"].map(person => new Device(world, modules, person)), ids: string[] = [];
    for (const device of devices) { device.replaceEdited = true; await device.open(); await world.finish(device.orbit.part("tasks").start()); }
    for (let i = 0; i < 12; i++) {
      const device = world.pick(devices), { me, store } = device.orbit, id = world.pick(ids), here = id !== undefined && store.table(tasks).get(id) !== undefined;
      if (!here) ids.push((await world.finish(me.call(createTask, { title: `Task ${i}`, people: [device.person], ...(i % 3 ? {} : { body: `Line one of ${i}\nLine two` }) }))).out.id);
      else {
        const saw = { expect: store.table(tasks).revision(id!) };
        await world.finish(world.pick([
          () => me.call(changeTask, { id: id!, status: world.pick(["open", "doing", "done"] as const) }, saw),
          () => me.call(changeTask, { id: id!, title: `Task ${i}` }, saw),
          () => me.call(deleteTask, { id: id! }, saw),
        ])());
      }
      if (world.random() < 0.4) await world.finish(hub.meet(world.pick(devices), kind));
    }
    for (let i = 0; i < 5; i++) for (const device of devices) { await world.finish(hub.meet(device, kind)); await world.run(); }
    garbled += hub.clashes.length;
    deepStrictEqual(hub.clashes.filter(name => name !== "Tasks.md"), []);
    for (const device of devices) {
      const page = device.disk.peek("Tasks.md")!, lines = await world.finish(wanted(device.orbit));
      strictEqual(page, region(lines) + "\n", `${kind}, seed ${seed}: ${device.person}`);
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

test("what a person types into the page without Orbit stays in it, and a note with checkboxes is left alone", { tags: ["store.projection-warning"] }, async () => {
  const world = new World(1), mac = new Device(world, modules), note = "- [ ] buy milk\n- [x] 📅 2026-12-29 call Ada\n";
  mac.disk.put("Diary.md", note);
  const orbit = await mac.open();
  await world.finish(orbit.me.call(createTask, { title: "First" }));
  await world.run();
  const page = mac.disk.peek("Tasks.md")!;
  ok(page.includes(INTRO) && page.includes("- [ ] First ^t-"), page);
  const changed = "before\r\n" + page.replace("- [ ] First", "- [x] First").replace("## Open", "## Open\n\nAsk Ben about this one") + "after\r\n";
  mac.disk.put("Tasks.md", changed);
  await world.finish(orbit.me.call(createTask, { title: "Second" }));
  await world.run();
  deepStrictEqual(mac.reviews, ["Tasks.md"]);
  strictEqual(mac.disk.peek("Tasks.md"), changed);
  mac.replaceEdited = true;
  mac.disk.put("Tasks.md", changed.replace("Ask Ben", "Ask Ada"));
  await world.run();
  const now = mac.disk.peek("Tasks.md")!;
  ok(now.includes("- [ ] First ^t-") && now.includes("- [ ] Second ^t-"));
  ok(now.startsWith("before\r\n") && now.endsWith("after\r\n"));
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
  const previous = new Map<string, string>();
  const take = async (page: string): Promise<number[]> => {
    const taken = [];
    for (const device of [mac, mini]) taken.push((await world.finish(takeOver(device.orbit.me, page, previous))).out.taken);
    for (const batch of mac.disk.names("log")) for (const line of mac.disk.peek(batch)!.trim().split("\n"))
      for (const change of JSON.parse(line).do ?? []) if (change.old) previous.set(change.id, change.old.sum);
    return taken;
  };
  deepStrictEqual(await take(oldPage([[1, "todo", "Plan"], [2, "in-progress", "Build", "2027-01-10"], [3, "done", "Ask"]])), [3, 3]);
  await meet();
  const row = (device: Device, n: number): unknown[] => { const task = device.orbit.store.table(tasks).get(uuid(n))!; return [task.title, task.status, task.due, task.people]; };
  for (const device of [mac, mini]) {
    deepStrictEqual([1, 2, 3].map(n => row(device, n)), [["Plan", "open", null, ["ada"]], ["Build", "doing", "2027-01-10", ["ada"]], ["Ask", "done", null, ["ada"]]]);
    deepStrictEqual([1, 2, 3].flatMap(n => device.orbit.store.table(tasks).rivals(uuid(n))), [], "two devices that take over agree");
  }
  await world.finish(mac.orbit.me.call(changeTask, { id: uuid(1), title: "Plan it well" }));
  await meet();
  deepStrictEqual(await take(oldPage([[1, "done", "Plan"], [2, "in-progress", "Build", "2027-01-10"], [3, "done", "Ask"], [4, "todo", "New on the old Mac"]])), [2, 2]);
  await meet();
  for (const device of [mac, mini]) deepStrictEqual([row(device, 1), row(device, 4)], [["Plan it well", "done", null, ["ada"]], ["New on the old Mac", "open", null, ["ada"]]], "both the new title and the old device's tick are there");
  deepStrictEqual(await take(oldPage([[1, "done", "Plan"], [4, "todo", "New on the old Mac"]])), [0, 0], "nothing is taken twice");
});
