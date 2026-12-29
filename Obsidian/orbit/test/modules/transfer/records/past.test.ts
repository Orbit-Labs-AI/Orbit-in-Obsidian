import { deepStrictEqual, equal, ok } from "node:assert/strict";
import { test } from "node:test";
import type { OldDevice } from "../../../../src/contracts/old-records.ts";
import { countKey, days, noteKey, oldCountWriter, updateDays, type DayCount } from "../../../../src/contracts/metrics.ts";
import type { Day } from "../../../../src/kernel/index.ts";
import { setup } from "./work.ts";

const local = "22222222-2222-4222-8222-000000000001";
const first = "2026-09-02" as Day;
const path = "Docs/学习计划.md";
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
  const row: DayCount | undefined = orbit.me.get(days, countKey(first, "old", "me", local));
  ok(row, JSON.stringify(reports.at(-1)?.private?.remarks.filter(r => r.id?.startsWith("count:")).map(r => [r.is,r.says.en]).slice(0,2)));
  equal(row.$.private, true);
  deepStrictEqual([row.from, row.$.made.by?.person, row.changes, row.attachments, row.counts?.["task.created"], row.counts?.["review.approved"]], ["old", "me", 3, 1, 1, 1]);
  const own = row.notes[noteKey(path)]!;
  deepStrictEqual([own.own, own.ownCut, own.is, row.notes[noteKey("Archive/Outside.md")]?.outside], [40, 8, "new", 38]);
  equal(JSON.stringify(row).includes("学习计划"), false);
  equal([...orbit.me.all(days)].filter(day => day.day === first && Object.keys(day.notes).length).length, 1);
});
