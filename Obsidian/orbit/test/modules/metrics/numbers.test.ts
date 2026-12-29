import { listMetrics, type Asked } from "../../../src/contracts/metrics.ts";
import { createTask, finishSeen, finishTask, tasks } from "../../../src/contracts/task.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device as TeamDevice, taskModules } from "../task/fixture.ts";
import type { Day } from "../../../src/kernel/index.ts";
import { writingOf } from "../../../src/modules/metrics/writing.ts";
import { days, metricsModule, updateDays, type DayCount, type NoteDay } from "../../../src/contracts/metrics.ts";
import { Device, World } from "../../kit/world/world.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { scores } from "../../../src/contracts/metrics.ts";
import { dayScoreOf, scoreOf, scoreSeries } from "../../../src/modules/metrics/score.ts";

test("dev.23 caps each day before summing and awards half the points at one quarter of the target", () => {
  const table = [{ ...scores.solo[0], weight: 30, daily: 100, full: 700 }];
  const result = scoreOf([{ "metrics.words": 500 }, { "metrics.words": 50 }], table);
  assert.deepEqual(result.parts[0], { id: "writing", amount: 550, counted: 150, week: 525, points: 30 * Math.sqrt(0.75) });
  assert.equal(dayScoreOf({ "metrics.words": 35 }, table), 50);
  assert.equal(dayScoreOf({ "metrics.words": 1000 }, table), 85);
});

test("daily scores redistribute rhythm points and rolling scores include six days before the first day shown", () => {
  const work = { "metrics.words": 1250, "metrics.active-days": 1 };
  assert.equal(dayScoreOf(work, scores.solo), 47);
  assert.equal(dayScoreOf({ "metrics.active-days": 1 }, scores.team), 0);
  const result = scoreSeries([work, {}, {}, {}, {}, {}, {}, {}, null], scores.team, 6);
  assert.deepEqual(result.days, [0, 0, null]);
  assert.deepEqual(result.rolling, [22, 0, null]);
  assert.equal(scoreOf([work, {}, {}, {}, {}, {}, {}], scores.solo).total, 27);
});

const metrics = { of: metricsModule, load: () => import("../../../src/modules/metrics/index.ts") };
const day = "2026-12-29";
const counted = (notes: Record<string, NoteDay>, date: Day = day) => ({ day: date, from: "counted" as const, notes });

test("one row per device, day and privacy; replace named notes, cap at 500 and never append twice", { tags: ["metrics.incremental"] }, async () => {
  const world = new World(9), device = new Device(world, [metrics]), orbit = await device.open();
  const update = (notes: Record<string, NoteDay>, apart = false) => world.finish(orbit.me.call(updateDays, { days: [counted(notes)], private: apart }));
  await update({ first: { own: 800 }, second: { agent: 600 } });
  await update({ first: { own: 700 } });
  await update({ secret: { own: 1 } }, true);
  const rows = () => [...orbit.me.all(days)], row = () => rows().find(one => !one.$.private)!;
  assert.equal(rows().length, 2);
  assert.equal(rows().find(one => one.$.private)?.notes.secret?.own, 1);
  assert.deepEqual([row().notes.first?.own, row().notes.second?.agent], [700, 600]);
  const more = Object.fromEntries(Array.from({ length: 501 }, (_, i) => ["n" + i, { own: i + 1 }]));
  await update(more);
  assert.equal(Object.keys(row().notes).length, 500);
  assert.deepEqual([row().rest?.notes, row().rest?.own, row().notes.n3?.own], [3, 6, 4]);
  const revision = row().$.revision;
  await update(more);
  assert.deepEqual(row().$.revision, revision);
  await update({ larger: { own: 900 } });
  assert.equal(row().notes.n3, undefined);
  assert.equal(row().rest?.own, 10);
  await device.close();
});

function row(date: Day, person: string, notes: Record<string, NoteDay>, extra: Partial<DayCount> = {}, apart = false) {
  return { ...counted(notes, date), $: { made: { by: { person } }, private: apart }, ...extra } as DayCount;
}
const mine = { me: "me", device: "phone", who: "me" };
test("devices add and Git wins as a whole only when larger; private entries stay with their author", () => {
  const rows = [
    row(day, "me", { a: { own: 20 }, b: { own: 6, ownCut: 2 } }),
    row(day, "me", { a: { own: 15 }, b: { agent: 3 } }),
    row(day, "me", { a: { own: 30 }, b: { own: 10, agent: 2 } }, { from: "git" }),
    row(day, "me", { secret: { own: 1 } }, {}, true), row(day, "else", { unseen: { own: 100 } }, {}, true),
  ];
  const own = writingOf(rows, mine).days.get(day)!.get("me")!;
  assert.deepEqual([own.values["metrics.words"], own.values["metrics.words-cut"], own.values["metrics.agent-words"], own.notes.size], [46, undefined, 2, 3]);
  const team = writingOf(rows, { ...mine, who: "everyone" }).days.get(day)!;
  assert.deepEqual([team.size, team.get("me")!.values["metrics.words"]], [1, 45]);
});

test("only the largest outside report counts and not within seven days of a writer; sync only fills an otherwise unreported day", () => {
  const arrived = { notes: 2, words: 5, cut: 1 };
  const rows = [
    row("2026-12-21", "other", { a: { agent: 7 } }), row("2026-12-22", "other", { b: { ownCut: 9 } }),
    row(day, "me", { b: { outside: 30 }, a: { outside: 2 } }, { arrived }),
    row(day, "me", { a: { outside: 3 } }), row("2026-12-30", "me", {}, { arrived }),
  ];
  const written = writingOf(rows.reverse(), mine);
  assert.equal(written.days.get(day)!.get("me")!.values["metrics.outside-words"], 3);
  assert.equal(written.days.get("2026-12-30")!.get("me")!.values["metrics.outside-words"], 5);
});

test("old counts keep their own dates and the gap before a restart is unknown, not a string of zeroes", () => {
  const result = writingOf([
    row("2026-12-24", "me", {}, { from: "old", counts: { "task.done": 2 }, estimated: true }),
    row(day, "me", {}, { since: "2026-12-29T05:00:00Z" }),
  ], mine);
  assert.equal(result.days.get("2026-12-24")!.get("me")!.values["task.done"], 2);
  assert.equal(result.from, "2026-12-24");
  assert.deepEqual(["2026-12-23", "2026-12-24", "2026-12-28", day].map(d => result.covered(d)), [false, true, false, true]);
});

const ask: Asked = { days: 7, metrics: ["metrics.words", "metrics.notes", "task.done", "task.open", "metrics.active-days", "metrics.vault-notes"], also: ["days", "now", "score"] };
test("two devices and an agent after restart get the same week, previous week, distinct notes and completions", { tags: ["metrics.agent-read", "metrics.completed"] }, async () => {
  const world = new World(8), hub = new Hub(world);
  world.now = new Date(2026, 11, 29, 12).getTime();
  const a = new Device(world, [...taskModules, metrics]), b = new Device(world, [...taskModules, metrics]);
  for (const device of [a, b]) await device.open();
  const me = a.orbit.me;
  await world.finish(me.call(updateDays, { days: [counted({ a: { own: 12 } }, "2026-12-16"), counted({ a: { own: 10 } }, "2026-12-28"), counted({ a: { own: 21 } })] }));
  await world.finish(b.orbit.me.call(updateDays, { days: [counted({ a: { own: 4 } })] }));
  const { out: { tasks: [key] } } = await world.finish(me.call(createTask, { title: "Print" }));
  const finish = finishSeen([me.get(tasks, key!)!]);
  await world.finish(me.call(finishTask, finish.input, { ...finish.options, press: a.orbit.press() }));
  for (const device of [a, b, a]) { await world.finish(hub.meet(device, "git")); await world.run(); }
  const read = (device: Device) => world.finish(device.orbit.me.call(listMetrics, ask)).then(r => r.out);
  const answer = await read(a);
  assert.deepEqual(answer.figures.map(f => [f.metric, f.value, f.before]), [
    ["metrics.words", 35, 12], ["metrics.notes", 1, 1], ["task.done", 1, 0], ["metrics.active-days", 2, 1],
  ]);
  assert.deepEqual(answer.days?.slice(-2), ["2026-12-28", day]);
  assert.deepEqual(answer.figures[0]?.days, [0, 0, 0, 0, 0, 10, 25]);
  assert.deepEqual(answer.now?.map(f => [f.metric, f.n]), [["task.open", 0]]);
  assert.deepEqual(await read(b), answer);
  await b.close();
  await b.open();
  const agent = b.orbit.as({ person: b.person, agent: { id: "alphaino" } }, "agent");
  assert.deepEqual((await world.finish(agent.call(listMetrics, ask))).out, answer);
  await b.close(); await a.close();
});

test("team totals and source reads exclude private writing and single-person queries are off by default", async () => {
  const world = new World(9), device = new TeamDevice(world, [metrics], "alice", { privacy: { tell() {} } }), orbit = await device.open();
  await world.finish(orbit.me.call(updateDays, { days: [counted({ hidden: { own: 70 } })], private: true }));
  const input: Asked = { days: 2, to: day, metrics: ["metrics.words"], also: ["people", "days"] };
  const team = (await world.finish(orbit.me.call(listMetrics, input))).out;
  assert.equal(team.people, undefined);
  assert.deepEqual(team.figures[0]?.days, [null, null]);
  const own = (await world.finish(orbit.me.call(listMetrics, { ...input, who: "me" }))).out;
  assert.deepEqual(own.figures[0]?.days, [null, 70]);
  assert.equal(own.before, null);
  await assert.rejects(world.finish(orbit.me.call(listMetrics, { ...input, who: "bob" })), { code: "not-by-member" });
  await device.close();
});
