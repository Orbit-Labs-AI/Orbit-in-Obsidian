import assert from "node:assert/strict";
import { test } from "node:test";
import { accessModule, recordRule, recordRules, type MayChange, type RecordChange } from "../../../src/contracts/access.ts";
import {
  byPerson, collection, contract, deviceSettings, each, implement, key, maybe, named, operation, questions,
  resolveConflict, settings, shape, switchModule, text, undo, whole, writes, type Module, type Operation, type Options,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";

const books = collection({
  id: "shelf.books", feature: "shelf.edit", key: { key: key("book") },
  fields: { title: text(100), authors: each(text(100), 20), names: named(text(100), 20), votes: byPerson(text(100)), parent: maybe(key("book")) },
});
const words = { en: "The author alone changes a book.", zh: "只有作者能修改这本书。" };
const no = { yes: false, code: "author-only", says: words } as const;
const yes = { yes: true } as const;
const create = operation({
  id: "shelf.create", feature: books.feature, does: "write", agent: "may", name: words, what: words,
  input: shape({ count: whole(1, 10_000) }), writes: [writes(books, { create: true })], says: () => "Add books",
});
const revise = operation({
  id: "shelf.revise", feature: books.feature, does: "write", agent: "may", name: words, what: words,
  input: shape({ title: text(100) }), writes: [writes(books, { fields: ["authors", "names", "votes", "title", "parent"] })], says: () => "Revise",
});
const remove = operation({
  id: "shelf.remove", feature: books.feature, does: "write", agent: "never", name: words, what: words,
  input: shape({}), writes: [writes(books, { delete: true })], says: () => "Remove",
});
const access = modules.filter(m => m.of === accessModule);
async function library(may: MayChange<typeof books>, copies = 1, loading?: () => Promise<void>) {
  const of = contract({
    id: "shelf", collections: [books], operations: { create, revise, remove },
    gives: Array.from({ length: copies }, () => recordRule(books, may)),
  });
  const shelf: Module = { of, load: async () => ({ default: implement(of, async () => {
    await loading?.();
    return {
    operations: {
      create(tx, { count }) {
        for (let i = 0; i < count; i++) tx.create(books, {
          title: "First", parent: i === 1 ? "book:0" : null, authors: ["A", "B"], names: { a: "A" },
        }, { key: `book:${i}` });
      },
      revise(tx, { title }) {
        tx.change(books, "book:0", { title, authors: { remove: ["B"], add: ["C"], order: ["C", "A"] }, names: { a: null, b: "B" }, votes: "yes" });
      },
      remove(tx) { tx.delete(books, "book:0"); },
    },
    };
  }) }) };
  const world = new World(), device = new Device(world, [...access, shelf]), orbit = await device.open();
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(orbit.me.call(op, input, options));
  const row = () => orbit.me.get(books, "book:0");
  const seen = () => ({ press: orbit.press(), expect: (row() ?? orbit.store.lookUp.deleted(books, "book:0"))!.$.revision });
  return { device, world, orbit, call, row, seen };
}

test("the owner sees each actual create, delete and restore once, even on undo and redo", async () => {
  const effects: string[] = [];
  const { call, seen, row } = await library(change => { effects.push(change.is); return yes; });
  const { act } = await call(create, { count: 1 });
  const deletion = await call(undo, { act: act! }, seen());
  assert.equal(row(), undefined);
  await call(undo, { act: deletion.act! }, seen());
  const gone = await call(remove, {}, seen());
  await call(undo, { act: gone.act! }, seen());
  assert.equal(row()?.title, "First");
  assert.deepEqual(effects, ["create", "delete", "restore", "delete", "restore"]);
});

for (const state of ["idle", "starting", "failed"] as const) test(`the owner's rule applies on cold undo while the owner is ${state}`, async () => {
  let pending: Promise<void> | undefined, wake!: () => void;
  let refuse = false;
  const { call, device, world, row } = await library(() => refuse ? no : yes, 1, async () => {
    if (state === "failed" && refuse) throw new Error("unavailable");
    await pending;
  });
  const { act } = await call(create, { count: 1 });
  const expect = row()!.$.revision;
  await device.close();
  refuse = true;
  const reopened = await device.open();
  const owner = reopened.part("shelf");
  if (state === "starting") pending = new Promise(resolve => { wake = resolve; });
  const starting = state === "idle" ? undefined : owner.start();
  if (state === "failed") await assert.rejects(world.finish(starting!), { code: "failed" });
  if (state === "starting") world.later(500, wake);
  const undoing = world.finish(reopened.me.call(undo, { act: act! }, { press: reopened.press(), expect }));
  await assert.rejects(undoing, { code: state === "failed" ? "failed" : "author-only" });
  assert.equal(reopened.me.get(books, "book:0")?.title, "First");
  if (state === "starting") await world.finish(starting!);
  await device.close();
});

test("the owner receives whole fields, even when choosing the currently shown value", async () => {
  const changes: RecordChange<typeof books>[] = [];
  const { call, seen } = await library(change => { changes.push(change); return yes; });
  await call(create, { count: 1 });
  const before = changes[0]!;
  assert.equal(before.is, "create");
  assert.deepEqual(before.set.authors, ["A", "B"]);
  changes.length = 0;
  await call(revise, { title: "Second" });
  const values = () => Object.fromEntries(changes.flatMap(c => c.is === "change" ? [[c.field, [c.old, c.new]]] : []));
  assert.equal(changes.length, 4);
  assert.deepEqual(values(), {
    title: ["First", "Second"], authors: [["A", "B"], ["C", "A"]], names: [{ a: "A" }, { b: "B" }], votes: [{}, { me: "yes" }],
  });
  changes.length = 0;
  await call(resolveConflict, { of: books.id, key: "book:0", field: "title", take: "shown" }, seen());
  assert.equal(changes.length, 1);
  assert.deepEqual(values(), { title: ["Second", "Second"] });
});

test("a refusal keeps the whole act off disk, with the owner's own explanation", async () => {
  const { call, row, orbit } = await library(change => change.is === "create" && change.set.parent && change.other(books, change.set.parent) === "new" ? no : yes);
  await assert.rejects(call(create, { count: 2 }), { code: no.code, says: words });
  assert.equal(row(), undefined);
  assert.equal(orbit.me.fate(books, "book:1"), "unknown");
});

test("missing, broken and duplicate rules have distinct outcomes", async () => {
  const plain = await library(() => no, 0);
  await plain.call(create, { count: 1 });
  assert.equal(plain.row()?.title, "First");
  for (const broken of [() => { throw new Error("unavailable"); }, () => undefined, async () => yes, async () => { throw new Error("later"); }]) {
    const { call, row } = await library(broken as unknown as MayChange<typeof books>);
    await assert.rejects(call(create, { count: 1 }), { code: "not-ready" });
    assert.equal(row(), undefined);
  }
  const duplicate = await library(() => yes, 2);
  await assert.rejects(duplicate.call(create, { count: 1 }), { code: "no-rule" });
});

test("old, unknown and unnamed authors confer no right, even when the ID is mine", async () => {
  const people: (string | null)[] = [];
  const { call } = await library(({ who }, by) => {
    people.push(who(by.person, by), who(by.person, { device: by.device, old: {} }), who("unknown", by), who("", by), who(by.person, { device: null }), who("me", { device: "uncredited" }));
    return yes;
  });
  await call(create, { count: 1 });
  assert.deepEqual(people, ["me", null, null, null, null, null]);
});

test("a yes cannot stand in for the person or the press, and access cannot be switched off", async () => {
  const { world, call, row, seen, orbit } = await library(() => yes);
  await call(create, { count: 1 });
  const agent = orbit.as({ person: "me", agent: { id: "reader" } }, "agent");
  await assert.rejects(world.finish(agent.call(remove, {}, seen())), { code: "person-only" });
  await assert.rejects(call(remove, {}, { expect: row()!.$.revision }), { code: "person-only" });
  await call(switchModule, { module: accessModule.id, on: false, for: "device" }, { press: orbit.press() });
  assert.equal(orbit.me.isOn(accessModule), true);
  assert.equal(row()?.title, "First");
});

test("installing the guard alone starts neither the owners nor the file register", async () => {
  const world = new World(), device = new Device(world, modules);
  const orbit = await device.open();
  assert.equal(orbit.part("access").state, "running");
  for (const owner of ["document", "task", "decision", "comment"]) assert.equal(orbit.part(owner).state, "idle", owner);
  await device.close();
});

test("one act of 10,000 changes asks exactly one question per record", async t => {
  const keys = new Set<string>();
  let count = 0;
  const { call, device } = await library(({ key }) => { count++; keys.add(key); return yes; });
  const start = performance.now();
  await call(create, { count: 10_000 });
  t.diagnostic(`10,000 creates on the kernel and disk host: ${(performance.now() - start).toFixed(1)} ms; ${count} checks`);
  assert.equal(keys.size, 10_000);
  assert.equal(count, keys.size);
  await device.close();
});

test("only access guards, and each shared collection is accounted for by its owner or explicitly unguarded", () => {
  assert.deepEqual(modules.filter(m => m.of.guards).map(m => m.of.id), ["access"]);
  const unguarded = [settings, deviceSettings, questions].map(c => c.id);
  for (const { of } of modules) {
    const rules = of.gives?.filter(g => g.to === recordRules) ?? [];
    for (const collection of of.collections ?? []) {
      const found = rules.filter(g => g.id === collection.id);
      if (!found.length) unguarded.push(collection.id);
      else assert.equal(found.length, 1);
    }
  }
  assert.deepEqual(unguarded.sort(), [
    "anchor.passages", "anchor.seen", "auth.accounts", "board.looks", "board.own-views", "board.views", "comment.comments", "comment.selections", "comment.threads",
    "config.device-settings", "config.settings", "config.start", "detail.blanks", "docmodel.intents", "document.files", "document.snapshot", "editor.drafts",
    "identity.devices", "identity.known", "inbox.clock", "inbox.marks", "layout.device-state", "layout.startup", "layout.tab-handoff", "layout.team-template",
    "ops.questions", "project.projects", "review.reviews",
  ]);
});
