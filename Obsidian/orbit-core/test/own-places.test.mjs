import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

import { createHistory, createVault, openDevice, renamePage, turns } from "./helpers/document-host.mjs";

const require = createRequire(import.meta.url);
const { readDocument, taskStoreOf } = require("../collab/document-store.js");
const { OwnPlaces } = require("../collab/own-places.js");
const { KeptSettings } = require("../collab/kept-settings.js");

const PLAN = "笔记/计划.md", RETURNED = "笔记/计划 2027.md", DRAFT = "笔记/草稿.md", WORD = "secret name";
const PLACES = Object.freeze({
  "the folder 私有": `私有/${WORD}.md`,
  "the private folder of protection.json": `Local/${WORD}.md`,
  "a place that Git ignores": `笔记/scratch/${WORD}.md`,
});
const byAlice = () => ({ Owner: "alice" });
const placesOfTeam = () => new OwnPlaces({ folder: () => "Local", ignored: async paths => paths.filter(path => path.includes("/scratch/")) });

async function open(t, login, { vault = createVault({ pages: { [PLAN]: byAlice(), [DRAFT]: byAlice() } }), history = createHistory(), ...options } = {}) {
  if (!options.isSecond) for (const page of [PLAN, DRAFT]) history.add(page);
  const device = openDevice(vault, login, { history, places: placesOfTeam(), ...options }), store = taskStoreOf(device.app);
  t.after(() => device.close());
  await store.whenReady();
  await device.pull();
  await turns();
  return {
    vault, device, store, history,
    page: path => { const { permission, priority } = readDocument(device.app, path); return [permission, priority]; },
    rename: async (from, to) => { renamePage(vault, device, from, to); await turns(); },
    text: () => JSON.stringify(vault.lines()),
  };
}
const send = async (from, to) => {
  for (const [path, text] of from.vault.texts) to.vault.put(path, text);
  await to.device.pull();
  await to.store.reload();
  await turns();
};

describe("places that never leave the device", () => {
  it("are the folder 私有, the folder of protection.json in any letter case and what Git ignores", async () => {
    const places = placesOfTeam();
    await places.learn([...Object.values(PLACES), PLAN]);
    assert.deepEqual([...Object.values(PLACES), "local/x.md", PLAN, "笔记/私有/x.md", ""].map(path => places.has(path)), [true, true, true, true, false, false, false]);
  });

  it("are not guessed while the rules of the team or Git give no answer", async () => {
    await assert.rejects(new OwnPlaces({ folder: () => null }).learn([PLAN]));
    await assert.rejects(new OwnPlaces({ ignored: async () => { throw new Error("no answer"); } }).learn([PLAN]));
  });

  it("which settings belong to a page there is known after a restart, and is told once", () => {
    const storage = new Map(), app = { loadLocalStorage: key => storage.get(key), saveLocalStorage: (key, value) => { storage.set(key, value); } };
    new KeptSettings(app).put("私有/a.md", "one");
    assert.deepEqual(new KeptSettings(app).take("私有/a.md"), ["one"]);
    assert.deepEqual(new KeptSettings(app).take("私有/a.md"), []);
  });
});

for (const [what, place] of Object.entries(PLACES)) describe(`page settings and ${what}`, () => {
  it("a page with settings that goes there counts as deleted for the team, and its new name is in no record", async t => {
    const alice = await open(t, "alice"), bob = await open(t, "bob", { history: alice.history, isSecond: true });
    await alice.store.saveDocument(PLAN, { permission: "owner", priority: "high" });
    await alice.rename(PLAN, place);
    alice.history.remove(PLAN);
    await alice.device.pull();
    await turns();
    assert.ok(!alice.text().includes(WORD), alice.text());
    assert.deepEqual(alice.vault.lines().map(({ op, path }) => [op, path]), [["update", PLAN], ["delete", PLAN]]);
    bob.vault.notes.delete(PLAN);
    await send(alice, bob);
    for (const one of [alice, bob]) {
      one.vault.notes.set(PLAN, byAlice());
      one.device.emit("create", { path: PLAN });
      await turns();
      assert.deepEqual(one.page(PLAN), ["team", "none"], "the next page of that name");
    }
  });

  for (const isCommitted of [false, true]) it(`on the way back it has its settings again, ${isCommitted ? "days after" : "before"} the commit, for everybody and after a restart`, async t => {
    const storage = new Map(), alice = await open(t, "alice", { storage }), bob = await open(t, "bob", { history: alice.history, isSecond: true });
    await alice.store.saveDocument(PLAN, { permission: "owner", priority: "high" });
    await alice.rename(PLAN, place);
    await alice.rename(place, place.replace(WORD, `${WORD} again`));
    let here = alice;
    if (isCommitted) {
      alice.history.remove(PLAN);
      await alice.device.close();
      here = await open(t, "alice", { vault: alice.vault, history: alice.history, storage, isSecond: true });
    }
    await here.rename(place.replace(WORD, `${WORD} again`), RETURNED);
    if (isCommitted) here.history.add(RETURNED); else here.history.rename(PLAN, RETURNED);
    await here.device.pull();
    await turns();
    bob.vault.notes.delete(PLAN);
    bob.vault.notes.set(RETURNED, byAlice());
    await send(here, bob);
    assert.deepEqual([here.page(RETURNED), bob.page(RETURNED)], [["owner", "high"], ["owner", "high"]]);
    assert.ok(!here.text().includes(WORD), here.text());
  });

  it("a page that takes over the name before the commit does not say where the one before it went", async t => {
    const alice = await open(t, "alice");
    await alice.store.saveDocument(DRAFT, { permission: "owner" });
    await alice.rename(PLAN, place);
    await alice.rename(DRAFT, PLAN);
    await alice.store.saveDocument(PLAN, { priority: "high" });
    assert.ok(!alice.text().includes(WORD), alice.text());
    assert.deepEqual(alice.vault.lines().at(-1).ahead?.to, "");
    alice.history.remove(PLAN);
    alice.history.rename(DRAFT, PLAN);
    await alice.device.pull();
    await turns();
    assert.deepEqual(alice.page(PLAN), ["owner", "high"]);
  });

  it("a member who may not change the settings of a page takes them away from nobody by moving it there", async t => {
    const alice = await open(t, "alice");
    await alice.store.saveDocument(PLAN, { permission: "owner" });
    const bob = await open(t, "bob", { vault: alice.vault, history: alice.history, isSecond: true });
    await bob.rename(PLAN, place);
    bob.vault.notes.set(PLAN, byAlice());
    bob.device.emit("create", { path: PLAN });
    await turns();
    await alice.store.reload();
    await turns();
    assert.deepEqual([bob.page(PLAN), alice.page(PLAN)], [["owner", "none"], ["owner", "none"]]);
    assert.ok(!alice.text().includes(WORD), alice.text());
  });

  it("a member who may not change the settings brings the page back with them, for its owner as well", async t => {
    const alice = await open(t, "alice");
    await alice.store.saveDocument(PLAN, { permission: "owner", priority: "high" });
    const bob = await open(t, "bob", { vault: alice.vault, history: alice.history, isSecond: true });
    await bob.rename(PLAN, place);
    alice.history.remove(PLAN);
    await bob.device.pull();
    await bob.rename(place, RETURNED);
    alice.history.add(RETURNED);
    for (const one of [bob, alice]) await one.device.pull();
    await alice.store.reload();
    await turns();
    assert.deepEqual([bob.page(RETURNED), alice.page(RETURNED)], [["owner", "high"], ["owner", "high"]]);
    assert.ok(!alice.text().includes(WORD), alice.text());
  });

  it("a page that comes back does not mix its settings with those of the page that took its old name", async t => {
    const alice = await open(t, "alice");
    await alice.store.saveDocument(PLAN, { permission: "owner", priority: "high" });
    await alice.rename(PLAN, place);
    await alice.rename(DRAFT, PLAN);
    await alice.store.saveDocument(PLAN, { priority: "low" });
    alice.history.rename(DRAFT, PLAN);
    await alice.device.pull();
    await alice.rename(place, DRAFT);
    alice.history.add(DRAFT);
    await alice.device.pull();
    await turns();
    assert.deepEqual([alice.page(PLAN), alice.page(DRAFT)], [["team", "low"], ["owner", "high"]]);
  });

  it("settings and a new owner of a page there are not written down, and the member is told", async t => {
    const alice = await open(t, "alice");
    await alice.rename(PLAN, place);
    await assert.rejects(alice.store.saveDocument(place, { priority: "high" }), /stays on this device/);
    assert.equal(await alice.store.ownerChanged(place, "alice", "bob"), false);
    assert.deepEqual(alice.vault.lines(), []);
  });
});

describe("while nobody can say whether a page stays on the device", () => {
  it("a rename waits and goes out by itself afterwards", async t => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    let isDown = false;
    const places = new OwnPlaces({ ignored: async () => { if (isDown) throw new Error("no answer"); return []; } }), alice = await open(t, "alice", { places });
    await alice.store.saveDocument(PLAN, { priority: "high" });
    isDown = true;
    await alice.rename(PLAN, RETURNED);
    await assert.rejects(alice.store.saveDocument(RETURNED, { priority: "low" }), /could not check/);
    assert.deepEqual([alice.vault.lines().length, alice.page(RETURNED)], [1, ["team", "high"]]);
    isDown = false;
    for (let wait = 0; wait < 4; wait++) { t.mock.timers.tick(120000); await turns(); }
    assert.deepEqual(alice.vault.lines().map(({ op, path }) => [op, path]), [["update", PLAN], ["move", RETURNED]]);
  });
});
