import assert from "node:assert/strict";
import { test } from "node:test";
import {
  counted, days as daysCollection, explainMetric, forecastMetric, getPage, listDefinitions, listMetrics, listPages, metricsModule, myPages, noteKey, pages,
  queryMetric, setPage, shareWriting, updateDays, type Metric, type MetricId, type PageItem,
} from "../../../src/contracts/metrics.ts";
import { comments, threads } from "../../../src/contracts/comment.ts";
import { reviews } from "../../../src/contracts/review.ts";
import { guardModule, privateFolder } from "../../../src/contracts/guard.ts";
import { createTask, finishSeen, finishTask, taskModule, tasks } from "../../../src/contracts/task.ts";
import { contract, give, implement, undo, updateSettings, type By, type Change, type Day, type Of } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { verifiedGit } from "../guard/team-fixtures.ts";
import { metricCatalog } from "../../../src/modules/metrics/catalog.ts";
import { reviewResponses, reviewRounds, type ReviewLike } from "../../../src/modules/metrics/query.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as TeamDevice, taskModules } from "../task/fixture.ts";

const metrics = { of: metricsModule, load: () => import("../../../src/modules/metrics/index.ts") };
const guard = { of: guardModule, load: () => import("../../../src/modules/guard/index.ts") };
const day = "2026-12-29" as Day;
type QueryIn = Of<typeof queryMetric.input>;
const story = (own: number, date: Day = day) => ({ day: date, from: "counted" as const, notes: { [noteKey("paper.md")]: { own } } });

test("all 36 standard metrics are declared once, in both languages, with version, unit, aggregation, splits, sources and visibility", { tags: ["metrics.measure"] }, async () => {
  assert.equal(metricCatalog.length, 36);
  assert.equal(new Set(metricCatalog.map(one => one.metric)).size, 36);
  assert.equal(new Set(metricCatalog.map(one => one.code)).size, 36);
  for (const one of metricCatalog) {
    assert.equal(one.version, 1, one.metric);
    for (const field of [one.name, one.aggregation, one.unit, one.grain, one.visibility, one.formula, one.how]) assert.ok(field.zh.trim() && field.en.trim(), one.metric);
    assert.doesNotMatch(one.formula.en, /\p{Script=Han}/u, one.metric + " formula.en");
    assert.match(one.formula.zh, /\p{Script=Han}/u, one.metric + " formula.zh");
    assert.ok(one.dimensions.length > 0 && one.sources.length > 0, one.metric);
    if (one.available) assert.equal(one.needs, undefined, one.metric);
    else assert.ok(one.needs?.zh.trim() && one.needs?.en.trim(), one.metric);
  }
  assert.deepEqual(metricCatalog.filter(one => one.available).map(one => one.metric), [
    "writing.memberWords", "writing.netWords", "writing.agentWords", "writing.activePages", "collab.activityScore", "collab.activeDaysRatio",
    "collab.networkStrength", "collab.threadResolutionRate", "flow.throughput", "flow.wipCount", "review.firstResponseP50P90", "review.roundsToApproveAvg",
  ]);
  const world = new World(3), device = new Device(world, [metrics]), orbit = await device.open();
  const { out } = await world.finish(orbit.me.call(listDefinitions, {}));
  assert.equal(out.catalog.length, 36);
  assert.ok(out.catalog.some(one => one.metric === "writing.citationHealthRate" && !one.available && one.needs));
  await device.close();
});

const sourceMetrics: readonly Metric[] = [
  { id: "comment.written", name: { zh: "评论", en: "Comments" }, unit: { zh: "条", en: "comments" }, how: { zh: "发出的评论。", en: "Comments written." } },
  { id: "review.requested", name: { zh: "提交审阅", en: "Review requests" }, unit: { zh: "次", en: "reviews" }, how: { zh: "提交审阅的次数。", en: "How often a note was submitted for review." } },
];
const sourceContract = contract({
  id: "metric-source", name: { zh: "测试统计来源", en: "Test metric source" },
  gives: [give(counted, { id: "metric-source.counted", feature: "metrics.team-facts", data: { metrics: sourceMetrics } })],
});
const sourceModule = { of: sourceContract, load: async () => ({ default: implement(sourceContract, () => ({ gives: { "metric-source.counted": { read: () => [], now: () => [] } } })) }) };
const dataContract = contract({ id: "metric-data", name: { zh: "测试统计数据", en: "Test metric data" }, collections: [comments, threads, reviews] });
const dataModule = { of: dataContract, load: async () => ({ default: implement(dataContract, () => ({})) }) };

async function group(names: string[], extra: readonly (typeof metrics)[] = []) {
  const world = new World(4), hub = new Hub(world);
  const devices = names.map(name => new TeamDevice(world, [metrics, guard, ...extra], name, { privacy: { tell() {} } }));
  const orbits = [];
  for (const device of devices) {
    const orbit = await device.open();
    await world.finish(device.orbit.part(guardModule.id).start());
    orbits.push(orbit);
  }
  const first = orbits[0]!;
  first.setRole("maintainer");
  await world.finish(first.me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }, { press: first.press() }));
  const meet = async () => { for (let round = 0; round < 2; round++) for (const device of devices) await world.finish(hub.meet(device, "git")); };
  await meet();
  const close = async () => { for (const device of devices) await device.close(); };
  return { world, devices, orbits, meet, close };
}

test("one value from the same data for the page, the operation, explain and two devices, and no other member's name in it", { tags: ["metrics.measure"] }, async () => {
  const names = ["ann", "bob", "carol", "dan"], { world, orbits, meet, close } = await group(names);
  for (const [i, orbit] of orbits.entries()) await world.finish(orbit.me.call(updateDays, { days: [story((i + 1) * 10)] }));
  await meet();
  const q: QueryIn = { metric: "writing.memberWords", days: 1, to: day };
  const teamA = (await world.finish(orbits[0]!.me.call(queryMetric, { ...q, who: "everyone" }))).out;
  const teamB = (await world.finish(orbits[1]!.me.call(queryMetric, { ...q, who: "everyone" }))).out;
  assert.deepEqual([teamA.state, teamA.value, teamA.numerator, teamA.version, teamA.unit.en], ["known", 100, 100, 1, "words"]);
  assert.deepEqual(teamB, teamA);
  const own = (await world.finish(orbits[0]!.me.call(queryMetric, q))).out;
  assert.equal(own.value, 10);
  const page = (await world.finish(orbits[0]!.me.call(listMetrics, { days: 1, to: day, who: "me", metrics: ["metrics.words"] }))).out;
  assert.equal(page.figures[0]?.value, own.value);
  const teamPage = (await world.finish(orbits[0]!.me.call(listMetrics, { days: 1, to: day, who: "everyone", metrics: ["metrics.words"] }))).out;
  assert.equal(teamPage.figures[0]?.value, teamA.value);
  const explained = (await world.finish(orbits[0]!.me.call(explainMetric, { ...q, who: "everyone" }))).out;
  assert.deepEqual([explained.state, explained.value, explained.numerator, explained.version], ["known", 100, 100, 1]);
  assert.ok(explained.formula.zh.trim() && explained.formula.en.trim());
  for (const one of [teamA, own, explained]) assert.doesNotMatch(JSON.stringify(one), /ann|bob|carol|dan/);
  await close();
});

test("the five states are explicit and the four that are not known never carry 0", { tags: ["metrics.measure"] }, async () => {
  const world = new World(5), device = new Device(world, [metrics]), orbit = await device.open();
  const ask = (metric: MetricId, days: number, extra: Partial<QueryIn> = {}) => world.finish(orbit.me.call(queryMetric, { metric, days, to: day, ...extra })).then(r => r.out);
  const fresh = await ask("collab.activeDaysRatio", 7);
  assert.deepEqual([fresh.state, fresh.value, fresh.denominator], ["no-denominator", null, 0]);
  await world.finish(orbit.me.call(updateDays, { days: [story(7)] }));
  const known = await ask("writing.memberWords", 1);
  assert.deepEqual([known.state, known.value], ["known", 7]);
  const partial = await ask("writing.memberWords", 7);
  assert.deepEqual([partial.state, partial.value, partial.bounds], ["incomplete", null, { min: 7, max: null }]);
  assert.ok(partial.missing.length > 0);
  const off = await ask("flow.throughput", 1);
  assert.deepEqual([off.state, off.value], ["module-off", null]);
  const unknown = await ask("writing.citationHealthRate", 7);
  assert.deepEqual([unknown.state, unknown.value], ["unknown", null]);
  assert.ok(unknown.missing.some(one => one.en.length > 0));
  for (const state of [fresh, partial, off, unknown]) assert.equal(state.value, null);
  await device.close();
});

test("a team total stays hidden for one, two and three people, is known for four, and excludes whoever withdrew", { tags: ["metrics.measure", "metrics.member-scope"] }, async () => {
  for (const size of [1, 2, 3]) {
    const names = ["ann", "bob", "carol"].slice(0, size), { world, orbits, meet, close } = await group(names);
    for (const orbit of orbits) await world.finish(orbit.me.call(updateDays, { days: [story(10)] }));
    await meet();
    const team = (await world.finish(orbits[0]!.me.call(queryMetric, { metric: "writing.memberWords", days: 1, to: day, who: "everyone" }))).out;
    assert.deepEqual([team.state, team.value], ["unknown", null], `${size} people`);
    assert.ok(team.missing.some(one => one.en.includes("Fewer than 4")));
    const own = (await world.finish(orbits[0]!.me.call(queryMetric, { metric: "writing.memberWords", days: 1, to: day }))).out;
    assert.deepEqual([own.state, own.value], ["known", 10]);
    await close();
  }
  const names = ["ann", "bob", "carol", "dan", "eve"], { world, orbits, meet, close } = await group(names);
  for (const [i, orbit] of orbits.entries()) await world.finish(orbit.me.call(updateDays, { days: [story((i + 1) * 10)] }));
  await meet();
  const q: QueryIn = { metric: "writing.memberWords", days: 1, to: day, who: "everyone" };
  const four = await (async () => {
    const all = (await world.finish(orbits[0]!.me.call(queryMetric, q))).out;
    assert.deepEqual([all.state, all.value], ["known", 150]);
    await world.finish(orbits[1]!.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: orbits[1]!.press() }));
    await meet();
    const after = (await world.finish(orbits[0]!.me.call(queryMetric, q))).out;
    assert.deepEqual([after.state, after.value], ["known", 130]);
    assert.doesNotMatch(JSON.stringify(after), /bob/);
    const explained = (await world.finish(orbits[0]!.me.call(explainMetric, q))).out;
    assert.doesNotMatch(JSON.stringify(explained), /bob/);
    await world.finish(orbits[2]!.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: orbits[2]!.press() }));
    await meet();
    const three = (await world.finish(orbits[0]!.me.call(queryMetric, q))).out;
    assert.deepEqual([three.state, three.value], ["unknown", null]);
    return all;
  })();
  assert.equal(four.value, 150);
  const fourNames = ["ann", "bob", "carol", "dan"], fourGroup = await group(fourNames);
  for (const orbit of fourGroup.orbits) await fourGroup.world.finish(orbit.me.call(updateDays, { days: [story(10)] }));
  await fourGroup.meet();
  const fullFour = (await fourGroup.world.finish(fourGroup.orbits[0]!.me.call(queryMetric, q))).out;
  assert.deepEqual([fullFour.state, fullFour.value], ["known", 40]);
  await fourGroup.world.finish(fourGroup.orbits[1]!.me.call(updateSettings, { for: "person", set: { [shareWriting.id]: false } }, { press: fourGroup.orbits[1]!.press() }));
  await fourGroup.meet();
  for (const metric of ["writing.memberWords", "writing.netWords"] as const) {
    const threeLeft = (await fourGroup.world.finish(fourGroup.orbits[0]!.me.call(queryMetric, { ...q, metric }))).out;
    assert.equal(threeLeft.state, "unknown");
    assert.equal(threeLeft.value, null);
    assert.notEqual(threeLeft.value, 0);
  }
  await fourGroup.close();
  await assert.rejects(world.finish(orbits[0]!.me.call(queryMetric, { ...q, who: "bob" })), { code: "only-self" });
  await assert.rejects(world.finish(orbits[0]!.me.call(explainMetric, { ...q, who: "bob" })), { code: "only-self" });
  await close();
});

test("the forecast is deterministic for a fixed seed, returns P50 and P85 days, and refuses without positive samples", { tags: ["metrics.measure"] }, async () => {
  const world = new World(8), device = new Device(world, [...taskModules, metrics]), orbit = await device.open();
  const finish = async (title: string, date: string) => {
    world.now = new Date(`${date}T12:00:00Z`).getTime();
    const { out: { tasks: [key] } } = await world.finish(orbit.me.call(createTask, { title }));
    const seen = finishSeen([orbit.me.get(tasks, key!)!]);
    await world.finish(orbit.me.call(finishTask, seen.input, { ...seen.options, press: orbit.press() }));
  };
  for (const date of ["2026-12-20", "2026-12-21", "2026-12-22"]) for (let i = 0; i < 2; i++) await finish(`${date}-${i}`, date);
  world.now = new Date("2026-12-29T12:00:00Z").getTime();
  const input = { remaining: 5, days: 28, seed: 42, to: day, draws: 1_000 };
  const first = (await world.finish(orbit.me.call(forecastMetric, input))).out;
  const second = (await world.finish(orbit.me.call(forecastMetric, input))).out;
  assert.deepEqual(second, first);
  assert.equal(first.state, "known");
  assert.ok(first.p50 && first.p85 && first.p50 <= first.p85);
  assert.ok(first.samples >= 3);
  assert.equal(first.histogram.reduce((sum, bin) => sum + bin.count, 0), first.completed);
  const bounded = (await world.finish(orbit.me.call(forecastMetric, { ...input, milestone: "2027-02-01" as Day }))).out;
  assert.ok(bounded.chance !== null && bounded.chance >= 0 && bounded.chance <= 1);
  const emptyWorld = new World(9), emptyDevice = new Device(emptyWorld, [...taskModules, metrics]), emptyOrbit = await emptyDevice.open();
  await assert.rejects(emptyWorld.finish(emptyOrbit.me.call(forecastMetric, input)), { code: "no-samples" });
  await emptyDevice.close();
  await device.close();
});

test("review response and approval rounds are computed from review records and wait as no denominator when empty", { tags: ["metrics.measure"] }, async () => {
  const rows: ReviewLike[] = [
    {
      requests: [{ kind: "submit", round: 1, by: "ann", at: "2026-12-28T08:00:00.000Z" }, { kind: "revise", round: 2, by: "ann", at: "2026-12-29T08:00:00.000Z" }],
      decisions: [{ id: "d1", kind: "send-back", round: 1, by: "bob", at: "2026-12-28T12:00:00.000Z", supersedes: [] }, { id: "d2", kind: "approve", round: 2, by: "bob", at: "2026-12-29T10:00:00.000Z", supersedes: [] }],
    },
    { requests: [{ kind: "submit", round: 1, by: "carol", at: "2026-12-29T09:00:00.000Z" }], decisions: [] },
  ];
  const responses = reviewResponses(rows, "2026-12-23", day);
  assert.deepEqual([responses.samples.length, responses.waiting], [2, 1]);
  assert.ok(responses.samples[0]! > 0 && responses.samples[1]! > 0);
  const rounds = reviewRounds(rows, "2026-12-23", day);
  assert.deepEqual([rounds.sum, rounds.count], [2, 1]);
  assert.deepEqual(reviewRounds([{ requests: [], decisions: [] }], "2026-12-23", day), { sum: 0, count: 0 });
  const world = new World(6), device = new Device(world, [metrics]), orbit = await device.open();
  const off = (await world.finish(orbit.me.call(queryMetric, { metric: "review.roundsToApproveAvg", days: 7, to: day }))).out;
  assert.deepEqual([off.state, off.value], ["module-off", null]);
  await device.close();
});

test("personal pages belong to their owner, shared pages need a maintainer, and no page stores results", { tags: ["metrics.metric-pages"] }, async () => {
  const item: PageItem = { widget: "figure", metric: "writing.memberWords", version: 1, days: 30, col: 1, row: 0, span: 4 };
  const world = new World(7), device = new Device(world, [metrics]), orbit = await device.open();
  const made = (await world.finish(orbit.me.call(setPage, { name: "Mine", scope: "mine", items: [item] }, { press: orbit.press() }))).out;
  const listed = (await world.finish(orbit.me.call(listPages, {}))).out;
  assert.deepEqual(listed.pages.map(one => [one.page, one.name, one.scope, one.mine, one.items]), [[made.page, "Mine", "mine", true, 1]]);
  const opened = (await world.finish(orbit.me.call(getPage, { page: made.page }))).out;
  assert.deepEqual(opened.items, [item]);
  const row = orbit.me.get(myPages, made.page as never)!;
  assert.deepEqual(Object.keys(row).filter(key => key !== "$" && key !== "page" && key !== "name" && key !== "owner" && key !== "items"), []);
  const text = JSON.stringify(row);
  assert.doesNotMatch(text, /"value"|"state"|"result"/);
  await assert.rejects(world.finish(orbit.me.call(setPage, { page: made.page, name: "Mine 2", scope: "mine", items: [item], if: "stale" }, { press: orbit.press() })), { code: "stale" });
  const changed = (await world.finish(orbit.me.call(setPage, { page: made.page, name: "Mine 2", scope: "mine", items: [item], if: String(row.$.revision) }, { press: orbit.press() }))).out;
  assert.equal(changed.page, made.page);
  await assert.rejects(world.finish(orbit.me.call(setPage, { name: "Team", scope: "shared", items: [item] }, { press: orbit.press() })), { code: "not-shared" });
  await device.close();

  const names = ["ann", "bob"], { world: teamWorld, orbits, meet, close } = await group(names);
  const shared = (await teamWorld.finish(orbits[0]!.me.call(setPage, { name: "Team delivery", scope: "shared", items: [item] }, { press: orbits[0]!.press() }))).out;
  const sharedRow = orbits[0]!.me.get(pages, shared.page as never)!;
  assert.deepEqual(Object.keys(sharedRow).filter(key => key !== "$" && key !== "page" && key !== "name" && key !== "items"), []);
  assert.doesNotMatch(JSON.stringify(sharedRow), /"value"|"state"|"result"/);
  await meet();
  const bobList = (await teamWorld.finish(orbits[1]!.me.call(listPages, { scope: "shared" }))).out;
  assert.deepEqual(bobList.pages.map(one => [one.page, one.scope, one.mine]), [[shared.page, "shared", false]]);
  const bobOpen = (await teamWorld.finish(orbits[1]!.me.call(getPage, { page: shared.page }))).out;
  assert.deepEqual(bobOpen.items, [item]);
  await assert.rejects(teamWorld.finish(orbits[1]!.me.call(setPage, { name: "Not mine", scope: "shared", items: [item] }, { press: orbits[1]!.press() })), { code: "not-maintainer" });
  await assert.rejects(teamWorld.finish(orbits[1]!.me.call(getPage, { page: "page:nobody" })), { code: "no-page" });
  const bobOwn = (await teamWorld.finish(orbits[1]!.me.call(setPage, { name: "Bob only", scope: "mine", items: [item] }, { press: orbits[1]!.press() }))).out;
  await assert.rejects(teamWorld.finish(orbits[0]!.me.call(getPage, { page: bobOwn.page })), { code: "no-page" });
  await close();
});

test("shared pages refuse non-maintainer record writes in access recordRules and keep agent asks and if revisions", { tags: ["metrics.metric-pages", "access.check"] }, async () => {
  const item: PageItem = { widget: "figure", metric: "writing.memberWords", version: 1, days: 30, col: 1, row: 0, span: 4 };
  const world = new World(22), hub = new Hub(world);
  const installed = [modules.find(m => m.of.id === "access")!, modules.find(m => m.of.id === "metrics")!];
  const devices = ["ann", "bob"].map(name => new TeamDevice(world, installed, name));
  for (const device of devices) device.setup = () => ({ person: device.person, workspace: { kind: "team", name: "Harbour" }, services: [verifiedGit(device.person)] });
  const orbits: Awaited<ReturnType<TeamDevice["open"]>>[] = [];
  for (const device of devices) {
    const orbit = await device.open();
    await world.finish(orbit.part("access").start());
    await world.finish(orbit.part("metrics").start());
    orbits.push(orbit);
  }
  const meet = async () => { for (let round = 0; round < 2; round++) for (const device of devices) { await world.finish(hub.meet(device, "git")); await world.run(); } };
  await meet();
  orbits[0]!.setRole("maintainer");
  const may = (by: By, set: Change["set"], options: { readonly made?: true; readonly operation?: typeof setPage | typeof undo } = {}) =>
    orbits[0]!.part("access").living!.guard!.may({
      operation: options.operation ?? setPage, by, via: "sync", input: {},
      changes: [{ in: pages.id, id: made.page, seen: [], set, ...(options.made ? { made: true as const } : {}) }],
    });

  const made = (await world.finish(orbits[0]!.me.call(setPage, { name: "Team delivery", scope: "shared", items: [item] }, { press: orbits[0]!.press() }))).out;
  await meet();
  assert.equal(orbits[1]!.me.get(pages, made.page as never)?.name, "Team delivery");
  assert.equal(setPage.agent, "asks");

  const row = orbits[0]!.me.get(pages, made.page as never)!;
  await assert.rejects(world.finish(orbits[0]!.me.call(setPage, { page: made.page, name: "Stale write", scope: "shared", items: [item], if: "0" }, { press: orbits[0]!.press() })), { code: "stale" });
  const updated = (await world.finish(orbits[0]!.me.call(setPage, { page: made.page, name: "Team delivery v2", scope: "shared", items: [item], if: String(row.$.revision) }, { press: orbits[0]!.press() }))).out;
  assert.equal(updated.page, made.page);
  await assert.rejects(world.finish(orbits[0]!.me.call(setPage, { page: made.page, name: "Replayed v2", scope: "shared", items: [item], if: String(row.$.revision) }, { press: orbits[0]!.press() })), { code: "stale" });

  const bob: By = { person: "bob" }, ann: By = orbits[0]!.me.by, agent: By = { person: "ann", agent: { id: "alphaino" } };
  for (const [by, expected] of [[bob, false], [ann, true]] as const) {
    const set = { name: "From " + by.person, items: [item] };
    assert.equal(may(by, set, { made: true }).yes, expected, by.person + " create");
    assert.equal(may(by, { name: "Edited by " + by.person }).yes, expected, by.person + " change");
    assert.equal(may(by, { $gone: true }).yes, expected, by.person + " delete");
    assert.equal(may(by, { $gone: null }).yes, expected, by.person + " restore");
    assert.equal(may(by, { $gone: true }, { operation: undo }).yes, expected, by.person + " undo");
  }
  assert.equal(may(agent, { name: "Agent create", items: [item] }, { made: true }).yes, false);
  assert.equal(may(agent, { name: "Agent edit" }).yes, false);
  assert.equal(may(agent, { $gone: true }).yes, false);

  await assert.rejects(world.finish(orbits[1]!.me.call(setPage, { name: "Bob shared", scope: "shared", items: [item] }, { press: orbits[1]!.press() })), { code: "not-maintainer" });
  assert.equal((await world.finish(orbits[1]!.me.call(listPages, { scope: "shared" }))).out.pages.length, 1);

  const agentCaller = orbits[0]!.as(agent, "agent");
  await assert.rejects(world.finish(agentCaller.call(setPage, { name: "Agent shared", scope: "shared", items: [item] })), { code: "not-allowed" });
  await assert.rejects(world.finish(agentCaller.call(setPage, { name: "Agent approved", scope: "shared", items: [item] }, { press: orbits[0]!.press() })), { code: "not-allowed" });
  assert.equal((await world.finish(orbits[0]!.me.call(listPages, { scope: "shared" }))).out.pages.length, 1);
  assert.equal(orbits[0]!.me.get(pages, made.page as never)?.name, "Team delivery v2");
  for (const device of devices) await device.close();
});

test("writing rows sync through days records and task module off takes its numbers along", { tags: ["metrics.measure"] }, async () => {
  const world = new World(11), device = new Device(world, [metrics]), orbit = await device.open();
  await world.finish(orbit.me.call(updateDays, { days: [story(3)] }));
  assert.equal([...orbit.me.all(daysCollection)].length, 1);
  const world2 = new World(12), taskDevice = new Device(world2, [...taskModules, metrics]), taskOrbit = await taskDevice.open();
  await taskOrbit.part(taskModule.id).start();
  const wip = (await world2.finish(taskOrbit.me.call(queryMetric, { metric: "flow.wipCount", days: 1, to: day }))).out;
  assert.deepEqual([wip.state, wip.value], ["known", 0]);
  await taskDevice.close();
  await device.close();
});

test("team totals exclude the caller's private threads and reviews", { tags: ["metrics.measure", "metrics.member-scope"] }, async () => {
  const names = ["ann", "bob", "carol", "dan"];
  const { world, orbits, meet, close } = await group(names, [sourceModule, dataModule]);
  for (const orbit of orbits) { await world.finish(orbit.part("metric-source").start()); await world.finish(orbit.part("metric-data").start()); }
  for (const orbit of orbits) await world.finish(orbit.me.call(updateDays, { days: [story(10)] }));
  await meet();
  const stamp = "2026-12-29T02:00:00.000Z";
  const version = "a".repeat(64);
  await world.finish(orbits[0]!.store.commit({
    by: { person: "ann" }, via: "window", op: "test.seed-private", do: [
      { in: threads.id, id: "thread:private-team-leak", made: true, seen: [], set: { on: "file:private-team-leak", resolved: true } },
      { in: comments.id, id: "comment:private-team-leak", made: true, seen: [], set: { thread: "thread:private-team-leak", said: { text: "my private thread", names: [] } } },
      { in: reviews.id, id: "review:private-team-leak", made: true, seen: [], set: {
        "requests/r1": { id: "r1", round: 1, kind: "submit", version, versionAt: 1, note: "", by: "ann", agent: null, at: "2026-12-29T01:00:00.000Z" },
        "decisions/d1": { id: "d1", round: 1, kind: "approve", version, versionAt: 1, reason: "", by: "bob", at: stamp, supersedes: [] },
      } },
    ],
  }, undefined, undefined, true));
  const q = { days: 1, to: day, who: "everyone" } as const;
  const threadsOut = (await world.finish(orbits[0]!.me.call(queryMetric, { ...q, metric: "collab.threadResolutionRate" }))).out;
  assert.deepEqual([threadsOut.state, threadsOut.value, threadsOut.denominator], ["no-denominator", null, 0]);
  const first = (await world.finish(orbits[0]!.me.call(queryMetric, { ...q, metric: "review.firstResponseP50P90" }))).out;
  assert.deepEqual([first.state, first.value, first.samples], ["no-denominator", null, 0]);
  const rounds = (await world.finish(orbits[0]!.me.call(queryMetric, { ...q, metric: "review.roundsToApproveAvg" }))).out;
  assert.deepEqual([rounds.state, rounds.value, rounds.denominator], ["no-denominator", null, 0]);
  await close();
});
