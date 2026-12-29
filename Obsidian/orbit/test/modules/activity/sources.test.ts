import assert from "node:assert/strict";
import { test } from "node:test";
import { happened, listActivity, type Found, type HappenedSource } from "../../../src/contracts/activity.ts";
import { createTask } from "../../../src/contracts/task.ts";
import { collection, contract, give, implement, key, maybe, moment, operation, Refusal, shape, writes, type Module } from "../../../src/kernel/index.ts";
import { World } from "../../kit/world/world.ts";
import { desk } from "./fixture.ts";

const quick = { timeout: 45_000 };

test("a source that is slow, broken or incomplete is named and holds up none of the others", { ...quick, tags: ["activity.delivery-retry"] }, async () => {
  const world = new World(10);
  const source = (id: string, read: HappenedSource["read"]): Module => {
    const of = contract({ id, name: { zh: id, en: id }, gives: [give(happened, { id: `${id}.news`, feature: "activity.timeline", data: { name: { zh: id, en: id } } })] });
    return { of, load: async () => ({ default: implement(of, () => ({ gives: { [`${id}.news`]: { read } } }) as never) }) };
  };
  let quickly = false, behind = false;
  const none: Found = { lines: [], end: true, since: null };
  const { me, agent, list } = await desk(world, { more: [
    source("slow", async () => { if (!quickly) await world.pause(5_000); return none; }),
    source("broken", () => { throw new Refusal("off", { zh: "没有网络", en: "There is no network" }); }),
    source("short", () => ({ ...none, since: behind ? new Date(world.now).toISOString() : "2026-12-29T00:00:00.500Z" })),
  ] });
  await me(createTask, { title: "Still here" });
  await world.run(world.now + 1_000);
  const began = world.now, asked = await list({ soon: true });
  assert.deepEqual([asked.lines.map(one => one.title), asked.since, asked.partial], [["Still here"], "2026-12-29T00:00:00.500Z", false], "where a record begins nothing is missing");
  assert.deepEqual(asked.missing.map(({ source, late }) => [source, late]).sort(), [["broken.news", false], ["slow.news", true]]);
  assert.match(asked.missing.find(one => !one.late)!.why, /没有网络|There is no network/);
  assert.ok(world.now - began < 6_000);
  const patient = await agent(listActivity, {});
  assert.deepEqual(patient.missing.map(one => one.source), ["broken.news"], "an agent waits for the slow one");
  quickly = true;
  assert.deepEqual((await list({ soon: true })).missing.map(one => one.source), ["broken.news"]);
  behind = true;
  assert.equal((await list({ soon: true })).partial, true, "what hasn’t arrived yet may belong anywhere in the list");
});

test("what a module keeps on this device alone asks nobody again who reads the log; an act in the log does", { ...quick, tags: ["activity.timeline"] }, async () => {
  const words = { zh: "收据", en: "Receipts" }, rows = collection({ id: "receipt.rows", feature: "activity.timeline", place: "device", key: { receipt: key("receipt") }, fields: { at: maybe(moment()) } });
  const keep = operation({ id: "receipt.keep", feature: "activity.timeline", does: "write", silent: true, agent: "never", name: words, what: words, input: shape({}), writes: [writes(rows, { create: true, fields: ["at"] })] });
  const of = contract({ id: "receipt", name: words, collections: [rows], operations: { keep } });
  const receipts: Module = { of, load: async () => ({ default: implement(of, () => ({ operations: { keep(tx) { tx.create(rows, { at: tx.now }); } } })) }) };
  const world = new World(13), { me, orbit } = await desk(world, { more: [receipts] });
  let answers = 0;
  const stop = orbit.me.answer(listActivity, {}, () => { answers++; });
  await world.run(world.now + 1_000);
  const before = answers;
  await me(keep, {});
  await world.run(world.now + 1_000);
  assert.deepEqual([before > 0, answers - before, [...orbit.me.all(rows)].length], [true, 0, 1]);
  await me(createTask, { title: "In the log" });
  await world.run(world.now + 1_000);
  assert.equal(answers - before, 1);
  stop();
});
