import assert from "node:assert/strict";
import { test } from "node:test";
import { reminded, type Reminded } from "../../../src/contracts/calendar.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { showing } from "../../../src/contracts/detail.ts";
import { inboxModule, inboxView, listWaiting, ring, updateEntries, waiting, type Found } from "../../../src/contracts/inbox.ts";
import { comments, groupMinutes, here, notifyModule, rememberTold, thisDevice, told } from "../../../src/contracts/notify.ts";
import { banners, type Banner, type BannerState } from "../../../src/contracts/services.ts";
import { createTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { contract, give, implement, offer, updateSettings, type Context, type Key, type Module, type Setup } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { matchesWhen } from "../../../src/modules/config/sentence.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { activity } from "../activity/fixture.ts";
import { taskModules } from "../task/fixture.ts";

const journal = contract({ id: "journal", name: { en: "Journal", zh: "日记" }, what: { en: "Events", zh: "事件" }, alarms: true, signals: [reminded, showing] });
const notify: Module = { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") };
const today: Reminded = { day: "2026-05-12", counts: { today: 1, soon: 0, overdue: 0, again: 0 }, only: "task:daily" };
async function open(privateNote = false, before = 0, extra: readonly Module[] = []) {
  let events!: Context, accept = true, attempts = 0;
  const world = new World(37), sent: Banner[] = [];
  const service = {
    os: "mac" as const, state: "allowed" as BannerState, inFront: false,
    async show(value: Banner) {
      attempts++;
      if (accept) sent.push(value);
      return accept;
    },
    async ask() { throw new Error("no automatic requests"); },
  };
  const parts: Module[] = [
    ...taskModules, ...extra,
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => privateNote ? "private" : "shared", nameOf: () => "Harbour guide" }) }) },
    { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
    { of: journal, load: async () => ({ default: implement(journal, context => { events = context; return { alarms() {} }; }) }) },
  ];
  const opened: string[] = [];
  const surface = { visible: () => false, open: async (v: { id: string }) => { opened.push(v.id); } };
  class Mac extends Device {
    override setup(): Setup {
      const setup = super.setup();
      return { ...setup, language: "en", services: [...setup.services!, offer(banners, service), offer(screens, surface as unknown as Screens)] };
    }
  }
  if (!before) parts.push(notify);
  const device = new Mac(world, parts);
  await device.open();
  const answer = async (text: string) => {
    const value = (await world.finish(device.orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent").call(createComment, { on: { item: "file:k7m2q9xd4p" }, text }))).out;
    if (device.orbit.problems.length) throw device.orbit.problems[0]!.error;
    return value;
  };
  async function reopen() { await device.close(); await device.open(); }
  if (before) {
    for (let n = 0; n < before; n++) await answer("Old " + n);
    parts.push(notify);
    await reopen();
  }
  const healthy = () => {
    const issue = device.orbit.problems[0];
    if (issue) throw issue.error;
    assert.equal(device.orbit.parts().find(one => one.id === "notify")?.state, "running", JSON.stringify(device.orbit.parts()));
  };
  healthy();
  const remind = async () => {
    events.work.once("day", "now", by => events.emit(reminded, today, by));
    await world.run();
  };
  return { device, world, sent, service, surface, opened, remind, answer, reopen, attempts: () => attempts,
    accept(value: boolean) { accept = value; },
    preview: () => world.finish(device.orbit.me.call(updateSettings, { set: { "notify.system-banners": "text" }, for: "device" })),
    entries: async () => (await world.finish(device.orbit.me.call(listWaiting, {}))).out.entries,
  };
}

test("thirty old answers stay silent, one new answer and a reminder once each, also after restart", { tags: ["notify.initial-baseline", "notify.receipts", "notify.system-banners"] }, async () => {
  const { device, sent, answer, remind, reopen, entries } = await open(false, 30);
  assert.equal(sent.length, 0);
  assert.equal([...device.orbit.me.all(told)].length, 30);
  await answer("The harbour fees");
  await remind();
  await reopen();
  await remind();
  assert.equal(sent.length, 2);
  assert.match(sent[0]!.body, /Harbour guide/);
  assert.doesNotMatch(JSON.stringify(sent), /harbour fees|file:|task:/);
  assert.match(sent[1]!.body, /reminder/i);
  assert.equal((await entries()).length, 31);
  await device.close();
});

test("only an explicit preview shows others’ words and nothing identifies a private page", { tags: ["notify.banner-preview"] }, async () => {
  for (const secret of [false, true]) {
    const { device, sent, answer, preview } = await open(secret);
    await answer("First secret");
    await preview();
    await answer("Second secret");
    assert.equal(sent.length, 2);
    assert.doesNotMatch(JSON.stringify(sent), /First secret/);
    if (secret) assert.doesNotMatch(JSON.stringify(sent), /Harbour|Second secret|alphaino/i);
    else assert.match(sent[1]!.body, /Second secret/);
    await device.close();
  }
});

test("a refused submission releases receipts and retries outstanding matters only when permitted again", { tags: ["notify.retry-native"] }, async () => {
  const { device, world, sent, answer, attempts, accept } = await open();
  accept(false);
  await answer("First");
  await answer("Next");
  assert.equal(attempts(), 1);
  assert.ok(device.orbit.me.get(here, thisDevice)?.refused);
  assert.equal([...device.orbit.me.all(told)].length, 0);
  accept(true);
  await world.finish(device.orbit.me.call(rememberTold, { told: [], refused: false }, { press: device.orbit.press() }));
  assert.equal(sent.length, 2);
  await device.close();
});

test("solo grouping in Advanced uses the chosen interval for repeated agent updates", { tags: ["notify.folding"] }, async t => {
  const { device, world, sent } = await open(false, 0, [activity]);
  t.after(() => device.close());
  const { me } = device.orbit;
  const { kind } = me.workspace;
  assert.ok(kind === "solo");
  assert.ok(matchesWhen(groupMinutes.when, { workspace: { kind }, form: "computer" }));
  assert.deepEqual([groupMinutes.level, groupMinutes.at, me.setting(groupMinutes)], ["advanced", "notify/tuning", 30]);
  await world.finish(me.call(updateSettings, { set: { [groupMinutes.id]: 15 }, for: "person" }));
  assert.equal(me.setting(groupMinutes), 15);

  const task = (await world.finish(me.call(createTask, { title: "Draft", due: null }))).out.tasks[0]!;
  const agent = device.orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  const edit = (title: string) => world.finish(agent.call(updateTask, { tasks: [task], set: { title } }, { expect: me.get(tasks, task)!.$.revision }));
  await edit("First");
  assert.equal(sent.length, 1);
  await world.run(world.now + 10 * 60_000);
  await edit("Within the interval");
  assert.equal(sent.length, 1);
  await world.run(world.now + 10 * 60_000);
  await edit("Past 15 minutes but before 30");
  assert.equal(sent.length, 2);
});

test("a team can choose either value for each kind, never the lock screen preview", { tags: ["notify.kind-settings", "notify.managed-settings"] }, async () => {
  const world = new World(129);
  class Team extends Device {
    override setup(): Setup { return { ...super.setup(), workspace: { kind: "team", name: "Harbour" } }; }
  }
  const device = new Team(world, [notify], "lin");
  const orbit = await device.open();
  for (const setting of notifyModule.settings) {
    if (setting.at === "notify/kinds") assert.deepEqual("locks" in setting && setting.locks, [true, false], setting.id);
    else if (setting.id === "notify.system-banners") assert.equal(setting.for, "device");
  }
  const stop = new AbortController(), stay = orbit.stay(orbit.me, stop.signal);
  const seen: number[] = [];
  stay.settings([comments, groupMinutes], () => { seen.push(stay.setting(groupMinutes)); });
  await world.finish(orbit.me.call(updateSettings, { set: { [comments.id]: false, [groupMinutes.id]: 15 }, for: "team" }));
  assert.equal(stay.setting(comments), false);
  assert.equal(stay.setting(groupMinutes), 15);
  assert.ok(seen.includes(15));
  await world.finish(orbit.me.call(updateSettings, { set: { [groupMinutes.id]: 45 }, for: "person" }));
  assert.equal(stay.setting(groupMinutes), 45);
  stop.abort();
  await device.close();
});

test("an inbox in front consumes without a banner, not again when it goes behind", { tags: ["notify.system-banners"] }, async () => {
  const { device, service, surface, answer, sent } = await open();
  surface.visible = () => true;
  service.inFront = true;
  await answer("In sight");
  service.inFront = false;
  await answer("Out of sight");
  assert.equal(sent.length, 1);
  assert.equal([...device.orbit.me.all(told)].length, 2);
  await device.close();
});

test("notify.mention-delivery: an item already read or archived produces no banner and is told at most once", { tags: ["notify.mention-delivery"] }, async () => {
  const { device, world, sent, answer, entries } = await open();
  await answer("First note");
  assert.equal(sent.length, 1);
  const list = await entries();
  await world.finish(device.orbit.me.call(updateEntries, { entries: [{ entry: list[0]!.entry, round: list[0]!.round }], set: { read: true } }));
  await world.run();
  assert.equal(sent.length, 1);
  await device.close();
});

test("notify.native-open-focus: pressing a grouped banner opens the inbox; a closed vault ignores late clicks", { tags: ["notify.native-open-focus"] }, async () => {
  const { device, world, sent, opened } = await open();
  const agent = device.orbit.as({ person: device.person, agent: { id: "alphaino" } }, "agent");
  await world.finish(Promise.all(["One", "Two", "Three", "Four"].map(text =>
    agent.call(createComment, { on: { item: "file:k7m2q9xd4p" }, text })
  )));
  assert.equal(sent.length, 1);
  sent[0]!.pressed();
  await world.run();
  assert.ok(opened.includes(inboxView.id));
  const before = opened.length;
  await device.close();
  sent[0]!.pressed();
  await world.run();
  assert.equal(opened.length, before);
});

test("notify.blocked-storage: unreadable device storage is set aside and notifications restart silently; zeroed storage rebuilds cleanly", { tags: ["notify.blocked-storage"] }, async () => {
  const { device, world, sent, answer } = await open();
  await answer("Existing one");
  assert.equal(sent.length, 1);
  await device.close();
  await world.finish(device.local.write("kernel/device.notify.told", "{broken json"));
  await device.open();
  const health = await world.finish(device.orbit.health());
  assert.ok(health.aside.some(entry => entry.path.includes("device.notify.told") && entry.why === "malformed"), JSON.stringify(health.aside));
  assert.equal(sent.length, 1);
  await answer("After recovery");
  assert.equal(sent.length, 2);
  await device.close();
  await world.finish(device.local.write("kernel/device.notify.here", "\0\0\0\0"));
  await device.open();
  const clean = await world.finish(device.orbit.health());
  assert.equal(clean.aside.some(entry => entry.path.includes("device.notify.here")), false);
  assert.equal(sent.length, 2);
  await answer("After zero rebuild");
  assert.equal(sent.length, 3);
  await device.close();
});

const late = contract({ id: "late", name: { zh: "迟到", en: "Late" }, gives: [give(waiting, { id: "late.waiting", feature: "inbox.open", data: {} })] });

test("an answer that arrives after Orbit began is told although its source could not be read at the baseline", { tags: ["notify.initial-baseline"] }, async () => {
  let readable = false;
  const rows: Found[] = [];
  const source: Module = {
    of: late,
    load: async () => ({
      default: implement(late, () => ({
        gives: { "late.waiting": { read: () => { if (!readable) throw new Error("not read yet"); return { entries: rows }; } } },
      })),
    }),
  };
  const { device, world, sent } = await open(false, 0, [source]);
  assert.equal(device.orbit.me.get(here, thisDevice)?.sources?.includes("late.waiting"), false);
  readable = true;
  rows.push({
    entry: "answer/late:1", round: "1", kind: "answer", item: "file:k7m2q9xd4p" as Key, title: "The harbour fees", line: null,
    where: "Harbour guide", since: new Date(world.now + 1_000).toISOString(), due: null,
    from: { person: device.person, agent: "alphaino" }, revision: null, private: false,
  });
  await world.run(world.now + 5_000);
  await world.finish(device.orbit.me.call(ring, { at: new Date(world.now).toISOString() }));
  assert.equal(sent.length, 1);
  await device.close();
});
