import assert from "node:assert/strict";
import { test } from "node:test";
import type { EditorView } from "@codemirror/view";
import { eraseCopies, type EraseCopyScrubber } from "../../../src/contracts/erase.ts";
import { Writing } from "../../../src/ui/rich-field/drafts.ts";
import { fakeKeep } from "../../ui/fakes.ts";
import { FakeClock } from "../../ui/rich-field/test-standins.ts";
import {
  deleteDraft,
  draftChanged,
  drafts,
  editorModule,
  editorStatus,
  fields,
  focusPanel,
  listDrafts,
  noteMarks,
  notePanels,
  setDraft,
  triggers,
  type BoundFields,
  type ComposerOptions,
  type DraftKey,
  type FieldLife,
  type FieldOptions,
  type FieldsService,
  type ShowOptions,
  type TextOptions,
} from "../../../src/contracts/editor.ts";
import {
  collection,
  contract,
  give,
  agentEntry,
  implement,
  type Context,
  leaving,
  long,
  offer,
  Orbit,
  operation,
  Refusal,
  shape,
  switchModule,
  text as textField,
  undo,
  writes,
  type Module,
} from "../../../src/kernel/index.ts";
import type {
  ComposerOptions as RichComposerOptions,
  FieldOptions as RichFieldOptions,
  ShowOptions as RichShowOptions,
  TextOptions as RichTextOptions,
} from "../../../src/ui/rich-field/types.ts";
import { Device, seeded, World } from "../../kit/world/world.ts";
import { createFakeEditorServices, createFakeLife } from "./fake-host.ts";

const editor: Module = {
  of: editorModule,
  load: () => import("../../../src/modules/editor/index.ts"),
};

type AssertAssignable<To, From extends To> = [To, From];
type _CheckFieldOptions = AssertAssignable<FieldOptions, RichFieldOptions>;
type _CheckComposerOptions = AssertAssignable<ComposerOptions, RichComposerOptions>;
type _CheckTextOptions = AssertAssignable<TextOptions, RichTextOptions>;
type _CheckShowOptions = AssertAssignable<ShowOptions, RichShowOptions>;
type _CheckFieldOptionsRev = AssertAssignable<RichFieldOptions, FieldOptions>;
type _CheckComposerOptionsRev = AssertAssignable<RichComposerOptions, ComposerOptions>;
type _CheckTextOptionsRev = AssertAssignable<RichTextOptions, TextOptions>;
type _CheckShowOptionsRev = AssertAssignable<RichShowOptions, ShowOptions>;

function consumerPair() {
  const seen: {
    talk?: FieldsService;
    work?: FieldsService;
    talkBounds?: BoundFields;
    workBounds?: BoundFields;
  } = {};
  const talkProbe = operation({
    id: "talk.probe",
    feature: "talk.comment",
    does: "read",
    agent: "may",
    name: { zh: "检查评论框", en: "Probe comment field" },
    what: { zh: "返回评论模块拿到的编辑框服务。", en: "Check the field service seen by talk." },
    input: shape({}),
  });
  const talkContract = contract({
    id: "talk",
    name: { zh: "讨论", en: "Talk" },
    what: { zh: "评论测试模块。", en: "Comment consumer test module." },
    needs: [editorModule],
    operations: { talkProbe },
  });
  const workProbe = operation({
    id: "work.probe",
    feature: "work.task",
    does: "read",
    agent: "may",
    name: { zh: "检查任务框", en: "Probe task field" },
    what: { zh: "返回任务模块拿到的编辑框服务。", en: "Check the field service seen by work." },
    input: shape({}),
  });
  const workContract = contract({
    id: "work",
    name: { zh: "任务", en: "Work" },
    what: { zh: "任务测试模块。", en: "Task consumer test module." },
    needs: [editorModule],
    operations: { workProbe },
  });
  const talkModule: Module = {
    of: talkContract,
    load: async () => ({
      default: implement(talkContract, context => {
        seen.talk = context.use(fields);
        return { operations: { talkProbe: () => undefined } };
      }),
    }),
  };
  const workModule: Module = {
    of: workContract,
    load: async () => ({
      default: implement(workContract, context => {
        seen.work = context.use(fields);
        return { operations: { workProbe: () => undefined } };
      }),
    }),
  };
  return { seen, talkProbe, workProbe, talkModule, workModule };
}

async function openDevice(
  world: World,
  modules: readonly Module[],
  options: { language?: "zh" | "en"; person?: string; personName?: string; device?: Device; keep?: ReturnType<typeof fakeKeep> } = {},
) {
  const person = options.person ?? "ada";
  const personName = options.personName ?? "Ada Lovelace";
  const device = options.device ?? new Device(world, modules, person, { person: { id: person, name: personName } });
  const fake = createFakeEditorServices(options.keep);
  const setup = {
    workspace: { kind: "solo", name: "" } as const,
    person,
    language: options.language ?? "zh",
    services: [...fake.services],
  };
  const orbit = await world.finish(Orbit.open(device.host(), modules, setup));
  await world.finish(orbit.caughtUp());
  device.orbit = orbit;
  return { device, orbit, fake };
}

test("editor.fields is one shared service across modules, binds life, and editor stays fixed on", { tags: ["editor.live-field", "editor.composer", "editor.live-field-fallback"] }, async () => {
  const world = new World(1);
  const { seen, talkProbe, workProbe, talkModule, workModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule, workModule], { language: "en" });

  await world.finish(orbit.me.call(talkProbe, {}));
  await world.finish(orbit.me.call(workProbe, {}));
  assert.ok(seen.talk, "talk must receive editor.fields");
  assert.equal(seen.talk, seen.work, "both modules must share the exact same editor.fields service");
  assert.equal(fake.mountCount(), 1, "editor host must mount exactly once");
  assert.equal(orbit.me.isOn(editorModule), true, "editor must start on");

  const life = createFakeLife();
  const bound = seen.talk!(life);
  const parent = fake.parent();
  const f = bound.field(parent, { label: "Title" });
  const c = bound.composer(parent, {
    label: "Comment",
    draft: ["comment", "ada", "new", "c1"],
    send: async () => ({ done: true }),
  });
  const t = bound.text(parent, {
    label: "Description",
    draft: ["task", "t1", "description"],
    base: { text: "Initial", revision: "r1" },
    send: async () => ({ done: true }),
  });
  const s = bound.show(parent, { text: "Rendered" });
  assert.equal(fake.activeHandles(), 4, "all four handle types are created and tracked");
  assert.equal(f.kind, "plain");
  assert.ok(c.field);
  assert.ok(t.el);
  assert.ok(s);

  const statusWhileOpen = await world.finish(orbit.me.call(editorStatus, {}));
  assert.equal(statusWhileOpen.out.openFields, 3, "field, composer and text count as open fields (show does not)");
  assert.equal(fake.lastLanguage(), "en");
  assert.deepEqual(fake.lastActor(), { id: "ada", name: "Ada Lovelace" });

  life.end();
  assert.equal(fake.activeHandles(), 0, "ending life unloads every handle made through fields(life)");

  const alreadyEnded = createFakeLife();
  alreadyEnded.end();
  const late = seen.talk!(alreadyEnded);
  late.show(parent, { text: "Late" });
  assert.equal(fake.activeHandles(), 0, "handles created on an ended life unload immediately");

  await device.close();
  assert.equal(fake.disposed(), true, "closing Orbit disposes the editor host");
  assert.throws(() => seen.talk!(createFakeLife()), Refusal, "using fields after close refuses with off");
  const counts = orbit.count();
  assert.equal(counts.timers, 0, "no kernel timers left after close");
  assert.equal(counts.jobs, 0, "no kernel jobs left after close");
  assert.equal(counts.lives, 0, "no live subscriptions left after close");
});

test("drafts persist on device after the first typing pause, survive crash, touch no synced files, have no undo or lasting events", async () => {
  const world = new World(2);
  const { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule], { language: "zh" });

  const signals: Array<{ draft: string; module: string; kind: string }> = [];
  orbit.me.on(draftChanged, value => {
    signals.push(value);
  });

  await world.finish(orbit.me.call(talkProbe, {}));
  const key: DraftKey = ["comment", "ada", "new", "thread-42"];
  const life = createFakeLife();
  const box = seen.talk!(life).composer(fake.parent(), {
    label: "Comment",
    draft: key,
    base: { text: "Base", revision: "r".repeat(1_600) },
    send: async () => ({ done: true }),
  });

  await world.run(world.now + 50);
  fake.typeIn(box, "Unfinished comment words", [
    { id: "p1", trigger: "mention", value: "@alice", text: "@alice", from: 0, to: 6 },
  ]);

  await world.run(world.now + 100);
  assert.equal(device.disk.names().length, 0, "no synced file is written while typing");

  await world.run(world.now + 300);
  assert.equal(device.disk.names().length, 0, "no synced file or Git log is ever written for drafts");
  assert.ok(
    device.local.names("kernel/device.editor.drafts").length === 1,
    "drafts are written only to the local device store",
  );
  assert.ok(signals.some(item => item.module === "comment" && item.kind === "saved"), "non-lasting draftChanged signal fires");

  const direct = await world.finish(
    orbit.me.call(setDraft, {
      draft: "work:direct-1",
      module: "work",
      preview: "Direct",
      text: "Direct draft text",
    }),
  );
  assert.equal(direct.act, undefined, "device draft writes produce no undo act id");

  const listed = await world.finish(orbit.me.call(listDrafts, { module: "comment" }));
  assert.equal(listed.out.drafts.length, 1);
  assert.equal(listed.out.drafts[0]?.preview, "Unfinished comment words");

  device.cut("killed");
  const reopened = await openDevice(world, [editor, talkModule], { language: "zh", device });
  const { seen: seen2, talkProbe: probe2, talkModule: talk2 } = consumerPair();
  await reopened.device.close();

  const reopened2 = await openDevice(world, [editor, talk2], { language: "zh", device });
  await world.finish(reopened2.orbit.me.call(probe2, {}));
  const life2 = createFakeLife();
  const restoredBox = seen2.talk!(life2).composer(reopened2.fake.parent(), {
    label: "Comment",
    draft: key,
    send: async () => ({ done: true }),
  });
  await world.run(world.now + 50);

  assert.equal(restoredBox.field.text, "Unfinished comment words", "draft text survives a hard kill");
  assert.equal(reopened2.fake.picksOf(restoredBox).length, 1, "explicit picks survive a hard kill");
  assert.equal(reopened2.fake.picksOf(restoredBox)[0]?.value, "@alice");
  assert.equal(reopened2.device.disk.names().length, 0, "reopen still touches zero synced files");

  await assert.rejects(
    world.finish(reopened2.orbit.me.call(undo, { act: "missing.1" })),
    (err: unknown) => err instanceof Refusal,
    "there is no undo step for silent local drafts",
  );

  life2.end();
  await reopened2.device.close();
});

test("two windows share one draft live and leaving flushes before pause elapses", async () => {
  const world = new World(3);
  const { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule]);
  await world.finish(orbit.me.call(talkProbe, {}));

  const key: DraftKey = ["task", "t-9", "description"];
  const lifeA = createFakeLife();
  const lifeB = createFakeLife();
  const boxA = seen.talk!(lifeA).composer(fake.parent(), {
    label: "Window A",
    draft: key,
    send: async () => ({ done: true }),
  });
  const boxB = seen.talk!(lifeB).composer(fake.parent(), {
    label: "Window B",
    draft: key,
    send: async () => ({ done: true }),
  });
  await world.run(world.now + 20);

  fake.typeIn(boxA, "Shared between two windows");
  assert.equal(boxB.field.text, "Shared between two windows", "second window sees the same draft immediately");

  await world.finish(orbit.leaving());
  const listed = await world.finish(orbit.me.call(listDrafts, { module: "task" }));
  assert.equal(listed.out.drafts.length, 1, "leaving flushes the draft before the pause timer fires");

  lifeA.end();
  lifeB.end();
  await device.close();
});

function refuseDraftWrites(device: Device, refuse: (attempt: number) => boolean) {
  const write = device.local.write.bind(device.local), batch = device.local.writeMany.bind(device.local);
  let attempts = 0;
  const check = (paths: string[]) => {
    if (paths.some(path => path.includes("device.editor.drafts")) && refuse(++attempts)) throw new Error("device full");
  };
  device.local.write = async (path, text) => {
    check([path]);
    return write(path, text);
  };
  device.local.writeMany = async (put, remove) => {
    check([...put.keys(), ...remove]);
    return batch(put, remove);
  };
  return () => attempts;
}

for (const failure of ["none", "first", "middle", "last", "persistent"] as const) {
  test(`editor.composer: leave and reopen within the typing pause, refused write: ${failure}`, { tags: ["editor.composer"] }, async () => {
    const world = new World(31);
    const first = consumerPair();
    const { device, orbit, fake } = await openDevice(world, [editor, first.talkModule]);
    await world.finish(orbit.me.call(first.talkProbe, {}));
    const key: DraftKey = ["comment", "ada", "new", "last-words"];
    const options: ComposerOptions = { label: "Comment", draft: key, send: async () => ({ done: true }) };
    const box = first.seen.talk!(createFakeLife()).composer(fake.parent(), options);
    await world.run(world.now + 20);
    const fault = { none: 0, first: 1, middle: 2, last: 3, persistent: 3 }[failure];
    const attempts = refuseDraftWrites(device, n => failure === "persistent" ? n >= fault : n === fault);
    fake.typeIn(box, "Saved");
    await world.run(world.now + 100);
    fake.typeIn(box, "Saved words");
    await world.run(world.now + 200);
    fake.typeIn(box, "Saved words and the last ones");
    const leavingNow = orbit.leaving();
    await world.run(world.now + 200);
    await leavingNow;
    assert.equal(attempts(), { none: 3, first: 3, middle: 3, last: 4, persistent: 5 }[failure]);
    assert.equal(orbit.problems.some(problem => problem.where === leaving.id), failure === "persistent");
    await device.close();

    const second = consumerPair();
    const reopened = await openDevice(world, [editor, second.talkModule], { device });
    await world.finish(reopened.orbit.me.call(second.talkProbe, {}));
    const again = second.seen.talk!(createFakeLife()).composer(reopened.fake.parent(), options);
    await world.run(world.now + 20);
    assert.equal(again.field.text, failure === "persistent" ? "Saved words" : "Saved words and the last ones");
    await reopened.device.close();
  });
}

test("a stopped editor refuses to save or delete, so a field never calls unwritten words kept", async () => {
  const world = new World(32);
  const { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule]);
  await world.finish(orbit.me.call(talkProbe, {}));
  const key: DraftKey = ["comment", "ada", "new", "too-late"];
  const box = seen.talk!(createFakeLife()).composer(fake.parent(), {
    label: "Comment",
    draft: key,
    send: async () => ({ done: true }),
  });
  await world.run(world.now + 20);
  fake.typeIn(box, "Saved words");
  await world.run(world.now + 100);
  fake.typeIn(box, "Saved words and the last ones");
  await device.close();

  assert.equal(await box.settle(), "only here");
  const isOff = (error: unknown) => error instanceof Refusal && error.code === "off";
  await assert.rejects(fake.store().put({ key, text: "Too late", at: new Date(world.now).toISOString() }), isOff);
  await assert.rejects(fake.store().delete(key), isOff);
});

test("a draft keeps the text and revision of its base and the six names of a pick, whatever else they carry", async () => {
  const world = new World(33);
  const { device, orbit, fake } = await openDevice(world, [editor]);
  const key: DraftKey = ["task", "t-1", "description"];
  const base = { text: "Original", revision: "rev-1", clashes: [] };
  const pick = { id: "p1", trigger: "talk.mention", value: "ada", text: "@ada", from: 0, to: 4, shown: true };
  await world.finish(
    fake.store().put({ key, text: "@ada changed", base, picks: [pick], at: new Date(world.now).toISOString() }),
  );
  const row = orbit.me.get(drafts, JSON.stringify(key));
  assert.deepEqual(row?.base, { text: "Original", revision: "rev-1" });
  assert.deepEqual(row?.picks, [{ id: "p1", trigger: "talk.mention", value: "ada", text: "@ada", from: 0, to: 4 }]);
  await device.close();
});

test("a draft key of any length is one that the kernel stores, and finds its own words again", async () => {
  const world = new World(34);
  const { device, fake } = await openDevice(world, [editor]);
  const lengths = Array.from({ length: 120 }, (_, n) => 150 + n);
  const keyOf = (length: number): DraftKey => ["task", "x".repeat(length - JSON.stringify(["task", ""]).length)];
  const unsaved: string[] = [];
  for (const length of lengths) {
    assert.equal(JSON.stringify(keyOf(length)).length, length);
    await world
      .finish(fake.store().put({ key: keyOf(length), text: `words ${length}`, at: new Date(world.now).toISOString() }))
      .catch((error: Error) => unsaved.push(`${length}: ${error.message}`));
  }
  assert.deepEqual(unsaved, []);
  for (const length of lengths) {
    assert.equal((await world.finish(fake.store().get(keyOf(length))))?.text, `words ${length}`);
  }
  await device.close();
});

test("with 200 drafts kept, a new one takes the place of the longest unedited one that is not open", async () => {
  const world = new World(34);
  const { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule]);
  await world.finish(orbit.me.call(talkProbe, {}));
  const opened = world.now;
  const keyOf = (n: number): DraftKey => ["comment", "ada", "n" + n];
  const idOf = (n: number) => JSON.stringify(keyOf(n));
  const save = (n: number, at: number) =>
    world.finish(fake.store().put({ key: keyOf(n), text: "Draft " + n, at: new Date(at).toISOString() }));
  for (let n = 0; n < 200; n++) await save(n, opened - 300_000 + n * 1_000);
  await assert.rejects(world.finish(fake.store().put({
    key: ["config", "archive-folder", "ada"], text: "unconfirmed", at: new Date(opened).toISOString(),
  }, { replace: false })), { code: "full" });
  assert.equal(orbit.me.get(drafts, idOf(0))?.preview, "Draft 0");
  await save(0, opened);

  const fieldsHere = seen.talk!(createFakeLife());
  const compose = (n: number) =>
    fieldsHere.composer(fake.parent(), { label: "Comment", draft: keyOf(n), send: async () => ({ done: true }) });
  compose(1);
  const read = compose(2);
  await world.run(world.now + 20);
  const replace = { draft: idOf(200), module: "comment", preview: "new", text: "new", replace: idOf(2) };
  const expect = orbit.me.get(drafts, idOf(2))!.$.revision;
  await assert.rejects(world.finish(orbit.me.call(setDraft, replace, { expect })), { code: "full" });
  assert.equal(orbit.me.get(drafts, idOf(2))?.preview, "Draft 2");
  const before = orbit.me.get(drafts, idOf(2))!.at;
  read.unload();
  await world.run(world.now + 20);
  assert.equal(orbit.me.get(drafts, idOf(2))!.at, before, "looking at a draft is not an edit");
  fake.typeIn(compose(200), "Draft 200");
  await world.run(world.now + 400);

  assert.equal([...orbit.me.all(drafts)].length, 200);
  assert.ok(orbit.me.get(drafts, idOf(0)), "the draft created first was edited a moment ago and stays");
  assert.ok(orbit.me.get(drafts, idOf(1)), "the draft with the oldest edit is open and stays");
  assert.equal(orbit.me.get(drafts, idOf(2)), undefined, "the longest unedited closed draft makes room");
  assert.ok(orbit.me.get(drafts, idOf(200)));
  await device.close();
});

test("editor.composer: replacement validates first and commits both drafts or neither", { tags: ["editor.composer"] }, async () => {
  const world = new World(36);
  const { device, orbit, fake } = await openDevice(world, [editor]);
  const start = world.now;
  const put = (n: number, text = "Draft " + n) =>
    world.finish(fake.store().put({ key: ["comment", String(n)], text, at: new Date(start + n).toISOString() }));
  for (let n = 0; n < 200; n++) await put(n);
  const replace = JSON.stringify(["comment", "0"]);
  const expect = orbit.me.get(drafts, replace)!.$.revision;
  await put(0, "Edited again");
  await assert.rejects(
    world.finish(orbit.me.call(setDraft, { draft: "new", module: "comment", preview: "new", text: "new", replace }, { expect })),
    { code: "changed" },
  );
  const changes: string[] = [];
  orbit.me.on(draftChanged, event => { changes.push(event.kind); });
  const attempts = refuseDraftWrites(device, n => n === 1);
  await assert.rejects(put(200, "x".repeat(200_001)), /at most 200000/);
  assert.equal(attempts(), 0);
  await assert.rejects(put(200), /device full/);
  assert.equal(changes.length, 0);
  assert.equal([...orbit.me.all(drafts)].length, 200);
  await device.close();
  const reopened = await openDevice(world, [editor], { device });
  const store = reopened.fake.store();
  assert.equal((await world.finish(store.get(["comment", "0"])))?.text, "Edited again");
  assert.equal(await world.finish(store.get(["comment", "200"])), undefined);
  reopened.orbit.me.on(draftChanged, event => { changes.push(event.kind); });
  const before = attempts();
  await world.finish(store.put({ key: ["comment", "200"], text: "new", at: new Date(world.now).toISOString() }));
  assert.equal(attempts() - before, 1, "both drafts change in one device write");
  assert.deepEqual(changes, ["deleted", "saved"]);
  assert.equal([...reopened.orbit.me.all(drafts)].length, 200);
  assert.equal(await world.finish(store.get(["comment", "0"])), undefined);
  assert.equal((await world.finish(store.get(["comment", "200"])))?.text, "new");
  await device.close();
});

test("with 200 drafts kept and all of them open, a new field says that its words are only here", async () => {
  const world = new World(35);
  const { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule]);
  await world.finish(orbit.me.call(talkProbe, {}));
  const fieldsHere = seen.talk!(createFakeLife());
  const compose = (n: number) =>
    fieldsHere.composer(fake.parent(), { label: "Comment", draft: ["comment", "ada", "n" + n], send: async () => ({ done: true }) });
  for (let n = 0; n < 200; n++) {
    const box = compose(n);
    await world.run(world.now + 5);
    fake.typeIn(box, "Draft " + n);
  }
  await world.run(world.now + 400);
  const before = [...orbit.me.all(drafts)].map(row => row.key).sort();
  assert.equal(before.length, 200);

  const late = compose(200);
  await world.run(world.now + 20);
  fake.typeIn(late, "Draft 200");
  await world.run(world.now + 400);
  assert.equal(await world.finish(late.settle()), "only here");
  await assert.rejects(
    world.finish(orbit.me.call(setDraft, { draft: "work:direct", module: "work", preview: "Direct", text: "Direct" })),
    (error: unknown) => error instanceof Refusal && error.code === "full",
  );
  assert.deepEqual([...orbit.me.all(drafts)].map(row => row.key).sort(), before);
  await device.close();
});

test("editor.composer: recording a send does not date an undated draft or expire it on restart", { tags: ["editor.composer"] }, async () => {
  const world = new World(42);
  const { device, fake } = await openDevice(world, [editor]);
  const key: DraftKey = ["comment", "undated"];
  await world.finish(fake.store().put({ key, text: "Old words", at: new Date(world.now).toISOString() }));
  await device.close();
  const path = "kernel/device.editor.drafts";
  const file = JSON.parse(device.local.peek(path)!);
  for (const row of file.rows) row[4] = row[4].filter(([field]: [string]) => field !== "at");
  for (const stamp of file.stamps) delete stamp.at;
  device.local.put(path, JSON.stringify(file));

  const restored = await openDevice(world, [editor], { device });
  const store = restored.fake.store();
  const found = await world.finish(store.get(key));
  assert.equal(found?.at, "");
  await world.finish(store.put({ ...found!, sending: "offline" }));
  await device.close();

  device.skew += 91 * 86_400_000;
  const reopened = await openDevice(world, [editor], { device });
  await world.run(world.now + 100);
  const saved = await world.finish(reopened.fake.store().get(key));
  assert.equal(saved?.text, "Old words");
  assert.equal(saved?.sending, "offline");
  assert.equal(saved?.at, "");
  const listed = await world.finish(reopened.orbit.me.call(listDrafts, {}));
  assert.equal(listed.out.drafts[0]?.updatedAt, undefined);
  await device.close();
});

test("editor.composer: a draft that was on its way when the app was killed is back with its picks, its base and the agreed send", { tags: ["editor.composer", "store.drafts"] }, async () => {
  const world = new World(46);
  const { device, fake } = await openDevice(world, [editor]);
  const key: DraftKey = ["comment", "ada", "killed"], at = new Date(world.now).toISOString();
  const pick = { id: "p1", trigger: "mention.name", value: "agent:AlphainO", text: "@AlphainO", from: 6, to: 15 };
  const draft = { key, text: "Hello @AlphainO, 看一下", at, picks: [pick], base: { text: "Hello", revision: "r1" }, sending: "send-1", question: "agreed" as const };
  await world.finish(fake.store().put(draft));
  void fake.store().put({ ...draft, text: draft.text + " and this" }).catch(() => {});
  await world.run(world.now + 1);
  device.cut("killed");
  const reopened = await openDevice(world, [editor], { device });
  const back = await world.finish(reopened.fake.store().get(key));
  assert.ok([draft.text, draft.text + " and this"].includes(back!.text), "one of the two, whole");
  assert.deepEqual({ ...back, text: "" }, { ...draft, text: "" });
  await reopened.device.close();
});

const DAY = 86_400_000;
const previews = async (world: World, orbit: Orbit) =>
  (await world.finish(orbit.me.call(listDrafts, {}))).out.drafts.map(draft => draft.preview).sort();
const daysOfUse = async (world: World, device: Device, days: number) => {
  for (let day = 0; day < days; day++) {
    device.skew += DAY;
    device.wake();
    await world.run(world.now + 50);
  }
};

test("editor.composer: a closed draft goes after 90 days of use without a change, an open or edited one stays", { tags: ["editor.composer"] }, async () => {
  const world = new World(4);
  const { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake } = await openDevice(world, [editor, talkModule]);
  await world.finish(orbit.me.call(talkProbe, {}));
  const write = (name: string, text: string) =>
    world.finish(fake.store().put({ key: ["comment", name], text, at: new Date(world.now + device.skew).toISOString() }));
  await write("old", "Old words");
  await write("edited", "First words");
  const box = seen.talk!(createFakeLife()).composer(fake.parent(), { label: "Comment", draft: ["comment", "open"], send: async () => ({ done: true }) });
  await world.run(world.now + 20);
  fake.typeIn(box, "Open words");

  await daysOfUse(world, device, 60);
  await write("edited", "Newer words");
  await daysOfUse(world, device, 25);
  assert.deepEqual(await previews(world, orbit), ["Newer words", "Old words", "Open words"]);
  await daysOfUse(world, device, 10);
  assert.deepEqual(await previews(world, orbit), ["Newer words", "Open words"]);
  await device.close();
});

test("editor.composer: a clock that jumps removes no draft, whether it is put right again or stays wrong", { tags: ["editor.composer"] }, async () => {
  const world = new World(44);
  const { device, fake } = await openDevice(world, [editor]);
  await world.finish(fake.store().put({ key: ["comment", "words"], text: "Words of today", at: new Date(world.now).toISOString() }));
  await device.close();
  const start = async () => {
    const opened = await openDevice(world, [editor], { device });
    await world.run(world.now + 100);
    device.wake();
    await world.run(world.now + 100);
    const left = await previews(world, opened.orbit);
    await opened.device.close();
    return left;
  };

  device.skew += 91 * DAY;
  assert.deepEqual(await start(), ["Words of today"], "the first start after the jump");
  assert.deepEqual(await start(), ["Words of today"], "and the next on the same wrong day");
  device.skew += 3 * DAY;
  assert.deepEqual(await start(), ["Words of today"], "also when the clock stays wrong");
  device.skew -= 94 * DAY;
  assert.deepEqual(await start(), ["Words of today"], "and when it is put right");

  device.skew -= 2500 * DAY;
  const early = await openDevice(world, [editor], { device });
  await world.finish(early.fake.store().put({ key: ["comment", "early"], text: "Written before the clock was set", at: new Date(world.now + device.skew).toISOString() }));
  await early.device.close();
  device.skew += 2500 * DAY;
  assert.deepEqual(await start(), ["Words of today", "Written before the clock was set"]);
});

test("editor.composer: words saved while old drafts are cleared out stay, and a field never opens on words that are going", { tags: ["editor.composer"] }, async () => {
  const world = new World(45);
  const { device, orbit, fake } = await openDevice(world, [editor]);
  const put = (name: string, text: string, days = 0) =>
    fake.store().put({ key: ["comment", name], text, at: new Date(world.now + device.skew - days * DAY).toISOString() });
  for (const name of ["before", "during", "opened"]) await world.finish(put(name, "Due: " + name, 200));
  await daysOfUse(world, device, 89);
  assert.deepEqual(await previews(world, orbit), ["Due: before", "Due: during", "Due: opened"]);

  const write = device.local.writeMany.bind(device.local);
  let during: Promise<unknown[]> | undefined;
  device.local.writeMany = async (rows, remove) => {
    await write(rows, remove);
    const file = rows.get("kernel/device.editor.drafts");
    if (file && !file.includes("Due: opened")) {
      during ??= Promise.all([put("during", "Typed during it"), fake.store().get(["comment", "opened"])]);
    }
  };
  const before = put("before", "Typed just before");
  await daysOfUse(world, device, 1);
  await world.finish(before);
  assert.ok(during, "the old drafts were cleared out");
  const [, opened] = await world.finish(during);
  assert.equal(opened, undefined, "the field opens empty, as the disk is");
  assert.deepEqual(await previews(world, orbit), ["Typed during it", "Typed just before"]);
  await device.close();
});

test("contributed editor.trigger items are registered eagerly and removed when their module switches off", { tags: ["editor.insert-menu"] }, async () => {
  const world = new World(5);
  const mentionTrigger = give(triggers, {
    id: "mention.at",
    feature: "talk.mention",
    data: { opens: "@", blanks: true, where: ["line", "short", "long"], order: 5 },
  });
  const mentionContract = contract({
    id: "mention",
    name: { zh: "提及", en: "Mention" },
    what: { zh: "测试提及触发器。", en: "Test mention trigger." },
    needs: [editorModule],
    gives: [mentionTrigger],
  });
  const mentionModule: Module = {
    of: mentionContract,
    load: async () => ({
      default: implement(mentionContract, () => ({
        gives: {
          "mention.at": {
            find: () => ["ada"],
            show: () => {},
            text: item => "@" + String(item),
          },
        },
      })),
    }),
  };

  const { device, orbit, fake } = await openDevice(world, [editor, mentionModule]);
  await world.run(world.now + 50);

  const statusOn = await world.finish(orbit.me.call(editorStatus, {}));
  assert.ok(statusOn.out.triggers.includes("mention.at"), "contributed trigger appears in editor.status");
  assert.ok(fake.triggerIds().includes("mention.at"), "contributed trigger reaches the host");

  await world.finish(orbit.me.call(switchModule, { module: "mention", on: false, for: "device" }, { press: orbit.press() }));
  await world.run(world.now + 50);

  const statusOff = await world.finish(orbit.me.call(editorStatus, {}));
  assert.ok(!statusOff.out.triggers.includes("mention.at"), "switching module off removes its trigger");
  assert.ok(!fake.triggerIds().includes("mention.at"), "switching module off removes trigger from host");

  await device.close();
});

test("editor module is fixed and stays on when switchModule attempts to disable it, and closes cleanly", async () => {
  const world = new World(61);
  const { device, orbit, fake } = await openDevice(world, [editor]);
  assert.equal(orbit.me.isOn(editorModule), true);
  await world.finish(orbit.me.call(switchModule, { module: "editor", on: false, for: "device" }, { press: orbit.press() }));
  assert.equal(orbit.me.isOn(editorModule), true, "fixed editor module remains on");
  await device.close();
  assert.equal(fake.disposed(), true, "editor disposes cleanly on close after switchModule");
  assert.equal(orbit.problems.length, 0, "no shutdown errors in kernel after switchModule");
});

for (const erase of [false, true]) test(`editor.composer: ${erase ? "private erasure without a draft row" : "committed deletion"} removes the interrupted IME copy before reopening`, async () => {
  const world = new World(101), keep = fakeKeep(), clock = new FakeClock(world.now);
  const key = ["comment", "ada", "reply", "thread:priv-99"] as const;
  const checkpoint = { keep, person: "ada" };
  const first = await openDevice(world, [editor], { keep });
  const store = first.fake.store();
  if (!erase) await world.finish(store.put({ key, text: "我们明天去", at: new Date(world.now).toISOString() }));
  const interrupted = new Writing({ ...store, put: () => new Promise(() => {}) }, key, clock, checkpoint);
  await world.finish(interrupted.load(draft => interrupted.adopt(draft)));
  interrupted.views.add({
    composing: true,
    state: { doc: { toString: () => "我们明天去hai'bian" }, field: () => undefined },
  } as unknown as EditorView);
  interrupted.touch();
  assert.equal(keep.size, 1);
  await first.device.close();

  const { orbit, device, fake } = await openDevice(world, [editor], { device: first.device, keep });
  const id = JSON.stringify(key);
  if (erase) {
    assert.equal(orbit.me.get(drafts, id), undefined);
    let scrubber: EraseCopyScrubber | undefined;
    orbit.me.items(eraseCopies, items => { scrubber = items.find(item => item.module === "editor")?.code; })();
    assert.ok(scrubber);
    const targets = [{ id: key[3], in: "comment.threads" }];
    assert.equal(await scrubber.count?.(targets), 1);
    const result = await world.finish(scrubber.scrub(targets, new AbortController().signal));
    assert.equal(result.scrubbed, 1);
    assert.equal(await scrubber.count?.(targets), 0);
  } else {
    const before = orbit.me.get(drafts, id);
    assert.ok(before);
    await world.finish(fake.store().put({ key, text: "我们明天去hai", at: before.at! }));
    await assert.rejects(world.finish(orbit.me.call(deleteDraft, { draft: id }, { expect: before.$.revision })), Refusal);
    assert.equal(keep.size, 1);
    const row = orbit.me.get(drafts, id);
    assert.ok(row);
    await world.finish(orbit.me.call(deleteDraft, { draft: id }, { expect: row.$.revision }));
    assert.equal((await world.finish(orbit.me.call(listDrafts, {}))).out.drafts.length, 0);
  }
  const reopened = new Writing(fake.store(), key, clock, checkpoint);
  await world.finish(reopened.load(draft => reopened.adopt(draft)));
  if (reopened.kept === "only here") await world.finish(reopened.flush());
  assert.equal(reopened.read(), "");
  assert.equal(keep.size, 0);
  assert.equal((await world.finish(orbit.me.call(listDrafts, {}))).out.drafts.length, 0);
  await device.close();
});

test("editor.composer: erasure removes the draft from the rollback file and its pending journal together", async () => {
  const world = new World(102);
  const { device, orbit, fake } = await openDevice(world, [editor]);
  const key = ["comment", "ada", "reply", "thread:priv-99"] as const;
  const save = (text: string) => fake.store().put({ key, text, at: new Date(world.now).toISOString() });
  await world.finish(save("private original"));
  const editing = save("private edit");
  await world.run(world.now + 50);
  await editing;
  const file = "kernel/device.editor.drafts";
  assert.ok(device.local.peek(file)?.includes("private original"));
  assert.ok(device.local.peek(file + "/" + JSON.stringify(key))?.includes("private edit"));
  let scrubber: EraseCopyScrubber | undefined;
  orbit.me.items(eraseCopies, items => { scrubber = items.find(item => item.module === "editor")?.code; })();
  assert.ok(scrubber);
  const result = await world.finish(scrubber.scrub([{ in: "comment.threads", id: key[3] }], new AbortController().signal));
  assert.equal(result.scrubbed, 1);
  assert.equal(device.local.names(file + "/").length, 0);
  assert.doesNotMatch(device.local.peek(file)!, /private original|private edit/);
  await device.close();
});

test("editor.delete-draft deletes an existing draft and refuses missing", { tags: ["editor.find-drafts"] }, async () => {
  const world = new World(6);
  const { device, orbit } = await openDevice(world, [editor]);
  const draftId = JSON.stringify(["comment", "del-1"]);

  await world.finish(
    orbit.me.call(setDraft, {
      draft: draftId,
      module: "comment",
      parts: ["comment", "del-1"],
      preview: "To delete",
      text: "To delete",
    }),
  );
  const row = orbit.me.get(drafts, draftId);
  assert.ok(row, "draft row exists in editor.drafts");

  await world.finish(orbit.me.call(deleteDraft, { draft: draftId }, { expect: row.$.revision }));
  assert.equal(orbit.me.get(drafts, draftId), undefined, "draft row is removed");

  await assert.rejects(
    world.finish(orbit.me.call(deleteDraft, { draft: draftId }, { expect: row.$.revision })),
    (err: unknown) => err instanceof Refusal && err.code === "missing",
    "deleting a non-existent draft refuses with missing",
  );
  await device.close();
});

test("randomized draft save, edit, delete and restart sequences preserve every invariant", async () => {
  const world = new World(99);
  const rand = seeded(240415);
  let { device, orbit } = await openDevice(world, [editor]);
  const expected = new Map<string, { module: string; text: string; preview: string }>();
  const modules = ["comment", "task", "detail", "chat"] as const;

  for (let step = 0; step < 80; step++) {
    const roll = rand();
    if (roll < 0.55) {
      const mod = modules[Math.floor(rand() * modules.length)]!;
      const slot = Math.floor(rand() * 25);
      const id = JSON.stringify([mod, "item-" + slot]);
      const text = "Draft " + step + " " + "x".repeat(Math.floor(rand() * 120));
      const preview = text.slice(0, 80);
      await world.finish(
        orbit.me.call(setDraft, {
          draft: id,
          module: mod,
          parts: [mod, "item-" + slot],
          preview,
          text,
        }),
      );
      expected.set(id, { module: mod, text, preview });
    } else if (roll < 0.8 && expected.size > 0) {
      const keys = [...expected.keys()];
      const id = keys[Math.floor(rand() * keys.length)]!;
      const row = orbit.me.get(drafts, id);
      assert.ok(row);
      await world.finish(orbit.me.call(deleteDraft, { draft: id }, { expect: row.$.revision }));
      expected.delete(id);
    } else {
      await device.close();
      ({ device, orbit } = await openDevice(world, [editor], { device }));
    }
    assert.equal(device.disk.names().length, 0, "randomized draft ops never touch synced disk");
  }

  const listed = await world.finish(orbit.me.call(listDrafts, {}));
  assert.equal(listed.out.drafts.length, expected.size, "all surviving drafts match model after restarts");
  for (const [id, want] of expected) {
    const loaded = await world.finish(orbit.me.text(drafts, id, "text"));
    assert.equal(loaded.text, want.text, "long text round-trips intact for " + id);
  }
  await device.close();
});

test("drafts keep a real multi-field kernel revision, long vault-path draft key segments, and large pick payloads", async () => {
  const world = new World(77);
  const taskItems = collection({
    id: "work.task",
    feature: "work.task",
    name: { zh: "任务", en: "Task" },
    place: "space",
    key: { id: textField(200) },
    shownAs: "title",
    fields: {
      title: textField(300),
      description: long(200_000),
      status: textField(40),
      priority: textField(40),
      project: textField(120),
      assignee: textField(120),
      owner: textField(120),
      milestone: textField(120),
      stage: textField(120),
      rank: textField(200),
      due: textField(40),
      home: textField(400),
      parent: textField(200),
      report: textField(2_000),
      reason: textField(2_000),
    },
  });
  const createTask = operation({
    id: "work.create-task",
    feature: "work.task",
    does: "write",
    agent: "may",
    name: { zh: "创建任务", en: "Create task" },
    what: { zh: "创建真实多字段任务记录以产生内核版本。", en: "Create a realistic multi-field task record to obtain a real kernel revision." },
    input: shape({
      id: textField(200),
      title: textField(300),
      description: textField(200_000),
    }),
    writes: [
      writes(taskItems, {
        create: true,
        fields: [
          "title",
          "description",
          "status",
          "priority",
          "project",
          "assignee",
          "owner",
          "milestone",
          "stage",
          "rank",
          "due",
          "home",
          "parent",
          "report",
          "reason",
        ],
      }),
    ],
    says: ({ title }, lang) => (lang === "zh" ? `创建任务：${title}` : `Create task: ${title}`),
  });
  let gotFields: FieldsService | undefined;
  const taskContract = contract({
    id: "work",
    name: { zh: "任务", en: "Work" },
    what: { zh: "真实任务版本测试模块。", en: "Real task revision test module." },
    needs: [editorModule],
    collections: [taskItems],
    operations: { createTask },
  });
  const taskMod: Module = {
    of: taskContract,
    load: async () => ({
      default: implement(taskContract, context => {
        gotFields = context.use(fields);
        return {
          operations: {
            createTask(tx, input) {
              tx.create(
                taskItems,
                {
                  title: input.title,
                  description: input.description,
                  status: "in-progress",
                  priority: "high",
                  project: "project:orbit-round",
                  assignee: "ada",
                  owner: "ada",
                  milestone: "dev.24",
                  stage: "build",
                  rank: "00001000",
                  due: "2026-12-31",
                  home: "Projects/Orbit/Tasks/Task-1.md",
                  parent: "task:root",
                  report: "Initial report",
                  reason: "Scheduled for noon",
                },
                { key: input.id },
              );
            },
          },
        };
      }),
    }),
  };

  const { device, orbit, fake } = await openDevice(world, [editor, taskMod]);
  await world.finish(
    orbit.me.call(createTask, {
      id: "task:existing-task-with-many-fields-01",
      title: "Fix draft revision limit",
      description: "Original description",
    }),
  );

  const row = orbit.me.get(taskItems, "task:existing-task-with-many-fields-01");
  assert.ok(row, "real task record must exist");
  const realRevision = row.$.revision;
  assert.ok(realRevision.length > 400, "real multi-field kernel revision must exceed old 120-char cap: " + realRevision.length);
  assert.ok(realRevision.length <= 1_600, "real kernel revision fits within 1,600 chars: " + realRevision.length);

  const longNotePath = "file:" + "产品与研发/Orbit in Obsidian/Team 单插件设计/".repeat(6) + "总体架构与模块全景-draft-test.md";
  assert.ok(longNotePath.length > 150, "note path key segment exceeds old 120-char parts cap");
  const longKey: DraftKey = ["detail", "ada", "Orbit Workspace", longNotePath, "description"];

  const longPlace = "Projects/" + "deep-folder-segment/".repeat(22) + "Spec.md#Section";
  const pickValue = JSON.stringify({ target: { to: "place", place: longPlace }, wake: "ask" });
  const pickText = "[[" + longPlace + "|Long linked note title]]";
  assert.ok(pickValue.length > 450, "real JSON target payload exceeds old 400-char pick value cap");
  assert.ok(pickText.length > 450, "real wikilink text exceeds old 400-char pick text cap");

  assert.ok(gotFields, "task module received editor.fields");
  const life = createFakeLife();
  const box = gotFields!(life).composer(fake.parent(), {
    label: "Description",
    draft: longKey,
    base: { text: "Original description", revision: realRevision },
    send: async () => ({ done: true }),
  });

  await world.run(world.now + 30);
  fake.typeIn(box, pickText + " updated words", [
    { id: "p-long", trigger: "talk.mention", value: pickValue, text: pickText, from: 0, to: pickText.length },
  ]);
  await world.run(world.now + 400);

  const listed = await world.finish(orbit.me.call(listDrafts, { module: "detail" }));
  assert.equal(listed.out.drafts.length, 1, "draft with real kernel revision, long key segment and large pick must save");
  const storedId = listed.out.drafts[0]!.key;
  const storedRow = orbit.me.get(drafts, storedId);
  assert.ok(storedRow, "stored draft row exists");
  assert.equal(storedRow.base?.revision, realRevision, "stored draft preserves exact kernel revision");
  assert.deepEqual(storedRow.parts, longKey, "stored draft preserves full long DraftKey segments");
  assert.equal(storedRow.picks[0]?.value, pickValue, "stored draft preserves full pick target payload");
  assert.equal(storedRow.picks[0]?.text, pickText, "stored draft preserves full pick inserted text");

  life.end();
  await device.close();
});

/** A device on which runs of agents may list drafts and nothing else. */
async function openWithRuns(world: World, more: readonly Module[] = []) {
  const agents = contract({ id: "agent", name: { zh: "智能体", en: "Agent" }, uses: [agentEntry] });
  let context: Context | undefined;
  const opened = await openDevice(world, [editor, ...more, { of: agents, load: async () => ({ default: implement(agents, given => { context = given; return {}; }) }) }]);
  await world.finish(opened.orbit.part("agent").start());
  await world.finish(opened.orbit.part("editor").start());
  const run = (id: string) => context!.use(agentEntry).open({ from: opened.orbit.me, agent: { id }, signal: new AbortController().signal,
    bounds: ({ operation }) => operation === listDrafts ? { yes: true } : { yes: false, code: "not-allowed", says: { zh: "不可", en: "No" } } });
  return { ...opened, run };
}

test("a draft is saved in the name of the editor while runs of agents are at work in it", { tags: ["editor.find-drafts"] }, async () => {
  const world = new World(36), { device, orbit, fake, run } = await openWithRuns(world);
  const [ao, bo] = [run("ao"), run("bo")];
  for (let wait = 0; wait < 40; wait++) {
    const key: DraftKey = ["comment", "ada", "n" + wait], reads = [ao.call(listDrafts, {}), bo.call(listDrafts, {})];
    const saved = (async () => { for (let i = 0; i < wait; i++) await null; await fake.store().put({ key, text: "Draft " + wait, at: new Date(world.now).toISOString() }); })();
    await world.finish(Promise.all([...reads, saved]));
    assert.ok(orbit.me.get(drafts, JSON.stringify(key)), "after " + wait + " steps");
  }
  await device.close();
});

test("editor.composer: what a person types while a run of an agent is at work in the editor is on the disk", { tags: ["editor.composer"] }, async () => {
  const world = new World(47), { seen, talkProbe, talkModule } = consumerPair();
  const { device, orbit, fake, run } = await openWithRuns(world, [talkModule]);
  await world.finish(orbit.me.call(talkProbe, {}));
  const box = seen.talk!(createFakeLife()).composer(fake.parent(), { label: "Comment", draft: ["comment", "ada", "typed"], send: async () => ({ done: true }) });
  await world.run(world.now + 20);
  const agent = run("ao");
  for (let wait = 0; wait < 40; wait++) {
    const listing = agent.call(listDrafts, {}), words = `Typed ${wait} steps into the run`;
    for (let i = 0; i < wait; i++) await null;
    fake.typeIn(box, words);
    await world.run(world.now + 50);
    await listing;
    assert.ok(device.local.peek("kernel/device.editor.drafts/" + JSON.stringify(["comment", "ada", "typed"]))?.includes(words), words);
  }
  await device.close();
});

test(
  "contributed editor.note-marks and editor.note-panels register eagerly in order and clear cleanly across 10 off/on cycles",
  { tags: ["editor.live-field"] },
  async () => {
    const world = new World(88);
    const markLate = give(noteMarks, {
      id: "talk.marks-late",
      feature: "talk.marks",
      data: { order: 20 },
    });
    const markEarly = give(noteMarks, {
      id: "talk.marks-early",
      feature: "talk.marks",
      data: { order: 5 },
    });
    const askPanel = give(notePanels, {
      id: "talk.ask-panel",
      feature: "talk.panels",
      data: { order: 1 },
    });
    const talkContract = contract({
      id: "talk-notes",
      name: { zh: "笔记讨论", en: "Note talk" },
      what: { zh: "向笔记注册标记与段落下方浮层。", en: "Contributes note marks and panels." },
      needs: [editorModule],
      gives: [markLate, markEarly, askPanel],
    });
    const talkModule: Module = {
      of: talkContract,
      load: async () => ({
        default: implement(talkContract, () => ({
          gives: {
            "talk.marks-late": { watch: () => () => {} },
            "talk.marks-early": { watch: () => () => {} },
            "talk.ask-panel": { watch: () => () => {} },
          },
        })),
      }),
    };

    const { device, orbit, fake } = await openDevice(world, [editor, talkModule]);
    await world.run(world.now + 50);

    assert.deepEqual(fake.noteMarkIds(), ["talk.marks-early", "talk.marks-late"]);
    assert.deepEqual(fake.notePanelIds(), ["talk.ask-panel"]);

    for (let round = 0; round < 10; round++) {
      await world.finish(
        orbit.me.call(switchModule, { module: "talk-notes", on: false, for: "device" }, { press: orbit.press() }),
      );
      await world.run(world.now + 20);
      assert.deepEqual(fake.noteMarkIds(), []);
      assert.deepEqual(fake.notePanelIds(), []);

      await world.finish(
        orbit.me.call(switchModule, { module: "talk-notes", on: true, for: "device" }, { press: orbit.press() }),
      );
      await world.run(world.now + 20);
      assert.deepEqual(fake.noteMarkIds(), ["talk.marks-early", "talk.marks-late"]);
      assert.deepEqual(fake.notePanelIds(), ["talk.ask-panel"]);
    }

    await device.close();
    assert.equal(fake.disposed(), true);
  },
);

test(
  "editor.focus-panel runs through the kernel reach handler and forwards to the mounted host",
  { tags: ["editor.submit-keys"] },
  async () => {
    const world = new World(78);
    const { device, orbit, fake } = await openDevice(world, [editor]);

    const empty = await world.finish(orbit.me.call(focusPanel, {}, { press: orbit.press() }));
    assert.deepEqual(empty.out, { focused: false });
    assert.equal(fake.focusPanelCalls(), 1);

    fake.setFocusPanelResult(true);
    const hit = await world.finish(orbit.me.call(focusPanel, {}, { press: orbit.press() }));
    assert.deepEqual(hit.out, { focused: true });
    assert.equal(fake.focusPanelCalls(), 2);

    await device.close();
  },
);
