import { deepStrictEqual, match, ok, rejects, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import {
  documentModule,
  ensureFile,
  fileKey,
  fileRegister,
  getFile,
  registeredFiles,
  type FileKey,
  type FileRegister,
} from "../../../src/contracts/document.ts";
import {
  collection,
  contract,
  implement,
  key,
  maybe,
  operation,
  Refusal,
  shape,
  text,
  writes,
  type Key,
  type Module,
} from "../../../src/kernel/index.ts";
import { modules as appModules } from "../../../src/modules/index.ts";
import { World } from "../../kit/world/world.ts";
import { expectState, VaultDevice } from "./harness.ts";

type DocmodelFileKey = `file:${string}`;
type TaskFileKey = Key<"file">;

const asDocmodel = (k: FileKey): DocmodelFileKey => k;
const asTask = (k: FileKey): TaskFileKey => k;
const fromTask = (k: TaskFileKey): FileKey => k;

test("module document is registered in src/modules/index.ts", () => {
  ok(appModules.some(entry => entry.of === documentModule));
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
    strictEqual(reg.keyOf(path), undefined);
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

    strictEqual(reg.keyOf(path), k);
    const state = reg.about(k);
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
  deepStrictEqual(reg.about(unknownKey), { is: "unknown", key: unknownKey });
  const unknownRead = await world.finish(device.orbit.me.call(getFile, { file: unknownKey }));
  strictEqual(unknownRead.out.is, "unknown");
  const unknownPath = await world.finish(device.orbit.me.call(getFile, { path: "Notes/Live.md" }));
  strictEqual(unknownPath.out.is, "unknown");

  const { out: liveOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Live.md" }));
  const liveState = reg.about(liveOut.file);
  strictEqual(liveState.is, "here");
  strictEqual(liveState.path, "Notes/Live.md");
  const liveRead = await world.finish(device.orbit.me.call(getFile, { path: "Notes/Live.md" }));
  strictEqual(liveRead.out.is, "here");
  strictEqual(liveRead.out.key, liveOut.file);

  const { out: missingOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/NotArrived.md" }));
  const onItsWay = reg.about(missingOut.file);
  strictEqual(onItsWay.is, "on-its-way");
  strictEqual(onItsWay.path, "Notes/NotArrived.md");
  const onItsWayRead = await world.finish(device.orbit.me.call(getFile, { file: missingOut.file }));
  strictEqual(onItsWayRead.out.is, "on-its-way");

  device.vault.create("Notes/NotArrived.md", "arrived from sync", { is: "carrier" });
  await world.finish(device.orbit.still());
  const arrived = reg.about(missingOut.file);
  strictEqual(arrived.is, "here");
  strictEqual(arrived.path, "Notes/NotArrived.md");

  const { out: delOut } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/WillDelete.md" }));
  device.vault.remove("Notes/WillDelete.md", { is: "typed" });
  await world.finish(device.orbit.still());
  const deleted = reg.about(delOut.file);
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
  await device.open();
  await world.finish(device.orbit.part("talktest").start());
  await world.finish(device.orbit.still());
  ok(observedRegister);

  const preview = await world.finish(device.orbit.me.call(addComment, { path: "Notes/Spec.md", body: "First" }, { dry: true }));
  ok(preview.plan);
  strictEqual(observedRegister.keyOf("Notes/Spec.md"), undefined);

  const actsBefore = await device.countActs();
  const committed = await world.finish(device.orbit.me.call(addComment, { path: "Notes/Spec.md", body: "First" }, { plan: preview.plan.seal }));
  const actsAfter = await device.countActs();

  strictEqual(committed.out.file, preview.out.file);
  strictEqual(actsAfter - actsBefore, 1);
  ok(committed.act);
  const act = await world.finish(device.orbit.store.log.find(committed.act));
  ok(act);
  deepStrictEqual(act.do.map(c => c.in).sort(), [registeredFiles.id, notesComments.id].sort());
  strictEqual(observedRegister.keyOf("Notes/Spec.md"), committed.out.file);

  const secondComment = await world.finish(device.orbit.me.call(addComment, { path: "Notes/Spec.md", body: "Second" }));
  strictEqual(secondComment.out.file, committed.out.file);
  const secondAct = await world.finish(device.orbit.store.log.find(secondComment.act!));
  deepStrictEqual(secondAct!.do.map(c => c.in), [notesComments.id]);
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
  strictEqual(reg.about(returnOut.file).is, "deleted");
  strictEqual(reg.keyOf("Notes/Return.md"), undefined);

  device.vault.create("Notes/Return.md", "restored from trash", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.keyOf("Notes/Return.md"), returnOut.file);
  strictEqual(reg.about(returnOut.file).is, "here");

  device.vault.remove("Notes/Return.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.about(returnOut.file).is, "deleted");

  device.vault.seed("Notes/Return.md", "back before ensure");
  const { out: ensuredBack } = await world.finish(device.orbit.me.call(ensureFile, { path: "Notes/Return.md" }));
  strictEqual(ensuredBack.file, returnOut.file);
  strictEqual(ensuredBack.created, false);
  strictEqual(reg.about(returnOut.file).is, "here");

  device.vault.remove("Notes/OldGone.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.about(goneOut.file).is, "deleted");

  device.vault.rename("Notes/Mover.md", "Notes/OldGone.md", { is: "typed" });
  await world.finish(device.orbit.still());
  strictEqual(reg.keyOf("Notes/OldGone.md"), moverOut.file);
  strictEqual(expectState(reg.about(moverOut.file), "here").path, "Notes/OldGone.md");
  strictEqual(reg.about(goneOut.file).is, "deleted");
  strictEqual(reg.same(goneOut.file, moverOut.file), false);
});
