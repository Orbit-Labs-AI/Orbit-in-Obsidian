import assert from "node:assert/strict";
import { test } from "node:test";
import { happened, listActivity, type Ask, type HappenedSource, type Listed } from "../../../src/contracts/activity.ts";
import { decisions as votes } from "../../../src/contracts/decision.ts";
import { comments as notice, decisions, edits, notifyModule, tasks } from "../../../src/contracts/notify.ts";
import { preference, setSubscription } from "../../../src/contracts/subscriptions.ts";
import { banners, type Banner } from "../../../src/contracts/services.ts";
import { waitingDecisions } from "../../../src/modules/decision/waiting.ts";
import { inboxModule, listWaiting } from "../../../src/contracts/inbox.ts";
import { assignTask, createTask, tasks as work } from "../../../src/contracts/task.ts";
import { trustDevice } from "../../../src/contracts/identity.ts";
import { authorOf } from "../../../src/shared/author.ts";
import { contract, give, implement, offer, ways, type Line, type Module, type Orbit, type Setup, type Stay } from "../../../src/kernel/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { goes, linesOf, type AnyWay } from "../../../src/ui/shell/ways.ts";
import { following } from "../../../src/modules/notify/subscriptions.ts";
import { followNews, news } from "../../../src/modules/notify/news.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { SigningWorld } from "../../kit/world/signing-world.ts";
import { World } from "../../kit/world/world.ts";
import { activity as realActivity } from "../activity/fixture.ts";
import { SignedSeat, sync } from "../identity/signed-seats.ts";
import { Device, proven, taskModules } from "../task/fixture.ts";
import { sharedRegister, VaultDevice } from "../document/harness.ts";
import { desk } from "../decision/fixture.ts";

const at = "2026-12-30T00:00:00.000Z";
const notify: Module = { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") };

function withBanners(base: Setup, sent: Banner[]): Setup {
  return { ...base, language: "en", services: [...base.services!, offer(banners, {
    os: "mac", state: "allowed", inFront: false, ask: async () => "allowed",
    show: async one => { sent.push(one); return true; },
  })] };
}

function menuFor(orbit: Orbit, subject: { path: string } | { item: string }) {
  let choices: readonly AnyWay[] = [];
  orbit.me.items(ways, all => { choices = all.filter(one => one.module === "notify"); })();
  const offers = { orbit, dialogs: [], open: async () => assert.fail("no second menu") };
  return linesOf(offers, choices, "path" in subject ? "file" : "item", subject, async (way, input) => {
    const go = goes(offers, way, input);
    assert.ok(typeof go === "function");
    await go(orbit.press());
  });
}

class Computer extends Device {
  sent: Banner[] = [];
  override setup(): Setup { return withBanners(super.setup(), this.sent); }
}
const line = {
  source: "activity.acts", line: "task-1", at, by: { person: "ann", agent: null }, from: "others",
  event: "task.finished", says: { zh: "任务已经完成", en: "A task was finished" }, item: "task:hello", part: null, title: "Private title",
  path: null, under: null, place: null, times: 1, first: null, concerns: true, private: false, fresh: false,
} as const;

test("activity.edit-notifications: only eligible news, never another copy of a comment, a review or my own work", { tags: ["notify.news"] }, async () => {
  const { a, b, meet } = await desk();
  const item = (await a.call(createTask, { title: line.title })).out.tasks[0]!;
  await meet();
  const current = { ...line, item };
  assert.deepEqual(menuFor(a.orbit, { item }).map(row => row.id), ["notify.mute"]);
  assert.deepEqual(menuFor(b.orbit, { item }).map(row => row.id), ["notify.follow", "notify.mute"]);
  const read = (change: Partial<Listed> = {}) => news(b.me, { ...current, ...change }, undefined);
  assert.equal(read()?.kind.id, tasks.id);
  assert.equal(read({ event: "decision.concluded" })?.kind.id, decisions.id);
  for (const event of ["review.finished", "comment.created", "decision.vote-cast"]) assert.equal(read({ event }), null);
  assert.equal(read({ concerns: false }), null);
  assert.equal(news(a.me, current, undefined), null);
  assert.equal(read({ source: "press.work" }), null);
  assert.equal(news(b.me, { ...current, source: "press.work" }, notice)?.kind.id, notice.id);
  assert.equal(read({ source: "activity.notes", path: "Article.md", event: "document.edited" })?.kind.id, edits.id);
  assert.equal(read({ private: true })?.private, true);
  assert.notEqual(read()?.matter, read({ line: "second" })?.matter);
  await b.call(setSubscription, { item, mode: "follow" });
  assert.match(read({ concerns: false })!.says, /You follow it|你关注的/);
  assert.equal(read({ concerns: false, by: null }), null, "following cannot stand in for a confirmed author");
  const lost = { ...b.me, get: (of, key) => key === item ? undefined : b.me.get(of, key) } satisfies Stay;
  assert.equal(news(lost, { ...current, concerns: false }), null, "a cached change cannot reveal a hidden title");
  await b.call(setSubscription, { item, mode: "mute" });
  assert.equal(read(), null, "muting also silences ordinary news that names me");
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
  const parts: Module[] = [...taskModules, activity];
  const ann = new Computer(world, parts, "ann"), bob = new Computer(world, parts, "bob");
  const write = (device: Computer, title: string) => world.finish(device.orbit.me.call(createTask, { title }));
  const meet = async () => { for (const device of [ann, bob, ann, bob]) await world.finish(hub.meet(device, "git")); };
  await ann.open(); await bob.open();
  await write(ann, "Earlier");
  await meet();
  await ann.close(); await bob.close();
  for (const device of [ann, bob]) device.modules = [...device.modules, notify];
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
  const mine = new class extends Computer { override setup(): Setup { return { ...super.setup(), workspace: { kind: "solo", name: "Harbour" } }; } }(solo, [...taskModules, activity, notify], "ann");
  await mine.open();
  assert.equal(menuFor(mine.orbit, { path: "Article.md" }).length, 0);
  await solo.finish(mine.orbit.me.call(createTask, { title: "Own" }));
  await solo.finish(mine.orbit.as({ person: mine.person, agent: { id: "alpha" } }, "agent").call(createTask, { title: "Agent done" }));
  const soloNews = news(mine.orbit.me, { ...line, by: { person: mine.person, agent: "alpha" }, from: "here" }, undefined);
  assert.equal(soloNews?.kind.id, tasks.id);
  assert.equal(news(mine.orbit.me, { ...line, by: { person: mine.person, agent: null }, from: "here" }, undefined), null);
  assert.equal(news(mine.orbit.me, { ...line, event: "decision.concluded", by: { person: mine.person, agent: "alpha" } }, undefined), null);
  await mine.close();
});

test("notify.news: a reader follows a colleague’s note, hears only the next edit, then mutes it privately", { tags: ["notify.news"] }, async t => {
  const world = new World(99), path = "Guide/Shorebirds.md";
  class Reader extends VaultDevice {
    sent: Banner[] = [];
    override host() { return { ...super.host(), privacy: { tell() {} } }; }
    opened: string[] = [];
    override setup(): Setup {
      const base = withBanners({ ...super.setup(), workspace: { kind: "team", name: "Spring guide" } }, this.sent);
      const ui = { notes: { show: async (note: string) => this.opened.push(note) } };
      return { ...base, services: [...base.services!, offer(screens, ui as unknown as Screens)] };
    }
  }
  const device = () => new Reader(world, [realActivity, proven("bob"), notify], "bob", sharedRegister);
  const mac = device(), phone = device();
  for (const one of [mac, phone]) {
    one.vault.seed(path, "Before");
    await one.open();
    t.after(() => one.close());
  }
  const edit = async (one: Reader) => {
    one.vault.edit(path, "New version " + world.now, { is: "carrier" });
    await world.run(world.now + 40_000);
  };
  const menu = () => menuFor(mac.orbit, { path });
  const choose = async (name: string) => {
    const choice = menu().find(one => one.label[1] === name);
    assert.ok(choice, `The note menu offers ${name}`);
    await world.finish(Promise.resolve(choice.onPress({ event: new Event("click") } as never)));
  };
  await edit(mac);
  assert.equal(mac.sent.length, 0);
  await choose("Follow");
  assert.deepEqual(menu().map(one => one.checked), [true, false]);
  assert.equal(mac.sent.length, 0, "no backfill");
  await edit(mac);
  assert.equal(mac.sent.length, 1);
  assert.match(mac.sent[0]!.body, /You follow it/);
  mac.sent[0]!.pressed();
  await world.run();
  assert.deepEqual(mac.opened, [path], "the alert opens the followed note, not an unrelated Inbox");
  assert.doesNotMatch(mac.disk.names("log/").map(p => mac.disk.peek(p)).join(""), /notify\.subscription|Shorebirds/);
  await mac.close();
  await mac.open();
  assert.equal(preference(mac.orbit.me, { path })?.mode, "follow", "saved on this device");
  const hub = new Hub(world);
  for (const one of [mac, phone]) await world.finish(hub.meet(one, "git"));
  assert.equal(preference(phone.orbit.me, { path }), undefined, "no choice on the other team device");
  await edit(phone);
  assert.equal(phone.sent.length, 0);
  let settings: readonly Line[] = [];
  const stop = following(mac.orbit.me, rows => { settings = rows; });
  const counts = () => {
    const [row] = settings;
    return row?.kind === "row" && row.control && "words" in row.control ? row.control.words.en : null;
  };
  assert.equal(counts(), "Following 1 · Muted 0");
  await choose("Mute");
  assert.deepEqual(menu().map(one => one.checked), [false, true]);
  assert.equal(counts(), "Following 0 · Muted 1");
  await world.run(world.now + 4 * 60 * 60_000);
  await edit(mac);
  assert.equal(mac.sent.length, 1);
  await choose("Mute");
  assert.equal(counts(), null, "pressing the checked choice again restores the default");
  stop?.();
  assert.deepEqual(mac.orbit.problems.map(p => String(p.error)), []);
});

test("notify.news: an assignment arrives once on a followed task and still arrives on a muted task", { tags: ["notify.news", "notify.mention-delivery"] }, async t => {
  const world = new World(199), hub = new Hub(world);
  const ann = new Device(world, taskModules, "ann");
  const bob = new Computer(world, [...taskModules, realActivity, notify, {
    of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts"),
  }], "bob", { privacy: { tell() {} } });
  await ann.open();
  await bob.open();
  t.after(async () => { await ann.close(); await bob.close(); });
  const meet = async () => { for (const one of [ann, bob]) await world.finish(hub.meet(one, "git")); };
  for (const mode of ["follow", "mute"] as const) {
    const item = (await world.finish(ann.orbit.me.call(createTask, { title: mode, due: null }))).out.tasks[0]!;
    await meet();
    await world.finish(bob.orbit.me.call(setSubscription, { item, mode }, { press: bob.orbit.press() }));
    await world.finish(ann.orbit.me.call(assignTask, { tasks: [item], add: [{ to: "person", person: "bob" }] }));
    await meet();
    const waiting = await world.finish(bob.orbit.me.call(listWaiting, {}));
    assert.equal(waiting.out.entries.find(one => one.item === item)?.kind, "assigned");
    assert.equal(bob.sent.length, 1, mode);
    assert.match(bob.sent.shift()!.body, /gave you/);
    assert.doesNotMatch([...hub.files.values()].join(""), /notify\.subscriptions/);
  }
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
