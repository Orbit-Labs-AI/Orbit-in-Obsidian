import assert from "node:assert/strict";
import { test } from "node:test";
import { createComment } from "../../../src/contracts/comment.ts";
import { ensureFile } from "../../../src/contracts/document.ts";
import { inboxModule, listWaiting, waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { notifyModule } from "../../../src/contracts/notify.ts";
import { banners, type Banner, type BannerState } from "../../../src/contracts/services.ts";
import { collection, contract, give, implement, key, offer, operation, shape, text, writes, type Key, type Module } from "../../../src/kernel/index.ts";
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

let readable = false, since = () => new Date(0).toISOString();
const source: WaitingSource = {
  read(look) {
    if (!readable) throw new Error("the source cannot be read yet");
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

test("an answer of a source that could not be read at the baseline is told once it can be", { tags: ["notify.initial-baseline", "notify.system-banners"] }, async t => {
  const sent: Banner[] = [];
  const service = {
    os: "mac" as const, state: "allowed" as BannerState, inFront: false,
    async show(value: Banner) { sent.push(value); return true; },
    async ask() { throw new Error("no automatic requests"); },
  };
  readable = false;
  const h = await createHarness({ workspace: { kind: "solo", name: "" }, extra: [inbox, notify, late], services: [offer(banners, service)] });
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

test("an agent's answer on a note reaches the banner", { tags: ["notify.system-banners", "inbox.comment-relevance"] }, async t => {
  const sent: Banner[] = [];
  const service = {
    os: "mac" as const, state: "allowed" as BannerState, inFront: false,
    async show(value: Banner) { sent.push(value); return true; },
    async ask() { throw new Error("no automatic requests"); },
  };
  const h = await createHarness({ workspace: { kind: "solo", name: "" }, extra: [inbox, notify], services: [offer(banners, service)] });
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
