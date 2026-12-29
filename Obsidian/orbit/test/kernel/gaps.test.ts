import { deepStrictEqual, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { Hub } from "../kit/world/carriers.ts";
import { Device, World } from "../kit/world/world.ts";
import {
  collection, command, contract, day, dialog, either, event, fence, flag, give, implement, key, list, maybe, offer, one, operation, Orbit, orNull, pages, point, property, setting, settingsPart, settingsParts, shape, signal, text, view, way, whole, writes,
} from "../../src/kernel/index.ts";
import type { Gesture, Pages, Type } from "../../src/kernel/index.ts";

const zh = (en: string, cn = en) => ({ en, zh: cn });

test("via note always needs a person's single-use Gesture and inNotes, whatever agent says", async () => {
  const rows = collection({ id: "note.rows", feature: "note.act", name: zh("条目", "条目"), key: { key: key("row") }, fields: { title: text(100) } });
  const fromNoteMay = operation({
    id: "note.add", feature: "note.act", does: "write", agent: "may", inNotes: true, name: zh("Add", "添加"), what: zh("Add row", "添加条目"),
    input: shape({ title: text(100) }), output: shape({ id: key("row") }), writes: [writes(rows, { create: true })], says: ({ title }) => title,
  });
  const fromNoteNever = operation({
    id: "note.accept", feature: "note.act", does: "write", agent: "never", inNotes: true, name: zh("Accept", "验收"), what: zh("Accept row", "验收条目"),
    input: shape({ id: key("row") }), writes: [writes(rows, { fields: ["title"] })], says: ({ id }) => id,
  });
  const fromNoteReach = operation({
    id: "note.ping", feature: "note.act", does: "reach", agent: "may", inNotes: true, name: zh("Ping", "触发"), what: zh("Reach from note", "从笔记触发"),
    input: shape({ label: text(50) }), output: shape({ echoed: text(50) }), says: ({ label }) => label,
  });
  const notInNotes = operation({
    id: "note.secret", feature: "note.act", does: "write", agent: "may", name: zh("Secret", "内部写入"), what: zh("Window only", "仅窗口调用"),
    input: shape({ title: text(100) }), writes: [writes(rows, { create: true })], says: ({ title }) => title,
  });
  const readOp = operation({
    id: "note.read", feature: "note.act", does: "read", agent: "may", name: zh("Read", "读取"), what: zh("Read", "读取"),
    input: shape({}), output: shape({ count: whole(0, 100) }),
  });
  const mod = contract({
    id: "note", name: zh("Note", "笔记"), what: zh("Note acts", "笔记按钮"), collections: [rows],
    operations: { fromNoteMay, fromNoteNever, fromNoteReach, notInNotes, readOp },
  });
  let starts = 0;
  const loaded = {
    of: mod,
    load: async () => ({
      default: implement(mod, () => {
        starts++;
        return {
          operations: {
            fromNoteMay: (tx, { title }) => ({ id: tx.create(rows, { title }) }),
            fromNoteNever: (tx, { id }) => { tx.change(rows, id, { title: "accepted" }); },
            fromNoteReach: { run: async ({ label }) => ({ echoed: label }) },
            notInNotes: (tx, { title }) => { tx.create(rows, { title }); },
            readOp: (_, eye) => ({ count: [...eye.all(rows)].length }),
          },
        };
      }),
    }),
  };

  const world = new World(), hub = new Hub(world);
  const alice = new Device(world, [loaded], "alice"), bob = new Device(world, [loaded], "bob");
  const orbit = await alice.open(), peer = await bob.open();
  const noteCaller = orbit.as({ person: "alice" }, "note");
  const noteAgent = orbit.as({ person: "alice", agent: { id: "alphaino" } }, "note");

  await rejects(Promise.resolve(noteCaller.call(fromNoteMay, { title: "auto" })), { code: "person-only" });
  await rejects(Promise.resolve(noteCaller.call(fromNoteMay, { title: "auto" }, { dry: true })), { code: "person-only" });
  await rejects(Promise.resolve(noteCaller.call(fromNoteMay, { title: "forged" }, { press: {} as Gesture })), { code: "person-only" });
  await rejects(Promise.resolve(noteCaller.call(fromNoteReach, { label: "auto" })), { code: "person-only" });
  strictEqual(starts, 0);

  strictEqual(noteAgent.may(fromNoteMay).yes, false);
  await rejects(Promise.resolve(noteAgent.call(fromNoteMay, { title: "bot" }, { press: orbit.press() })), { code: "person-only" });

  strictEqual(noteCaller.may(notInNotes).yes, false);
  strictEqual(noteCaller.may(readOp).yes, false);
  await rejects(Promise.resolve(noteCaller.call(notInNotes, { title: "nope" }, { press: orbit.press() })), { code: "not-allowed" });
  await rejects(Promise.resolve(noteCaller.call(readOp, {}, { press: orbit.press() })), { code: "not-allowed" });

  strictEqual(noteCaller.may(fromNoteMay).yes, true);
  strictEqual(noteCaller.may(fromNoteNever).yes, true);
  const preview = async (key: string) => {
    const press = orbit.press();
    const dry = await world.finish(noteCaller.call(fromNoteMay, { title: "reviewed" }, { press, key, dry: true }));
    return { key, press, plan: dry.plan!.seal };
  };
  const reserved = await preview("once");
  await world.finish(noteCaller.call(fromNoteMay, { title: "reviewed" }, reserved));
  await rejects(world.finish(noteCaller.call(fromNoteMay, { title: "reviewed" }, reserved)), { code: "person-only" });
  const changed = await preview("changed");
  await rejects(world.finish(noteCaller.call(fromNoteMay, { title: "changed" }, changed)), { code: "plan-changed" });
  await rejects(world.finish(noteCaller.call(fromNoteMay, { title: "reviewed" }, changed)), { code: "person-only" });
  const click = orbit.press();
  const added = await world.finish(noteCaller.call(fromNoteMay, { title: "clicked" }, { press: click }));
  await rejects(Promise.resolve(noteCaller.call(fromNoteMay, { title: "replay" }, { press: click })), { code: "person-only" });
  await world.finish(noteCaller.call(fromNoteNever, { id: added.out.id }, { press: orbit.press() }));
  const reached = await world.finish(noteCaller.call(fromNoteReach, { label: "ok" }, { press: orbit.press() }));
  strictEqual(reached.out.echoed, "ok");

  for (const d of [alice, bob]) await world.finish(hub.meet(d, "sync"));
  await world.finish(peer.store.load(rows));
  strictEqual(peer.me.get(rows, added.out.id)?.title, "accepted");

  await world.finish(alice.orbit.store.commit({ by: { person: "alice", agent: { id: "bot" } }, via: "note", op: fromNoteMay.id, do: [{ in: rows.id, id: "row:forged1", made: true, seen: [], set: { title: "bot" } }] }));
  await world.finish(alice.orbit.store.commit({ by: { person: "alice" }, via: "note", op: notInNotes.id, do: [{ in: rows.id, id: "row:forged2", made: true, seen: [], set: { title: "secret" } }] }));
  for (const d of [alice, bob]) await world.finish(hub.meet(d, "sync"));
  strictEqual(peer.me.get(rows, "row:forged1")?.$.last.by?.agent?.id, "bot");
  strictEqual(peer.me.get(rows, "row:forged2")?.title, "secret");

  await alice.close();
  await bob.close();
});

test("a settings contribution supplies sentences at the declared place, not a drawing function", async () => {
  const name = zh("Note width", "笔记宽度"), feature = "sample.width", at = "general/window";
  const width = setting({ id: "sample.width", feature, name, what: name, for: "person", level: "main", at, order: 4, short: name, first: 1,
    type: one("fixed", "fluid"), agent: "asks", normal: "fluid", says: { fixed: zh("Fixed width", "固定宽度"), fluid: zh("Fit window", "适应窗口") } });
  const part = settingsPart({ id: "sample.lines", feature, name, icon: "sliders", at, order: 5, first: 2 });
  const of = contract({ id: "sample", settings: [width], gives: [part] });
  const world = new World(), device = new Device(world, [{ of, load: async () => ({ default: implement(of, () => ({ gives: {
    "sample.lines": (stay, show) => show([{ kind: "row", id: width.id, name: width.name, what: width.says![stay.setting(width)] }]),
  } })) }) }]);
  const orbit = await device.open();
  await world.finish(orbit.part(of.id).start());
  let sentence = "";
  orbit.me.items(settingsParts, items => {
    items[0]!.code!(orbit.me, lines => { if (lines[0]?.kind === "row") sentence = lines[0].what.zh; });
  });
  await world.run();
  deepStrictEqual([width.at, width.order, width.first, width.short.zh, sentence], [at, 4, 1, "笔记宽度", "适应窗口"]);
  await device.close();
});

test("declarations carry stable register kinds, own way IDs, bilingual collection names, properties and signals", () => {
  const rec = collection({ id: "sample.items", feature: "sample.main", name: zh("Items", "条目"), key: { key: key("item") }, fields: { title: text(100) } });
  deepStrictEqual(rec.name, { en: "Items", zh: "条目" });
  strictEqual(rec.id, "sample.items");

  const prop = property({
    id: "orbit_status", feature: "sample.main", name: zh("Status", "状态"),
    type: one({ todo: zh("Todo", "待处理"), done: zh("Done", "已完成") }, zh("Status", "状态")),
    replaces: ["team/orbit-identity/property/orbit_status"],
  });
  strictEqual(prop.kind, "property");

  const act = operation({
    id: "sample.write", feature: "sample.main", does: "reach", agent: "may", name: zh("Write", "写入"), what: zh("Write note", "写入笔记"),
    input: shape({ delta: whole(-10, 10) }), properties: [prop], says: ({ delta }) => String(delta),
  });
  const readOp = operation({
    id: "sample.read", feature: "sample.main", does: "read", agent: "may", name: zh("Read", "读取"), what: zh("Read note", "读取笔记"),
    input: shape({ delta: whole(-10, 10) }),
  });
  const sig = signal<{ readonly count: number }>({ id: "sample.changed", feature: "sample.main", name: zh("Changed", "已变化") });
  const pt = point<{ readonly key: string }, () => string>({ id: "sample.pt", feature: "sample.main", eager: true });

  const v = view({ id: "sample.view", feature: "sample.main", name: zh("View", "视图"), icon: "eye", place: "side" });
  const d = dialog({ id: "sample.dialog", feature: "sample.main", name: zh("Dialog", "弹窗"), icon: "square", size: "small" });
  const sp = settingsPart({ id: "sample.settings", feature: "sample.main", name: zh("Settings", "设置"), icon: "sliders" });
  const fn = fence({ id: "sample-fence", feature: "sample.main", name: zh("Block", "交互块"), icon: "box", fence: "sample-fence" });
  const cmdDefault = command(act);
  const cmdWider = command(act, { id: "sample.wider", input: { delta: 5 }, name: zh("Wider", "调宽"), replaces: ["team/orbit-identity/command/text-width-wider"] });
  const cmdNarrower = command(act, { id: "sample.narrower", input: { delta: -5 }, name: zh("Narrower", "调窄"), replaces: ["team/orbit-identity/command/text-width-narrower"] });
  throws(() => way("link", act, { id: "sample.send" }), /only open a read operation/);
  const linkWay = way("link", readOp, { id: "sample.open", replaces: ["team/orbit-board/link/task"] });
  const menuWay = way("menu", act, { id: "sample.menu", at: "note", group: "change", order: 10 });
  const ribbonWay = way("ribbon", act, { id: "sample.ribbon", icon: "sliders", order: 20 });
  const given = give(pt, { id: "sample.one", feature: "sample.main", data: { key: "k" }, order: 5, replaces: ["personal/orbit-personal/command/tidy-properties"] });

  strictEqual(v.kind, "view");
  strictEqual(d.kind, "dialog");
  strictEqual(sp.kind, "settings");
  strictEqual(fn.kind, "fence");
  strictEqual(cmdDefault.kind, "command");
  strictEqual(cmdDefault.id, "sample.write");
  strictEqual("name" in cmdDefault, false);
  strictEqual(cmdWider.id, "sample.wider");
  deepStrictEqual(cmdWider.name, { en: "Wider", zh: "调宽" });
  strictEqual(cmdNarrower.id, "sample.narrower");
  deepStrictEqual(cmdWider.replaces, ["team/orbit-identity/command/text-width-wider"]);
  strictEqual(linkWay.kind, "link");
  strictEqual(linkWay.id, "sample.open");
  strictEqual(menuWay.kind, "menu");
  strictEqual(ribbonWay.kind, "ribbon");
  strictEqual(given.order, 5);
  deepStrictEqual(given.replaces, ["personal/orbit-personal/command/tidy-properties"]);
  strictEqual(sig.kind, "signal");
  deepStrictEqual(sig.name, { en: "Changed", zh: "已变化" });
});

test("eager points load contributors before first use and order items by order then id", { tags: ["runtime.service-registry"] }, async () => {
  const triggers = point<{ readonly key: string }, () => string>({ id: "ed.trigger", feature: "ed.trig", eager: true });
  const host = contract({ id: "ed", name: zh("Editor", "编辑器"), what: zh("Editor", "编辑器"), points: [triggers] });
  const modA = contract({
    id: "moda", name: zh("A", "甲"), what: zh("A", "甲"),
    gives: [
      give(triggers, { id: "moda.late", feature: "ed.trig", data: { key: "late" }, order: 20 }),
      give(triggers, { id: "moda.plain", feature: "ed.trig", data: { key: "plain" } }),
    ],
  });
  const modB = contract({
    id: "modb", name: zh("B", "乙"), what: zh("B", "乙"),
    gives: [give(triggers, { id: "modb.first", feature: "ed.trig", data: { key: "first" }, order: 10 })],
  });
  const world = new World();
  const mac = new Device(world, [
    { of: host, load: async () => ({ default: implement(host, () => ({})) }) },
    { of: modA, load: async () => ({ default: implement(modA, () => ({ gives: { "moda.late": () => "late-code", "moda.plain": () => "plain-code" } })) }) },
    { of: modB, load: async () => ({ default: implement(modB, () => ({ gives: { "modb.first": () => "first-code" } })) }) },
  ]);
  const orbit = await mac.open();
  let latest: readonly { id: string; code: string | undefined }[] = [];
  const stop = orbit.me.items(triggers, items => {
    latest = items.map(item => ({ id: item.id, code: item.code?.() }));
  });
  await world.finish(orbit.still());
  deepStrictEqual(latest, [
    { id: "modb.first", code: "first-code" },
    { id: "moda.late", code: "late-code" },
    { id: "moda.plain", code: "plain-code" },
  ]);
  stop();
  await mac.close();
});

test("silent saves on this device need no says, return no undoable act, and emit no lasting event", async () => {
  const drafts = collection({ id: "ed.drafts", feature: "ed.drafts", name: zh("Drafts", "草稿"), place: "device", most: 10, key: { id: text(40) }, fields: { body: text(1000) } });
  const draftChanged = event({ id: "ed.draft-changed", feature: "ed.drafts", name: zh("Draft changed", "草稿变化"), of: drafts, is: "created" });
  const saveDraft = operation({
    id: "ed.save-draft", feature: "ed.drafts", does: "write", silent: true, agent: "may",
    name: zh("Save draft", "保存草稿"), what: zh("Keep local draft", "保存本机草稿"),
    input: shape({ id: text(40), body: text(1000) }), writes: [writes(drafts, { create: true, fields: ["body"] })],
  });
  const mod = contract({
    id: "ed", name: zh("Editor", "编辑器"), what: zh("Editor", "编辑器"),
    collections: [drafts], operations: { saveDraft }, events: [draftChanged],
    follows: { onDraft: { event: draftChanged, runs: "once", feature: "ed.drafts" } },
  });
  let followed = 0;
  const world = new World(), mac = new Device(world, [{
    of: mod,
    load: async () => ({
      default: implement(mod, () => ({
        operations: {
          saveDraft(tx, { id, body }) {
            if (tx.get(drafts, id)) tx.change(drafts, id, { body });
            else tx.create(drafts, { body }, { key: id });
          },
        },
        follows: { onDraft() { followed++; } },
      })),
    }),
  }]);
  const orbit = await mac.open();
  const done = await world.finish(orbit.me.call(saveDraft, { id: "d1", body: "hello" }));
  strictEqual(done.act, undefined);
  strictEqual(orbit.me.get(drafts, "d1")?.body, "hello");
  await world.finish(orbit.still());
  strictEqual(followed, 0);
  deepStrictEqual(await world.finish(mac.disk.list("log")), []);
  await mac.close();
});

test("pages is restricted to docmodel only, and yielding progress keeps a long reach alive past 60s", async () => {
  deepStrictEqual(pages.only, ["docmodel"]);
  const fakePages: Pages = { turn: async () => null, panes: () => [] };
  const streamOp = operation({
    id: "docmodel.stream", feature: "docmodel.stream", does: "reach", agent: "may", name: zh("Stream", "流式输出"), what: zh("Stream", "流式输出"),
    input: shape({ hang: flag() }), output: shape({ done: flag() }), progress: shape({ step: whole(0, 10) }),
    uses: [pages], says: () => "stream",
  });
  const docMod = contract({ id: "docmodel", name: zh("Doc", "文档"), what: zh("Doc", "文档"), operations: { streamOp } });
  const otherOp = operation({
    id: "other.touch", feature: "other.touch", does: "read", agent: "may", name: zh("Touch", "读写"), what: zh("Touch", "读写"),
    input: shape({}), uses: [pages],
  });
  const otherMod = contract({ id: "other", name: zh("Other", "其他"), what: zh("Other", "其他"), operations: { otherOp } });

  const world = new World();
  let docHasPages = false, otherHasPages = true;
  const mods = [
    {
      of: docMod,
      load: async () => ({
        default: implement(docMod, context => {
          docHasPages = context.has(pages) && context.use(pages) === fakePages;
          return {
            operations: {
              streamOp: {
                async *run({ hang }) {
                  if (hang) {
                    await world.pause(65_000);
                    return { done: true };
                  }
                  await world.pause(40_000);
                  yield { step: 1 };
                  await world.pause(40_000);
                  yield { step: 2 };
                  await world.pause(40_000);
                  return { done: true };
                },
              },
            },
          };
        }),
      }),
    },
    {
      of: otherMod,
      load: async () => ({
        default: implement(otherMod, context => {
          otherHasPages = context.has(pages);
          return { operations: { otherOp() {} } };
        }),
      }),
    },
  ];
  const mac = new Device(world, mods, "me");
  const orbit = await world.finish(Orbit.open(mac.host(), mods, { workspace: { kind: "solo", name: "" }, person: "me", services: [offer(pages, fakePages)] }));
  strictEqual(orbit.me.may(otherOp).yes, false);
  await rejects(Promise.resolve(orbit.me.call(otherOp, {})), { code: "off" });
  await world.finish(orbit.part("other").start());
  strictEqual(otherHasPages, false);

  const steps: number[] = [];
  const call = orbit.me.call(streamOp, { hang: false });
  const collect = (async () => { for await (const p of call) steps.push(p.step); })();
  const done = await world.finish(call);
  await collect;
  strictEqual(docHasPages, true);
  strictEqual(done.out.done, true);
  deepStrictEqual(steps, [1, 2]);

  await rejects(world.finish(orbit.me.call(streamOp, { hang: true })), { code: "uncertain" });
  await world.finish(orbit.close());
});

test("bilingual field and option labels can be read from an operation input schema alone", () => {
  const input = shape({
    title: text(120, zh("Title", "标题")),
    status: one({ todo: zh("Todo", "待处理"), done: zh("Done", "已完成") }, zh("Status", "状态")),
    due: maybe(day(), zh("Due date", "截止日期")),
    parent: orNull(key(["task", "decision"], zh("Parent", "父项"))),
    tags: list(text(40), 10, zh("Tags", "标签")),
    mode: either(text(20), whole(0, 10)),
  });
  const read = (schema: Type<unknown>, lang: "zh" | "en") =>
    Object.entries(schema.fields ?? {}).map(([name, field]) => ({
      name,
      label: field.says?.[lang] ?? name,
      required: !field.maybe,
      options: field.options ? Object.fromEntries(Object.entries(field.options).map(([k, v]) => [k, v[lang]])) : undefined,
      keys: field.of?.keys ?? field.keys,
      branches: field.either?.length,
    }));
  deepStrictEqual(read(input, "zh"), [
    { name: "title", label: "标题", required: true, options: undefined, keys: undefined, branches: undefined },
    { name: "status", label: "状态", required: true, options: { todo: "待处理", done: "已完成" }, keys: undefined, branches: undefined },
    { name: "due", label: "截止日期", required: false, options: undefined, keys: undefined, branches: undefined },
    { name: "parent", label: "父项", required: true, options: undefined, keys: ["task", "decision"], branches: undefined },
    { name: "tags", label: "标签", required: true, options: undefined, keys: undefined, branches: undefined },
    { name: "mode", label: "mode", required: true, options: undefined, keys: undefined, branches: 2 },
  ]);
  deepStrictEqual(read(input, "en").slice(0, 3), [
    { name: "title", label: "Title", required: true, options: undefined, keys: undefined, branches: undefined },
    { name: "status", label: "Status", required: true, options: { todo: "Todo", done: "Done" }, keys: undefined, branches: undefined },
    { name: "due", label: "Due date", required: false, options: undefined, keys: undefined, branches: undefined },
  ]);
});
