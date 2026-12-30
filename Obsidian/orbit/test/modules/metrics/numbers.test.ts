import assert from "node:assert/strict";
import { test } from "node:test";
import { counted as point, days, listMetrics, metricsModule, noteKey, scores, updateDays, written, type Asked, type Counted, type DayCount, type MetricId, type NoteDay } from "../../../src/contracts/metrics.ts";
import { createTask, finishSeen, finishTask, tasks } from "../../../src/contracts/task.ts";
import { contract, files, give, implement, offer, type Day, type Eye, type Files } from "../../../src/kernel/index.ts";
import { activity, Related, total } from "../../../src/modules/metrics/activity.ts";
import type { Here, HereDays } from "../../../src/modules/metrics/here.ts";
import { createMetricsModule } from "../../../src/modules/metrics/index.ts";
import { population } from "../../../src/modules/metrics/population.ts";
import { dayScoreOf, scoreOf, scoreSeries } from "../../../src/modules/metrics/score.ts";
import { writingOf } from "../../../src/modules/metrics/writing.ts";
import { addDays, dateWords } from "../../../src/shared/day.ts";
import { proofStandIn } from "../../../src/shared/record-proof.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { Device, World } from "../../kit/world/world.ts";
import { Device as TeamDevice, taskModules } from "../task/fixture.ts";

test("dev.23 caps each day before summing and awards half the points at one quarter of the target", { tags: ["metrics.daily-score", "metrics.period-score"] }, () => {
  const table = [{ ...scores.solo[0], weight: 30, daily: 100, full: 700 }];
  const result = scoreOf([{ "metrics.words": 500 }, { "metrics.words": 50 }], table);
  assert.deepEqual(result.parts[0], { id: "writing", amount: 550, counted: 150, week: 525, points: 30 * Math.sqrt(0.75) });
  assert.equal(dayScoreOf({ "metrics.words": 35 }, table), 50);
  assert.equal(dayScoreOf({ "metrics.words": 1000 }, table), 85);
});

test("daily scores redistribute rhythm points and rolling scores include six days before the first day shown", { tags: ["metrics.personal-score"] }, () => {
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

test("a phone can see Git days from a computer without double-counting attachments already seen live", { tags: ["metrics.commits", "metrics.attachments"] }, async () => {
  const world = new World(23), device = new Device(world, [metrics]), orbit = await device.open();
  await world.finish(orbit.me.call(updateDays, { days: [
    { ...counted({ memo: { own: 2 } }), attachments: 1 },
    { ...counted({ memo: { own: 2 } }), from: "git", commits: 2, attachments: 1 },
  ] }));
  const { out } = await world.finish(orbit.me.call(listMetrics, { days: 1, to: day, metrics: ["metrics.commits", "metrics.attachments"] }));
  assert.deepEqual([out.coverage.history, ...out.figures.map(f => f.value)], ["elsewhere", 2, 1]);
  const week = await world.finish(orbit.me.call(listMetrics, { days: 7, to: day, metrics: ["metrics.words"] }));
  const [zh, en] = dateWords(day, { base: day });
  assert.ok(week.out.coverage.says.some(one => one.zh.includes(zh) && one.en.includes(en)), JSON.stringify(week.out.coverage.says));
  await device.close();
});

function row(date: Day, person: string, notes: Record<string, NoteDay>, extra: Partial<DayCount> = {}, apart = false) {
  return { ...counted(notes, date), $: { made: { by: { person } }, private: apart }, ...extra } as DayCount;
}
const credit = { workspace: "team" as const, identity: { proof: proofStandIn("proven") } };
const mine = { me: "me", device: "phone", who: "me", credit };
test("team writing counts the credited member, never a name while the author is loading or unavailable", () => {
  const rows = [row(day, "me", { paper: { own: 37 } })];
  const authors = (proof?: ReturnType<typeof proofStandIn>) => {
    const credit = { workspace: "team" as const, identity: { proof } };
    return writingOf(rows, { ...mine, who: "everyone", credit }).days.get(day);
  };
  const shown = authors(proofStandIn({ state: "proven", why: "before-team", person: "lin" }));
  assert.deepEqual([...shown ?? []].map(([id, entry]) => [id, entry.values["metrics.words"]]), [["lin", 37]]);
  assert.equal(authors(proofStandIn({ state: "unknown", why: "loading" }))?.size ?? 0, 0);
  assert.equal(authors()?.size ?? 0, 0);
});

test("team coverage counts a founder once across devices and waits for a member name without undoing withdrawals", () => {
  const stamp = (person: string) => ({ by: { person }, at: "2026-12-29T12:00:00Z" });
  const device = (person: string) => ({ $: { made: stamp(person), last: stamp(person) } });
  const eye = { by: { person: "kai" }, all: () => [device("me"), device("lin"), device("ya")], get: () => device("ren") } as unknown as Eye;
  const proof = proofStandIn(({ by }) => by?.person === "me" ? { state: "proven", why: "before-team", person: "lin" }
    : by?.person === "lin" ? "proven" : { state: "unknown", why: "loading" });
  const told = { credit: { workspace: "team" as const, identity: { proof } }, counted: [], now: [], missing: [] };
  const consent = { since: new Map([["ren", Infinity]]), after: () => Infinity };
  const roster = population({ isOn: () => true }, eye, writingOf([], mine), told, consent);
  assert.deepEqual(roster.coverage, { of: 2, counted: 0 });
  assert.deepEqual([...roster.since.keys()], ["lin"]);
  assert.ok(roster.withheld.has("ren"));
});

test("unattributed earlier team totals are counted only for everyone, never a person or a private row", { tags: ["metrics.incremental"] }, () => {
  const counts = { "task.done": 1 };
  const rows = [row(day, "", {}, { from: "old", counts }), row(day, "", {}, { from: "old", counts }, true), row(day, "chenmo", {}, { from: "old", counts: { "task.done": 2 } })];
  const sum = writingOf(rows, { ...mine, who: "everyone" }).days.get(day)!;
  assert.equal([...sum.values()].reduce((n, value) => n + (value.values["task.done"] ?? 0), 0), 3);
  assert.equal(writingOf(rows, mine).days.get(day)?.has(""), false);
});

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

test("the device's open notes replace its row; Git, keywords, weekday hours, vault totals and folders use this same answer", async () => {
  const paths = ["One/Two/Three/paper.md", "One/Two/ink.md", "Jobs/save.md"], [a, b, c] = paths.map(noteKey);
  const local: Here = {
    vault: { notes: 3, words: 250 },
    async read() {
      return {
        past: [{ day, person: "me", notes: { [a!]: { own: 9 } }, commits: 1 }],
        history: "read", reading: null,
        open: new Map([[day, { shared: { [a!]: { own: 10 }, [b!]: { agent: 3 }, [c!]: { bulk: 8 } }, apart: {} }]]),
        hours: new Map([[day, [0, 3]]]),
        terms: new Map([[day, [{ word: "paper", notes: paths.map(noteKey), titled: false }]]]),
      };
    },
  };
  class Desk extends Device {
    override setup() {
      const base = super.setup();
      const registry = { all: () => paths.map(path => ({ path, bytes: 0, changed: 0, folder: false })) } as unknown as Files;
      return { ...base, services: [...base.services ?? [], offer(files, registry)] };
    }
  }
  const world = new World(7), device = new Desk(world, [{ of: metricsModule, load: async () => ({ default: createMetricsModule(local) }) }]);
  const orbit = await device.open();
  await world.finish(orbit.me.call(updateDays, { days: [counted({ [a!]: { own: 8 } })] }));
  const { out } = await world.finish(orbit.me.call(listMetrics, { to: day, days: 1, metrics: ["metrics.words", "metrics.vault-words"], also: ["now", "hours", "keywords", "folders", "pairs"] }));
  assert.deepEqual(out.figures.map(f => [f.metric, f.value]), [["metrics.words", 10]]);
  assert.deepEqual(out.now, [{ metric: "metrics.vault-words", n: 250, parts: [] }]);
  assert.deepEqual(out.folders?.map(f => [f.folder, f.notes, f.own]), [["One/Two", 2, 10], ["Jobs", 1, 0]]);
  assert.deepEqual(out.pairs?.map(p => [p.a, p.b, p.weight]), [["Jobs", "One", 1]]);
  assert.deepEqual(out.keywords, [{ word: "paper", notes: 3 }]);
  assert.equal(out.hours?.[1]?.[1], 3);
  assert.equal(out.coverage.history, "read");
  await device.close();
});

test("private acts stay out of team figures; imported facts are replaced and mentions, assignments and reviews keep their own weights", { tags: ["metrics.personal-reviews", "metrics.notification-count", "metrics.team-facts"] }, () => {
  const edits = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [String(i), { own: 1 }]));
  const writing = writingOf([row(day, "a", edits, { mentions: { b: 2 } }), row(day, "b", edits),
    row("2026-12-25", "a", {}, { from: "old", counts: { "task.done": 4 } })], { credit, me: "a", device: "here", who: "everyone" });
  const at = new Date(2026, 11, 29, 12).toISOString(), by = { person: "a" };
  const facts: Counted[] = [
    { at, by, metric: "task.done", old: true }, { at, by, metric: "task.done", private: true },
    { at, by, metric: "task.assigned", bond: "assign", to: ["b"] },
    { at, by, metric: "metrics.mentions", bond: "mention", to: ["everyone"] },
    { at, by: { person: "b", agent: { id: "ai" } }, metric: "review.approved", bond: "review", to: ["a"] },
    { at, by, metric: "review.requested", to: ["b"] },
    { at, by: { person: "b" }, metric: "review.sent-back", bond: "review", to: ["a"] },
  ];
  const related = new Related(true, new Map()), options = { me: "a", from: day as Day, members: new Set(["a", "b"]), who: "everyone", related };
  const [only] = activity([day], writing, facts, options);
  assert.equal(only!.values["task.done"], undefined);
  assert.deepEqual([only!.values["metrics.mentions"], only!.values["metrics.requests"], only!.agents["review.approved"]], [3, 7, 1]);
  assert.deepEqual(related.rankedPairs(), [{ a: "a", b: "b", weight: 13, by: { mention: 3, together: 5, assign: 1, review: 1 } }]);
  const [mine] = activity([day], writing, facts, { ...options, who: "a" });
  assert.deepEqual([mine!.values["task.done"], mine!.values["metrics.requests"]], [1, 2]);
});

test("a year of 12 writers, 10,000 tasks and 20,000 comments still counts a shared note once", t => {
  const dates = Array.from({ length: 365 }, (_, i) => addDays(day, i - 364) as Day);
  const authors = Array.from({ length: 12 }, (_, i) => "p" + i);
  const rows = dates.flatMap(date => authors.map(person => row(date, person, { common: { own: 2 } })));
  const facts: Counted[] = Array.from({ length: 30_000 }, (_, i) => ({
    at: new Date(dates[i % 365] + "T12:00:00").toISOString(), by: { person: authors[i % 12]! }, metric: i < 10000 ? "task.done" : "comment.written",
  }));
  const start = performance.now();
  const writing = writingOf(rows, { ...mine, who: "everyone" });
  const year = activity(dates, writing, facts, { ...mine, who: "everyone", from: dates[0]!, members: new Set(authors) });
  const counts = ["metrics.notes", "metrics.words", "task.done", "comment.written"].map(metric => total(metric as MetricId, year));
  t.diagnostic(`Writing and action totals: ${(performance.now() - start).toFixed(1)} ms`);
  assert.deepEqual(counts, [1, 8760, 10000, 20000]);
});

test("watching a question updates once per changed row; failure of one contribution doesn't turn it into a zero", { tags: ["metrics.partial-results"] }, async () => {
  const bad = contract({ id: "broken", gives: [give(point, { id: "broken.counted", feature: "metrics.team-facts", data: { metrics: [{ ...written[0]!, id: "broken.done" }] } })] });
  const other = { of: bad, load: async () => ({ default: implement(bad, () => ({ gives: { "broken.counted": { read() { throw new Error("private message"); } } } })) }) };
  const world = new World(5), device = new Device(world, [metrics, other]), orbit = await device.open();
  const shown: (number | null)[][] = [];
  const stop = orbit.me.answer(listMetrics, { days: 1, to: day, metrics: ["broken.done", "metrics.words"] }, ({ figures, coverage }) => {
    assert.doesNotMatch(JSON.stringify(coverage), /private message/);
    assert.ok(coverage.says.some(saying => saying.en.includes("incomplete")));
    shown.push(figures.map(f => f.value));
  });
  await world.run(world.now + 1000);
  for (const own of [5, 5, 6]) {
    await world.finish(orbit.me.call(updateDays, { days: [counted({ paper: { own } })] }));
    await world.run(world.now + 1000);
  }
  stop();
  assert.deepEqual(shown, [[null, null], [null, 5], [null, 6]]);
  await device.close();
});

test("the team sees this device's unsaved shared words, not its private edits or hours", async () => {
  const here: Here = {
    vault: null, read: async () => ({
      hours: new Map([[day, [5]]]), terms: new Map(), history: "none", reading: null, past: [],
      open: new Map([[day, { shared: { doc: { own: 10 } }, apart: { quiet: { own: 50 } } }]]),
    }),
  };
  const world = new World(1), device = new TeamDevice(world, [{ of: metricsModule, load: async () => ({ default: createMetricsModule(here) }) }], "alice");
  const orbit = await device.open();
  const { out } = await world.finish(orbit.me.call(listMetrics, { days: 1, to: day, metrics: ["metrics.words"], also: ["hours"] }));
  assert.deepEqual([out.figures[0]?.value, out.hours], [10, undefined]);
  await device.close();
});

test("writing consent filters stored rows and local unflushed rows from everyone totals while keeping personal views", { tags: ["metrics.member-scope"] }, () => {
  const cut = Date.parse("2026-12-29T12:00:00.000Z"), before = "2026-12-29T11:00:00.000Z", after = "2026-12-29T13:00:00.000Z";
  const stamped = (person: string, words: number, at?: string) => {
    const one = row(day, person, { [person + words]: { own: words } });
    return { ...one, $: { ...one.$, made: { by: { person }, ...(at ? { at } : {}) }, ...(at ? { last: { by: { person }, at } } : {}) } } as DayCount;
  };
  const records = [
    stamped("revoked", 100, before), stamped("resumed", 40, before), stamped("resumed", 60, after), stamped("me", 5, after),
  ];
  const here: HereDays = {
    hours: new Map(), terms: new Map(),
    pending: [{ day, from: "counted", notes: { local: { own: 30 } }, apart: false }],
    open: new Map([[day, { shared: { openDoc: { own: 20 } }, apart: {} }]]),
    past: [], history: "none", reading: null,
  };
  const consent = {
    since: new Map([["revoked", Infinity], ["resumed", cut], ["me", Infinity]]),
    after: (person: string | null) => person ? consent.since.get(person) ?? -Infinity : Infinity,
  };
  const teamWriting = writingOf(records, { credit, me: "me", device: "phone", who: "everyone", consent, here });
  const team = teamWriting.days.get(day)!;
  assert.equal(team.has("revoked"), false);
  assert.deepEqual([...team.keys()].sort(), ["resumed"]);
  assert.equal(team.get("resumed")!.values["metrics.words"], 60);
  const own = writingOf(records, { credit, me: "me", device: "phone", who: "me", consent, here }).days.get(day)!;
  assert.equal(own.get("me")?.values["metrics.words"], 55);
  assert.equal(own.has("revoked"), false);
  const teamActivity = activity([day], teamWriting, [], { who: "everyone", me: "me", from: day, members: new Set(["me", "resumed", "revoked"]) })[0]!;
  assert.equal(teamActivity.values["metrics.words"], 60);
});

test("consent cutoff uses a timezone-safe window so local days neither leak pre-switch nor drop post-resume words", { tags: ["metrics.member-scope"] }, () => {
  const cut = Date.parse("2026-12-29T17:00:00.000Z"), consent = { since: new Map([["bob", cut]]), after: (p: string | null) => p ? consent.since.get(p) ?? -Infinity : -Infinity };
  const rec = (d: string, words: number, madeAt: string) => ({
    ...row(d as Day, "bob", { [noteKey(`tz-${words}.md`)]: { own: words } }),
    $: { made: { by: { person: "bob" }, at: madeAt }, last: { by: { person: "bob" }, at: "2026-12-30T06:00:00.000Z" }, private: false },
  } as unknown as DayCount);
  const team = writingOf([
    rec("2026-12-30", 1000, "2026-12-29T16:30:00.000Z"),
    rec("2026-12-29", 50, "2026-12-30T05:00:00.000Z"),
    rec("2026-12-27", 700, "2026-12-30T05:00:00.000Z"),
    rec("2026-12-31", 20, "2026-12-30T05:00:00.000Z"),
  ], { credit, me: "ann", device: "dev", who: "everyone", consent });
  assert.equal(team.days.get("2026-12-30" as Day)?.get("bob")?.values["metrics.words"] ?? 0, 0);
  assert.equal(team.days.get("2026-12-29" as Day)?.get("bob")?.values["metrics.words"] ?? 0, 50);
  assert.equal(team.days.get("2026-12-27" as Day)?.has("bob") ?? false, false);
  assert.equal(team.days.get("2026-12-31" as Day)?.get("bob")?.values["metrics.words"], 20);
});

test("consent cutoff uses the timezone window, post-cutoff since on switch day, and anonymous withdrawal", { tags: ["metrics.member-scope"] }, () => {
  const cut = Date.parse("2026-12-29T12:00:00.000Z"), d1 = "2026-12-28" as Day, d2 = day;
  const rec = (d: Day, person: string | undefined, words: number, madeAt: string, since?: string) => ({
    ...row(d, person ?? "", { [noteKey((person ?? "anon") + "-" + words + ".md")]: { own: words } }, { ...(since !== undefined ? { since } : {}) } as Partial<DayCount>),
    $: { made: { by: person ? { person } : undefined, at: madeAt }, last: { by: person ? { person } : undefined, at: "2026-12-29T20:00:00.000Z" }, private: false },
  } as unknown as DayCount);
  const rows = [
    rec(d1, "bob", 700, "2026-12-29T11:00:00.000Z"),
    rec(d2, "bob", 40, "2026-12-29T11:00:00.000Z"),
    rec(d2, "bob", 25, "2026-12-29T11:00:00.000Z", "2026-12-29T12:00:00.000Z"),
  ];
  const consent = { since: new Map([["bob", cut]]), after: (p: string | null) => p ? consent.since.get(p) ?? -Infinity : -Infinity };
  const team = writingOf(rows, { credit, me: "ann", device: "dev", who: "everyone", consent });
  assert.equal(team.days.get(d1)?.has("bob") ?? false, false);
  assert.equal(team.days.get(d2)?.get("bob")?.values["metrics.words"], 25);

  const here: HereDays = {
    hours: new Map(), terms: new Map(),
    pending: [{ day: d2, from: "counted", notes: { p: { own: 400 } }, apart: false }],
    open: new Map([[d2, { shared: { o: { own: 500 } }, apart: {} }]]),
    past: [], history: "none", reading: null,
  };
  const localTeam = writingOf([], { credit, me: "bob", device: "dev", who: "everyone", consent, here });
  assert.equal(localTeam.days.get(d2)?.get("bob")?.values["metrics.words"] ?? 0, 0);

  const revoked = { since: new Map([["bob", Infinity]]), after: (p: string | null) => p ? revoked.since.get(p) ?? -Infinity : Infinity };
  const anon = writingOf([rec(d2, undefined, 250, "2026-12-29T10:00:00.000Z")], { credit, me: "ann", device: "dev", who: "everyone", consent: revoked });
  assert.equal(anon.days.get(d2)?.get("")?.values["metrics.words"] ?? 0, 0);
});
