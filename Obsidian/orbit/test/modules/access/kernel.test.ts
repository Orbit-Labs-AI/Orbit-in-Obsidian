import assert from "node:assert/strict";
import { test } from "node:test";
import { createEntry, forgetEntries, forgotten, traceOf } from "../../../src/contracts/memory.ts";
import { restoreNote } from "../../../src/contracts/lifecycle.ts";
import { mentionLinkKey } from "../../../src/contracts/mention.ts";
import { byMember, countKey, days, shareWriting, updateDays } from "../../../src/contracts/metrics.ts";
import { config, sharedObsidian, shareObsidianFile } from "../../../src/contracts/config.ts";
import { comments, threads } from "../../../src/contracts/comment.ts";
import { accessModule, recordRule, recordRules, touches, type MayChange, type RecordChange } from "../../../src/contracts/access.ts";
import {
  byPerson, collection, contract, deviceSettings, digest, each, files, implement, key, maybe, named, operation, pages, questions,
  resolveConflict, settings, shape, switchModule, text, undo, updateSettings, whole, writes, type By, type Change, type Module, type Operation, type Options,
} from "../../../src/kernel/index.ts";
import { modules } from "../../../src/modules/index.ts";
import { Device, World } from "../../kit/world/world.ts";
import { around, desk } from "../memory/fixture.ts";
import { verifiedGit } from "../guard/team-fixtures.ts";

const books = collection({
  id: "shelf.books", feature: "shelf.edit", key: { key: key("book") },
  fields: { title: text(100), authors: each(text(100), 20), names: named(text(100), 20), votes: byPerson(text(100)), parent: maybe(key("book")) },
});
const catalogs = collection({ id: "index.catalogs", feature: "index.edit", key: { key: key("catalog") }, fields: { name: text(100) } });
const index = contract({ id: "index", collections: [catalogs] });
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
const mixed = operation({
  id: "shelf.restore-revised", feature: books.feature, does: "write", agent: "may", name: words, what: words,
  input: shape({}), writes: [writes(books, { fields: ["title"], delete: true })], says: () => "Restore and revise",
});
const access = modules.filter(m => m.of === accessModule);
interface LibraryOptions { copies?: number; loading?: () => Promise<void>; noFrame?: boolean; rogue?: boolean }
async function library(may: MayChange<typeof books, typeof catalogs>, { copies = 1, loading, noFrame, rogue }: LibraryOptions = {}) {
  const of = contract({
    id: "shelf", collections: [books], operations: { create, revise, remove, mixed },
    gives: [
      ...Array.from({ length: copies }, (_, n) => ({ ...recordRule(books, may, [catalogs]), id: "shelf.rule-" + n })),
      ...rogue ? [recordRule(catalogs, () => no)] : [],
    ],
  });
  const implementation = implement(of, () => ({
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
      mixed(tx) { tx.restore(books, "book:0", "title", "Other"); tx.restore(books, "book:0"); },
    },
  }));
  const shelf: Module = { of, load: async () => { await loading?.(); return { default: implementation }; } };
  const world = new World(), frames: (() => void)[] = [];
  const clock = new Device(world, []).clock;
  const device = new Device(world, [...access, shelf, { of: index, load: async () => ({ default: implement(index, () => ({})) }) }], "me", noFrame ? {
    clock: { ...clock, frame: () => new Promise<void>(resolve => frames.push(resolve)) },
  } : {});
  const orbit = await device.open();
  const call = <I, O>(op: Operation<I, O>, input: NoInfer<I>, options: Options = {}) => world.finish(orbit.me.call(op, input, options));
  const row = () => orbit.me.get(books, "book:0");
  const seen = () => ({ press: orbit.press(), expect: (row() ?? orbit.store.lookUp.deleted(books, "book:0"))!.$.revision });
  return { device, world, orbit, call, row, seen, frame: async () => { for (const show of frames.splice(0)) show(); await world.run(); } };
}

for (const restarted of [false, true]) test(`a write needs no frame after ${restarted ? "switching the owner back on" : "opening"}`, async () => {
  const { orbit, call, frame, row } = await library(() => yes, { noFrame: true });
  if (restarted) {
    await frame();
    await call(switchModule, { module: "shelf", on: false, for: "device" }, { press: orbit.press() });
    await frame();
    await call(switchModule, { module: "shelf", on: true, for: "device" }, { press: orbit.press() });
  }
  await call(create, { count: 1 });
  assert.equal(row()?.title, "First");
});

test("a view opened before the first frame leaves a write-only dependency cold until a change", async () => {
  const { call, device, world, frame } = await library(() => yes, { noFrame: true });
  await frame();
  await call(create, { count: 1 });
  await device.close();
  const orbit = await device.open();
  const stop = orbit.me.live(books, {}, () => {});
  await world.run();
  assert.equal(orbit.store.has(catalogs), false);
  await world.finish(orbit.me.call(revise, { title: "Second" }));
  assert.equal(orbit.store.has(catalogs), true);
  stop();
  await device.close();
});

test("a module cannot contribute a rule for somebody else's collection", async () => {
  const { orbit } = await library(() => yes, { rogue: true });
  assert.equal(orbit.problems.length, 1);
});

for (const [kind, copies, rule] of [
  ["duplicate", 2, () => yes], ["throwing", 1, () => { throw new Error("broken"); }], ["malformed", 1, () => ({ yes: false })],
] as const) test(`a ${kind} rule is reported and refuses without a raw error`, async () => {
  const { call, orbit, world } = await library(rule as unknown as MayChange<typeof books, typeof catalogs>, { copies });
  await assert.rejects(call(create, { count: 1 }), { code: copies > 1 ? "no-rule" : "not-ready" });
  await world.run();
  assert.ok(orbit.problems.length);
});

test("a preview cannot hide another field behind a restoration", async () => {
  const { call, seen } = await library(change => change.is === "change" ? no : yes);
  await call(create, { count: 1 });
  await call(remove, {}, seen());
  await assert.rejects(call(mixed, {}, { dry: true, ...seen() }), { code: "invalid" });
});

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
  const { call, device, world, row } = await library(() => refuse ? no : yes, { loading: async () => {
    if (state === "failed" && refuse) throw new Error("unavailable");
    await pending;
  } });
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

test("the rule knows the clock and whether the current value is being put back", async () => {
  const seen: [number, boolean][] = [];
  const { call, world, seen: press } = await library((_, actor) => { seen.push([actor.now, actor.restores]); return yes; });
  const start = world.now;
  await call(create, { count: 1 });
  await call(resolveConflict, { of: books.id, key: "book:0", field: "title", take: "shown" }, press());
  assert.deepEqual(seen.map(([, restores]) => restores), [false, true]);
  assert.ok(seen.every(([now]) => start <= now && now <= world.now));
});

test("the owner receives whole fields, even when choosing the currently shown value", async () => {
  const changes: RecordChange<typeof books, typeof catalogs>[] = [];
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

test("a missing rule permits a write but an asynchronous or absent answer refuses it", async () => {
  const plain = await library(() => no, { copies: 0 });
  await plain.call(create, { count: 1 });
  assert.equal(plain.row()?.title, "First");
  for (const broken of [() => undefined, async () => yes, async () => { throw new Error("later"); }]) {
    const { call, row } = await library(broken as unknown as MayChange<typeof books, typeof catalogs>);
    await assert.rejects(call(create, { count: 1 }), { code: "not-ready" });
    assert.equal(row(), undefined);
  }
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
  const owners = ["access", "comment", "document"];
  const world = new World(), device = new Device(world, modules.filter(m => owners.includes(m.of.id)));
  const orbit = await device.open();
  assert.equal(orbit.part("access").state, "running");
  for (const owner of ["document", "comment"]) assert.equal(orbit.part(owner).state, "idle", owner);
  await device.close();
});

test("a new comment with both lists open does not refresh rights for a write-only dependency", { tags: ["access.sight"] }, async t => {
  const world = new World(), device = new Device(world, modules.filter(m => ["access", "comment", "document"].includes(m.of.id)));
  const orbit = await device.open();
  t.after(() => device.close());
  const counts: number[] = [];
  orbit.me.live(comments, {}, rows => { counts.push(rows.length); });
  orbit.me.live(threads, {}, () => {});
  await world.finish(orbit.still());
  let refreshes = 0;
  orbit.me.rights(() => { refreshes++; });
  await world.finish(orbit.store.commit({ by: orbit.me.by, via: "test", op: "comment.create", do: [
    { in: comments.id, id: "comment:replyocean1", made: true, seen: [], set: {
      thread: "thread:report00001", after: null, about: null, said: { text: "Check the tide", names: [] },
    } },
  ] }, orbit.me.signal));
  await world.finish(orbit.still());
  assert.equal(counts.at(-1), 1);
  assert.equal(refreshes, 0);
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

test("shared Obsidian settings recheck the maintainer at the record boundary even when the command is not used", { tags: ["config.obsidian-shared", "access.check"] }, async t => {
  const world = new World();
  const of = contract({ id: config.id, collections: [sharedObsidian], gives: config.gives.filter(g => g.to === recordRules) });
  const device = new Device(world, [...modules.filter(m => m.of.id === "access"), { of, load: async () => ({ default: () => ({}) }) }], "ann");
  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Harbour" } });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("config").start());
  const can = (person: string) => orbit.part("access").living!.guard!.may({
    operation: shareObsidianFile, by: { person }, via: "window", input: {},
    changes: [{ in: sharedObsidian.id, id: "app.json", made: true, seen: [], set: { kind: "config", content: "{}" } }],
  }).yes;
  assert.equal(can("ann"), false);
  orbit.setRole("maintainer");
  assert.equal(can("ann"), true);
  assert.equal(can("bob"), false);
  orbit.setRole(null);
  assert.equal(can("ann"), false);
});

test("team settings follow the current maintainer role, personal rows and local preferences do not", { tags: ["access.check", "metrics.ranking"] }, async t => {
  const world = new World(4);
  const installed = modules.filter(({ of }) => ["access", "metrics", "guard"].includes(of.id))
    .map(m => m.of.id === "metrics" ? { ...m, of: { ...m.of, settings: [byMember, shareWriting] } } : m);
  const device = new Device(world, installed, "bob");
  device.setup = () => ({ person: "bob", workspace: { kind: "team", name: "Harbour" }, services: [verifiedGit("bob")] });
  const orbit = await device.open();
  t.after(() => device.close());
  const choose = (layer: "team" | "person" | "device", value: boolean) => world.finish(
    orbit.me.call(updateSettings, { for: layer, set: { [layer === "team" ? byMember.id : shareWriting.id]: value } }, { press: orbit.press() }));
  const access = orbit.part("access").living!.guard!;
  const mayWrite = (id: string) => access.may({
    operation: updateSettings, by: { person: "bob" }, via: "window", input: {},
    changes: [{ in: settings.id, id, seen: [], set: { ["values/" + byMember.id]: true } }],
  }).yes;
  await assert.rejects(choose("team", true), { code: "not-allowed" });
  assert.equal(mayWrite("metrics@bob/private"), true);
  assert.equal(mayWrite("metrics@bob/private/other"), false);
  await assert.rejects(world.finish(orbit.me.call(updateSettings, { for: "person", set: { [byMember.id]: true } })), { code: "invalid" });
  await choose("person", true);
  await choose("device", true);
  assert.equal(orbit.me.get(settings, "metrics@bob")?.values[shareWriting.id], true);
  assert.equal(orbit.me.get(deviceSettings, "metrics")?.values[shareWriting.id], true);
  assert.equal(orbit.me.get(settings, "metrics"), undefined);
  orbit.setRole("maintainer");
  assert.equal(mayWrite("metrics@ann"), false);
  assert.equal(mayWrite("metrics@ann/private"), false);
  await choose("team", true);
  orbit.setRole(undefined);
  await assert.rejects(choose("team", false), { code: "not-allowed" });
  await assert.rejects(world.finish(orbit.me.call(switchModule, { module: "metrics", on: false, for: "team" }, { press: orbit.press() })), { code: "not-allowed" });
  assert.equal(orbit.me.get(settings, "metrics")?.values[byMember.id], true);
});

test("only a person can lift a forgotten memory and undo cannot rewrite its trace", { tags: ["memory.forget", "access.check"] }, async t => {
  const world = new World();
  const owner = modules.find(m => m.of.id === "memory")!.of;
  const of = contract({ id: owner.id, collections: [forgotten], gives: owner.gives!.filter(g => g.to === recordRules && g.id === forgotten.id) });
  const device = new Device(world, [...access, { of, load: async () => ({ default: () => ({}) }) }], "ann");
  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Harbour" } });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("memory").start());
  const guard = orbit.part("access").living!.guard!;
  const marker = { in: forgotten.id, id: "forgotten:harbour", seen: [] };
  const may = (set: Change["set"], by: By = orbit.me.by, operation: Operation = createEntry, made?: true) => guard.may({
    operation, by, via: "window", input: {}, changes: [{ ...marker, set, ...made && { made } }],
  }).yes;
  const set = { trace: traceOf("harbour"), lifted: false };
  assert.equal(may(set, orbit.me.by, forgetEntries, true), true);
  assert.equal(may({ ...set, lifted: true }, orbit.me.by, forgetEntries, true), false);
  await world.finish(orbit.store.commit({ by: orbit.me.by, via: "test", op: forgetEntries.id, do: [{ ...marker, made: true, set }] }));
  assert.equal(may({ lifted: true }), true);
  assert.equal(may({ lifted: true }, { person: "ann", agent: { id: "alphaino" } }), false);
  assert.equal(may({ trace: traceOf("elsewhere") }, orbit.me.by, undo), false);
  assert.equal(may({ $gone: true }, { person: "bob" }, undo), false);
  assert.equal(may({ $gone: true }, orbit.me.by, undo), true);
});

test("a private forgotten memory can be undone after joining a team under a different name", { tags: ["memory.forget", "access.check"] }, async t => {
  const world = new World();
  const device = new Device(world, [...around, ...modules.filter(m => m.of.id === "memory")], "me", { privacy: { git: async () => "excluded" } });
  const solo = await desk({ world, device });
  const text = "Check the tide at the harbour.";
  const entry = await solo.write(text);
  await solo.call(forgetEntries, { entries: [entry] }, { expect: solo.revision(entry), press: solo.orbit.press() });
  const lift = await solo.call(createEntry, { text });
  await solo.close();

  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Harbour" } });
  const team = await desk({ world, device });
  t.after(team.close);
  const [marker] = team.me.all(forgotten);
  assert.ok(marker?.$.private && marker.lifted);
  assert.equal(marker.$.made.by?.person, "me");
  const guard = team.orbit.part("access").living!.guard!;
  const mayUndo = (set: Change["set"], by: By = team.me.by) => guard.may({
    operation: undo, by, via: "window", input: {}, changes: [{ in: forgotten.id, id: marker.key, seen: [], set }],
  }).yes;
  const agent = { person: "ann", agent: { id: "alphaino" } };
  assert.deepEqual([mayUndo({ lifted: false }, agent), mayUndo({ $gone: true }, agent)], [false, false]);
  assert.deepEqual([mayUndo({ lifted: false }), mayUndo({ $gone: true })], [true, true]);
  await team.undo(lift.act!);
  assert.equal(team.me.get(forgotten, marker.key)?.lifted, false);
});

test("only a person can write their own daily metrics counts, never an agent or another member", { tags: ["metrics.incremental", "access.check"] }, async t => {
  const world = new World();
  const owner = modules.find(m => m.of.id === "metrics")!.of;
  const of = contract({ id: owner.id, collections: [days], gives: owner.gives!.filter(g => g.to === recordRules && g.id === days.id) });
  const device = new Device(world, [...access, { of, load: async () => ({ default: () => ({}) }) }], "ann");
  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Harbour" } });
  const orbit = await device.open();
  t.after(() => device.close());
  await world.finish(orbit.part("metrics").start());
  const guard = orbit.part("access").living!.guard!;
  const ownKey = countKey("2026-12-29", "counted", "ann", orbit.store.device, false);
  const bobKey = countKey("2026-12-29", "counted", "bob", orbit.store.device, false);
  const base = { day: "2026-12-29", from: "counted", notes: {} };
  const may = (id: string, set: Change["set"], by: By = orbit.me.by, made?: true) => guard.may({
    operation: updateDays, by, via: "window", input: {}, changes: [{ in: days.id, id, seen: [], set, ...made && { made } }],
  }).yes;
  assert.equal(may(ownKey, base, orbit.me.by, true), true);
  assert.equal(may(bobKey, base, orbit.me.by, true), false);
  assert.equal(may(ownKey, base, { person: "ann", agent: { id: "alphaino" } }, true), false);
  await world.finish(orbit.store.commit({ by: orbit.me.by, via: "test", op: updateDays.id, do: [{ in: days.id, id: ownKey, seen: [], made: true, set: base }] }));
  assert.equal(may(ownKey, { changes: 2 }, orbit.me.by), true);
  assert.equal(may(ownKey, { changes: 2 }, { person: "ann", agent: { id: "alphaino" } }), false);
  assert.equal(may(ownKey, { changes: 2 }, { person: "bob" }), false);
  assert.equal(may(ownKey, { $gone: true }, { person: "bob" }), false);
});

test("the registered owners check actual changes, including undo and conflict choices", { tags: ["access.check"] }, async t => {
  const world = new World();
  const owners = new Set(["board", "calendar", "compose", "config", "delivery", "document", "forge", "git", "inbox", "layout", "lifecycle", "mention", "project", "review", "sync", "transfer"]);
  const installed = modules.filter(m => owners.has(m.of.id)).map(({ of }) => ({
    of: contract({ id: of.id, collections: of.collections!, gives: of.gives?.filter(g => g.to === recordRules) ?? [] }),
    load: async () => ({ default: () => ({}) }),
  }));
  const device = new Device(world, [...access, ...installed], "ann", { privacy: { tell() {} } });
  device.setup = () => ({ person: "ann", workspace: { kind: "team", name: "Harbour" } });
  const orbit = await device.open();
  t.after(() => device.close());
  for (const owner of owners) await world.finish(orbit.part(owner).start());
  const guard = orbit.part("access").living!.guard!;
  const ann = orbit.me.by, bob = { person: "bob" }, agent = { ...ann, agent: { id: "alphaino" } };
  const here = orbit.store.device;
  const row = (name: string, id: string, set: Change["set"]): Change => ({ in: name, id, set, seen: [], made: true });
  const reminders = row("calendar.read-reminders", "reader:" + digest("ann"), { person: "ann" });
  const route = row("compose.moves", "move:one", { back: false });
  const file = row("document.files", "file:one", { path: "Before.md" });
  const publication = row("forge.publications", "publication:one", { login: "ann", path: "Before.md" });
  const view = row("board.views", "view:one", { name: "Board", shared: true });
  const project = row("project.projects", "project:one", { name: "Project", lead: "ann", archived: false });
  const mark = row("inbox.marks", "mark:one", { person: "ann" });
  const startup = row("layout.startup", "team", { entries: [] });
  const tabs = row("layout.tab-handoff", "ann--" + here, { person: "ann", device: here });
  const offer = row("layout.team-template", "offer", { publishedBy: "ann" });
  const config = row("config.obsidian-shared", "app.json", { content: "{}" });
  const letter = row("delivery.letters", "letter", { line: "sent" });
  const receipt = row("git.receipts", "receipt", { line: "backup" });
  const link = row("mention.links", mentionLinkKey("note", "ann"), { source: "note", person: "ann" });
  const move = row("lifecycle.moves", "ticket:one", { path: "Note.md" });
  const outcome = row("lifecycle.outcomes", move.id, { state: "applied" });
  const edit = row("sync.editing", digest(JSON.stringify([here, ""])), { agent: "", note: "note" });
  const report = row("transfer.devices", here, { build: "1" });
  const decision = {
    id: "answer", by: "ann", kind: "approve", round: 1, version: "v1", versionAt: 1, reason: "", supersedes: [],
    at: "2026-12-29T00:00:00.000Z",
  };
  const review = row("review.reviews", "review:one", { "decisions/answer": decision });
  const snapshot = row("review.texts", "review-text:one", { text: "Reviewed" });
  const records = [reminders, route, file, publication, view, project, mark, startup, tabs, offer, config, letter, receipt, link, move, outcome, edit, report, review, snapshot];
  await world.finish(orbit.store.commit({ by: ann, via: "test", op: "test.seed", do: records.filter(record => record !== tabs) }));
  await world.finish(orbit.store.commit({ by: ann, via: "test", op: "test.seed", do: [tabs] }, undefined, undefined, true));
  const changes = [file, publication].map(({ in: name, id }) => ({ in: name, id, seen: [], set: { path: "After.md" } }));
  await world.finish(orbit.store.commit({ by: ann, via: "test", op: "test.rename", do: changes }));
  const may = (record: Change, by: By, set?: Change["set"], operation: Operation = resolveConflict) => guard.may({
    operation, by, via: "window", input: {}, changes: [set ? { in: record.in, id: record.id, seen: [], set } : record],
  }).yes;
  const refused = [
    [file, { path: "Before.md" }], [publication, { path: "Before.md" }],
    [reminders, { "read/one": "2026-12-29" }], [route, { back: true }],
    [view, { name: "Taken" }], [project, { lead: "bob" }], [mark, { readMark: { round: "a", on: true } }],
    [startup, { entries: [] }], [tabs, { paths: [] }], [offer, { publishedBy: "bob" }], [config, { content: "{}" }],
    [letter, { line: "changed" }], [receipt, { signature: "changed" }], [link, { words: "changed" }],
    [move, { destination: "Elsewhere" }], [outcome, { state: "retrying" }], [edit, { section: "elsewhere" }],
    [report, { build: "2" }], [review, { "decisions/answer": null }], [snapshot, { text: "Edited" }],
  ] as const;
  assert.deepEqual(refused.filter(([record, patch]) => may(record, bob, patch)).map(([record]) => record.in), []);
  assert.deepEqual(records.filter(record => may(record, bob, { $gone: true }, undo)).map(record => record.in), []);
  assert.deepEqual(records.filter(record => may(record, bob, { $gone: null }, undo)).map(record => record.in), []);
  for (const record of [view, project, mark, tabs, link, move, edit, report, review, snapshot]) {
    assert.equal(may(record, ann, { $gone: true }, undo), true, record.in);
  }
  for (const record of [file, publication]) {
    assert.equal(may(record, bob, { path: "Before.md" }, undo), false, record.in);
    assert.equal(may(record, agent, { path: "Before.md" }), false, record.in);
    assert.equal(may(record, ann, { path: "Before.md" }, undo), true, record.in);
  }
  assert.equal(may(reminders, ann, { "read/one": "2026-12-29" }), true);
  assert.equal(may({ ...reminders, id: "reader:" + digest("bob") }, ann), false);
  assert.equal(may(route, ann, { back: true }, create), true);
  assert.equal(may(move, bob, { $gone: true }, restoreNote), true);
  assert.equal(may(outcome, bob, { state: "retrying", returning: ["Archive/Note.md"] }, restoreNote), true);
  assert.equal(may(move, ann, { destination: "Elsewhere" }), false);
  assert.equal(may(outcome, ann, { state: "retrying" }), true);
  assert.equal(may(outcome, bob), false);
  assert.equal(may(letter, agent), false);
  assert.equal(may(receipt, ann, { line: "changed" }), false);
  assert.equal(may(project, ann, { lead: "bob" }), true);
  assert.equal(may(project, ann, { "folders/new": "Notes" }), false);
  assert.equal(may(view, ann, { name: "New" }), true);
  assert.equal(may(mark, agent, { readMark: { round: "a", on: true } }), false);
  assert.equal(may({ ...startup, id: "person:ann" }, ann), true);
  assert.equal(may({ ...startup, id: "person:bob" }, ann), false);
  assert.equal(may(tabs, ann, { person: "bob" }), false);
  assert.equal(may(edit, ann, { agent: "other" }), false);
  assert.equal(may(edit, agent, { section: "other" }), false);
  assert.equal(may({ ...report, id: "other" }, ann), false);
  assert.equal(may({ ...link, set: { ...link.set, person: "bob" } }, ann), false);
  assert.equal(may({ ...mark, set: { person: "bob" } }, ann), false);
  assert.equal(may({ ...project, set: { lead: "bob" } }, ann), false);
  assert.equal(may(review, agent), false);
  assert.equal(may(review, bob, { "decisions/answer": decision }), false);
  assert.equal(may(review, ann, { "decisions/answer": null }, undo), true);
  assert.equal(may(review, agent, { $gone: true }, undo), false);
  assert.equal(may(snapshot, agent), false);
  assert.equal(may(review, bob), false);
  assert.equal(may(review, ann), false, "team approvals need a prior request");
  assert.equal(may(review, agent, { "decisions/next": { ...decision, id: "next" } }, create), false);
  assert.equal(may(review, ann, { "decisions/answer": { ...decision, kind: "send-back" } }, create), false);
  assert.equal(may(review, bob, { "decisions/next": { ...decision, by: "bob", id: "next" } }, create), false, "Bob was not asked");
  assert.equal(may(offer, ann, { $gone: true }, undo), false);
  orbit.setRole("maintainer");
  assert.equal(may(config, ann, { content: "{}" }), true);
  assert.equal(may(project, ann, { "folders/new": "Notes" }), true);
  assert.equal(may(startup, ann, { entries: [] }), true);
  assert.equal(may(offer, ann, { $gone: true }, undo), true);
  assert.equal(may(offer, ann, { publishedBy: "bob" }), false);
  assert.equal(may({ ...startup, id: "person:bob" }, ann), false);
  orbit.setRole(undefined);
  assert.equal(may(config, ann, { content: "{}" }, undo), false);
});

test("imported identity labels and takeover receipts stay on the importing device", () => {
  for (const [owner, id] of [["identity", "identity.earlier-names"], ["transfer", "transfer.things"]] as const) {
    const records = modules.find(m => m.of.id === owner)?.of.collections;
    assert.equal(records?.find(c => c.id === id)?.place, "device", id);
  }
});

test("only access guards, and each shared collection is accounted for by one owner rule or an explicit write policy", () => {
  assert.deepEqual(modules.filter(m => m.of.guards === true).map(m => m.of.id), ["access", "flow-gate"]);
  assert.deepEqual(modules.filter(m => m.of.guards === "shared").map(m => m.of.id), ["docmodel", "document"]);
  assert.equal(deviceSettings.place, "device");
  assert.equal(questions.place, "device");
  const policies = {
    "alphaino.readings": "keepReading only creates private evidence for the active local request.",
    "anchor.passages": "Any member may reposition a passage or set its step. The anchor operations check scope and evidence.",
    "cite.references": "Members maintain a common bibliography, including corrections, merging and removal.",
    "graph.places": "Any member can position a visible task card on the shared graph.",
    "identity.groups": "Members manage shared mention groups, which grant no roles.",
    "lifecycle.kept": "Settle refreshes the file references of a shared item, not a person's choices.",
    "search.saved": "Save creates private searches only; change and delete require a private row.",
  };
  const withoutRule: string[] = [];
  for (const { of } of modules) {
    const rules = of.gives?.filter(g => g.to === recordRules) ?? [];
    for (const rule of rules) {
      const data = rule.data as NonNullable<typeof recordRules.data>;
      assert.equal(rule.id, data.of.id);
      assert.ok(of.collections?.includes(data.of), rule.id);
      assert.notEqual(data.of.place, "device", rule.id);
    }
    for (const collection of of.collections ?? []) {
      if (collection.place === "device") continue;
      const count = rules.filter(g => g.id === collection.id).length;
      if (!count) withoutRule.push(collection.id);
      else assert.equal(count, 1, collection.id);
    }
  }
  assert.deepEqual(withoutRule.sort(), Object.keys(policies).sort());
});

test("every operation that can write files names its targets or explains where their rights are checked", () => {
  const said = new Set(modules.flatMap(({ of }) => (of.gives ?? []).flatMap(g => g.to === touches && "data" in g ? [(g.data as NonNullable<typeof touches.data>).of.id] : [])));
  const reads = "reads the text of a note and writes only records";
  const lifecycle = "lifecycle.path-rule checks each removal, attachment and restore destination";
  const none: Record<string, string> = {
    ...Object.fromEntries(["edit-through", "join", "move", "recover", "show", "split", "take-out", "undo"].map(name => ["compose." + name, "the journal checks each source and destination through managed.create and managed.write"])),
    "export.copy-markdown": "reads Markdown and writes only to the clipboard",
    "search.copy": "reads matching notes and sends the selected text to the clipboard, without changing files",
    "search.rebuild": "reads vault files to refresh the search index without modifying them",
    "template.create": "managed.create checks the actual template path through docmodel.patch",
    "template.create-note": "managed.create checks the resolved note path through docmodel.patch",
    "template.insert": "managed.write checks the target note through docmodel.patch",
    "cite.list-candidates": "reads local citation files without writing to the vault",
    "review.hand-in": "submits notes through review.submit and only writes review and message records",
    "identity.keep-folders": "identity.plan-folder checks the source and destination before every move",
    "lifecycle.archive": lifecycle, "lifecycle.delete": lifecycle,
    "lifecycle.settle": "checks that files are still absent and changes only the records referring to them",
    ...modules.some(m => Object.values(m.of.operations ?? {}).some(op => op.id === "lifecycle.restore")) && { "lifecycle.restore": lifecycle },
    "access.carry-rules": "looks whether a folder is there", "access.delete-rule": "looks whether a folder is there", "access.protect": "looks whether a place is there", "access.update": "looks whether a place is there",
    ...Object.fromEntries(["approve", "give-back", "reopen", "revise", "send-back", "submit", "update", "withdraw"].map(name => ["review." + name, reads])),
  };
  const silent = modules.flatMap(({ of }) => Object.values(of.operations ?? {})).filter(op => op.does !== "read" && op.uses?.some(one => one === files || one === pages) && !said.has(op.id)).map(op => op.id);
  assert.deepEqual(silent.sort(), Object.keys(none).sort());
});
