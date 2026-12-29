import { days, metricsModule, updateDays, type NoteDay } from "../../../src/contracts/metrics.ts";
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
const counted = (notes: Record<string, NoteDay>, date = day) => ({ day: date, from: "counted" as const, notes });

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
  await device.close();
});
