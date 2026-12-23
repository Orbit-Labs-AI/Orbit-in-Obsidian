import { beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createHistory, createVault, fileOf, FOLDER, lineOf, openDevice, renamePage, turns } from "./helpers/document-host.mjs";

const require = createRequire(import.meta.url);
const { readDocument, taskStoreOf } = require("../collab/document-store.js");
const { documentIdFor, foldDocuments } = require("../collab/document-records.js");

const PLAN = "笔记/计划.md", RENAMED = "笔记/计划 2027.md", OTHER = "笔记/草稿.md";
const FIRST = "11111111-1111-4111-8111-111111111111", SECOND = "22222222-2222-4222-8222-222222222222";
const MINUTE = 60000, HOUR = 60 * MINUTE;
const byAlice = () => ({ Owner: "alice" });
const from = ms => new Date(Date.now() + ms).toISOString();
const ago = minutes => from(-minutes * MINUTE);
const restricted = (at, patch = {}, extra = {}) => ({ [fileOf("alice", at)]: lineOf("alice", PLAN, { permission: "owner", ...patch }, { at, ...extra }) });

beforeEach(t => t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 1, 12) }));

async function open(t, login, { pages, files = {}, vault = createVault({ pages, files }), ...options }) {
  const tick = () => t.mock.timers.tick(2);
  const device = openDevice(vault, login, options), store = taskStoreOf(device.app), { notes } = vault;
  t.after(() => device.close());
  await store.whenReady();
  await turns();
  const page = path => readDocument(device.app, path);
  const create = async (path, front = byAlice()) => { notes.set(path, front); device.emit("create", { path }); await turns(); };
  const trash = async path => { notes.delete(path); device.emit("delete", { path }); await turns(); };
  return {
    login, vault, device, store, page, create, trash,
    permission: path => page(path).permission, documentId: path => page(path).documentId,
    save: async (path, patch) => { const saved = await store.saveDocument(path, patch); tick(); return saved; },
    rename: async (old, path) => { renamePage(vault, device, old, path); await turns(); tick(); },
    remove: async path => { await trash(path); const told = await store.documentRemoved(path); tick(); return told; },
    pull: async renames => { for (const [old, path] of renames) { const front = notes.get(old); await trash(old); await create(path, front); } await device.pull(); await turns(); },
  };
}
async function send(sender, ...others) {
  for (const { vault, store } of others) {
    for (const [path, text] of sender.vault.texts) if (path.startsWith(FOLDER) && path.includes(`/${sender.login}--`)) vault.put(path, text);
    await store.reload();
    await turns();
  }
}
const committed = ({ vault }, path, owner, moves) => foldDocuments(vault.texts, { exists: at => vault.notes.has(at), ...(moves ? { moves } : {}) }).read(path, owner).permission;

describe("a page's record follows the page, not its name", () => {
  it("a rename in Obsidian writes its move line although the index of moves hears of the rename too", async t => {
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9)) });
    await alice.rename(PLAN, RENAMED);
    await alice.create(PLAN);
    assert.deepEqual(alice.vault.lines().map(line => line.op), ["update", "move"]);
    assert.deepEqual([alice.permission(RENAMED), alice.permission(PLAN)], ["owner", "team"]);
  });

  it("a page renamed outside Obsidian keeps its restriction when a new page takes the old name", async t => {
    const history = createHistory();
    history.rename(PLAN, RENAMED, { at: ago(60) });
    const bob = await open(t, "bob", { pages: { [RENAMED]: byAlice() }, files: restricted(ago(90)), history });
    assert.equal(bob.permission(RENAMED), "owner");
    await bob.create(PLAN);
    assert.deepEqual([bob.permission(RENAMED), bob.permission(PLAN)], ["owner", "team"]);
    assert.deepEqual([committed(bob, RENAMED, "alice", bob.device.index), committed(bob, PLAN, "alice", bob.device.index)], ["owner", "team"], "at commit time");
  });

  it("and so it does whatever the clock of the device said that renamed it", async t => {
    for (const drift of [-30 * 24 * HOUR, -5 * MINUTE, 5 * MINUTE, 6 * HOUR]) {
      const history = createHistory(), alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, history });
      await alice.save(PLAN, { permission: "owner" });
      history.rename(PLAN, RENAMED, { by: "carol", at: from(drift) });
      await alice.pull([[PLAN, RENAMED]]);
      assert.equal(alice.permission(RENAMED), "owner", `${drift}`);
      await alice.create(PLAN);
      assert.deepEqual([alice.permission(RENAMED), alice.permission(PLAN)], ["owner", "team"], `${drift}, with a new page at the old name`);
    }
  });

  it("a restriction of a new page at an old name stays there, whatever the clock said when the earlier page was renamed", async t => {
    for (const drift of [-30 * 24 * HOUR, -5 * MINUTE, 5 * MINUTE, 6 * HOUR]) {
      const history = createHistory();
      history.rename(PLAN, RENAMED, { by: "carol", at: from(drift) });
      const alice = await open(t, "alice", { pages: { [RENAMED]: byAlice(), [PLAN]: byAlice() }, history });
      await alice.save(PLAN, { permission: "owner", documentId: SECOND });
      const seen = [alice.permission(PLAN), alice.permission(RENAMED)];
      await alice.trash(PLAN);
      assert.deepEqual([seen, alice.permission(RENAMED), alice.documentId(RENAMED)], [["owner", "team"], "team", ""], `${drift}`);
    }
  });

  it("a rename that was under way while the page was restricted takes the restriction along", async t => {
    const history = createHistory(), alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, history });
    history.rename(PLAN, RENAMED, { by: "carol", at: ago(3 * 24 * 60) });
    await alice.save(PLAN, { permission: "owner" });
    await alice.pull([[PLAN, RENAMED]]);
    await alice.create(PLAN);
    assert.deepEqual([alice.permission(RENAMED), alice.permission(PLAN)], ["owner", "team"]);
  });

  it("two pages of one name that two devices restricted before they knew of each other keep one record each", async t => {
    const history = createHistory(), options = { history, admins: ["carol"] };
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, ...options }), carol = await open(t, "carol", { pages: { [PLAN]: byAlice() }, ...options });
    history.rename(PLAN, RENAMED, { by: "carol" });
    await carol.pull([[PLAN, RENAMED]]);
    await carol.create(PLAN);
    await alice.save(PLAN, { permission: "owner", documentId: FIRST });
    await carol.save(PLAN, { permission: "participants", documentId: SECOND });
    await send(alice, carol);
    assert.deepEqual([RENAMED, PLAN].map(path => [carol.permission(path), carol.documentId(path)]), [["owner", FIRST], ["participants", SECOND]]);
  });

  it("a page restricted right after a pull keeps the restriction although the index had not read the pulled rename yet", async t => {
    const history = createHistory(), alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, history });
    history.rename(PLAN, RENAMED, { by: "carol" });
    alice.vault.notes.set(RENAMED, byAlice());
    alice.device.git.pull();
    await alice.save(PLAN, { permission: "owner" });
    await alice.device.pull();
    assert.deepEqual([alice.permission(PLAN), alice.permission(RENAMED)], ["owner", "team"]);
  });

  it("a page whose rename is taken back is restricted again under its old name", async t => {
    const bob = await open(t, "bob", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9)) });
    await bob.rename(PLAN, RENAMED);
    assert.equal(bob.permission(RENAMED), "owner");
    await bob.create(PLAN);
    await bob.trash(RENAMED);
    assert.equal(bob.permission(PLAN), "owner");
  });

  it("a page renamed back to a name that its record already mentions keeps the restriction on every device before Git tells of it", async t => {
    const history = createHistory(), files = restricted(ago(9)), alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files, history });
    history.rename(PLAN, RENAMED);
    await alice.pull([[PLAN, RENAMED]]);
    await alice.rename(RENAMED, PLAN);
    const bob = await open(t, "bob", { pages: { [PLAN]: byAlice() }, files, history });
    await bob.device.pull();
    await send(alice, bob);
    assert.equal(bob.permission(PLAN), "owner");
  });

  it("a page saved under an earlier name of its record leaves nothing behind at the later one", async t => {
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9)) });
    await alice.rename(PLAN, RENAMED);
    await alice.trash(RENAMED);
    await alice.create(PLAN);
    await alice.save(PLAN, { permission: "participants" });
    await alice.create(RENAMED);
    assert.deepEqual([alice.permission(PLAN), alice.permission(RENAMED)], ["participants", "team"]);
  });

  it("a page that a line of an older build restricts follows a rename from the hours before, and none from long ago", async t => {
    for (const [minutes, expected] of [[60, "owner"], [90 * 24 * 60, "team"]]) {
      const history = createHistory();
      history.rename(PLAN, RENAMED, { at: ago(minutes) });
      const bob = await open(t, "bob", { pages: { [RENAMED]: byAlice() }, files: restricted(ago(9)), history });
      assert.equal(bob.permission(RENAMED), expected, `${minutes} minutes`);
    }
  });

  it("a member cannot send the record of a page along an older rename by a line with an early date", async t => {
    const history = createHistory(), early = ago(100), late = ago(60), sha = history.rename(PLAN, OTHER, { at: ago(80) });
    for (const known of [{}, { doc: documentIdFor(PLAN, 1), gone: sha }]) {
      const files = { ...restricted(late, {}, known), [fileOf("bob", early)]: lineOf("bob", PLAN, { priority: "low" }, { at: early, ...known, gone: "" }) };
      const bob = await open(t, "bob", { pages: { [PLAN]: byAlice(), [OTHER]: byAlice() }, files, history });
      assert.deepEqual([bob.permission(PLAN), bob.permission(OTHER)], ["owner", "team"], JSON.stringify(known));
    }
  });
});

describe("the settings of a page that got its name a moment ago", () => {
  const WHOLE = { permission: "owner", priority: "high", assignees: ["alice"] }, DAY = 24 * HOUR, admins = ["carol"];
  const settingsOf = (device, path) => { const { permission, priority, assignees } = device.page(path); return { permission, priority, assignees: [...assignees] }; }, NONE = { permission: "team", priority: "none", assignees: [] };

  async function team(t) {
    const history = createHistory(), start = { pages: { [PLAN]: byAlice(), [OTHER]: byAlice() }, history, admins };
    for (const path of [PLAN, OTHER]) history.add(path, { at: ago(60) });
    const alice = await open(t, "alice", start), bob = await open(t, "bob", start);
    return {
      history, alice, bob,
      async everywhere(...pulled) {
        await alice.pull([]);
        const now = [settingsOf(alice, PLAN), settingsOf(alice, RENAMED)], atCommit = [PLAN, RENAMED].map(path => committed(alice, path, "alice", alice.device.index));
        await send(alice, bob);
        await bob.pull(pulled.filter(Array.isArray));
        for (const path of pulled.flat()) if (!bob.vault.notes.has(path) && alice.vault.notes.has(path)) await bob.create(path);
        const devices = [bob, await open(t, "carol", { vault: alice.vault, history, admins }), await open(t, "alice", { vault: alice.vault, history, admins })];
        for (const { device } of devices.slice(1)) { await device.pull(); await turns(); }
        return { settings: [now, ...devices.map(device => [settingsOf(device, PLAN), settingsOf(device, RENAMED)])], atCommit };
      },
    };
  }
  const stay = (on, off) => ({ settings: Array(4).fill([on, off]), atCommit: [on.permission, off.permission] });

  for (const [pause, wait] of [["seconds", 3000], ["an hour", HOUR]]) {
    it("go with a restricted draft that takes the name of a page renamed a moment ago, on every device, when the commit comes after " + pause, async t => {
      const { history, alice, everywhere } = await team(t);
      await alice.save(OTHER, WHOLE);
      await alice.rename(PLAN, RENAMED);
      await alice.rename(OTHER, PLAN);
      assert.deepEqual([settingsOf(alice, PLAN), settingsOf(alice, RENAMED)], [WHOLE, NONE], "at once");
      t.mock.timers.tick(wait);
      history.rename(PLAN, RENAMED);
      history.rename(OTHER, PLAN);
      assert.deepEqual(await everywhere([PLAN, RENAMED], [OTHER, PLAN]), stay(WHOLE, NONE));
    });

    it("stay on the next page of a name that another one left a moment ago, on every device, when the commit comes after " + pause, async t => {
      const { history, alice, everywhere } = await team(t);
      await alice.rename(PLAN, RENAMED);
      await alice.create(PLAN);
      await alice.save(PLAN, WHOLE);
      t.mock.timers.tick(wait);
      history.rename(PLAN, RENAMED);
      history.add(PLAN);
      assert.deepEqual(await everywhere([PLAN, RENAMED]), stay(WHOLE, NONE));
    });
  }

  it("go with a restricted draft that takes the name of a page deleted a moment ago", async t => {
    const { history, alice, everywhere } = await team(t);
    await alice.save(OTHER, WHOLE);
    await alice.trash(PLAN);
    await alice.rename(OTHER, PLAN);
    history.remove(PLAN);
    history.rename(OTHER, PLAN);
    await alice.pull([]);
    history.rename(PLAN, RENAMED, { by: "bob", at: from(DAY) });
    await alice.trash(PLAN);
    await alice.create(RENAMED);
    await alice.create(PLAN);
    assert.deepEqual(await everywhere([OTHER, PLAN], [PLAN, RENAMED]), stay(NONE, WHOLE), "and follow it when it is renamed the next day and another page takes the name");
  });

  it("go with a restricted draft that takes the name of a page while a colleague gives that page another name, on every device, once both are merged", async t => {
    const { history, alice, everywhere } = await team(t);
    await alice.save(OTHER, WHOLE);
    const start = await alice.device.git.head();
    await alice.rename(PLAN, RENAMED);
    await alice.rename(OTHER, PLAN);
    const theirs = history.rename(PLAN, "笔记/计划 by bob.md", { by: "bob" });
    history.rename(PLAN, RENAMED, { on: [start] });
    history.merge([history.rename(OTHER, PLAN), theirs]);
    assert.deepEqual(await everywhere([PLAN, RENAMED], [OTHER, PLAN]), stay(WHOLE, NONE));
  });

  it("go with their page when a colleague renames it outside Obsidian right after, although Git took this page for the one before it", async t => {
    const { history, alice, everywhere } = await team(t);
    await alice.rename(PLAN, "笔记/上周的计划.md");
    await alice.create(PLAN);
    await alice.trash("笔记/上周的计划.md");
    history.add("笔记/别的.md");
    await alice.pull([]);
    await alice.save(PLAN, WHOLE);
    history.rename(PLAN, RENAMED, { by: "bob" });
    history.add(PLAN, { by: "bob" });
    await alice.pull([[PLAN, RENAMED]]);
    await alice.create(PLAN);
    assert.deepEqual(await everywhere([PLAN, RENAMED]), stay(NONE, WHOLE));
  });

  it("go with the draft when it gives the name back before the commit, and stay off the page that has it, also when that one is renamed weeks later", async t => {
    const { history, alice, everywhere } = await team(t);
    await alice.save(OTHER, WHOLE);
    for (const [old, path] of [[PLAN, RENAMED], [OTHER, PLAN], [PLAN, OTHER], [RENAMED, PLAN]]) await alice.rename(old, path);
    t.mock.timers.tick(21 * DAY);
    await alice.rename(PLAN, RENAMED);
    await alice.create(PLAN);
    history.rename(PLAN, RENAMED);
    history.add(PLAN);
    assert.deepEqual([await everywhere([PLAN, RENAMED]), settingsOf(alice, OTHER)], [stay(NONE, NONE), WHOLE]);
  });

  it("name in their line the page that had left, what Git last showed and who wrote it, beside what builds before 0.1.0-dev.23 read", async t => {
    const { history, alice } = await team(t);
    await alice.rename(PLAN, RENAMED);
    await alice.create(PLAN);
    await alice.save(PLAN, { priority: "high" });
    const head = await alice.device.git.head();
    history.rename(PLAN, RENAMED);
    history.add(PLAN);
    await alice.pull([]);
    await alice.save(PLAN, { priority: "low" });
    assert.deepEqual(alice.vault.lines().map(({ path, gone, ahead }) => ({ path, isGoneKnown: gone !== "", ahead })), [
      { path: PLAN, isGoneKnown: false, ahead: { head, to: RENAMED, by: "alice" } }, { path: PLAN, isGoneKnown: true, ahead: undefined },
    ]);
  });
});

describe("a renamed folder", () => {
  const FOLDER_PAGES = Array.from({ length: 40 }, (_, number) => `旧/${number}.md`), moved = path => path.replace("旧/", "新/");
  const opened = async (t, options) => {
    const files = { [fileOf("alice", ago(9))]: FOLDER_PAGES.map(path => lineOf("alice", path, { permission: "owner" }, { at: ago(9) })).join("") };
    return open(t, "alice", { pages: Object.fromEntries(FOLDER_PAGES.map(path => [path, byAlice()])), files, ...options });
  };
  const renameAll = ({ vault, device }) => { for (const path of FOLDER_PAGES) renamePage(vault, device, path, moved(path)); };

  it("takes every page's restriction along at once, tells its readers once and writes the lines in one go", async t => {
    const alice = await opened(t);
    let appends = 0;
    alice.vault.hooks.before = op => { if (op === "append") appends++; };
    alice.device.told.length = 0;
    renameAll(alice);
    assert.deepEqual(FOLDER_PAGES.filter(path => alice.permission(moved(path)) !== "owner"), []);
    await turns();
    assert.equal(appends, 1);
    assert.ok(alice.device.told.length <= 2, `${alice.device.told.length} announcements`);
    assert.deepEqual(alice.vault.lines().filter(line => line.op === "move").map(line => line.path), FOLDER_PAGES.map(moved));
    const bob = await open(t, "bob", { vault: alice.vault });
    assert.deepEqual(FOLDER_PAGES.filter(path => bob.permission(moved(path)) !== "owner"), []);
  });

  it("leaves every record at the last name of its page when one is renamed again in the same moment, also before the index of moves has loaded", async t => {
    for (const indexed of [true, false]) {
      const alice = await opened(t, { indexed });
      renameAll(alice);
      renamePage(alice.vault, alice.device, moved(FOLDER_PAGES[0]), RENAMED);
      assert.equal(alice.permission(RENAMED), "owner", "at once");
      await turns();
      assert.deepEqual([...new Map(alice.vault.lines().slice(FOLDER_PAGES.length).map(line => [line.doc, line.path])).values()].sort(), [RENAMED, ...FOLDER_PAGES.slice(1).map(moved)].sort());
    }
  });

  it("whose lines the disk refuses halfway is written once and whole when the disk accepts them", async t => {
    const alice = await opened(t);
    let refused = 0;
    alice.vault.hooks.before = (op, path, text) => { if (op === "append" && !refused++) { alice.vault.put(path, alice.vault.texts.get(path) + text.slice(0, text.length / 2)); throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); } };
    renameAll(alice);
    await turns();
    await alice.store.reload();
    const lines = alice.vault.lines().filter(line => line.op === "move");
    assert.equal(new Set(lines.map(line => line.eventId)).size, FOLDER_PAGES.length);
    assert.equal(lines.length, FOLDER_PAGES.length);
  });
});

describe("the record of a deleted page", () => {
  it("a new page at the old name that is deleted again leaves the renamed page's restriction and document ID alone", async t => {
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9), { documentId: FIRST }) });
    await alice.rename(PLAN, RENAMED);
    await alice.create(PLAN);
    await alice.save(PLAN, { permission: "team", documentId: SECOND });
    const recorded = await alice.remove(PLAN);
    assert.deepEqual([alice.permission(RENAMED), alice.documentId(RENAMED), recorded], ["owner", FIRST, true]);
  });

  it("stays off the page that had its name before, also when the deletion is never recorded", async t => {
    for (const files of [restricted(ago(9), { documentId: FIRST }), {}]) {
      const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files }), before = [alice.permission(PLAN), alice.documentId(PLAN)];
      await alice.rename(PLAN, RENAMED);
      await alice.create(PLAN);
      await alice.save(PLAN, { permission: "participants", documentId: SECOND });
      await alice.trash(PLAN);
      assert.deepEqual([alice.permission(RENAMED), alice.documentId(RENAMED)], before);
    }
  });

  it("never moves to the page that had the same name long ago", async t => {
    const history = createHistory();
    history.rename(PLAN, RENAMED, { at: ago(60 * 24 * 90) });
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice(), [RENAMED]: byAlice() }, files: restricted(ago(9), { documentId: SECOND }), history });
    assert.deepEqual([alice.permission(PLAN), alice.permission(RENAMED)], ["owner", "team"]);
    await alice.trash(PLAN);
    assert.deepEqual([alice.permission(RENAMED), alice.documentId(RENAMED), await alice.store.documentRemoved(PLAN)], ["team", "", true]);
  });

  it("is closed also when the page had been renamed outside Obsidian", async t => {
    const history = createHistory();
    history.rename(PLAN, RENAMED, { at: ago(5) });
    const alice = await open(t, "alice", { pages: { [RENAMED]: byAlice() }, files: restricted(ago(9)), history });
    assert.equal(await alice.remove(RENAMED), true);
    for (const path of [PLAN, RENAMED]) await alice.create(path);
    assert.deepEqual([alice.permission(PLAN), alice.permission(RENAMED)], ["team", "team"]);
  });

  it("leaves a maintainer's restriction to the next page of that name when only the earlier owner tells of the deletion, for a page that was never deleted has the same lines, until whoever owns it now chooses once", async t => {
    const told = [], admins = ["carol"];
    for (const isDeleted of [true, false]) {
      const files = { [fileOf("carol", ago(9))]: lineOf("carol", PLAN, { permission: "owner", priority: "urgent" }, { at: ago(9) }) }, alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files, admins });
      if (isDeleted) await alice.trash(PLAN);
      await alice.store.documentRemoved(PLAN);
      const bob = await open(t, "bob", { vault: alice.vault, admins }), name = isDeleted ? "a new page of bob's" : "the same page, with bob typed in as its owner", settings = () => { const { permission, priority } = bob.page(PLAN); return [permission, priority]; };
      await bob.create(PLAN, { Owner: "bob" });
      told.push(alice.vault.lines().map(({ op, actor, path, patch, from, gone }) => ({ op, actor, path, patch, from, gone })));
      assert.deepEqual(settings(), ["owner", "urgent"], name);
      await bob.save(PLAN, { permission: "team", priority: "none" });
      assert.deepEqual(settings(), ["team", "none"], name);
    }
    assert.deepEqual(told[0], told[1]);
  });

  it("two pages that used one name come back from their deletion each with its own record", async t => {
    for (const restart of [false, true]) {
      let alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9), { documentId: FIRST }), indexed: !restart });
      await alice.rename(PLAN, RENAMED);
      await alice.create(PLAN);
      await alice.save(PLAN, { priority: "low", documentId: SECOND });
      if (restart) { await alice.device.close(); alice = await open(t, "alice", { vault: alice.vault }); }
      await alice.remove(PLAN);
      await alice.remove(RENAMED);
      const named = [PLAN, RENAMED].map(path => alice.store.removedDocument(path)?.documentId);
      for (const path of [PLAN, RENAMED]) { alice.vault.notes.set(path, byAlice()); await alice.store.documentReturned(path); await turns(); }
      assert.deepEqual({ named, permission: [PLAN, RENAMED].map(alice.permission), documentId: [PLAN, RENAMED].map(alice.documentId) },
        { named: [SECOND, FIRST], permission: ["team", "owner"], documentId: [SECOND, FIRST] }, restart ? "after a restart, when no index knows the rename" : "in one session");
    }
  });
});

describe("what one device does and another has not seen", () => {
  it("a deletion that Orbit Sync holds back leaves the page restricted for everybody", async t => {
    const files = restricted(ago(9)), bob = await open(t, "bob", { pages: { [PLAN]: byAlice() }, files }), carol = await open(t, "carol", { pages: { [PLAN]: byAlice() }, files });
    await bob.remove(PLAN);
    await send(bob, carol);
    assert.deepEqual([carol.permission(PLAN), committed(carol, PLAN, "alice")], ["owner", "owner"]);
  });

  for (const [restriction, renamer] of [["participants", "an editor of the page"], ["owner", "a member who may not edit it"]]) {
    it("a deletion under a name that the page had left without the author's knowledge leaves the page restricted where it now is, whatever the clocks say, when it was renamed by " + renamer, async t => {
      for (const isRenamedFirst of [true, false]) {
        const files = restricted(ago(9), { permission: restriction, editors: ["carol"] }), history = createHistory();
        const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files, history }), carol = await open(t, "carol", { pages: { [PLAN]: byAlice() }, files, history });
        const remove = () => alice.remove(PLAN), rename = async () => { await carol.rename(PLAN, RENAMED); history.rename(PLAN, RENAMED, { by: "carol" }); };
        for (const step of isRenamedFirst ? [rename, remove] : [remove, rename]) await step();
        await send(alice, carol);
        await send(carol, alice);
        await alice.create(RENAMED);
        for (const { device } of [alice, carol]) { await device.pull(); await turns(); }
        const answers = () => [alice.permission(RENAMED), carol.permission(RENAMED), committed(alice, RENAMED, "alice", alice.device.index)], order = isRenamedFirst ? "renamed first" : "deleted first";
        assert.deepEqual(answers(), [restriction, restriction, restriction], order);
        const [{ doc }] = alice.vault.lines();
        await alice.store.documentRemoved(PLAN, doc);
        assert.deepEqual(answers(), [restriction, restriction, restriction], order + ", and the deletion is recorded again once the rename is known");
        await alice.create(PLAN);
        assert.equal(alice.permission(PLAN), "team", order + ": a new page at the old name");
        await alice.remove(RENAMED);
        await alice.create(RENAMED);
        assert.equal(alice.permission(RENAMED), "team", order + ": the page itself was deleted");
      }
    });
  }

  it("a deletion under a name that the page had left by a rename outside Obsidian leaves the page restricted where it now is, whichever came first, until the page itself is deleted", async t => {
    for (const isRenamedFirst of [true, false]) for (const [renamer, isCommitted] of [["carol", true], ["carol", false], ["alice", true]]) {
      const order = `${isRenamedFirst ? "renamed" : "deleted"} first, by ${renamer}, the deletion ${isCommitted ? "" : "not "}committed`, history = createHistory(), base = [history.add(PLAN, { at: ago(20) })];
      const device = login => open(t, login, { pages: { [PLAN]: byAlice() }, files: restricted(ago(9), { permission: "participants", editors: ["carol"] }), history }), alice = await device("alice"), bob = await device("bob");
      const rename = () => history.rename(PLAN, RENAMED, { by: renamer, on: base }), remove = async () => { await alice.remove(PLAN); return isCommitted ? history.remove(PLAN, { on: base }) : base[0]; };
      const tips = [];
      for (const step of isRenamedFirst ? [rename, remove] : [remove, rename]) { tips.push(await step()); t.mock.timers.tick(MINUTE); }
      history.merge(tips);
      await alice.create(RENAMED);
      await alice.pull([]);
      await send(alice, bob);
      await bob.pull([[PLAN, RENAMED]]);
      assert.deepEqual([alice.permission(RENAMED), bob.permission(RENAMED), committed(alice, RENAMED, "alice", alice.device.index)], ["participants", "participants", "participants"], order);
      await alice.create(PLAN);
      assert.equal(alice.permission(PLAN), "team", order + ": a new page at the old name");
      await alice.remove(RENAMED);
      await alice.create(RENAMED);
      assert.equal(alice.permission(RENAMED), "team", order + ": the page itself was deleted");
    }
  });

  it("a page that somebody else renamed is gone once it was deleted under the new name too, and is not when it came back to the name under which it had been deleted", async t => {
    for (const isBack of [true, false]) {
      const history = createHistory(), base = [history.add(PLAN, { at: ago(20) })], name = isBack ? PLAN : RENAMED;
      const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9), { permission: "participants", editors: ["carol"] }), history });
      await alice.remove(PLAN);
      const removed = history.remove(PLAN, { on: base }), renamed = history.rename(PLAN, RENAMED, { by: "carol", on: base });
      history.merge([removed, isBack ? renamed : history.remove(RENAMED, { by: "carol", on: [renamed] })]);
      if (isBack) history.rename(RENAMED, PLAN, { by: "carol" }); else history.add(RENAMED);
      await alice.create(name);
      await alice.pull([]);
      const wanted = isBack ? "participants" : "team";
      assert.deepEqual([alice.permission(name), committed(alice, name, "alice", alice.device.index)], [wanted, wanted], isBack ? "the page itself" : "a new page at its last name");
    }
  });

  it("a deleted page's record does not go to another new page of the same member that Git takes for the renamed one", async t => {
    const history = createHistory();
    history.add(PLAN, { at: ago(20) });
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9), { priority: "high", documentId: FIRST }), history });
    await alice.remove(PLAN);
    await alice.create(OTHER);
    history.rename(PLAN, OTHER, { by: "alice" });
    await alice.pull([]);
    const { permission, priority, documentId } = alice.page(OTHER);
    assert.deepEqual([permission, priority, documentId, committed(alice, OTHER, "alice", alice.device.index)], ["team", "none", "", "team"]);
  });

  it("a page written anew under the name of a deleted one and then renamed outside Obsidian does not get the deleted page's restriction", async t => {
    const history = createHistory();
    history.add(PLAN, { at: ago(20) });
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files: restricted(ago(9)), history });
    await alice.remove(PLAN);
    history.remove(PLAN);
    await alice.create(PLAN);
    history.add(PLAN);
    await alice.pull([]);
    const before = alice.permission(PLAN);
    history.rename(PLAN, RENAMED, { by: "carol" });
    await alice.pull([[PLAN, RENAMED]]);
    assert.deepEqual([before, alice.permission(RENAMED), committed(alice, RENAMED, "alice", alice.device.index)], ["team", "team", "team"]);
  });

  for (const [what, last] of [["gets another name", OTHER], ["goes into a folder", "笔记/旧/计划.md"], ["is deleted", ""]]) it(`a restricted page that took over a name keeps its restriction although nothing is committed for eight days and the page before it ${what}`, async t => {
    const history = createHistory(), draft = "笔记/新计划.md";
    for (const page of [PLAN, draft]) history.add(page);
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice(), [draft]: byAlice() }, history });
    await alice.save(draft, { permission: "owner" });
    await alice.rename(PLAN, RENAMED);
    await alice.rename(draft, PLAN);
    if (last) await alice.rename(RENAMED, last); else alice.vault.notes.delete(RENAMED);
    t.mock.timers.tick(8 * 24 * HOUR);
    if (last) history.rename(PLAN, last); else history.remove(PLAN);
    history.rename(draft, PLAN);
    await alice.pull([]);
    const bob = await open(t, "bob", { vault: alice.vault, history });
    for (const device of [alice, bob]) assert.deepEqual([device.permission(PLAN), last && device.permission(last)], ["owner", last && "team"], device.login);
  });

  for (const by of ["alice", "carol"]) it(`a new page does not get the restriction of the deleted one, although ${by} had renamed that page and alice had named it back`, async t => {
    const history = createHistory();
    history.add(PLAN);
    const alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, history });
    await alice.save(PLAN, { permission: "owner" });
    t.mock.timers.tick(HOUR);
    history.rename(PLAN, OTHER, { by });
    if (by === "alice") { await alice.rename(PLAN, OTHER); await alice.pull([]); } else await alice.pull([[PLAN, OTHER]]);
    t.mock.timers.tick(HOUR);
    await alice.rename(OTHER, PLAN);
    history.rename(OTHER, PLAN);
    await alice.pull([]);
    t.mock.timers.tick(HOUR);
    const before = alice.permission(PLAN);
    await alice.remove(PLAN);
    await alice.create(PLAN);
    history.add(OTHER);
    await alice.pull([]);
    assert.deepEqual([before, alice.permission(PLAN), committed(alice, PLAN, "alice", alice.device.index)], ["owner", "team", "team"]);
  });

  it("a deletion that could not be written at once says what its author had seen, not what arrived while it waited", async t => {
    const files = restricted(ago(9), { permission: "participants", editors: ["carol"] }), alice = await open(t, "alice", { pages: { [PLAN]: byAlice() }, files }), carol = await open(t, "carol", { pages: { [PLAN]: byAlice() }, files });
    await carol.rename(PLAN, RENAMED);
    alice.vault.hooks.before = op => { if (op === "append") throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); };
    await alice.remove(PLAN);
    alice.vault.hooks.before = null;
    await send(carol, alice);
    await alice.create(RENAMED);
    assert.deepEqual([alice.permission(RENAMED), committed(alice, RENAMED, "alice")], ["participants", "participants"]);
  });

  it("a rename that Orbit Sync holds back leaves the page restricted when somebody else uses the new name", async t => {
    const files = restricted(ago(9)), bob = await open(t, "bob", { pages: { [PLAN]: byAlice() }, files, indexed: false }), carol = await open(t, "carol", { pages: { [PLAN]: byAlice() }, files });
    await bob.rename(PLAN, OTHER);
    await send(bob, carol);
    assert.equal(carol.permission(PLAN), "owner");
    await carol.create(OTHER, { Owner: "carol" });
    assert.deepEqual([carol.permission(PLAN), committed(carol, PLAN, "alice")], ["owner", "owner"]);
  });

  it("of two records on one page the newest permission counts, whatever was changed last", async t => {
    const files = { [fileOf("alice", ago(90))]: lineOf("alice", PLAN, { permission: "team" }, { at: ago(90) }) }, pages = { [RENAMED]: byAlice() }, history = createHistory();
    history.rename(PLAN, RENAMED, { at: ago(60) });
    const alice = await open(t, "alice", { pages, files, indexed: false }), carol = await open(t, "carol", { pages, files, history });
    await alice.save(RENAMED, { permission: "owner" });
    await carol.save(RENAMED, { priority: "high" });
    await send(alice, carol);
    assert.equal(carol.permission(RENAMED), "owner");
  });

  it("a move line that the disk refuses is tried again ever more slowly", async () => {
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const vault = createVault({ pages: { [PLAN]: byAlice() }, files: restricted(ago(9)) }), device = openDevice(vault, "alice");
      await taskStoreOf(device.app).whenReady();
      await turns();
      let tries = 0;
      vault.hooks.before = op => { if (op === "append") { tries++; throw Object.assign(new Error("EROFS"), { code: "EROFS" }); } };
      renamePage(vault, device, PLAN, RENAMED);
      await turns();
      for (let second = 0; second < 600; second++) { mock.timers.tick(1000); await turns(6); }
      vault.hooks.before = null;
      await device.close();
      assert.ok(tries <= 13, `${tries} tries in ten minutes; 2, 10 and then every 60 seconds are at most 13`);
    } finally { mock.timers.reset(); }
  });
});
