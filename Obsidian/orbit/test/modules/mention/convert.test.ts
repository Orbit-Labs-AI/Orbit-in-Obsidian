import assert from "node:assert/strict";
import { test } from "node:test";
import type { Actor, RecordChange } from "../../../src/contracts/access.ts";
import { mayChangeLink } from "../../../src/modules/mention/convert/rights.ts";
import { passages } from "../../../src/contracts/anchor.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { privateFolder } from "../../../src/contracts/guard.ts";
import { dialogs, updateSettings } from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { VaultDevice } from "../document/harness.ts";
import { convertDialog, convertMention, listPlaces, mentionLinkKey, mentionLinks, mentionModule, noteCalls, unlinkMention } from "../../../src/contracts/mention.ts";
import { inboxModule, listWaiting, marks } from "../../../src/contracts/inbox.ts";
import { suggestion } from "../../../src/modules/mention/convert/dialog.ts";
import { createTask, deleteTask, tasks, updateTask } from "../../../src/contracts/task.ts";
import { World } from "../../kit/world/world.ts";
import { domHost } from "../../ui/dom-host.ts";
import { Device, only, taskModules } from "../task/fixture.ts";
import { path, vault } from "./team.ts";

const source = "comment:rates", words = "Please check rates", mode = { kind: "create", title: "Check rates" } as const;
const request = { source, words, mode };

async function setup(person = "gh-ada") {
  const world = new World(431), device = new Device(world, [...taskModules, { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") }, { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") }], person);
  await device.open();
  for (const id of ["task", "mention"]) await world.finish(device.orbit.part(id).start());
  const { me } = device.orbit;
  return { world, me, stop: () => device.close(), press: () => device.orbit.press(), convert: () => world.finish(me.call(convertMention, request)) };
}

test("offline acceptance reuses the task for that holder, not another person's task, also after detaching", { tags: ["mention.convert", "task.create"] }, async () => {
  const keys = [];
  for (const person of ["gh-ada", "gh-ada", "gh-bob"]) {
    const { world, me, convert, stop } = await setup(person);
    try {
      const { out } = await convert();
      keys.push(out.task);
      assert.equal(me.get(tasks, out.task)?.title, mode.title);
      assert.equal(me.get(mentionLinks, out.link)?.task, out.task);
      assert.equal((await convert()).out.reused, true);
      await world.finish(me.call(unlinkMention, { link: out.link }));
      assert.ok(!me.get(mentionLinks, out.link)?.task);
      assert.equal((await convert()).out.task, out.task);
      assert.equal([...me.all(tasks)].length, 1);
      await assert.rejects(world.finish(me.call(convertMention, { ...request, person: "someone-else" })), only("other-person"));
    } finally { await stop(); }
  }
  assert.equal(keys[0], keys[1]);
  assert.notEqual(keys[0], keys[2]);
});

test("only a holder or their agent in a team can create, undo or detach a mention link", { tags: ["mention.convert", "access.check"] }, () => {
  const owner: Actor = { person: "gh-ada", device: "laptop", solo: false, maintains: false, now: 0, restores: false };
  const key = mentionLinkKey(source, owner.person), set = { source, person: owner.person };
  const before = { ...set, $: { made: { by: { person: owner.person }, device: owner.device } } };
  for (const is of ["create", "change", "delete", "restore"] as const) {
    const change = { is, key, field: "task", set, before } as unknown as RecordChange<typeof mentionLinks>;
    assert.equal(mayChangeLink({ ...change, key: mentionLinkKey(source, "gh-bob") }, owner).yes, false);
    assert.equal(mayChangeLink(change, owner).yes, true);
    assert.equal(mayChangeLink(change, { ...owner, agent: { id: "alphaino" } }).yes, true);
    assert.equal(mayChangeLink(change, { ...owner, solo: true }).yes, false);
    assert.equal(mayChangeLink(change, { ...owner, person: "gh-bob", maintains: true }).yes, false);
  }
});

test("a deleted task stays deleted; the next conversion gets a different key", { tags: ["mention.convert", "task.create"] }, async () => {
  const { world, me, stop, press, convert } = await setup();
  try {
    const { out: { task } } = await convert();
    await world.finish(me.call(deleteTask, { tasks: [task] }, { expect: me.get(tasks, task)!.$.revision, press: press() }));
    assert.notEqual((await convert()).out.task, task);
    assert.equal(me.fate(tasks, task), "deleted");
    assert.equal(createTask.input.check({ title: "Fake", source: "comment:rates" }).ok, false);
  } finally { await stop(); }
});

test("only a successful conversion marks the displayed round read", { tags: ["mention.convert", "inbox.mention-read-when-done"] }, async t => {
  const app = await vault("Harbour", true, [], ["anchor", "task", "detail", "editor", "project"]);
  t.after(() => app.close());
  const { me } = app.orbit;
  const { out: { file } } = await app.press(ensureFile, { path });
  const text = "@Ada please check rates";
  app.pages.files.set(path, text);
  app.kit.files.put(path, text, { is: "carrier" });
  app.kit.files.flush();
  await app.world.run();
  const row = (await app.press(listWaiting, {})).out.entries.find(one => one.kind === "mention")!;
  const part = me.get(noteCalls, file)!.parts.find(one => one.entry === row.entry)!;
  const reminder = { entry: row.entry, round: row.round };
  const chosen = { file, source: part.source, words: part.words, reminder, mode };
  await assert.rejects(app.press(convertMention, { ...chosen, mode: { ...mode, title: " " } }), only("untitled"));
  await assert.rejects(app.press(convertMention, { ...chosen, reminder: { ...reminder, round: "stale" } }), only("changed"));
  assert.equal([...me.all(marks)].length, 0);
  assert.equal([...me.all(tasks)].length, 0);
  assert.equal([...me.all(mentionLinks)].length, 0);
  const { out } = await app.press(convertMention, chosen);
  const [mark] = me.all(marks);
  assert.ok(mark);
  assert.deepEqual(mark.readMark, { round: reminder.round, on: true });
  assert.equal(mark.$.made.act, me.get(tasks, out.task)!.$.made.act);
  assert.deepEqual(suggestion("- [ ] @Ada Check rates ⏫ 📅 2027-03-10"), { title: "Check rates", priority: "high", due: "2027-03-10" });
});

test("a named shared passage is pinned with its task in one write and the source file never changes", { tags: ["mention.convert", "mention.places"] }, async () => {
  const world = new World(87), path = "Port.md", text = "# Harbour\n\n@everyone Check the night rate.\n";
  const device = new class extends VaultDevice {
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Port" } }; }
  }(world, [...taskModules, ...modules.filter(one => ["mention", "guard"].includes(one.of.id))]);
  device.vault.seed(path, text);
  const orbit = await device.open(), { me } = orbit;
  try {
    orbit.setRole("maintainer");
    await device.register();
    await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }));
    await world.finish(orbit.still());
    const { out: { file } } = await world.finish(me.call(ensureFile, { path }));
    const list = () => world.finish(me.call(listPlaces, { file, unconverted: true }));
    const first = (await list()).out.places[0]!;
    assert.equal(first.words.trim(), "@everyone Check the night rate.");
    const chosen = { source: first.id, file, words: first.words, mode };
    await assert.rejects(world.finish(me.call(convertMention, { ...chosen, words: "different words" })), only("changed"));
    assert.equal([...me.all(tasks)].length, 0);
    const { out } = await world.finish(me.call(convertMention, chosen));
    const link = me.get(mentionLinks, out.link)!;
    assert.ok(out.pinned && link.anchor);
    const saved = me.get(passages, link.anchor)!;
    assert.equal(saved.read?.words.trim(), first.words.trim());
    assert.equal(saved.$.made.act, me.get(tasks, out.task)!.$.made.act);
    assert.deepEqual((await list()).out.places, []);
    await world.finish(me.call(unlinkMention, { link: out.link }));
    assert.equal((await list()).out.places[0]?.id, first.id);
    assert.equal(device.vault.counts.writes, 0);
    assert.equal(await device.vault.service.read(path), text);
  } finally { await device.close(); }
});

test("attaching uses the task revision that was displayed, and leaves an established attachment alone", { tags: ["mention.convert"] }, async () => {
  const { world, me, stop, convert } = await setup();
  try {
    const task = (await world.finish(me.call(createTask, { title: "Draft" }))).out.tasks[0]!;
    const attach = (expect: NonNullable<ReturnType<typeof revision>>) => world.finish(me.call(convertMention, { source, words, mode: { kind: "link", task, expect } }));
    function revision() { return me.get(tasks, task)!.$.revision; }
    const seen = revision();
    await world.finish(me.call(updateTask, { tasks: [task], set: { title: "Current" } }, { expect: seen }));
    await assert.rejects(attach(seen), only("changed"));
    assert.equal([...me.all(mentionLinks)].length, 0);
    const { out } = await attach(revision());
    assert.equal(out.task, task);
    assert.equal((await convert()).out.task, task);
    assert.equal(me.get(tasks, task)?.title, "Current");
  } finally { await stop(); }
});

test("the mention convert dialog mounts a WritingField title and creates the task with formatted text", { tags: ["mention.convert"] }, async () => {
  const world = new World(433);
  const device = new Device(world, [...taskModules, { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") }, { of: mentionModule, load: () => import("../../../src/modules/mention/index.ts") }], "gh-ada");
  await device.open();
  for (const id of ["task", "mention"]) await world.finish(device.orbit.part(id).start());
  await world.run();
  let draw: ((screen: unknown, stay: unknown) => void) | undefined;
  const stopDialogs = device.orbit.me.items(dialogs, items => { draw = items.find(one => one.id === convertDialog.id)?.code as typeof draw; });
  await world.run();
  stopDialogs();
  assert.ok(draw, "the convert dialog is contributed");
  const env = domHost(), el = env.win.document.createElement("div");
  env.win.document.body.appendChild(el);
  const end = new AbortController();
  let closed = 0;
  const screen = { el, host: env.host, signal: end.signal, input: { source, words }, title() {}, close() { closed += 1; }, pressed: () => undefined };
  draw(screen, device.orbit.stay(device.orbit.me, end.signal));
  env.flushFrames();
  const field = el.querySelector<HTMLTextAreaElement>(".orbit-writing-field textarea");
  assert.ok(field, "the task title is a WritingField");
  assert.equal(field.value, "Please check rates", "the suggestion stands in the field");
  field.value = "**Check** [[Notes/Port|rates]]";
  field.dispatchEvent(new env.win.Event("input", { bubbles: true }));
  env.flushFrames();
  const create = [...el.querySelectorAll<HTMLButtonElement>('button[data-tone="main"]')].find(one => one.textContent?.trim() === "Create task");
  assert.ok(create, "the create button stands in the dialog");
  create.click();
  for (let turn = 0; turn < 8; turn += 1) { await world.run(); await new Promise(done => setImmediate(done)); env.flushFrames(); }
  assert.equal(closed, 1, "creating the task closes the dialog");
  const made = [...device.orbit.me.all(tasks)];
  assert.equal(made.length, 1);
  assert.equal(made[0]!.title, "**Check** [[Notes/Port|rates]]");
  end.abort();
  env.dispose();
  await device.close();
});
