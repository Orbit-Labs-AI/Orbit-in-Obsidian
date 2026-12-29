import assert from "node:assert/strict";
import { test } from "node:test";
import { reminded, type Reminded } from "../../../src/contracts/calendar.ts";
import { commentModule, createComment } from "../../../src/contracts/comment.ts";
import { showing } from "../../../src/contracts/detail.ts";
import { inboxModule, listWaiting } from "../../../src/contracts/inbox.ts";
import { comments, here, notifyModule, rememberTold, thisDevice, told } from "../../../src/contracts/notify.ts";
import { banners, type Banner, type BannerState } from "../../../src/contracts/services.ts";
import { contract, implement, offer, updateSettings, type Context, type Module, type Setup } from "../../../src/kernel/index.ts";
import { createCommentModule } from "../../../src/modules/comment/index.ts";
import { screens, type Screens } from "../../../src/ui/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { taskModules } from "../task/fixture.ts";

const journal = contract({ id: "journal", name: { en: "Journal", zh: "日记" }, what: { en: "Events", zh: "事件" }, alarms: true, signals: [reminded, showing] });
const notify: Module = { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") };
const today: Reminded = { day: "2026-05-12", counts: { today: 1, soon: 0, overdue: 0, again: 0 }, only: "task:daily" };
async function open(privateNote = false, before = 0) {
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
    ...taskModules,
    { of: commentModule, load: async () => ({ default: createCommentModule({ privacy: () => privateNote ? "private" : "shared", nameOf: () => "Harbour guide" }) }) },
    { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
    { of: journal, load: async () => ({ default: implement(journal, context => { events = context; return { alarms() {} }; }) }) },
  ];
  const surface = { visible: () => false };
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
  return { device, world, sent, service, surface, remind, answer, reopen, attempts: () => attempts,
    accept(value: boolean) { accept = value; },
    preview: () => world.finish(device.orbit.me.call(updateSettings, { set: { "notify.system-banners": "text" }, for: "device" })),
    entries: async () => (await world.finish(device.orbit.me.call(listWaiting, {}))).out.entries,
  };
}

test("thirty old answers stay silent, one new answer and a reminder once each, also after restart", async () => {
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

test("only an explicit preview shows others’ words and nothing identifies a private page", async () => {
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

test("a refused submission releases receipts and retries outstanding matters only when permitted again", async () => {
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

test("a team can choose either value for each kind, never the lock screen preview", async () => {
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
  await world.finish(orbit.me.call(updateSettings, { set: { [comments.id]: false }, for: "team" }));
  assert.equal(orbit.stay(orbit.me, new AbortController().signal).setting(comments), false);
  await device.close();
});

test("an inbox in front consumes without a banner, not again when it goes behind", async () => {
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
