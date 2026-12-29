import assert from "node:assert/strict";
import { test } from "node:test";
import { createComment } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { inboxModule, listWaiting, waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { notifyModule } from "../../../src/contracts/notify.ts";
import { banners, type Banner, type BannerState } from "../../../src/contracts/services.ts";
import { collection, contract, give, implement, key, offer, operation, shape, switchModule, text, updateSettings, writes, type Key, type Module } from "../../../src/kernel/index.ts";
import { createHarness, NOTE_BODY } from "../comment/wired.ts";

const PATH = "Harbour guide.md";
const inbox: Module = { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") };
const notify: Module = { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") };

const notes = collection({
  id: "notes.test", feature: "notify.system-banners", key: { note: key("note") }, fields: { title: text(80) },
});
const addNote = operation({
  id: "notes.add", feature: "notify.system-banners", does: "write", agent: "may",
  name: { en: "Add a note", zh: "加一条笔记" }, what: { en: "Adds a note that waits for an answer", zh: "加一条等人回复的笔记" },
  input: shape({ title: text(80) }), output: shape({ note: key("note") }),
  writes: [writes(notes, { create: true })],
  says: ({ title }, language) => language === "zh" ? `加一条“${title}”` : `Add "${title}"`,
});
const lateModule = contract({
  id: "late", name: { en: "Late source", zh: "晚到的来源" }, what: { en: "A source that cannot be read at first", zh: "一个起初读不了的来源" },
  alarms: true, collections: [notes], operations: { addNote },
  gives: [give(waiting, { id: "late.waiting", feature: "notify.system-banners", data: {} })],
});
const otherModule = contract({ id: "other", name: { en: "Other", zh: "另一个" }, what: { en: "A module that gives the Inbox nothing", zh: "一个不给收件箱任何东西的模块" }, alarms: true });

let readable = false, reads = 0, hold: PromiseWithResolvers<void> | null = null, since = () => new Date(0).toISOString();
const source: WaitingSource = {
  async read(look) {
    if (!readable) throw new Error("the source cannot be read yet");
    reads++;
    if (hold) await hold.promise;
    return {
      entries: [...look.all(notes)].map(row => ({
        entry: "answer/" + row.note, round: "1", kind: "answer" as const, item: row.note as Key,
        title: row.title, line: null, where: "Harbour guide", since: since(), due: null,
        from: { person: "other", agent: null }, revision: null, private: false,
      })),
    };
  },
};
const late: Module = {
  of: lateModule,
  load: async () => ({
    default: implement(lateModule, () => ({
      alarms() {},
      operations: {
        addNote(tx, { title }) { return { note: tx.create(notes, { title }) }; },
      },
      gives: { "late.waiting": source },
    })),
  }),
};
const other: Module = { of: otherModule, load: async () => ({ default: implement(otherModule, () => ({ alarms() {} })) }) };

const service = () => {
  const sent: Banner[] = [];
  return {
    sent,
    value: {
      os: "mac" as const, state: "allowed" as BannerState, inFront: false,
      async show(one: Banner) { sent.push(one); return true; },
      async ask() { throw new Error("no automatic requests"); },
    },
  };
};

test("an answer of a source that could not be read at the baseline is told once it can be", { tags: ["notify.initial-baseline", "notify.system-banners"] }, async t => {
  const { sent, value } = service();
  readable = false; reads = 0; hold = null;
  since = () => new Date(0).toISOString();
  const h = await createHarness({ workspace: { kind: "solo", name: "" }, extra: [inbox, notify, late], services: [offer(banners, value)] });
  t.after(() => h.dispose());
  h.services.files.put(PATH, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { orbit } = h.device, { me } = orbit;
  since = () => new Date(h.world.now).toISOString();
  await h.world.run();
  const baseline = (await h.world.finish(me.call(listWaiting, {}))).out;
  assert.deepEqual(baseline.missing.map(one => one.source), ["late.waiting"], "the source is unreadable at the baseline");
  assert.equal(sent.length, 0);
  readable = true;
  await h.world.finish(orbit.part("late").stop());
  await h.world.finish(orbit.part("late").start());
  await h.world.run();
  await h.world.finish(me.call(orbit.named("notes.add"), { title: "The harbour fees" }));
  await h.world.run(h.world.now + 10_000);
  const after = (await h.world.finish(me.call(listWaiting, {}))).out;
  assert.equal(after.entries.length, 1, "the answer waits in the inbox");
  assert.equal(sent.length, 1, "the answer is told with a banner");
});

test("what a source switched on later had before Orbit began stays untold", { tags: ["notify.initial-baseline", "notify.system-banners"] }, async t => {
  const { sent, value } = service();
  readable = false; reads = 0; hold = null;
  since = () => new Date(0).toISOString();
  const h = await createHarness({ workspace: { kind: "solo", name: "" }, extra: [inbox, notify, late], services: [offer(banners, value)] });
  t.after(() => h.dispose());
  h.services.files.put(PATH, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { orbit } = h.device, { me } = orbit;
  await h.world.run();
  await h.world.finish(me.call(orbit.named("notes.add"), { title: "The harbour fees" }));
  const baseline = (await h.world.finish(me.call(listWaiting, {}))).out;
  assert.deepEqual(baseline.missing.map(one => one.source), ["late.waiting"], "the source is unreadable at the baseline");
  await h.world.finish(me.call(switchModule, { module: "late", on: false, for: "device" }, { press: orbit.press() }));
  await h.world.run();
  const off = (await h.world.finish(me.call(listWaiting, {}))).out;
  assert.deepEqual(off.missing, [], "a switched off source is simply absent");
  assert.equal(sent.length, 0);
  readable = true;
  hold = Promise.withResolvers<void>();
  const switching = me.call(switchModule, { module: "late", on: true, for: "device" }, { press: orbit.press() });
  await h.world.run(h.world.now + 200);
  const tuning = me.call(updateSettings, { set: { "notify.group-minutes": 45 }, for: "person" });
  await h.world.run(h.world.now + 200);
  hold.resolve();
  hold = null;
  await h.world.finish(Promise.all([switching, tuning]));
  await h.world.run(h.world.now + 10_000);
  const after = (await h.world.finish(me.call(listWaiting, {}))).out;
  assert.equal(after.entries.length, 1, "the old answer waits in the inbox");
  assert.equal(sent.length, 0, "what waited before Orbit began is not told");
  assert.deepEqual(orbit.problems.map(one => [one.where, String(one.error)]), []);
});

test("a module that starts or stops beside the Inbox asks it for nothing new", { tags: ["notify.system-banners"] }, async t => {
  const { sent, value } = service();
  readable = true; reads = 0; hold = null;
  since = () => new Date(0).toISOString();
  const h = await createHarness({ workspace: { kind: "solo", name: "" }, extra: [inbox, notify, late, other], services: [offer(banners, value)] });
  t.after(() => h.dispose());
  h.services.files.put(PATH, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { orbit } = h.device, { me } = orbit;
  await h.world.run();
  await h.world.finish(me.call(listWaiting, {}));
  const before = reads;
  await h.world.finish(orbit.part("other").stop());
  await h.world.finish(orbit.part("other").start());
  await h.world.run();
  assert.equal(reads, before, "the Inbox is not asked again");
  assert.equal(sent.length, 0);
  assert.deepEqual(orbit.problems.map(one => [one.where, String(one.error)]), []);
});

test("an agent's answer on a note reaches the banner", { tags: ["notify.system-banners", "inbox.comment-relevance"] }, async t => {
  const { sent, value } = service();
  const h = await createHarness({ workspace: { kind: "solo", name: "" }, extra: [inbox, notify], services: [offer(banners, value)] });
  t.after(() => h.dispose());
  h.services.files.put(PATH, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { orbit } = h.device, { me } = orbit;
  const { file } = (await h.world.finish(me.call(ensureFile, { path: PATH }))).out;
  const agent = orbit.as({ person: h.device.person, agent: { id: "alphaino" } }, "agent");
  await h.world.finish(agent.call(createComment, { on: { item: file }, text: "Is the harbour open?" }));
  await h.world.run(h.world.now + 10_000);
  const waiting = (await h.world.finish(me.call(listWaiting, {}))).out;
  assert.equal(waiting.entries.length, 1, "the answer waits in the inbox: " + JSON.stringify(waiting.missing));
  assert.equal(sent.length, 1, "the answer is told with a banner");
});
