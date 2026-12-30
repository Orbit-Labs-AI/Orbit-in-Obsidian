import { deepStrictEqual, match, ok, rejects, strictEqual, throws } from "node:assert/strict";
import { test } from "node:test";
import { recordRules } from "../../../src/contracts/access.ts";
import {
  documentModule,
  ensureFile,
  fileKey,
  fileRegister,
  fileSnapshot,
  getFile,
  registeredFiles,
  updateRegister,
  type FileAnswer,
  type FileKey,
  type FileRegister,
} from "../../../src/contracts/document.ts";
import {
  agentEntry,
  collection,
  contract,
  implement,
  key,
  maybe,
  offer,
  operation,
  Refusal,
  shape,
  text,
  updateSettings,
  writes,
  type AgentEntry,
  type Key,
  type Module,
} from "../../../src/kernel/index.ts";
import { checkReview, listReviews, submitReview } from "../../../src/contracts/review.ts";
import { unconfirmedList } from "../guard/unconfirmed.ts";
import { privateFolder, transferGuard, type Guard } from "../../../src/contracts/guard.ts";
import { transport, type Transport } from "../../../src/contracts/sync.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { expectState, VaultDevice } from "./harness.ts";

type DocmodelFileKey = `file:${string}`;
type TaskFileKey = Key<"file">;

const asDocmodel = (k: FileKey): DocmodelFileKey => k;
const asTask = (k: FileKey): TaskFileKey => k;
const fromTask = (k: TaskFileKey): FileKey => k;

test("the registered document module keeps its operations and guards the file register", () => {
  const owner = appModules.find(entry => entry.of.id === documentModule.id)?.of;
  ok(owner && owner.operations === documentModule.operations && owner.collections === documentModule.collections);
  ok(owner.gives?.some(gift => gift.to === recordRules && gift.id === registeredFiles.id));
});

test("keys are opaque ten-character file: keys, assignable to docmodel and task without casts, for notes, canvas, pdf and pictures, and never write into the file", async () => {
  const world = new World(10);
  const device = new VaultDevice(world);
  const sampleFiles = [
    ["Notes/Plan.md", "# Plan\nNo id written here\n"],
    ["Boards/System.canvas", "{\"nodes\":[],\"edges\":[]}"],
    ["Papers/Design.pdf", "%PDF-1.7 sample"],
    ["Assets/架构图.png", "PNGDATA"],
  ] as const;
  for (const [path, body] of sampleFiles) device.vault.seed(path, body);
  await device.open();
  const reg = await device.register();

  const keys = new Set<FileKey>();
  for (const [path, body] of sampleFiles) {
    strictEqual(reg.keyOf(path, device.orbit.me), undefined);
    const first = await world.finish(device.orbit.me.call(ensureFile, { path }));
    strictEqual(first.out.created, true);
    match(first.out.file, /^file:[a-z0-9]{10}$/);
    const k: FileKey = first.out.file;
    strictEqual(asDocmodel(k), k);
    strictEqual(asTask(k), k);
    strictEqual(fromTask(asTask(k)), k);
    keys.add(k);

    const again = await world.finish(device.orbit.me.call(ensureFile, { path }));
    strictEqual(again.out.created, false);
    strictEqual(again.out.file, k);

    strictEqual(reg.keyOf(path, device.orbit.me), k);
    const state = reg.about(k, device.orbit.me);
    strictEqual(state.is, "here");
    strictEqual(state.key, k);
    strictEqual(state.path, path);
    deepStrictEqual(state.keys, [k]);
    strictEqual(state.file.path, path);
    strictEqual(device.vault.textOf(path), body);
    strictEqual(device.orbit.me.nameOf(k), path);
  }

  strictEqual(keys.size, sampleFiles.length);
  strictEqual(device.vault.counts.writes, 0);
  strictEqual(device.vault.counts.reads, 0);
  strictEqual(device.vault.counts.bytes, 0);
  deepStrictEqual(device.orbit.problems, []);
});

test("about(key) and document.get-key answer all four states: here, on-its-way, deleted, unknown", async () => {
  const world = new World(11);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/Live.md", "live note");
  device.vault.seed("Notes/WillDelete.md", "soon gone");
  await device.open();
  const reg = await device.register();

  const unknownKey = "file:zzzzzzzzzz" as FileKey;
  deepStrictEqual(reg.about(unknownKey, device.orbit.me), { is: "unknown", key: unknownKey });
  const unknownRead = await world.finish(device.orbit.me.call(getFile, { file: unknownKey }));
  strictEqual(unknownRead.out.is, "unknown");
  const unknownPath = await world.finish(device.orbit.me.call(getFile, { path: "Notes/Live.md" }));
  strictEqual(unknownPath.out.is, "unknown");

  const { out: liveOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Live.md" }));
  const liveState = reg.about(liveOut.file, device.orbit.me);
  strictEqual(liveState.is, "here");
  strictEqual(liveState.path, "Notes/Live.md");
  const liveRead = await world.finish(device.orbit.me.call(getFile, { path: "Notes/Live.md" }));
  strictEqual(liveRead.out.is, "here");
  strictEqual(liveRead.out.key, liveOut.file);

  device.vault.seed("Notes/NotArrived.md", "waiting for sync");
  const { out: missingOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/NotArrived.md" }));
  device.vault.removeSilent("Notes/NotArrived.md");
  const onItsWay = reg.about(missingOut.file, device.orbit.me);
  strictEqual(onItsWay.is, "on-its-way");
  strictEqual(onItsWay.path, "Notes/NotArrived.md");
  const onItsWayRead = await world.finish(device.orbit.me.call(getFile, { file: missingOut.file }));
  strictEqual(onItsWayRead.out.is, "on-its-way");

  device.vault.create("Notes/NotArrived.md", "arrived from sync", { is: "carrier" });
  await world.finish(device.orbit.still());
  const arrived = reg.about(missingOut.file, device.orbit.me);
  strictEqual(arrived.is, "here");
  strictEqual(arrived.path, "Notes/NotArrived.md");

  const { out: delOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/WillDelete.md" }));
  device.vault.remove("Notes/WillDelete.md", { is: "typed" });
  await world.finish(device.orbit.still());
  const deleted = reg.about(delOut.file, device.orbit.me);
  strictEqual(deleted.is, "deleted");
  strictEqual(deleted.path, "Notes/WillDelete.md");
  const delRead = await world.finish(device.orbit.me.call(getFile, { file: delOut.file }));
  strictEqual(delRead.out.is, "deleted");
  deepStrictEqual(device.orbit.problems, []);
});

test("giving a key composes inside another module act via with, including double call and dry/plan", async () => {
  const notesComments = collection({
    id: "talktest.comments",
    feature: "talktest.write",
    name: { en: "Comments", zh: "评论" },
    key: { id: key("comment") },
    fields: { file: maybe(fileKey), body: text(500) },
  });
  const addComment = operation({
    id: "talktest.create",
    feature: "talktest.write",
    does: "write",
    agent: "may",
    name: { en: "Add comment", zh: "添加评论" },
    what: { en: "Adds a comment on a note by path.", zh: "按路径给笔记添加评论。" },
    input: shape({ path: text(500), body: text(500) }),
    output: shape({ id: key("comment"), file: fileKey }),
    writes: [writes(notesComments, { create: true })],
    with: [ensureFile],
    says: ({ path }, lang) => (lang === "zh" ? `评论 ${path}` : `Comment on ${path}`),
  });
  const talkContract = contract({
    id: "talktest",
    needs: [documentModule],
    collections: [notesComments],
    operations: { addComment },
  });
  let observedRegister: FileRegister | undefined;
  const talkMod: Module = {
    of: talkContract,
    load: async () => ({
      default: implement(talkContract, ctx => {
        ctx.items(fileRegister, items => {
          observedRegister = items[0]?.code;
        });
        return {
          operations: {
            addComment(tx, { path, body }) {
              const first = tx.do(ensureFile, { path });
              const second = tx.do(ensureFile, { path });
              strictEqual(second.file, first.file);
              strictEqual(second.created, false);
              const id = tx.create(notesComments, { file: first.file, body });
              return { id, file: first.file };
            },
          },
        };
      }),
    }),
  };

  const world = new World(12);
  const device = new VaultDevice(world, [talkMod]);
  device.vault.seed("Notes/Spec.md", "Spec text");
  device.vault.seed("私有/Salary.md", "private");
  await device.open();
  await world.finish(device.orbit.part("talktest").start());
  await world.finish(device.orbit.still());
  ok(observedRegister);

  await rejects(world.finish(device.orbit.me.call(addComment, { path: "私有/Salary.md", body: "Public by mistake" })), { code: "private" });
  strictEqual(await device.countActs(), 0);
  const preview = await world.finish(device.orbit.me.call(addComment, { path: "Notes/Spec.md", body: "First" }, { dry: true }));
  ok(preview.plan);
  strictEqual(observedRegister.keyOf("Notes/Spec.md", device.orbit.me), undefined);

  const actsBefore = await device.countActs();
  const committed = await world.finish(device.orbit.me.call(addComment, { path: "Notes/Spec.md", body: "First" }, { plan: preview.plan.seal }));
  const actsAfter = await device.countActs();

  strictEqual(committed.out.file, preview.out.file);
  strictEqual(actsAfter - actsBefore, 1);
  ok(committed.act);
  const act = await world.finish(device.orbit.store.log.find(committed.act));
  ok(act);
  deepStrictEqual(act.do.map(c => c.in).sort(), [registeredFiles.id, notesComments.id].sort());
  strictEqual(observedRegister.keyOf("Notes/Spec.md", device.orbit.me), committed.out.file);

  const secondComment = await world.finish(device.orbit.me.call(addComment, { path: "Notes/Spec.md", body: "Second" }));
  strictEqual(secondComment.out.file, committed.out.file);
  const secondAct = await world.finish(device.orbit.store.log.find(secondComment.act!));
  deepStrictEqual(secondAct!.do.map(c => c.in), [notesComments.id]);
});

test("a burst of saves keeps the snapshot in memory until quiet and flushes when leaving", async () => {
  const world = new World(18);
  const device = new VaultDevice(world);
  device.vault.seed("One.md", "one", 1000);
  await device.open();
  const { out } = await world.finish(device.orbit.me.call(ensureFile, { path: "One.md" }));
  await world.finish(device.orbit.still());
  const snapshot = () => device.orbit.me.get(fileSnapshot, "latest")?.entries;
  const first = snapshot();
  ok(first);
  for (let i = 0; i < 5; i++) {
    device.vault.edit("One.md", "x".repeat(i + 1), { is: "typed" }, 2000 + i);
    await world.run(world.now + 100);
    strictEqual(snapshot(), first);
  }
  await world.run(world.now + 3_000);
  await world.finish(device.orbit.still());
  ok(snapshot()?.includes("2004"));
  device.vault.edit("One.md", "last edit", { is: "typed" }, 3000);
  await world.run(world.now + 100);
  await world.finish(device.orbit.leaving());
  await device.close();
  device.vault.renameSilent("One.md", "Two.md");
  await device.open();
  strictEqual((await device.register()).keyOf("Two.md", device.orbit.me), out.file);
});

test("a folder segment decides privacy for every key request; unknown paths get no key or receipt", async () => {
  for (const kind of ["solo", "team"] as const) {
    const world = new World(44);
    const device = new class extends VaultDevice {
      override setup() { return { ...super.setup(), workspace: { kind, name: "" } }; }
      override host() { return { ...super.host(), privacy: { git: async () => "excluded" as const } }; }
    }(world);
    const hidden = ["Orbit/A.md", "Work/.cache/A.md", ".obsidian/Private/A.md"];
    const personal = ["私有/Salary.md", "Work/私人/Offer.md", "Ideas/pRiVaTe/Diary.md"];
    const ordinary = ["Archive/A.md", "Work/归档/B.md", "NotPrivate/C.md"];
    for (const path of [...hidden, ...personal, ...ordinary]) device.vault.seed(path, "local");
    await device.open();
    const { me } = device.orbit;
    for (const path of [...hidden, ...(kind === "team" ? ordinary : [])]) {
      await rejects(world.finish(me.call(ensureFile, { path }, { key: path })), { code: "private" });
      strictEqual((await world.finish(me.became(ensureFile, path))).is, "never");
    }
    strictEqual(await device.countActs(), 0);
    for (const path of [...personal, ...(kind === "solo" ? ordinary : [])]) {
      const result = await world.finish(me.call(ensureFile, { path }, { key: path }));
      strictEqual(me.get(registeredFiles, result.out.file)?.$.private, personal.includes(path));
    }
    const shared = device.disk.names("log/").map(file => device.disk.peek(file)).join("");
    for (const path of [...personal, ...hidden]) ok(!shared.includes(path));
    await device.close();
  }
});

function client() {
  const of = contract({ id: "agent", name: { en: "Agent", zh: "智能体" }, uses: [agentEntry] });
  let entry!: AgentEntry;
  const module = { of, load: async () => ({ default: implement(of, context => {
    entry = context.use(agentEntry);
    return {};
  }) }) };
  return { module, async start(device: Device) {
    await device.world.finish(device.orbit.part("agent").start());
    const open = (at: FileKey) => entry.open({ answer: { at }, from: device.orbit.me, signal: new AbortController().signal, bounds: () => ({ yes: true }), agent: { id: "assistant" } });
    return { entry, open };
  } };
}

test("when the file register fails to start, a shared lookup explains why the file cannot be checked", { tags: ["document.move-tracking", "ops.check-access"] }, async t => {
  const world = new World(90), agent = client();
  const unavailable = { of: documentModule, load: async () => { throw new Error("register unavailable"); } };
  const device = new Device(world, [unavailable, agent.module]);
  const orbit = await device.open();
  t.after(() => device.close());
  await rejects(world.finish(orbit.part("document").start()));
  const { open, entry } = await agent.start(device);
  const key = "file:k7m2q9xd4p" as FileKey;
  throws(() => entry.get(open(key), registeredFiles, key), { code: "off", message: "Orbit cannot check what may be shared yet." });
});

test("the file key fixes the run's destination without hiding private files from their owner", { tags: ["document.move-tracking", "ops.check-access"] }, async t => {
  const world = new World(87), agent = client();
  const device = new VaultDevice(world, [agent.module]);
  const path = "Private/Draft.md";
  device.vault.seed(path, "private");
  device.vault.seed("Report.md", "shared");
  const orbit = await device.open(), register = await device.register();
  t.after(() => device.close());
  const { entry, open } = await agent.start(device);
  const file = (await world.finish(orbit.me.call(ensureFile, { path }))).out.file;
  const report = (await world.finish(orbit.me.call(ensureFile, { path: "Report.md" }))).out.file;
  await world.finish(orbit.still());
  const shared = open(report), mine = open(file);
  strictEqual(register.keyOf(path, device.orbit.me), file, "before a shared read");
  strictEqual((await world.finish(shared.call(getFile, { file }))).out.is, "unknown");
  strictEqual(register.keyOf(path, device.orbit.me), file, "after looking up the key");
  strictEqual((await world.finish(shared.call(getFile, { path }))).out.key, null);
  strictEqual(entry.drew(shared), false);
  strictEqual(register.keyOf(path, device.orbit.me), file);
  strictEqual((await world.finish(mine.call(getFile, { file }))).out.path, path);
  strictEqual(entry.drew(mine), true);
  strictEqual((await world.finish(shared.call(getFile, { file: report }))).out.is, "here");
});

test("a team registers only what the live guard has classified: undecided, one private folder, then none", { tags: ["document.move-tracking", "guard.private-folder"] }, async t => {
  const notices: string[] = [];
  const world = new World(91), agent = client(), device = new class extends VaultDevice {
    override host() { return { ...super.host(), privacy: { tell: (words: { en: string }) => { notices.push(words.en); } } }; }
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Harbour" } }; }
  }(world, [agent.module, ...appModules.filter(m => m.of.id === "guard")]);
  const diary = "Archive/Diary/Plans.md", report = "Notes/Report.md", ignored = "Notes/Local.md", reserved = "私有/Salary.md";
  for (const path of [diary, report, ignored, reserved]) device.vault.seed(path, "local");
  const orbit = await device.open(), { me } = orbit, register = await device.register();
  t.after(() => device.close());
  let guard: Guard | undefined;
  me.items(transferGuard, items => { guard = items[0]?.code; });
  await world.finish(orbit.still());
  ok(guard);
  const ensure = (path: string) => world.finish(me.call(ensureFile, { path }, { key: "key:" + path }));
  const choose = async (folder: string | null) => {
    await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }).then(() => {
      strictEqual(register.privacy(diary, device.orbit.me), folder === null ? "unknown" : folder ? "private" : "shared");
    }));
    await world.finish(orbit.still());
  };
  await unconfirmedList(world, orbit);
  await rejects(ensure(report), { code: "private" });
  strictEqual((await world.finish(me.became(ensureFile, "key:" + report))).is, "never");
  await choose("Diary");
  const key = (await ensure(report)).out.file;
  const mine = (await ensure(diary)).out.file;
  strictEqual(me.get(registeredFiles, key)?.$.private, false);
  strictEqual(me.get(registeredFiles, mine)?.$.private, true);
  strictEqual(register.privacy(diary, device.orbit.me), "private");
  strictEqual(register.keyOf(diary, device.orbit.me), mine);
  guard.ignoresChanged(() => null);
  strictEqual(register.privacy(ignored, device.orbit.me), "unknown");
  await rejects(ensure(ignored), { code: "private" });
  guard.ignoresChanged(path => path === ignored);
  strictEqual(me.get(registeredFiles, (await ensure(ignored)).out.file)?.$.private, true);
  await choose(null);
  strictEqual(register.about(key, device.orbit.me).is, "unknown");
  device.vault.rename(report, "Notes/Moved.md");
  await world.run();
  strictEqual(me.get(registeredFiles, key)?.path, report);
  await choose("");
  await world.run();
  strictEqual(register.keyOf("Notes/Moved.md", device.orbit.me), key);
  strictEqual(register.privacy(diary, device.orbit.me), "shared");
  strictEqual(expectState(register.about(mine, device.orbit.me), "here").path, diary);
  strictEqual(register.keyOf(diary, device.orbit.me), undefined);
  strictEqual(me.get(registeredFiles, mine)?.$.private, true);
  strictEqual(me.get(registeredFiles, (await ensure(reserved)).out.file)?.$.private, true);
  const shared = device.disk.names("log/").map(file => device.disk.peek(file)).join("");
  for (const word of [mine, diary, ignored, reserved]) ok(!shared.includes(word), word);
  strictEqual(notices.length, 1);
  ok(device.local.names("").some(file => device.local.peek(file)?.includes(diary)));
  const { entry, open } = await agent.start(device);
  const nowShared = (await world.finish(me.call(ensureFile, { path: diary }))).out.file;
  deepStrictEqual(register.keysOf(diary, device.orbit.me), [nowShared, mine]);
  const run = open(nowShared), view = orbit.stay(run, new AbortController().signal);
  strictEqual(entry.get(run, registeredFiles, nowShared)?.path, diary);
  strictEqual(view.nameOf(nowShared), diary);
  for (const folder of [null, "Diary"]) {
    await choose(folder);
    strictEqual(entry.get(run, registeredFiles, nowShared), undefined);
    strictEqual(view.nameOf(nowShared), nowShared);
    strictEqual(view.fate(registeredFiles, nowShared), "unknown");
    ok(![...view.all(registeredFiles)].some(row => row.path === diary));
    strictEqual(me.get(registeredFiles, nowShared)?.path, diary);
    strictEqual(entry.drew(run), false);
  }
  strictEqual((await world.finish(me.call(ensureFile, { path: diary }))).out.file, mine);
  deepStrictEqual(register.keysOf(diary, device.orbit.me), [mine, nowShared]);
  strictEqual(entry.get(run, registeredFiles, mine), undefined);
  strictEqual(entry.get(run, fileSnapshot, "latest"), undefined);
  const answer = (await world.finish(run.call(getFile, { file: nowShared }))).out;
  ok(!JSON.stringify(answer).includes(mine));
  ok(!JSON.stringify(answer).includes(diary));
  deepStrictEqual(register.keysOf(diary, device.orbit.me), [mine, nowShared]);
});

test("an agent checking a review by file or typed path reads through the answer's view of the register", { tags: ["review.check", "document.move-tracking"] }, async t => {
  const world = new World(775), agent = client();
  const device = new VaultDevice(world, [agent.module, ...appModules.filter(m => ["access", "guard", "review", "editor", "detail"].includes(m.of.id))]);
  const path = "Diary/Doctor.md";
  device.vault.seed(path, "Private appointment");
  const orbit = await device.open(), { me } = orbit, register = await device.register();
  t.after(() => device.close());
  const { open } = await agent.start(device);
  const { out: { file } } = await world.finish(me.call(submitReview, { path }));
  const shared = open(file), view = orbit.stay(shared, shared.signal);
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "Diary" } }));
  await world.run();
  const mine = register.keyOf(path, device.orbit.me)!;
  ok(mine && mine !== file);
  for (const target of [{ file }, { file: mine }, { path }]) {
    const { out } = await world.finish(shared.call(checkReview, { ...target, withText: true }));
    strictEqual(out.currentText, null);
    ok(!JSON.stringify(out).includes(mine));
  }
  const listed = (await world.finish(shared.call(listReviews, {}))).out;
  ok(!JSON.stringify(listed).includes(path));
  ok(!JSON.stringify(listed).includes(mine));
  strictEqual(register.keyOf(path, view), undefined);
  deepStrictEqual(register.keysOf(path, view), []);
  strictEqual(register.about(file, view).is, "unknown");
  strictEqual(register.keyOf(path, device.orbit.me), mine);
  strictEqual((await world.finish(open(mine).call(checkReview, { path, withText: true }))).out.currentText, "Private appointment");
});

test("Declaring a folder private adopts its 2,000 existing keys in one private act; clearing the setting restores write order", { tags: ["document.move-tracking", "guard.private-folder"] }, async t => {
  const world = new World(6676);
  const paths = Array.from({ length: 2_000 }, (_, i) => `Work/Diary/Note-${i}.md`);
  const give = operation({
    id: "bulk.give", feature: "bulk.give", does: "write", agent: "may",
    name: { en: "Register notes", zh: "登记笔记" }, what: { en: "Give each note a key.", zh: "为每篇笔记分配编号。" },
    input: shape({}), writes: [], with: [ensureFile], says: () => "Register notes",
  });
  const of = contract({ id: "bulk", needs: [documentModule], operations: { give } });
  const bulk: Module = { of, load: async () => ({ default: implement(of, () => ({
    operations: { give(tx) { for (const path of paths) tx.do(ensureFile, { path }); } },
  })) }) };
  const d = new class extends VaultDevice {
    override setup() { return { ...super.setup(), workspace: { kind: "team" as const, name: "Harbour" } }; }
    override host() { return { ...super.host(), privacy: { git: async () => "excluded" as const } }; }
  }(world, [bulk, ...appModules.filter(m => m.of.id === "guard")]);
  d.disk.slow = d.local.slow = 0;
  for (const path of paths) d.vault.seed(path, "text");
  const orbit = await d.open(), { me } = orbit, register = await d.register();
  t.after(() => d.close());
  const choose = async (folder: string) => {
    await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: folder } }));
    await world.run();
  };
  await choose("");
  await world.finish(me.call(give, {}));
  await world.run();
  const originals = paths.map(path => register.keyOf(path, d.orbit.me)!);
  strictEqual(new Set(originals).size, paths.length);
  await choose("Diary");
  const privateRows = [...me.all(registeredFiles)].filter(row => row.$.private);
  strictEqual(privateRows.length, paths.length);
  strictEqual(new Set(privateRows.map(row => row.$.made.act)).size, 1);
  const personal = paths.map(path => register.keyOf(path, d.orbit.me)!);
  for (const [i, path] of paths.entries()) {
    deepStrictEqual(register.keysOf(path, d.orbit.me), [personal[i], originals[i]]);
    strictEqual(expectState(register.about(originals[i]!, d.orbit.me), "here").private, true);
  }
  const privateLog = () => d.disk.names("private/log/").map(name => d.disk.peek(name)).join("");
  const before = privateLog();
  ok(before.includes(personal[0]!));
  await choose("");
  for (const [i, path] of paths.entries()) deepStrictEqual(register.keysOf(path, d.orbit.me), [originals[i], personal[i]]);
  await choose("Diary");
  strictEqual(privateLog(), before);
  strictEqual([...me.all(registeredFiles)].length, 2 * paths.length);
  const shared = d.disk.names("log/").map(name => d.disk.peek(name)).join("");
  ok(!shared.includes(personal[0]!));
  strictEqual(orbit.problems.length, 0);
});

test("a rename of unknown scope waits in the device snapshot even after another rename, edits and a restart", async () => {
  let kind: "solo" | "team" = "solo";
  const world = new World(47), d = new class extends VaultDevice {
    override setup() { return { ...super.setup(), workspace: { kind, name: "" } }; }
  }(world);
  d.vault.seed("Note.md", "words");
  d.vault.seed("Deleted.md", "lost");
  await d.open();
  const key = (await world.finish(d.orbit.me.call(ensureFile, { path: "Note.md" }))).out.file;
  const deleted = (await world.finish(d.orbit.me.call(ensureFile, { path: "Deleted.md" }))).out.file;
  await world.run();
  await d.close();
  kind = "team";
  await d.open();
  await world.run();
  const shared = () => d.disk.names("log/").map(file => d.disk.peek(file)).join("");
  const before = shared();
  d.vault.rename("Note.md", "New.md");
  await world.run();
  d.vault.rename("New.md", "Later.md");
  d.vault.edit("Later.md", "edited meanwhile");
  d.vault.remove("Deleted.md");
  await world.run();
  match(d.orbit.me.get(fileSnapshot, "latest")!.entries, /Later\.md/);
  await rejects(world.finish(d.orbit.me.call(updateRegister, { deleted: ["Note.md"] })), { code: "private" });
  for (const id of [key, deleted]) strictEqual(d.orbit.me.get(registeredFiles, id)?.gone, false);
  strictEqual(shared(), before);
  await d.close();
  kind = "solo";
  await d.open();
  await world.run();
  strictEqual((await d.register()).keyOf("Later.md", d.orbit.me), key);
  await d.close();
});

test("one folder move creates all its private keys together and returning files regain their shared keys immediately", async () => {
  const world = new World(48), d = new VaultDevice(world);
  await d.open();
  const keys = new Map<string, FileKey>();
  for (const name of ["A.md", "B.md", "C.md"]) {
    const path = "Work/" + name;
    d.vault.seed(path, name);
    keys.set(path, (await world.finish(d.orbit.me.call(ensureFile, { path }))).out.file);
  }
  await world.run();
  const before = await d.countActs();
  d.vault.moveFolder("Work", "私有");
  await world.run();
  strictEqual(await d.countActs() - before, 2);
  const register = await d.register();
  for (const path of keys.keys()) ok(register.keyOf(path.replace("Work", "私有"), d.orbit.me));
  d.vault.moveFolder("私有", "Work");
  await world.run();
  for (const [path, key] of keys) strictEqual(register.keyOf(path, d.orbit.me), key);
  strictEqual(d.orbit.problems.length, 0);
  await d.close();
});

test("changing a registered path's privacy ends the old key without ever publishing the new private path", async () => {
  const world = new World(45), device = new VaultDevice(world);
  device.vault.seed("Notes/Plan.md", "words");
  await device.open();
  const reg = await device.register(), { me } = device.orbit;
  const first = (await world.finish(me.call(ensureFile, { path: "Notes/Plan.md" }))).out.file;
  await world.run();
  ok(device.vault.rename("Notes/Plan.md", "私有/Salary.md"));
  await world.run();
  const mine = reg.keyOf("私有/Salary.md", device.orbit.me);
  ok(mine && mine !== first);
  strictEqual(me.get(registeredFiles, mine)?.$.private, true);
  strictEqual(me.get(registeredFiles, first)?.gone, true);
  ok(device.vault.rename("私有/Salary.md", "Private/New.md"));
  await world.run();
  strictEqual(reg.keyOf("Private/New.md", device.orbit.me), mine);
  ok(device.vault.rename("Private/New.md", "Work/Public.md"));
  await world.run();
  strictEqual(reg.keyOf("Work/Public.md", device.orbit.me), undefined);
  const shared = device.disk.names("log/").map(file => device.disk.peek(file)).join("");
  for (const path of ["私有/Salary.md", "Private/New.md", "Work/Public.md", mine]) ok(!shared.includes(path));
  strictEqual(device.orbit.problems.length, 0);
  await device.close();
});

test("one folder move can contain both logs, but a direct register update cannot cross the boundary", async () => {
  const world = new World(46), d = new VaultDevice(world);
  d.vault.seed("From/A.md", "a");
  d.vault.seed("From/Private/B.md", "b");
  await d.open();
  const { me } = d.orbit, reg = await d.register();
  const first = (await world.finish(me.call(ensureFile, { path: "From/A.md" }))).out.file;
  const second = (await world.finish(me.call(ensureFile, { path: "From/Private/B.md" }))).out.file;
  await world.run();
  await rejects(world.finish(me.call(updateRegister, { moved: [{ from: "From/A.md", to: "私有/Income.md" }] })), { code: "private" });
  d.vault.moveFolder("From", "To");
  await world.run();
  strictEqual(reg.keyOf("To/A.md", d.orbit.me), first);
  strictEqual(reg.keyOf("To/Private/B.md", d.orbit.me), second);
  strictEqual(d.orbit.problems.length, 0);
  const shared = d.disk.names("log/").map(file => d.disk.peek(file)).join("");
  for (const token of ["Income.md", "B.md", second]) ok(!shared.includes(token));
  await d.close();
});

test("rejects invalid paths and folder paths when giving a key", async () => {
  const world = new World(13);
  const device = new VaultDevice(world);
  device.vault.seedFolder("Projects");
  await device.open();

  for (const bad of ["", "/", "Notes/../Secret.md", "Notes/./A.md", "Notes//A.md", "Notes/bad\0.md", "Projects"]) {
    await rejects(
      world.finish(device.orbit.me.call(ensureFile, { path: bad })),
      (error: unknown) => error instanceof Refusal && error.code === "invalid",
    );
  }
});

test("a file that comes back to its place has its old key again, while another file moved onto a deleted path keeps its own key", async () => {
  const world = new World(14);
  const device = new VaultDevice(world);
  device.vault.seed("Notes/Return.md", "original");
  device.vault.seed("Notes/OldGone.md", "gone forever");
  device.vault.seed("Notes/Mover.md", "different file");
  await device.open();
  const reg = await device.register();

  const { out: returnOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Return.md" }));
  const { out: goneOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/OldGone.md" }));
  const { out: moverOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Mover.md" }));
  await world.finish(device.orbit.still());

  device.vault.remove("Notes/Return.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.about(returnOut.file, device.orbit.me).is, "deleted");
  strictEqual(reg.keyOf("Notes/Return.md", device.orbit.me), undefined);

  device.vault.create("Notes/Return.md", "restored from trash", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.keyOf("Notes/Return.md", device.orbit.me), returnOut.file);
  strictEqual(reg.about(returnOut.file, device.orbit.me).is, "here");

  device.vault.remove("Notes/Return.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.about(returnOut.file, device.orbit.me).is, "deleted");

  device.vault.seed("Notes/Return.md", "back before ensure");
  const { out: ensuredBack } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Return.md" }));
  strictEqual(ensuredBack.file, returnOut.file);
  strictEqual(ensuredBack.created, false);
  strictEqual(reg.about(returnOut.file, device.orbit.me).is, "here");

  device.vault.remove("Notes/OldGone.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.about(goneOut.file, device.orbit.me).is, "deleted");

  device.vault.rename("Notes/Mover.md", "Notes/OldGone.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.keyOf("Notes/OldGone.md", device.orbit.me), moverOut.file);
  strictEqual(expectState(reg.about(moverOut.file, device.orbit.me), "here").path, "Notes/OldGone.md");
  strictEqual(reg.about(goneOut.file, device.orbit.me).is, "deleted");
  strictEqual(reg.same(goneOut.file, moverOut.file, device.orbit.me), false);
});

test("pre-frame about(key1) after a multi-file move never hides key2, dry ensureFile never pollutes index, answer(getFile) reacts to new keys, and restricted eye cannot leak or pollute shared index", async () => {
  const hiddenKeys = new Set<string>();
  const guardContract = contract({
    id: "guardtest",
    guards: true,
    fixed: true,
    name: { en: "Test guard", zh: "测试守卫" },
    what: { en: "Hides selected file keys from agents.", zh: "对代理隐藏指定文件编号。" },
  });
  const guardMod: Module = {
    of: guardContract,
    load: async () => ({
      default: implement(guardContract, () => ({
        guard: {
          may: () => ({ yes: true }),
          sees: (by, of, id) => !(by.agent && of === registeredFiles && hiddenKeys.has(id)),
        },
      })),
    }),
  };

  const world = new World(15);
  const device = new VaultDevice(world, [guardMod]);
  device.vault.seed("Notes/One.md", "one");
  device.vault.seed("Notes/Two.md", "two");
  device.vault.seed("Notes/Watched.md", "watched");
  device.vault.seed("Notes/Secret.md", "secret");
  device.vault.seed("Notes/DryOnly.md", "dry");
  await device.open();
  await world.finish(device.orbit.part("guardtest").start());
  await world.finish(device.orbit.still());
  const reg = await device.register();

  const k1 = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/One.md" }))).out.file;
  const k2 = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Two.md" }))).out.file;
  const kSecret = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Secret.md" }))).out.file;
  await world.finish(device.orbit.still());

  await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/DryOnly.md" }, { dry: true }));
  strictEqual(reg.keyOf("Notes/DryOnly.md", device.orbit.me), undefined);

  device.vault.renameSilent("Notes/One.md", "Notes/One-moved.md");
  device.vault.renameSilent("Notes/Two.md", "Notes/Two-moved.md");
  await world.finish(device.orbit.me.call(updateRegister, {
    moved: [
      { from: "Notes/One.md", to: "Notes/One-moved.md" },
      { from: "Notes/Two.md", to: "Notes/Two-moved.md" },
    ],
  }));
  strictEqual(expectState(reg.about(k1, device.orbit.me), "here").path, "Notes/One-moved.md");
  strictEqual(reg.keyOf("Notes/Two-moved.md", device.orbit.me), k2);
  strictEqual(expectState(reg.about(k2, device.orbit.me), "here").path, "Notes/Two-moved.md");

  const answers: FileAnswer[] = [];
  const stopAnswer = device.orbit.me.answer(getFile, { path: "Notes/Watched.md" }, answer => {
    answers.push(answer);
  });
  await world.finish(device.orbit.still());
  strictEqual(answers.at(-1)?.is, "unknown");

  const kWatched = (await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Watched.md" }))).out.file;
  await world.finish(device.orbit.still());
  strictEqual(answers.at(-1)?.is, "here");
  strictEqual(answers.at(-1)?.key, kWatched);
  stopAnswer();

  hiddenKeys.add(kSecret);
  const bot = device.orbit.as({ person: "ada", agent: { id: "bot:1" } }, "agent");
  const byKey = await world.finish(bot.call(getFile, { file: kSecret }));
  strictEqual(byKey.out.is, "unknown");
  const byPath = await world.finish(bot.call(getFile, { path: "Notes/Secret.md" }));
  strictEqual(byPath.out.is, "unknown");

  strictEqual(reg.keyOf("Notes/Secret.md", device.orbit.me), kSecret);
  strictEqual(expectState(reg.about(kSecret, device.orbit.me), "here").path, "Notes/Secret.md");
});

test("a team key waits for Git's live ignore answer and refuses with try-again words when Git errors or does not answer", async (t) => {
  const world = new World(169);
  const asked: string[] = [];
  let reply: (path: string) => Promise<boolean | null> = async () => null;
  const road = { ignored: (path: string) => { asked.push(path); return reply(path); } } as unknown as Transport;
  const device = new class extends VaultDevice {
    override host() { return { ...super.host(), privacy: { tell() {} } }; }
    override setup() {
      const base = super.setup();
      return { ...base, workspace: { kind: "team" as const, name: "Harbour" }, services: [...base.services ?? [], offer(transport, road)] };
    }
  }(world, appModules.filter(m => m.of.id === "guard"));
  const orbit = await device.open();
  t.after(() => device.close());
  const { me } = orbit;
  orbit.setRole("maintainer");
  await unconfirmedList(world, orbit);
  await world.finish(me.call(updateSettings, { for: "team", set: { [privateFolder.id]: "" } }));
  let guard: Guard | undefined;
  const stop = me.items(transferGuard, items => { guard = items.find(item => item.module === "guard")?.code; });
  await world.finish(orbit.still());
  stop();
  ok(guard);
  guard.ignoresChanged(() => null);
  const shared = () => device.disk.names("log/").map(name => device.disk.peek(name)).join("");
  const fresh = "Notes/Fresh.md";
  device.vault.seed(fresh, "fresh");
  const pending = Promise.withResolvers<boolean>();
  reply = () => pending.promise;
  const before = shared();
  const ensuring = me.call(ensureFile, { path: fresh });
  for (let i = 0; i < 20 && !asked.includes(fresh); i++) await world.run(world.now + 50);
  ok(asked.includes(fresh));
  strictEqual(shared(), before);
  strictEqual([...me.all(registeredFiles)].length, 0);
  pending.resolve(false);
  const { out } = await world.finish(ensuring);
  strictEqual(me.get(registeredFiles, out.file)?.$.private, false);

  const ignored = "Secret/Chart.md";
  device.vault.seed(ignored, "secret");
  reply = async () => true;
  const hidden = (await world.finish(me.call(ensureFile, { path: ignored }))).out.file;
  strictEqual(me.get(registeredFiles, hidden)?.$.private, true);
  ok(!shared().includes(hidden) && !shared().includes(ignored));

  const failures: readonly (readonly [string, (path: string) => Promise<boolean | null>])[] = [
    ["Error", async () => { throw new Error("git failed"); }],
    ["Timeout", () => new Promise<boolean | null>(() => {})],
  ];
  for (const [name, answer] of failures) {
    const file = `Notes/${name}.md`;
    device.vault.seed(file, name);
    reply = answer;
    guard.ignoresChanged(() => null);
    const began = world.now;
    await rejects(world.finish(me.call(ensureFile, { path: file })), (error: unknown) => {
      ok(error instanceof Refusal);
      strictEqual(error.code, "private");
      match(error.says.en, /try again/i);
      match(error.says.zh, /再试|重试/);
      return true;
    });
    if (name === "Timeout") ok(world.now >= began + 2_000, `waited ${world.now - began} ms`);
    ok(!shared().includes(file));
    strictEqual([...me.all(registeredFiles)].some(row => row.path === file), false);
  }
});
