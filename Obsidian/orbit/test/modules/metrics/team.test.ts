import assert from "node:assert/strict";
import { test } from "node:test";
import { withdraw } from "../../../src/contracts/decision.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { byMember, days as daysCollection, listMetrics, metricsModule, noteKey, shareWriting, updateDays, type Asked } from "../../../src/contracts/metrics.ts";
import { updateSettings, type Day } from "../../../src/kernel/index.ts";
import { localDay } from "../../../src/shared/day.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { desk } from "../decision/fixture.ts";
import { Device } from "../task/fixture.ts";

const day = "2026-12-29", story = (own: number, date: typeof day | "2026-12-23" = day) =>
  ({ day: date, from: "counted" as const, notes: { paper: { own } } });
const query: Asked = { days: 7, to: day, metrics: ["metrics.words"], also: ["people", "score", "days", "hours"] };

async function two() {
  const world = new World(4), hub = new Hub(world);
  const module = { of: metricsModule, load: () => import("../../../src/modules/metrics/index.ts") };
  const guard = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
  const a = new Device(world, [module, guard], "ann", { privacy: { tell() {} } }), b = new Device(world, [module, guard], "bob", { privacy: { tell() {} } });
  const ann = await a.open(), bob = await b.open();
  ann.setRole("maintainer");
  const meet = async () => { for (const one of [a, b, a, b]) await world.finish(hub.meet(one, "git")); };
  await world.finish(ann.part(guardModule.id).start());
  await world.finish(bob.part(guardModule.id).start());
  await world.finish(ann.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: ann.press() }));
  await meet();
  const allow = (allowed: boolean) => world.finish(ann.me.call(updateSettings, { for: "team", set: { [byMember.id]: allowed } }, { press: ann.press() }));
  const close = async () => { await a.close(); await b.close(); };
  return { world, ann, bob, meet, allow, close };
}

test("a person or device override cannot grant access to team figures", { tags: ["metrics.member-scope"] }, async () => {
  const { world, bob, close } = await two();
  for (const layer of ["person", "device"] as const) {
    await assert.rejects(world.finish(bob.me.call(updateSettings, { for: layer, set: { [byMember.id]: true } }, { press: bob.press() })), { code: "invalid" });
    await assert.rejects(world.finish(bob.me.call(listMetrics, { ...query, who: "ann" })), { code: "not-by-member" });
  }
  await close();
});

test("members and agents see the same totals; a late arrival has only one day in the average and revocation applies everywhere", { tags: ["metrics.ranking", "metrics.score-population"] }, async () => {
  const { world, ann, bob, meet, allow, close } = await two();
  await world.finish(ann.me.call(updateDays, { days: [story(0, "2026-12-23"), story(110)] }));
  await world.finish(bob.me.call(updateDays, { days: [story(110)] }));
  await meet();
  const agent = bob.as({ person: "bob", agent: { id: "alphaino" } }, "agent"), cli = bob.as({ person: "bob" }, "cli");
  const read = (who: string) => ({ ...query, who });
  const total = (await world.finish(bob.me.call(listMetrics, query))).out;
  assert.deepEqual([total.figures[0]?.value, total.hours, total.people, total.coverage.people], [220, undefined, undefined, { of: 2, counted: 2 }]);
  for (const caller of [bob.me, agent, cli]) await assert.rejects(world.finish(caller.call(listMetrics, read("ann"))), { code: "not-by-member" });
  await allow(true); await meet();
  const all = (await world.finish(agent.call(listMetrics, query))).out;
  const scores = all.people!.map(one => one.score!);
  assert.deepEqual(all.people!.map(one => [one.person, one.since]), [["bob", day], ["ann", "2026-12-23"]]);
  assert.ok(scores[0]! > scores[1]!);
  assert.equal(total.score!.total, Math.round((scores[0]! + scores[1]!) / 2));
  assert.equal((await world.finish(agent.call(listMetrics, read("ann")))).out.figures[0]?.value, 110);
  await allow(false); await meet();
  await assert.rejects(world.finish(agent.call(listMetrics, read("ann"))), { code: "not-by-member" });
  await close();
});

test("stopping sharing leaves the new day's writing private, reports only a coverage count and does not reveal the writer", { tags: ["metrics.team-facts", "metrics.member-scope"] }, async () => {
  const { world, ann, bob, meet, close } = await two();
  await world.finish(ann.me.call(updateDays, { days: [story(12)] }));
  await world.finish(bob.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: bob.press() }));
  await world.finish(bob.me.call(updateDays, { days: [story(1000)] }));
  await meet();
  const total = (await world.finish(ann.me.call(listMetrics, query))).out;
  assert.equal(total.figures[0]?.value, 12);
  assert.deepEqual(total.coverage.people, { of: 2, counted: 1 });
  assert.doesNotMatch(JSON.stringify(total), /bob/);
  const own = (await world.finish(bob.me.call(listMetrics, { ...query, who: "me" }))).out;
  assert.equal(own.figures[0]?.value, 1000);
  await close();
});

test("revoking writing sharing withdraws already stored day rows from team sums and keeps them only in the writer's own view", { tags: ["metrics.member-scope"] }, async () => {
  const { world, ann, bob, meet, close } = await two();
  await world.finish(ann.me.call(updateDays, { days: [story(12)] }));
  await world.finish(bob.me.call(updateDays, { days: [story(1000)] }));
  await meet();
  const before = (await world.finish(ann.me.call(listMetrics, query))).out;
  assert.equal(before.figures[0]?.value, 1012);
  await world.finish(bob.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: bob.press() }));
  await meet();
  const total = (await world.finish(ann.me.call(listMetrics, query))).out;
  assert.equal(total.figures[0]?.value, 12);
  assert.deepEqual(total.coverage.people, { of: 2, counted: 1 });
  assert.ok(total.coverage.says.some(one => one.en === "Writing counts are available for 1 of 2 people."));
  assert.doesNotMatch(JSON.stringify(total), /bob/);
  const own = (await world.finish(bob.me.call(listMetrics, { ...query, who: "me" }))).out;
  assert.equal(own.figures[0]?.value, 1000);
  await close();
});

test("same-day writing after resume counts only post-resume words in team and single-member views", { tags: ["metrics.member-scope"] }, async () => {
  const { world, ann, bob, meet, allow, close } = await two();
  const a = noteKey("A.md"), b = noteKey("B.md"), shared = noteKey("Shared.md"), dayD = day;
  await world.finish(ann.me.call(updateDays, { days: [{ day: dayD, from: "counted", notes: { [a]: { own: 10 } } }] }));
  await world.finish(bob.me.call(updateDays, { days: [{ day: dayD, from: "counted", notes: { [b]: { own: 1000 } } }] }));
  await meet();
  const share = (value: boolean) => world.finish(bob.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: value } }, { press: bob.press() }));
  world.now += 60_000;
  await share(false);
  await meet();
  world.now += 60_000;
  await share(true);
  await meet();
  world.now += 60_000;
  await world.finish(bob.me.call(updateDays, { days: [{ day: dayD, from: "counted", notes: { [shared]: { own: 15 } } }] }));
  await allow(true);
  await meet();

  const q: Asked = { days: 7, to: dayD, metrics: ["metrics.words"], also: ["people"] };
  const everyone = (await world.finish(ann.me.call(listMetrics, q))).out;
  const bobListed = everyone.people?.find(p => p.person === "bob")?.figures["metrics.words"] ?? 0;
  const bobAlone = (await world.finish(ann.me.call(listMetrics, { ...q, who: "bob" }))).out;
  assert.equal(bobListed, 15);
  assert.equal(bobAlone.figures[0]?.value, bobListed);
  assert.equal(everyone.figures[0]?.value, 10 + bobListed);
  await close();
});

test("an unstamped complete flush in the cutoff window never publishes pre-switch words", { tags: ["metrics.member-scope"] }, async () => {
  const { world, ann, bob, meet, close } = await two();
  const share = (value: boolean) => world.finish(bob.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: value } }, { press: bob.press() }));
  await share(false);
  await meet();
  await share(true);
  await meet();
  await world.run(world.now + 60_000);
  await world.finish(bob.me.call(updateDays, { days: [{ day, from: "counted", notes: { [noteKey("Late.md")]: { own: 500 } } }], complete: true }, { press: bob.press() }));
  await meet();

  const everyone = (await world.finish(ann.me.call(listMetrics, query))).out;
  assert.equal(everyone.figures[0]?.value ?? 0, 0);
  assert.equal([...bob.me.all(daysCollection)].filter(row => !row.$.private && row.notes[noteKey("Late.md")]).length, 0);
  await close();
});

test("a colleague's view of a resumed member matches the row in the people list and team total", { tags: ["metrics.member-scope"] }, async () => {
  const { world, ann, bob, meet, allow, close } = await two();
  const t0 = new Date(2026, 11, 29, 12, 0, 0).getTime();
  world.now = t0;
  const d1 = localDay(t0) as Day, d2 = localDay(t0 + 86_400_000) as Day;
  await world.finish(ann.me.call(updateDays, { days: [{ day: d1, from: "counted", notes: { a: { own: 12 } } }] }));
  await world.finish(bob.me.call(updateDays, { days: [{ day: d1, from: "counted", notes: { b: { own: 1000 } } }] }));
  await meet();
  const share = (value: boolean) => world.finish(bob.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: value } }, { press: bob.press() }));
  await world.run(t0 + 60_000);
  await share(false);
  await meet();
  await world.run(t0 + 120_000);
  await share(true);
  await meet();
  await world.run(t0 + 86_400_000);
  await world.finish(bob.me.call(updateDays, { days: [{ day: d2, from: "counted", notes: { c: { own: 30 } } }] }));
  await allow(true);
  await meet();

  const asked: Asked = { days: 2, to: d2, metrics: ["metrics.words"], also: ["people"] };
  const everyone = (await world.finish(ann.me.call(listMetrics, asked))).out;
  const bobRow = everyone.people?.find(one => one.person === "bob");
  assert.equal(everyone.figures[0]?.value, 42);
  assert.equal(bobRow?.figures?.["metrics.words"], 30);

  const bobView = (await world.finish(ann.me.call(listMetrics, { ...asked, who: "bob" }))).out;
  assert.equal(bobView.figures[0]?.value, bobRow?.figures?.["metrics.words"]);
  const own = (await world.finish(bob.me.call(listMetrics, { ...asked, who: "me" }))).out;
  assert.equal(own.figures[0]?.value, 1030);
  await close();
});

test("a ballot counts on its casting day and in the pair only until it is withdrawn", { tags: ["metrics.decisions", "metrics.collaboration"] }, async () => {
  const { world, b, start, decision } = await desk();
  await start();
  await b.cast(1);
  const read = async () => (await b.call(listMetrics, { metrics: ["decision.voted"], days: 1, also: ["pairs"] })).out;
  const first = await read();
  assert.equal(first.to, localDay(world.now));
  assert.equal(first.figures[0]?.value, 1);
  assert.deepEqual(first.pairs?.map(one => [one.a, one.b, one.by.vote]), [["ann", "bob", 1]]);
  const shown = await b.get();
  await b.call(withdraw, { decision, wording: shown.wording }, { expect: shown.revision });
  const last = await read();
  assert.deepEqual([last.figures[0]?.value, last.pairs], [0, []]);
});
