import { deepStrictEqual, notStrictEqual, strictEqual } from "node:assert/strict";
import { test } from "node:test";
import { ensureFile, fileKey, documentModule, type FileKey } from "../../../src/contracts/document.ts";
import { collection, contract, implement, key, maybe, operation, shape, text, undo, writes, type Module } from "../../../src/kernel/index.ts";
import { Hub } from "../../kit/world/carriers.ts";
import { World } from "../../kit/world/world.ts";
import { VaultDevice } from "./harness.ts";

const other = { is: "other" } as const, carrier = { is: "carrier" } as const, typed = { is: "typed" } as const;
const where = (s: { is: string; path?: string | null }): string => s.is + " " + (s.path ?? "");
const give = async (d: VaultDevice, path: string): Promise<FileKey> => {
  const { file } = (await d.world.finish(d.orbit.me.call(ensureFile, { path }))).out;
  await d.world.finish(d.orbit.still());
  return file;
};
const tryGive = (d: VaultDevice, path: string) => d.world.finish(d.orbit.me.call(ensureFile, { path })).then(r => r.out.file as string, (e: Error) => "refused: " + e.message);

const comments = collection({
  id: "talktest.comments", feature: "talktest.write", name: { en: "Comments", zh: "评论" },
  key: { id: key("comment") }, fields: { file: maybe(fileKey), body: text(500) },
});
const add = operation({
  id: "talktest.add", feature: "talktest.write", does: "write", agent: "may",
  name: { en: "Comment", zh: "评论" }, what: { en: "Adds a comment.", zh: "添加评论。" },
  input: shape({ path: text(500), body: text(500) }), output: shape({ file: fileKey }),
  writes: [writes(comments, { create: true })], with: [ensureFile], says: ({ path }) => path,
});
const remove = operation({
  id: "talktest.remove", feature: "talktest.write", does: "write", agent: "may",
  name: { en: "Delete comment", zh: "删除评论" }, what: { en: "Deletes a comment.", zh: "删除评论。" },
  input: shape({ id: key("comment") }), writes: [writes(comments, { delete: true })], says: ({ id }) => id,
});
const talk = contract({ id: "talktest", needs: [documentModule], collections: [comments], operations: { add, remove } });
const talkModule: Module = { of: talk, load: async () => ({ default: implement(talk, () => ({ operations: {
  remove(tx, { id }) { tx.delete(comments, id); },
  add(tx, { path, body }) {
    const { file } = tx.do(ensureFile, { path });
    tx.create(comments, { file, body });
    return { file };
  },
} })) }) };

async function pair(seed: number, files: Record<string, [string, number]>, extra: Module[] = []) {
  const world = new World(seed), hub = new Hub(world);
  const ada = new VaultDevice(world, extra, "ada"), bob = new VaultDevice(world, extra, "bob");
  for (const d of [ada, bob]) {
    for (const [path, [body, at]] of Object.entries(files)) d.vault.seed(path, body, at);
    await d.open();
    if (extra.length) await world.finish(d.orbit.part("talktest").start());
  }
  const sync = async () => { for (const d of [ada, bob, ada, bob]) { await world.finish(hub.meet(d, "sync")); await world.finish(d.orbit.still()); } };
  const still = async () => { for (const d of [ada, bob]) await world.finish(d.orbit.still()); };
  return { world, ada, bob, sync, still };
}

for (const order of ["files first", "log first"] as const) test("a rename and a new note under the old name arrive as contents, " + order, async () => {
  const { ada, bob, sync, still } = await pair(101, { "Plan.md": ["the plan of 2025", 1000] });
  const k = await give(ada, "Plan.md");
  await sync();
  ada.vault.rename("Plan.md", "Plan 2025.md");
  await still();
  ada.vault.create("Plan.md", "a quite different new plan", typed, 9000);
  await still();
  const files = async () => {
    bob.vault.edit("Plan.md", "a quite different new plan", other, 20000);
    bob.vault.create("Plan 2025.md", "the plan of 2025", other, 20001);
    await still();
  };
  if (order === "files first") await files();
  await sync();
  if (order === "log first") await files();
  await sync();
  await bob.close(); await bob.open();
  await sync();
  strictEqual(where((await ada.register()).about(k, ada.orbit.me)), "here Plan 2025.md", "ada");
  strictEqual(where((await bob.register()).about(k, bob.orbit.me)), "here Plan 2025.md", "bob");
  strictEqual(await tryGive(bob, "Plan 2025.md"), k, "bob comments on the renamed note");
  notStrictEqual((await tryGive(bob, "Plan.md")).slice(0, 7), "refused", "bob comments on the new note");
});

test("a swap arrives as contents before the log", async () => {
  const { ada, bob, sync, still } = await pair(102, { "A.md": ["alpha", 1000], "B.md": ["beta is longer", 2000] });
  const a = await give(ada, "A.md"), b = await give(ada, "B.md");
  await sync();
  ada.vault.rename("A.md", "T.md"); ada.vault.rename("B.md", "A.md"); ada.vault.rename("T.md", "B.md");
  await still();
  bob.vault.edit("A.md", "beta is longer", other, 20000);
  bob.vault.edit("B.md", "alpha", other, 20001);
  await still(); await sync(); await sync();
  for (const d of [ada, bob]) {
    const reg = await d.register();
    strictEqual(where(reg.about(a, d.orbit.me)), "here B.md"); strictEqual(where(reg.about(b, d.orbit.me)), "here A.md");
  }
});

for (const origin of [other, carrier]) {
  test("a rename and its return arrive before the log, origin " + origin.is, async () => {
    const { ada, bob, sync, still } = await pair(103, { "Plan.md": ["plan", 1000] });
    const k = await give(ada, "Plan.md");
    await sync();
    ada.vault.rename("Plan.md", "Draft.md"); await still();
    ada.vault.rename("Draft.md", "Plan.md"); await still();
    bob.vault.rename("Plan.md", "Draft.md", origin); await still();
    bob.vault.rename("Draft.md", "Plan.md", origin); await still();
    await sync(); await sync();
    await bob.close(); await bob.open(); await sync();
    strictEqual(where((await bob.register()).about(k, bob.orbit.me)), "here Plan.md", "bob");
    strictEqual(await tryGive(bob, "Plan.md"), k);
  });

  test("a file is taken away and brought back without any log, origin " + origin.is, async () => {
    const { ada, bob, sync, still } = await pair(104, { "Plan.md": ["plan", 1000] });
    const k = await give(ada, "Plan.md");
    await sync();
    bob.vault.remove("Plan.md", origin); await still();
    bob.vault.create("Plan.md", "plan", origin, 5000); await still();
    await sync();
    await bob.close(); await bob.open(); await sync();
    strictEqual(where((await bob.register()).about(k, bob.orbit.me)), "here Plan.md", "bob");
    strictEqual(await tryGive(bob, "Plan.md"), k);
  });

  test("a colleague without Orbit deletes a note, origin " + origin.is, async () => {
    const { ada, bob, sync, still } = await pair(105, { "Plan.md": ["plan", 1000] });
    const k = await give(ada, "Plan.md");
    await sync();
    for (const d of [ada, bob]) d.vault.remove("Plan.md", origin);
    await still(); await sync();
    for (const d of [ada, bob]) { await d.close(); await d.open(); }
    await sync();
    strictEqual((await bob.register()).about(k, bob.orbit.me).is, "deleted");
  });
}

test("undo of a comment that brought a deleted key back, after a second comment", async () => {
  const { world, ada, bob, sync, still } = await pair(106, { "Plan.md": ["plan", 1000] }, [talkModule]);
  const k = (await world.finish(ada.orbit.me.call(add, { path: "Plan.md", body: "zero" }))).out.file;
  await sync();
  bob.vault.remove("Plan.md"); await still(); await sync();
  strictEqual((await ada.register()).about(k, ada.orbit.me).is, "deleted");
  const back = await world.finish(ada.orbit.me.call(add, { path: "Plan.md", body: "mine" }));
  strictEqual(back.out.file, k);
  bob.vault.create("Plan.md", "plan", other, 1000);
  await still(); await sync();
  strictEqual((await world.finish(bob.orbit.me.call(add, { path: "Plan.md", body: "bob" }))).out.file, k);
  await sync();
  const result = await world.finish(ada.orbit.me.call(undo, { act: back.act! }));
  console.log("undo:", JSON.stringify(result.out));
  await sync();
  strictEqual(where((await ada.register()).about(k, ada.orbit.me)), "here Plan.md");
  deepStrictEqual([...ada.orbit.me.all(comments)].map(c => c.body).sort(), ["bob", "zero"]);
});

test("log says deleted, this device starts while the file still stands there", async () => {
  const { ada, bob, sync, still } = await pair(107, { "Plan.md": ["plan", 1000] });
  const k = await give(ada, "Plan.md");
  await sync();
  ada.vault.remove("Plan.md"); await still(); await sync();
  await bob.close(); await bob.open(); await sync();
  console.log("bob after start:", where((await bob.register()).about(k, bob.orbit.me)), "| ada:", where((await ada.register()).about(k, ada.orbit.me)));
  bob.vault.remove("Plan.md", other); await still(); await sync();
  strictEqual((await ada.register()).about(k, ada.orbit.me).is, "deleted");
});

for (const mode of ["net move", "deleted, then created", "restart between"] as const) test("bob comments on the renamed note before the log arrives, " + mode, async () => {
  const { ada, bob, sync, still } = await pair(108, { "Plan.md": ["plan", 1000] });
  const k = await give(ada, "Plan.md");
  await sync();
  ada.vault.rename("Plan.md", "Plan 2025.md"); await still();
  if (mode === "net move") bob.vault.rename("Plan.md", "Plan 2025.md", other);
  else if (mode === "restart between") {
    await bob.close();
    bob.vault.removeSilent("Plan.md"); bob.vault.seed("Plan 2025.md", "plan", 20000);
    await bob.open();
  } else {
    bob.vault.remove("Plan.md", other); await still();
    bob.vault.create("Plan 2025.md", "plan", other, 20000);
  }
  await still();
  const early = await give(bob, "Plan 2025.md");
  await sync(); await sync();
  for (const d of [ada, bob]) { await d.close(); await d.open(); }
  await sync();
  for (const [name, d] of [["ada", ada], ["bob", bob]] as const) {
    const reg = await d.register();
    strictEqual(where(reg.about(k, d.orbit.me)), "here Plan 2025.md", name + ", the old comments");
    strictEqual(where(reg.about(early, d.orbit.me)), "here Plan 2025.md", name + ", bob's comment");
    notStrictEqual((await tryGive(d, "Plan 2025.md")).slice(0, 7), "refused", name + " comments again");
  }
});
