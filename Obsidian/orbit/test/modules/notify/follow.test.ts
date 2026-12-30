import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { listActivity } from "../../../src/contracts/activity.ts";
import { createDecision, startVote, updateDecision } from "../../../src/contracts/decision.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { inboxModule, listWaiting, updateEntries } from "../../../src/contracts/inbox.ts";
import { notifyModule } from "../../../src/contracts/notify.ts";
import { createProject, deleteProject, projects, updateProject } from "../../../src/contracts/project.ts";
import { banners } from "../../../src/contracts/services.ts";
import { createTask, updateTask } from "../../../src/contracts/task.ts";
import { getHelp, toolModule } from "../../../src/contracts/tool.ts";
import { offer, undo, ways, type Line, type Operation, type Options, type Setup } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { modules } from "../activity/fixture.ts";
import { Clock } from "../decision/fixture.ts";
import { path as note, vault } from "../mention/team.ts";
import { Device } from "../task/fixture.ts";

const notify = { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") };
const inbox = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const subscribe = notifyModule.operations.setSubscription;

function withNotices(base: Setup, sent: string[]): Setup {
  return { ...base, language: "en", services: [...base.services!, offer(banners, {
    os: "mac", state: "allowed", inFront: false, ask: async () => "allowed",
    show: async banner => { sent.push(banner.body); return true; },
  })] };
}

async function team(t: TestContext) {
  const world = new Clock(314), hub = new Hub(world), sent: string[] = [];
  class Reader extends Device {
    override setup(): Setup { return withNotices(super.setup(), sent); }
  }
  const writer = new Device(world, modules, "ann", { privacy: { tell() {} } });
  const reader = new Reader(world, [...modules, inbox, notify], "bob", { privacy: { tell() {} } });
  const open = async (device: Device) => {
    const orbit = await device.open();
    t.after(() => device.close());
    return <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) =>
      world.finish(orbit.me.call(op, input, { press: orbit.press(), ...options }));
  };
  const write = await open(writer), read = await open(reader);
  const sync = async () => {
    for (const device of [writer, reader]) await world.finish(hub.meet(device, "git"));
    await world.run(world.now + 10_000);
    if (reader.orbit.problems.length) throw reader.orbit.problems[0]!.error;
  };
  return { world, writer, reader, write, read, sync, sent, hub };
}

test("notification help and offered operations do not advertise automatic note tracking", { tags: ["notify.news"] }, async t => {
  const world = new Clock(748), device = new Device(world, [notify, {
    of: toolModule, load: () => import("../../../src/modules/tool/index.ts"),
  }], "bob", { privacy: { tell() {} } });
  const orbit = await device.open();
  t.after(() => device.close());
  const offered = orbit.offered({ person: device.person, agent: { id: "alphaino" } }, "agent").map(op => op.id);
  const help = (await world.finish(orbit.me.call(getHelp, { about: "notify", language: "en" }))).out.text;
  assert.ok(offered.includes("notify.check"));
  assert.match(help, /notify\.check/);
  assert.deepEqual([offered.includes("notify.track-notes"), help.includes("notify.track-notes")], [false, false]);
});

test("team readers have follow controls for a project they did not create", { tags: ["notify.news"] }, async t => {
  const { write, read, reader, sync } = await team(t);
  const { project } = (await write(createProject, { name: "Coast" })).out;
  await sync();
  const subject = { item: project, mode: "follow" } as const;
  const checked = () => {
    let result: boolean | undefined;
    reader.orbit.me.items(ways, all => {
      const menu = all.find(one => one.id === "notify.follow")?.data;
      if (menu?.fits?.(subject, reader.orbit.me)) result = menu.checked?.(subject, reader.orbit.me);
    })();
    return result;
  };
  assert.equal(checked(), false, "Follow is missing from a readable project");
  await read(subscribe, subject);
  assert.equal(checked(), true, "the choice is checked on reopening the menu");
  await read(subscribe, subject);
  assert.equal(checked(), false);
});

test("a project removed on a teammate’s device disappears from an open subscription list", { tags: ["notify.news"] }, async t => {
  const { following } = await import("../../../src/modules/notify/subscriptions.ts");
  const { read, write, reader, writer, sync, sent } = await team(t);
  const { project } = (await write(createProject, { name: "Coast" })).out;
  await sync();
  await read(subscribe, { item: project, mode: "follow" });
  let row: Line | undefined;
  const stop = following(reader.orbit.me, lines => { row = lines[0]; });
  t.after(() => stop?.());
  const count = () => row?.kind === "row" && row.control && "words" in row.control ? row.control.words.en : "";
  assert.equal(count(), "Following 1 · Muted 0");
  await write(updateProject, { project, set: { name: "Shore" } });
  await sync();
  assert.equal(sent.length, 1, sent.join(", "));
  assert.match(sent[0]!, /You follow it/);
  await write(deleteProject, { project }, { expect: writer.orbit.me.get(projects, project)!.$.revision });
  await sync();
  assert.ok(!reader.orbit.me.get(projects, project));
  assert.equal(count(), "", "the open list still includes a project that no longer exists");
});

test("a direct vote invitation is not folded into an earlier update after mute", { tags: ["notify.news"] }, async t => {
  const { read, write, sync, sent } = await team(t);
  const decision = (await write(createDecision, {
    question: "Which pier?", options: [{ words: "West" }, { words: "East" }], voters: [],
  })).out.decisions[0]!;
  await sync();
  assert.equal(sent.length, 0, "the reader is not named in the draft");
  await read(subscribe, { item: decision, mode: "follow" });
  await write(updateDecision, { decision, set: { question: "Which landing?" } });
  await sync();
  assert.equal(sent.length, 1, "a routine change reached the follower");
  assert.match(sent[0]!, /You follow it/);
  sent.length = 0;
  await read(subscribe, { item: decision, mode: "mute" });
  await write(startVote, { decision });
  await sync();
  const waiting = (await read(listWaiting, {})).out.entries.find(entry => entry.item === decision);
  assert.equal(waiting?.kind, "decide");
  assert.equal(sent.length, 1, "a vote request must still ring seconds after the update");
  assert.match(sent[0]!, /waits for your decision/);
});

test("undo restores a task follow and clearing both choices leaves no shared preferences", { tags: ["notify.news"] }, async t => {
  const { read, write, reader, sync, world, sent, hub } = await team(t);
  const task = (await write(createTask, { title: "Jetty", due: null })).out.tasks[0]!;
  const { project } = (await write(createProject, { name: "Coast" })).out;
  await sync();
  await read(subscribe, { item: task, mode: "follow" });
  const { act } = await read(subscribe, { item: task, mode: "mute" });
  await read(undo, { act: act! });
  await read(subscribe, { item: project, mode: "mute" });
  await write(updateTask, { tasks: [task], set: { title: "Wharf" } });
  await sync();
  assert.equal(sent.length, 1, sent.join(", "));
  assert.match(sent[0]!, /You follow it/);
  const { preference } = await import("../../../src/contracts/subscriptions.ts");
  for (const item of [project, task]) await read(subscribe, { item, mode: "normal" });
  await reader.close();
  await reader.open();
  for (const item of [project, task]) assert.equal(preference(reader.orbit.me, { item })?.mode, "normal");
  await world.finish(hub.meet(reader, "git"));
  assert.doesNotMatch([...hub.files.values()].join(""), /notify\.subscriptions/);
});

async function notes(t: TestContext, name: string) {
  const app = await vault("Harbour", true, [], ["activity", "notify"]);
  await app.close();
  const base = app.setup(), host = app.host.bind(app), sent: string[] = [];
  app.host = () => ({ ...host(), privacy: { tell() {} } });
  app.setup = () => withNotices({ ...base, workspace: { kind: "team", name } }, sent);
  await app.open();
  t.after(() => app.close());
  await app.world.finish(app.orbit.part("mention").start());
  await app.world.run();
  const edit = async (text: string) => {
    app.pages.files.set(note, text);
    app.kit.files.put(note, text, { is: "carrier" });
    app.kit.files.flush();
    await app.world.run(app.world.now + 45_000);
    if (app.orbit.problems.length) throw app.orbit.problems[0]!.error;
  };
  return { app, sent, edit };
}

test("following a registered note follows its identity through rename, not the next file at its old path", { tags: ["notify.news"] }, async t => {
  const { preference } = await import("../../../src/contracts/subscriptions.ts");
  const { app, edit, sent } = await notes(t, "Coast"), moved = "Notes/Pier.md";
  const { file } = (await app.press(ensureFile, { path: note })).out;
  await app.press(subscribe, { path: note, mode: "follow" });
  await app.move(note, moved, { is: "typed" });
  assert.equal((await app.press(ensureFile, { path: moved })).out.file, file);
  await edit("A different plan");
  assert.notEqual((await app.press(ensureFile, { path: note })).out.file, file);
  const choices = [moved, note].map(path => preference(app.orbit.me, { path })?.mode);
  assert.deepEqual({ choices, sent }, { choices: ["follow", undefined], sent: [] });
});

test("a private choice on an unregistered note moves with its folder without registering it for the team", { tags: ["notify.news"] }, async t => {
  const { preference } = await import("../../../src/contracts/subscriptions.ts");
  const { app, edit, sent } = await notes(t, "Coast");
  const shared = () => app.disk.names("log/").map(path => app.disk.peek(path)).join("");
  const before = shared();
  await app.press(subscribe, { path: note, mode: "follow" });
  assert.equal(shared(), before, "choosing Follow did not create a shared file record");
  await assert.rejects(app.press(notifyModule.operations.trackSubscriptions, {}), { code: "not-allowed" });
  await app.move("Notes", "Charts", { is: "typed" });
  await edit("A different plan");
  assert.equal(preference(app.orbit.me, { path: "Charts/Harbour.md" })?.mode, "follow");
  assert.equal(preference(app.orbit.me, { path: note }), undefined);
  assert.deepEqual(sent, []);
});

test("one direct mention on a followed note does not silence an unrelated edit hours later", { tags: ["notify.news"] }, async t => {
  const { app, sent, edit } = await notes(t, "Coast");
  await app.press(subscribe, { path: note, mode: "follow" });
  await edit("Harbour plan");
  assert.equal(sent.length, 1, "an ordinary change reaches this reader");
  assert.match(sent[0]!, /You follow it/);
  sent.length = 0;
  await app.world.run(app.world.now + 2 * 60 * 60_000);
  const direct = "@Ada can you check the cost?";
  await edit(direct);
  const [entry] = (await app.press(listWaiting, {})).out.entries.filter(one => one.kind === "mention");
  assert.ok(entry?.since);
  assert.equal(sent.length, 1, sent.join(", "));
  assert.match(sent[0]!, /mentioned you/);
  await app.press(updateEntries, { entries: [{ entry: entry.entry, round: entry.round }], set: { read: true } });
  await app.world.run(app.world.now + 2 * 60 * 60_000);
  sent.length = 0;
  await edit(direct + "\n\nThe pier now opens at noon.");
  const current = (await app.press(listWaiting, {})).out.entries.find(one => one.entry === entry.entry);
  assert.ok(current?.read && current.round === entry.round);
  const changes = (await app.press(listActivity, { concerns: true, each: true })).out.lines;
  const since = entry.since;
  assert.ok(changes.some(row => row.path === note && row.at > since), "there is a later, eligible edit");
  assert.equal(sent.length, 1, "an old read mention must not suppress a new ordinary edit");
  assert.match(sent[0]!, /You follow it/);
});

test("the same person in another team does not inherit a follow; mute still allows direct mentions", { tags: ["notify.news"] }, async t => {
  const { preference } = await import("../../../src/contracts/subscriptions.ts");
  const first = await notes(t, "Coast"), second = await notes(t, "Inland");
  await first.app.press(subscribe, { path: note, mode: "follow" });
  await second.edit("Inland plan");
  assert.equal(second.sent.length, 0);
  assert.equal(preference(second.app.orbit.me, { path: note }), undefined);
  await second.app.press(subscribe, { path: note, mode: "mute" });
  await second.edit("@Ada can you confirm the station?");
  assert.equal(second.sent.length, 1);
  assert.match(second.sent[0]!, /mentioned you/);
  assert.equal(preference(first.app.orbit.me, { path: note })?.mode, "follow");
});
