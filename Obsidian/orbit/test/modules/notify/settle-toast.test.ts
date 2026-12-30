import assert from "node:assert/strict";
import { test } from "node:test";
import { showing } from "../../../src/contracts/detail.ts";
import { toast } from "../../../src/ui/index.ts";
import type { FieldsService } from "../../../src/contracts/editor.ts";
import { inboxModule, waiting, type WaitingSource } from "../../../src/contracts/inbox.ts";
import { notifyModule } from "../../../src/contracts/notify.ts";
import { collection, contract, give, implement, key, operation, shape, text, writes, type Context, type Key, type Module } from "../../../src/kernel/index.ts";
import { domHost } from "../../ui/dom-host.ts";
import { createHarness, NOTE_BODY } from "../comment/wired.ts";

const PATH = "Concurrent edits.md";

const conflicts = collection({
  id: "conflicts.test", feature: "notify.system-banners", key: { conflict: key("conflict") },
  fields: { title: text(80), since: text(40) },
});
const addConflict = operation({
  id: "conflicts.test-add", feature: "notify.system-banners", does: "write", agent: "may",
  name: { en: "Add a conflict", zh: "加一个冲突" }, what: { en: "Leaves a conflict waiting", zh: "留下一个等待处理的冲突" },
  input: shape({ title: text(80), since: text(40) }), output: shape({ conflict: key("conflict") }),
  writes: [writes(conflicts, { create: true })],
  says: ({ title }, language) => language === "zh" ? "加一个冲突“" + title + "”" : "Add a conflict \"" + title + "\"",
});
const resolveConflict = operation({
  id: "conflicts.test-resolve", feature: "notify.system-banners", does: "write", agent: "may",
  name: { en: "Resolve a conflict", zh: "解决一个冲突" }, what: { en: "Resolves the conflict", zh: "解决这个冲突" },
  input: shape({ conflict: key("conflict") }), writes: [writes(conflicts, { delete: true })],
  says: (_, language) => language === "zh" ? "解决一个冲突" : "Resolve a conflict",
});
const conflictsModule = contract({
  id: "conflicts-test", name: { en: "Conflicts test", zh: "冲突测试" }, what: { en: "A waiting source", zh: "一个等待来源" },
  alarms: true, signals: [showing], collections: [conflicts], operations: { addConflict, resolveConflict },
  gives: [give(waiting, { id: "conflicts-test.waiting", feature: "notify.system-banners", data: {} })],
});
const source: WaitingSource = {
  async read(look) {
    return {
      entries: [...look.all(conflicts)].map(row => ({
        entry: "conflict/" + row.conflict, round: "1", kind: "settle" as const, item: row.conflict as Key,
        title: row.title, line: null, where: PATH, since: row.since, due: null, from: null, revision: null, private: false,
      })),
    };
  },
};
const conflictsPart = (wire: (context: Context) => void): Module => ({
  of: conflictsModule,
  load: async () => ({
    default: implement(conflictsModule, context => {
      wire(context);
      return {
        alarms() {},
        operations: {
          addConflict(tx, { title, since }) { return { conflict: tx.create(conflicts, { title, since }) }; },
          resolveConflict(tx, { conflict }) { tx.delete(conflicts, conflict); },
        },
        gives: { "conflicts-test.waiting": source },
      };
    }),
  }),
});

const noFields = {
  field: () => { throw new Error("no field"); },
  text: () => { throw new Error("no text"); },
  composer: () => { throw new Error("no composer"); },
  show: () => ({ unload() {}, async update() {} }),
} as unknown as FieldsService;

for (const outcome of ["resolved", "shown"] as const) test(`a conflict toast goes when the conflict it names is ${outcome}`, { tags: ["notify.system-banners"] }, async t => {
  const dom = domHost();
  let events!: Context;
  const h = await createHarness({
    seed: 37, workspace: { kind: "solo", name: "" }, drawnIn: { host: dom.host, fields: noFields },
    extra: [
      { of: inboxModule, load: () => import("../../../src/modules/inbox/index.ts") },
      { of: notifyModule, load: () => import("../../../src/modules/notify/index.ts") },
      conflictsPart(context => { events = context; }),
    ],
  });
  t.after(async () => { await h.dispose(); dom.dispose(); });
  h.services.files.put(PATH, NOTE_BODY);
  h.services.files.flush();
  await h.open();
  const { orbit } = h.device, { me } = orbit;
  const settle = async () => { for (let i = 0; i < 6; i += 1) { await h.world.run(); dom.flushFrames(); await new Promise(done => setImmediate(done)); } };
  await settle();
  const since = new Date(h.world.now + 1000).toISOString();
  const { conflict } = (await h.world.finish(me.call(orbit.named("conflicts.test-add"), { title: PATH, since }))).out;
  await h.world.run(h.world.now + 15_000);
  await settle();
  const card = () => dom.win.document.querySelector<HTMLElement>(".orbit-toast-card");
  assert.match(card()?.textContent ?? "", /Concurrent edits\.md.*(有两个版本，等你选定|two versions and waits for your choice)/, "the unresolved conflict is told in a toast");
  if (outcome === "shown") {
    const show = (item: Key) => events.work.once("show", "now", by => events.emit(showing, { item, open: true }, by));
    show("conflict:other");
    await settle();
    assert.match(card()?.textContent ?? "", /Concurrent edits\.md/, "opening another comparison keeps this offer");
    show(conflict);
    await settle();
    assert.ok(!card(), "opening this comparison withdraws the offer even before a resolution");
    const undo = toast(dom.ground, { text: ["已移动", "Moved"], action: { label: ["撤销", "Undo"], onPress() {} } });
    show(conflict);
    await settle();
    assert.ok(undo.open, "Undo stays available");
    undo.close();
  } else await h.world.finish(me.call(orbit.named("conflicts.test-resolve"), { conflict }, { expect: me.get(conflicts, conflict)!.$.revision }));
  await settle();
  assert.equal(card() === null, true, `the toast about the conflict is gone once it is ${outcome}`);
  assert.deepEqual(orbit.problems.map(one => [one.where, String(one.error)]), []);
});
