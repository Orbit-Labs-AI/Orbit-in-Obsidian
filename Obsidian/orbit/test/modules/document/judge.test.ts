import { deepStrictEqual, notStrictEqual, ok, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { ensureFile, fileKey, documentModule, updateRegister, type FileKey } from "../../../src/contracts/document.ts";
import { collection, contract, implement, key, maybe, operation, shape, text, undo, whole, writes, type By, type Module } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "./harness.ts";

const typed = { is: "typed" } as const;
const give = async (d: VaultDevice, path: string): Promise<FileKey> => {
  const { file } = (await d.world.finish(d.orbit.me.call(ensureFile, { path }))).out;
  await d.world.finish(d.orbit.still());
  return file;
};
const where = (s: { is: string; path?: string | null }): string => s.is + " " + (s.path ?? "");

test("closed: a note renamed away and a new note under its old name", async () => {
  const world = new World(1), d = new VaultDevice(world);
  d.vault.seed("Plan.md", "the plan of 2025", 1000);
  await d.open();
  const k = await give(d, "Plan.md");
  await d.close();
  d.vault.renameSilent("Plan.md", "Plan 2025.md");
  d.vault.seed("Plan.md", "a quite different new plan", 9000);
  await d.open();
  const reg = await d.register();
  strictEqual(where(reg.about(k, d.orbit.me)), "here Plan 2025.md");
  notStrictEqual(reg.keyOf("Plan.md", d.orbit.me), k);
});

test("closed: two notes swap their names", async () => {
  const world = new World(2), d = new VaultDevice(world);
  d.vault.seed("A.md", "alpha", 1000);
  d.vault.seed("B.md", "beta is longer", 2000);
  await d.open();
  const a = await give(d, "A.md"), b = await give(d, "B.md");
  await d.close();
  d.vault.renameSilent("A.md", "T.md");
  d.vault.renameSilent("B.md", "A.md");
  d.vault.renameSilent("T.md", "B.md");
  await d.open();
  const reg = await d.register();
  strictEqual(where(reg.about(a, d.orbit.me)), "here B.md");
  strictEqual(where(reg.about(b, d.orbit.me)), "here A.md");
});

test("closed: a note is deleted and another renamed to its name", async () => {
  const world = new World(3), d = new VaultDevice(world);
  d.vault.seed("A.md", "alpha", 1000);
  d.vault.seed("B.md", "beta is longer", 2000);
  await d.open();
  const a = await give(d, "A.md"), b = await give(d, "B.md");
  await d.close();
  d.vault.removeSilent("A.md");
  d.vault.renameSilent("B.md", "A.md");
  await d.open();
  const reg = await d.register();
  strictEqual(where(reg.about(b, d.orbit.me)), "here A.md");
  strictEqual(reg.about(a, d.orbit.me).is, "deleted");
});

test("live: a swap as core/host-services reports it (net moves)", async () => {
  const world = new World(4), d = new VaultDevice(world);
  d.vault.seed("A.md", "alpha", 1000);
  d.vault.seed("B.md", "beta is longer", 2000);
  await d.open();
  const a = await give(d, "A.md"), b = await give(d, "B.md");
  d.vault.renameSilent("A.md", "T.md");
  d.vault.renameSilent("B.md", "A.md");
  d.vault.renameSilent("T.md", "B.md");
  d.vault.emitRaw({ files: [], moved: [
    { from: "B.md", to: "A.md", folder: false, origin: typed },
    { from: "A.md", to: "B.md", folder: false, origin: typed },
  ] });
  await world.finish(d.orbit.still());
  const reg = await d.register();
  strictEqual(where(reg.about(a, d.orbit.me)), "here B.md");
  strictEqual(where(reg.about(b, d.orbit.me)), "here A.md");
});

test("live: X takes the place of A, A goes to B, as net moves", async () => {
  const world = new World(5), d = new VaultDevice(world);
  d.vault.seed("A.md", "alpha", 1000);
  d.vault.seed("X.md", "x is longer", 2000);
  await d.open();
  const a = await give(d, "A.md"), x = await give(d, "X.md");
  d.vault.renameSilent("A.md", "B.md");
  d.vault.renameSilent("X.md", "A.md");
  d.vault.emitRaw({ files: [], moved: [
    { from: "X.md", to: "A.md", folder: false, origin: typed },
    { from: "A.md", to: "B.md", folder: false, origin: typed },
  ] });
  await world.finish(d.orbit.still());
  const reg = await d.register();
  strictEqual(where(reg.about(a, d.orbit.me)), "here B.md");
  strictEqual(where(reg.about(x, d.orbit.me)), "here A.md");
});

test("live: a second rename before the first is written", async () => {
  const world = new World(6), d = new VaultDevice(world);
  d.vault.seed("A.md", "alpha", 1000);
  await d.open();
  const a = await give(d, "A.md");
  d.vault.rename("A.md", "B.md");
  d.vault.rename("B.md", "C.md");
  await world.finish(d.orbit.still());
  const reg = await d.register();
  strictEqual(where(reg.about(a, d.orbit.me)), "here C.md");
});

const notes = collection({
  id: "talktest.comments", feature: "talktest.write", name: { en: "Comments", zh: "评论" },
  key: { id: key("comment") }, fields: { file: maybe(fileKey), body: text(500) },
});
const add = operation({
  id: "talktest.create", feature: "talktest.write", does: "write", agent: "may",
  name: { en: "Add comment", zh: "添加评论" }, what: { en: "Adds a comment.", zh: "添加评论。" },
  input: shape({ path: text(500), body: text(500) }), output: shape({ file: fileKey }),
  writes: [writes(notes, { create: true })], with: [ensureFile],
  says: ({ path }, lang) => (lang === "zh" ? `评论 ${path}` : `Comment on ${path}`),
});
const remove = operation({
  id: "talktest.remove", feature: "talktest.write", does: "write", agent: "may",
  name: { en: "Delete comment", zh: "删除评论" }, what: { en: "Deletes a comment.", zh: "删除评论。" },
  input: shape({ id: key("comment") }), writes: [writes(notes, { delete: true })],
  says: ({ id }) => id,
});
const talk = contract({ id: "talktest", needs: [documentModule], collections: [notes], operations: { add, remove } });
const talkModule: Module = { of: talk, load: async () => ({ default: implement(talk, () => ({ operations: {
  remove(tx, { id }) { tx.delete(notes, id); },
  add(tx, { path, body }) {
    const { file } = tx.do(ensureFile, { path });
    tx.create(notes, { file, body });
    return { file };
  },
} })) }) };

test("undoing the first comment keeps the key that another person's comment hangs on", async () => {
  const world = new World(7), hub = new Hub(world);
  const ada = new VaultDevice(world, [talkModule], "ada"), bob = new VaultDevice(world, [talkModule], "bob");
  for (const d of [ada, bob]) { d.vault.seed("Plan.md", "plan", 1000); await d.open(); await world.finish(d.orbit.part("talktest").start()); }
  const sync = async () => { for (const d of [ada, bob, ada]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); } };
  const first = await world.finish(ada.orbit.me.call(add, { path: "Plan.md", body: "mine" }));
  await sync();
  const second = await world.finish(bob.orbit.me.call(add, { path: "Plan.md", body: "bob's words" }));
  strictEqual(second.out.file, first.out.file);
  await sync();
  const result = await world.finish(ada.orbit.me.call(undo, { act: first.act! }));
  deepStrictEqual(result.out, { undone: 1, kept: [`document.files/${first.out.file}/$gone`] });
  deepStrictEqual([...ada.orbit.me.all(notes)].map(note => note.body), ["bob's words"]);
  await sync();
  for (const d of [ada, bob]) strictEqual(where((await d.register()).about(second.out.file, d.orbit.me)), "here Plan.md");
});

test("the first comment on a note can be undone", async () => {
  const world = new World(16), d = new VaultDevice(world, [talkModule]);
  d.vault.seed("Plan.md", "plan", 1000);
  await d.open();
  await world.finish(d.orbit.part("talktest").start());
  const first = await world.finish(d.orbit.me.call(add, { path: "Plan.md", body: "mine" }));
  const undone = await world.finish(d.orbit.me.call(undo, { act: first.act! })).then(() => "undone", (error: Error) => error.message);
  strictEqual(undone, "undone");
  strictEqual([...d.orbit.me.all(notes)].length, 0);
  strictEqual((await d.register()).keyOf("Plan.md", d.orbit.me), first.out.file);
});

test("an agent cannot declare a move that did not happen", async () => {
  const world = new World(17), d = new VaultDevice(world);
  d.vault.seed("A.md", "alpha", 1000);
  d.vault.seed("B.md", "beta is longer", 2000);
  await d.open();
  const a = await give(d, "A.md"), b = await give(d, "B.md");
  const agent = d.orbit.as({ person: "ada", agent: { id: "helper" } } as By, "tool");
  await world.finish(agent.call(updateRegister, { moved: [{ from: "A.md", to: "B.md" }] })).catch(() => undefined);
  await world.finish(d.orbit.still());
  const reg = await d.register();
  strictEqual(where(reg.about(a, d.orbit.me)), "here A.md");
  strictEqual(where(reg.about(b, d.orbit.me)), "here B.md");
});

for (const second of ["closed", "running"] as const) test(`files arrive before the log, the other device ${second}`, async () => {
  const world = new World(8), hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada"), bob = new VaultDevice(world, [], "bob");
  for (const d of [ada, bob]) { d.vault.seed("Plan.md", "plan", 1000); await d.open(); }
  const sync = async () => { for (const d of [ada, bob, ada]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); } };
  const k = await give(ada, "Plan.md");
  await sync();
  if (second === "closed") await bob.close();
  ada.vault.rename("Plan.md", "Plan 2025.md");
  await world.finish(ada.orbit.still());
  if (second === "closed") {
    bob.vault.removeSilent("Plan.md");
    bob.vault.seed("Plan 2025.md", "plan", 5000);
    await bob.open();
  } else {
    bob.vault.remove("Plan.md", { is: "other" });
    await world.finish(bob.orbit.still());
    bob.vault.create("Plan 2025.md", "plan", { is: "other" }, 5000);
    await world.finish(bob.orbit.still());
  }
  await sync(); await sync();
  strictEqual(where((await ada.register()).about(k, ada.orbit.me)), "here Plan 2025.md", "ada, who renamed it");
  strictEqual(where((await bob.register()).about(k, bob.orbit.me)), "here Plan 2025.md", "bob");
});

test("one file, two keys, given apart under the two Unicode forms of its name", async () => {
  const world = new World(9), hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada"), bob = new VaultDevice(world, [], "bob");
  ada.vault.seed("Caf\u00e9.md", "x", 1000);
  bob.vault.seed("Cafe\u0301.md", "x", 1000);
  await ada.open(); await bob.open();
  const a = await give(ada, "Caf\u00e9.md"), b = await give(bob, "Cafe\u0301.md");
  for (const d of [ada, bob, ada, bob]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); }
  for (const d of [ada, bob]) {
    const reg = await d.register();
    ok(reg.same(a, b, d.orbit.me));
    strictEqual(reg.keysOf("Caf\u00e9.md", d.orbit.me).length, 2);
  }
});

test("carrier brings a rename and a new note under the old name before the log", async () => {
  const world = new World(10), hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada"), bob = new VaultDevice(world, [], "bob");
  for (const d of [ada, bob]) { d.vault.seed("Plan.md", "plan", 1000); await d.open(); }
  const k = await give(ada, "Plan.md");
  for (const d of [ada, bob]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); }
  bob.vault.rename("Plan.md", "Plan 2025.md", { is: "carrier" });
  bob.vault.create("Plan.md", "a new plan", { is: "carrier" }, 5000);
  await world.finish(bob.orbit.still());
  const reg = await bob.register();
  notStrictEqual(where(reg.about(k, bob.orbit.me)), "here Plan.md");
  notStrictEqual(await give(bob, "Plan.md"), k);
});

test("two devices give a key and one renames before they meet", async () => {
  const world = new World(11), hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada"), bob = new VaultDevice(world, [], "bob");
  for (const d of [ada, bob]) { d.vault.seed("Plan.md", "plan", 1000); await d.open(); }
  const a = await give(ada, "Plan.md"), b = await give(bob, "Plan.md");
  bob.vault.rename("Plan.md", "Plan 2025.md");
  await world.finish(bob.orbit.still());
  for (const d of [ada, bob, ada]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); }
  ada.vault.rename("Plan.md", "Plan 2025.md", { is: "carrier" });
  await world.finish(ada.orbit.still());
  for (const d of [ada, bob]) { await d.close(); await d.open(); }
  for (const d of [ada, bob]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); }
  const reg = await ada.register();
  strictEqual(where(reg.about(b, ada.orbit.me)), "here Plan 2025.md");
  strictEqual(where(reg.about(a, ada.orbit.me)), "here Plan 2025.md");
});

test("a case-only rename, running and closed", async () => {
  const world = new World(12), d = new VaultDevice(world);
  d.vault.seed("plan.md", "plan", 1000);
  await d.open();
  const k = await give(d, "plan.md");
  d.vault.rename("plan.md", "Plan.md");
  await world.finish(d.orbit.still());
  strictEqual(where((await d.register()).about(k, d.orbit.me)), "here Plan.md");
  await d.close();
  d.vault.renameSilent("Plan.md", "PLAN.md");
  await d.open();
  strictEqual(where((await d.register()).about(k, d.orbit.me)), "here PLAN.md");
});

test("two different notes moved apart to one path are not one file for ever", async () => {
  const world = new World(13), hub = new Hub(world);
  const ada = new VaultDevice(world, [], "ada"), bob = new VaultDevice(world, [], "bob");
  for (const d of [ada, bob]) { d.vault.seed("A.md", "alpha", 1000); d.vault.seed("B.md", "beta is longer", 2000); await d.open(); }
  const sync = async () => { for (const d of [ada, bob, ada, bob]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); } };
  const a = await give(ada, "A.md"), b = await give(ada, "B.md");
  await sync();
  ada.vault.rename("A.md", "Inbox/Plan.md");
  bob.vault.rename("B.md", "Inbox/Plan.md");
  await world.finish(ada.orbit.still());
  await sync();
  ok(!(await ada.register()).same(a, b, ada.orbit.me));
});

test("a key for a path where no file is", async () => {
  const world = new World(14), d = new VaultDevice(world);
  await d.open();
  const out = await world.finish(d.orbit.me.call(ensureFile, { path: "Typo.md" })).then(r => r.out.created, () => "refused");
  strictEqual(out, "refused");
});

const giveAll = operation({
  id: "bulktest.give", feature: "bulktest.give", does: "write", agent: "may",
  name: { en: "Give keys", zh: "分配编号" }, what: { en: "Gives keys.", zh: "分配编号。" },
  input: shape({ count: whole(0, 100_000) }), writes: [], with: [ensureFile],
  says: (_, lang) => (lang === "zh" ? "分配编号" : "Give keys"),
});
const bulk = contract({ id: "bulktest", needs: [documentModule], operations: { giveAll } });
const bulkModule: Module = { of: bulk, load: async () => ({ default: implement(bulk, () => ({ operations: {
  giveAll(tx, { count }) { for (let i = 0; i < count; i++) tx.do(ensureFile, { path: `Projects/Folder ${i % 50}/Note number ${i}.md` }); },
} })) }) };

test("measure: characters written on this device for one edited note", async () => {
  for (const count of [500, 5_000]) {
    const world = new World(15), d = new VaultDevice(world, [bulkModule]);
    d.disk.slow = d.local.slow = 0;
    for (let i = 0; i < count; i++) d.vault.seedMeta(`Projects/Folder ${i % 50}/Note number ${i}.md`, 500 + i, 1000 + i);
    await d.open();
    await world.finish(d.orbit.part("bulktest").start());
    await world.finish(d.orbit.me.call(giveAll, { count }));
    await world.finish(d.orbit.still());
    let chars = 0;
    for (const disk of [d.disk, d.local]) {
      const write = disk.write.bind(disk);
      disk.write = (path, body) => { chars += body.length; return write(path, body); };
    }
    for (let i = 0; i < 10; i++) { d.vault.edit("Projects/Folder 1/Note number 1.md", "x".repeat(i + 1)); await world.finish(d.orbit.still()); }
    console.log(count, "keys: characters per edit", Math.round(chars / 10));
  }
});
