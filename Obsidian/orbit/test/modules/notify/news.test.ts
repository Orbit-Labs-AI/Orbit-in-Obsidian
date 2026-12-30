import assert from "node:assert/strict";
import { test } from "node:test";
import { happened, listActivity, type Ask, type HappenedSource, type Listed } from "../../../src/contracts/activity.ts";
import { decisions as votes } from "../../../src/contracts/decision.ts";
import { comments as notice, decisions, edits, notifyModule, tasks } from "../../../src/contracts/notify.ts";
import { banners, type Banner } from "../../../src/contracts/services.ts";
import { waitingDecisions } from "../../../src/modules/decision/waiting.ts";
import { createTask, tasks as work } from "../../../src/contracts/task.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { authorOf } from "../../../src/shared/author.ts";
import { contract, give, implement, offer, type Module, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { followNews, news } from "../../../src/modules/notify/news.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { World } from "../../kit/world/world.ts";
import { activity as realActivity } from "../activity/fixture.ts";
import { SignedSeat, sync } from "../identity/signed-seats.ts";
import { Device, taskModules } from "../task/fixture.ts";
import { desk } from "../decision/fixture.ts";

const at = "2026-12-30T00:00:00.000Z";
const line = {
  source: "activity.acts", line: "task-1", at, by: { person: "ann", agent: null }, from: "others",
  event: "task.finished", says: { zh: "任务已经完成", en: "A task was finished" }, item: "task:hello", part: null, title: "Private title",
  path: null, under: null, place: null, times: 1, first: null, concerns: true, private: false, fresh: false,
} as const;

test("activity.edit-notifications: only eligible news, never another copy of a comment, a review or my own work", { tags: ["notify.news"] }, async () => {
  const { a, b } = await desk();
  const read = (change: Partial<Listed> = {}) => news(b.me, { ...line, ...change }, undefined);
  assert.equal(read()?.kind.id, tasks.id);
  assert.equal(read({ event: "decision.concluded" })?.kind.id, decisions.id);
  for (const event of ["review.finished", "comment.created", "decision.vote-cast"]) assert.equal(read({ event }), null);
  assert.equal(read({ concerns: false }), null);
  assert.equal(news(a.me, line, undefined), null);
  assert.equal(read({ source: "press.work" }), null);
  assert.equal(news(b.me, { ...line, source: "press.work" }, notice)?.kind.id, notice.id);
  assert.equal(read({ source: "activity.notes", path: "Article.md", event: "document.edited" })?.kind.id, edits.id);
  assert.equal(read({ private: true })?.private, true);
  assert.notEqual(read()?.matter, read({ line: "second" })?.matter);
});

test("notify.news: what somebody did before his computer was confirmed is news once it is", { tags: ["notify.news"] }, async t => {
  const of = contract({ id: "listener", name: { zh: "收听", en: "Listener" } }), heard = new Map<string, ReturnType<typeof followNews>>();
  const listener: Module = { of, load: async () => ({ default: implement(of, context => { heard.set(context.me, followNews(context, () => {})); return {}; }) }) };
  const world = new SigningWorld(4135), ann = await SignedSeat.at(world, "Ann", [...taskModules, realActivity, listener]), bob = await SignedSeat.at(world, "Bob", taskModules);
  t.after(async () => { await ann.close(); await bob.close(); });
  await world.finish(ann.device.orbit.part("listener").start());
  await bob.call(createTask, { title: "Read the proof", assignees: [{ to: "person", person: ann.person }] });
  await sync(ann, bob);
  const titles = () => heard.get(ann.person)!().matters.map(one => one.title);
  assert.deepEqual(titles(), []);
  await ann.call(trustDevice, { key: bob.pocket.host.key!, person: bob.person });
  assert.deepEqual(titles(), ["Read the proof"]);
});

test("notify.news: each of two people hears the other once, never their own acts or those already there", { tags: ["notify.news"] }, async () => {
  const source = contract({ id: "activity", name: { zh: "动态", en: "Activity" }, reads: [work], operations: { listActivity },
    gives: [give(happened, { id: "activity.records", feature: "activity.timeline", data: { name: { zh: "任务", en: "Tasks" }, tells: tasks } })] });
  const activity: Module = { of: source, load: async () => ({ default: implement(source, () => ({
    operations: {
      listActivity(input, eye) {
        assert.deepEqual([input.concerns, input.since, input.git], [true, new Date("2026-12-26T00:00:00").toISOString(), undefined], "it reads a few days, and no Git");
        const lines = [...eye.all(work)].map(task => ({
          ...line, line: task.key, item: task.key, title: task.title, source: "activity.records",
          by: { person: authorOf(task.$.made)!.person, agent: null }, at: task.$.made.at!,
        }));
        return { lines, next: null, who: [], what: [], since: null, partial: false, arrived: "", missing: [] };
      },
    },
    gives: { "activity.records": { read: () => ({ lines: [], end: true, since: null }) } },
  })) }) };
  const world = new World(314), hub = new Hub(world);
  class Computer extends Device {
    sent: Banner[] = [];
    override setup(): Setup {
      const base = super.setup();
      return { ...base, services: [...base.services!, offer(banners, {
        os: "mac", state: "allowed", inFront: false, ask: async () => "allowed",
        show: async one => { this.sent.push(one); return true; },
      })] };
    }
  }
  const parts: Module[] = [...taskModules, activity];
  const ann = new Computer(world, parts, "ann"), bob = new Computer(world, parts, "bob");
  const write = (device: Computer, title: string) => world.finish(device.orbit.me.call(createTask, { title }));
  const meet = async () => { for (const device of [ann, bob, ann, bob]) await world.finish(hub.meet(device, "git")); };
  await ann.open(); await bob.open();
  await write(ann, "Earlier");
  await meet();
  await ann.close(); await bob.close();
  for (const device of [ann, bob]) device.modules = [...device.modules, { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") }];
  await ann.open(); await bob.open();
  assert.deepEqual([ann.sent.length, bob.sent.length], [0, 0]);
  await write(ann, "Paper"); await write(bob, "Ink");
  await meet(); await meet();
  for (const device of [ann, bob]) {
    if (device.orbit.problems.length) throw device.orbit.problems[0]!.error;
    assert.equal(device.sent.length, 1);
    await device.close();
  }
  const solo = new World(315);
  const mine = new class extends Computer { override setup(): Setup { return { ...super.setup(), workspace: { kind: "solo", name: "Harbour" } }; } }(solo, [...taskModules, activity], "ann");
  await mine.open();
  await solo.finish(mine.orbit.me.call(createTask, { title: "Own" }));
  await solo.finish(mine.orbit.as({ person: mine.person, agent: { id: "alpha" } }, "agent").call(createTask, { title: "Agent done" }));
  const soloNews = news(mine.orbit.me, { ...line, by: { person: mine.person, agent: "alpha" }, from: "here" }, undefined);
  assert.equal(soloNews?.kind.id, tasks.id);
  assert.equal(news(mine.orbit.me, { ...line, by: { person: mine.person, agent: null }, from: "here" }, undefined), null);
  assert.equal(news(mine.orbit.me, { ...line, event: "decision.concluded", by: { person: mine.person, agent: "alpha" } }, undefined), null);
  await mine.close();
});

const ask: Ask = { before: null, record: null, until: null, visit: null, git: false, most: 20 };
function results(me: Stay) {
  let source: HappenedSource | undefined;
  const stop = me.items(happened, gifts => { source = gifts.find(item => item.id === "decision.happened")?.code; });
  stop();
  assert.ok(source);
  return source;
}

test("notify.vote-end: the same result for two voters, never while counting, without writing an outcome", { tags: ["notify.vote-end", "notify.held-vote"] }, async () => {
  const { a, b, world, meet, start, decision, open } = await desk({ closes: at });
  const read = results(a.me), other = results(b.me);
  await start();
  await a.cast(0);
  await b.cast(0);
  await meet();
  await world.run(Date.parse(at) + 10);
  assert.equal((await read.read(a.me, ask)).lines.length, 0);
  await world.run(Date.parse(at) + 120_100);
  const left = (await read.read(a.me, ask)).lines, right = (await other.read(b.me, ask)).lines;
  assert.deepEqual(left.map(row => [row.item, row.concerns, row.at]), [[decision, true, at]]);
  assert.deepEqual(left, right);
  assert.equal(a.me.get(votes, decision)?.outcome, null);
  const c = await open("cy");
  await meet(a, c);
  assert.equal((await results(c.me).read(c.me, ask)).lines.length, 0);
  assert.equal((await read.read(a.me, { ...ask, before: left[0]! })).lines.length, 0);
  const held = { ...a.me, wrote: (...args: Parameters<typeof a.me.wrote>) => args[2] === "ballots" ? null : a.me.wrote(...args) };
  assert.equal((await read.read(held as Stay, ask)).lines.length, 0);
  const waiting = waitingDecisions({ now: () => Date.parse(at) - 10, workspace: { kind: "team", name: "Harbour" }, say: (n: { en: string }) => n.en } as never);
  assert.equal((await waiting.read(held as never)).entries.length, 0);
});
