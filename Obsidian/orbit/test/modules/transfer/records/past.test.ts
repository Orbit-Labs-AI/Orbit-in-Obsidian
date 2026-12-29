import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { OldDevice } from "../../../../src/contracts/old-records.ts";
import { countKey, days, noteKey, oldCountWriter, updateDays, type DayCount } from "../../../../src/contracts/metrics.ts";
import type { Day } from "../../../../src/kernel/index.ts";
import { World } from "../../../kit/world/world.ts";
import { Hub } from "../../../kit/world/carriers.ts";
import { localDay } from "../../../../src/shared/day.ts";
import { setup } from "./work.ts";

const local = "22222222-2222-4222-8222-000000000001";
const first = "2026-09-02" as Day;
const path = "Docs/学习计划.md";
const history = "Collaboration/log/history/2026-09/";
const record = (n: number, action: string, fields: object = {}) => ({
  schema: 1, id: "b5000000-0000-4000-8000-" + String(n).padStart(12, "0"), observedBy: "linwei", actor: "chenmo",
  action, at: `2026-09-02T09:${String(n).padStart(2, "0")}:00.000Z`, ...fields,
});
const total = (rows: DayCount[], key: string) => rows.reduce((sum, row) => sum + (row.counts[key] ?? 0), 0);

test("aged ids and dev.23 completed actions use only matching intents, even out of order", { tags: ["metrics.incremental"] }, async t => {
  const { files, device, orbit, run } = await setup("team-dev23-aged", undefined, "linwei", false, ["metrics"]);
  t.after(() => device.close());
  for (const [i, action] of ["create-task", "accept-candidate", "task-update", "tasks-api-toggle"].entries()) {
    const taskId = "a1000000-0000-4000-8000-00000000000" + (i + 1);
    const intent = record(2 * i, action + "-intent", { taskId, ...i < 2 ? { after: { status: "todo" } } : { patch: { status: "done" } } });
    const end = record(2 * i + 1, action + "-completed", { taskId, intent: intent.id });
    for (const row of [end, intent]) files.set(history + row.id + ".json", Buffer.from(JSON.stringify(row)));
  }
  const anonymous = record(19, "completed", { actor: null, ids: ["a1000000-0000-4000-8000-000000000099"] });
  files.set(history + anonymous.id + ".json", Buffer.from(JSON.stringify(anonymous)));
  await run();
  const rows: DayCount[] = [...orbit.me.all(days)];
  equal(total(rows.filter(row => row.day === first && !row.$.made.by), "task.done"), 1);
  equal(total(rows.filter(row => row.day === "2026-06-20"), "task.done"), 1);
  const now = rows.filter(row => row.day === first && row.$.made.by?.person === "chenmo");
  deepStrictEqual([total(now, "task.created"), total(now, "task.done")], [2, 2]);
});

test("Personal daily totals already include tasks from other devices and use the local day", { tags: ["metrics.incremental"] }, async t => {
  const { files, host, device, orbit, run } = await setup("personal-0.0.12", undefined, "me", false, ["metrics"]);
  t.after(() => device.close());
  const at = new Date(2026, 8, 2, 1).toISOString();
  const file = [...files.keys()].find(name => name.endsWith("/" + local + ".jsonl") && name.includes("/history/"))!;
  files.set(file, Buffer.from(files.get(file)!.toString().replace("2026-09-02T09:00:00.000Z", at)));
  Object.assign(host, { device: { ...personal, file: async () => JSON.stringify({ version: 2, days: { [localDay(at)]: { pages: {}, tasks: { created: 2, completed: 1 } } } }) } });
  await run();
  const rows: DayCount[] = [...orbit.me.all(days)].filter(row => row.day === first || row.day === "2026-09-01");
  deepStrictEqual([total(rows, "task.created"), total(rows, "task.done")], [2, 1]);
  equal(rows.some(row => row.day !== first), false);
});

test("damaged packs and loose history are reported, with Personal lines in the private report only", { tags: ["metrics.incremental"] }, async t => {
  for (const store of ["team-dev23", "personal-0.0.12"]) {
    const { files, device, reports, run } = await setup(store, undefined, "linwei", false, ["metrics"]);
    t.after(() => device.close());
    const solo = store.startsWith("personal");
    const bad = solo ? ["Orbit/data/history/2026-09/" + local + ".jsonl"] : [history + "bad.json", "Collaboration/log/packs/history/bad.json"];
    for (const p of bad) files.set(p, Buffer.from("{broken"));
    await run();
    const top = reports.at(-1)!, result = solo ? top.private! : top;
    equal(result.counts.find(row => row.kind === "metrics.days")?.unread, bad.length);
    for (const p of bad) ok(result.remarks.some(row => row.path === p && row.words === "{broken"));
    if (solo) equal(top.remarks.some(row => row.words === "{broken"), false);
  }
});

test("a maintainer missing a history file cannot lower the synchronized daily counts", { tags: ["metrics.incremental"] }, async t => {
  const world = new World(), hub = new Hub(world);
  const firstDevice = await setup("team-dev23", world, "linwei", false, ["metrics"]);
  const second = await setup("team-dev23", world, "chenmo", false, ["metrics"]);
  for (const side of [firstDevice, second]) {
    t.after(() => side.device.close());
    for (const n of side === firstDevice ? [1, 2] : [1]) {
      const id = "a1000000-0000-4000-8000-00000000000" + n;
      const change = record(n, "task-updated", { before: [{ id, status: "todo" }], after: [{ id, status: "done" }] });
      side.files.set(history + change.id + ".json", Buffer.from(JSON.stringify(change)));
    }
  }
  await firstDevice.run();
  for (const side of [firstDevice, second]) await world.finish(hub.meet(side.device, "sync"));
  await second.run();
  for (const side of [second, firstDevice]) await world.finish(hub.meet(side.device, "sync"));
  for (const side of [firstDevice, second]) equal(total([...side.orbit.me.all(days)].filter(row => row.day === first), "task.done"), 2);
});

test("a day may omit mentions, but a named mention is stored as a number rather than a second map", { tags: ["metrics.incremental"] }, async t => {
  const { device, orbit, world, run } = await setup("team-dev23", undefined, "linwei", false, ["metrics"]);
  t.after(() => device.close());
  await run();
  equal(updateDays.input.check({ days: [{ day: first, from: "counted", notes: {} }] }).ok, true);
  const key = countKey(first, "old", "linwei", local);
  const record = { from: "team:metrics", place: "Collaboration/log/history", made: { by: { person: "linwei" } },
    values: { day: first, from: "old", notes: {}, mentions: { chenmo: 3 } } };
  await world.finish(orbit.me.call(oldCountWriter.team, { key, record }, { press: orbit.press() }));
  equal(orbit.me.get(days, key)?.mentions.chenmo, 3);
});

const personal: OldDevice = {
  edition: "personal", login: null, ids: [local], activityDevice: local, entries: () => ({}), list: async () => [],
  async file(plugin, name) {
    equal(plugin, "orbit-notify");
    equal(name, `activity/${local}/stats/days.json`);
    return JSON.stringify({ version: 2, days: {
      [first]: { day: first, pages: { [path]: [40, 8, 0, 0, 5], "Archive/Outside.md": [0, 0, 38, 2, 8] }, local: { changes: 2 }, outside: { changes: 1 }, files: 1, tasks: { created: 1 }, reviews: { approved: 1 } },
    } });
  },
};

test("a second Personal device reading shared task history cannot clear the first device's writing and reviews", { tags: ["metrics.incremental"] }, async t => {
  const world = new World(), hub = new Hub(world);
  const a = await setup("personal-0.0.12", world, "me", false, ["metrics"]);
  const b = await setup("personal-0.0.12", world, "me", false, ["metrics"]);
  for (const side of [a, b]) t.after(() => side.device.close());
  Object.assign(a.host, { device: personal });
  await a.run();
  for (const side of [a, b]) await world.finish(hub.meet(side.device, "sync"));
  await b.run();
  for (const side of [b, a]) await world.finish(hub.meet(side.device, "sync"));
  for (const { orbit } of [a, b]) {
    const rows: DayCount[] = [...orbit.me.all(days)].filter(row => row.day === first);
    equal(rows.reduce((n, row) => n + (row.notes[noteKey(path)]?.own ?? 0), 0), 40);
    equal(total(rows, "review.approved"), 1);
    equal(rows.reduce((n, row) => n + (row.changes ?? 0), 0), 3);
    equal(rows.reduce((n, row) => n + (row.attachments ?? 0), 0), 1);
  }
});

test("an authored completion and somebody else's observation of it count only once for that task and day", { tags: ["metrics.incremental"] }, async t => {
  const { files, device, orbit, run } = await setup("team-dev23", undefined, "linwei", false, ["metrics"]);
  t.after(() => device.close());
  const id = "a1000000-0000-4000-8000-000000000099";
  const intent = record(1, "task-update-intent", { taskId: id, patch: { status: "done" } });
  const complete = record(2, "task-update-completed", { taskId: id, intent: intent.id });
  const observed = record(3, "source-observation", { actor: null, before: [{ id, values: { status: "todo" } }], after: [{ id, values: { status: "done" } }] });
  for (const row of [observed, complete, intent]) files.set(history + row.id + ".json", Buffer.from(JSON.stringify(row)));
  await run();
  const rows: DayCount[] = [...orbit.me.all(days)].filter(row => row.day === first);
  equal(total(rows, "task.done"), 1);
  equal(rows.find(row => row.counts["task.done"])?.$.made.by?.person, "chenmo");
});

test("daily counts from Team keep the actor rather than the observer, including a packed completion only once", { tags: ["metrics.incremental"] }, async t => {
  const { files, device, orbit, run, reports } = await setup("team-dev23", undefined, "linwei", false, ["metrics"]);
  t.after(() => device.close());
  const pack = [...files.keys()].find(p => p.includes("/packs/history/") && !p.endsWith(".index.json"))!;
  const row = JSON.parse(files.get(pack)!.toString()).records[1];
  row.actor = "chenmo";
  files.set(pack, Buffer.from(JSON.stringify({ ...JSON.parse(files.get(pack)!.toString()), records: [row] })));
  files.set("Collaboration/log/history/2026-08/" + row.id + ".json", Buffer.from(JSON.stringify(row)));
  await run(); await run();
  const matches: DayCount[] = [...orbit.me.all(days)].filter(day => day.counts?.["task.done"]);
  equal(matches.length, 1, JSON.stringify(reports.at(-1)?.remarks.filter(r => r.id?.startsWith("count:")).map(r => [r.is,r.says.en]).slice(0,2)));
  const [finished] = matches;
  deepStrictEqual([finished?.day, finished?.from, finished?.$.made.by?.person, finished?.counts?.["task.done"]], ["2026-08-25", "old", "chenmo", 1]);
});

test("Personal's days.json and history give one private count per device and day, with no paths or titles", { tags: ["metrics.incremental"] }, async t => {
  const { host, device, orbit, run, reports } = await setup("personal-0.0.12", undefined, "me", false, ["metrics"]);
  t.after(() => device.close());
  Object.assign(host, { device: personal });
  await run(); await run();
  const row: DayCount | undefined = orbit.me.get(days, countKey(first, "old", "me", local, true));
  const history = orbit.me.get(days, countKey(first, "old", "me", local));
  equal(history?.counts["task.created"], 1);
  equal(row?.counts["task.created"], undefined);
  ok(row, JSON.stringify(reports.at(-1)?.private?.remarks.filter(r => r.id?.startsWith("count:")).map(r => [r.is,r.says.en]).slice(0,2)));
  equal(row.$.private, true);
  deepStrictEqual([row.from, row.$.made.by?.person, row.changes, row.attachments, row.counts?.["review.approved"]], ["old", "me", 3, 1, 1]);
  const own = row.notes[noteKey(path)]!;
  deepStrictEqual([own.own, own.ownCut, own.is, row.notes[noteKey("Archive/Outside.md")]?.outside], [40, 8, "new", 38]);
  equal(JSON.stringify(row).includes("学习计划"), false);
  equal([...orbit.me.all(days)].filter(day => day.day === first && Object.keys(day.notes).length).length, 1);
});
