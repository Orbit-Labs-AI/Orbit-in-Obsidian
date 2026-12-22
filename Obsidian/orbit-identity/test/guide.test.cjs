"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { loadLocal } = require("../../orbit-collab-core/test/load.cjs");

class Modal {
  constructor(app) { this.app = app; this.contentEl = { empty() {} }; }
  open() { this.isOpen = true; }
  close() { if (!this.isOpen) return; this.isOpen = false; this.onClose?.(); }
}
const obsidian = new Proxy({ Modal, setIcon: () => {} }, { get: (stubs, name) => (name in stubs ? stubs[name] : (stubs[name] = function Stub() {})) });
const { GuideService, readProgress } = loadLocal(path.resolve(__dirname, "../src/guide.js"), obsidian);

const DAY = 86400000;

function fixture({ actor = "bob", admins = ["maint"], syncAdmins = ["maint"], members = ["maint", "bob"], joined = Date.now() - 1000, ready = true, store = new Map(), local = new Map() } = {}) {
  const accountStore = { get: key => store.get(key), setMany: values => { for (const [key, value] of Object.entries(values)) store.set(key, value); } };
  const app = {
    loadLocalStorage: key => (local.has(key) ? local.get(key) : null),
    saveLocalStorage: (key, value) => { if (value === null) local.delete(key); else local.set(key, JSON.parse(JSON.stringify(value))); },
    plugins: { enabledPlugins: new Set(["orbit-identity", "orbit-board"]), plugins: {}, manifests: { "orbit-identity": { name: "Orbit Identity" }, "orbit-board": { name: "Orbit Board" } } },
    commands: { commands: { "orbit-board:new-task": {}, "orbit-notify:open-bulletin": {} }, executeCommandById: () => true },
    workspace: { on: () => ({}), offref: () => {} },
  };
  const plugin = {
    app, disposed: false, syncFileAdmins: syncAdmins, extension: { ready },
    getActor: () => actor, isAdmin: login => admins.includes(login), admins: () => [...admins],
    journal: { get: (kind, login) => (members.includes(login) ? { history: [{ at: new Date(joined).toISOString() }] } : null) },
    api: { getMembers: () => members.map(id => ({ id })), list: () => [] },
    reminderService: { accountStore: () => accountStore },
    registerEvent: () => {}, openMemberCard: () => {},
  };
  return { plugin, app, store, local };
}

test("a vault without maintainers is being set up, a new member joins, everyone else gets the tour", () => {
  assert.equal(new GuideService(fixture({ admins: [], syncAdmins: [] }).plugin).path(), "setup");
  assert.notEqual(new GuideService(fixture({ admins: [], syncAdmins: null }).plugin).path(), "setup", "maintainers not read yet decide nothing");
  assert.notEqual(new GuideService(fixture({ admins: [], syncAdmins: [], ready: false }).plugin).path(), "setup", "nor does a journal that has not loaded");
  assert.equal(new GuideService(fixture().plugin).path(), "join");
  assert.equal(new GuideService(fixture({ joined: Date.now() - 2 * DAY }).plugin).path(), "tour");
  assert.equal(new GuideService(fixture({ actor: "maint" }).plugin).path(), "tour");
});

test("the person who sets a vault up gets a longer path than a member who joins; working alone drops the team steps", () => {
  const setup = fixture({ admins: [], syncAdmins: [], members: ["solo"], actor: "solo" });
  const guide = new GuideService(setup.plugin);
  assert.deepEqual(guide.steps().map(step => step.id), ["identity", "sync", "invite", "tour", "task"]);
  guide.saveProgress({ solo: true });
  const alone = guide.steps();
  assert.deepEqual(alone.map(step => step.id), ["identity", "sync", "tour"]);
  assert.equal(alone.find(step => step.id === "sync").done, true);
  const join = new GuideService(fixture().plugin);
  assert.deepEqual(join.steps().map(step => step.id), ["identity", "sync", "tour", "task"]);
  const tour = new GuideService(fixture({ actor: "maint" }).plugin);
  assert.deepEqual(tour.steps().map(step => step.id), ["identity", "sync", "tour", "task", "comment", "team"]);
});

test("the guide opens by itself once: for a new member and for the person who sets a vault up, never again after it is closed", () => {
  const join = fixture();
  const first = new GuideService(join.plugin);
  first.check();
  assert.equal(first.status().value, "shown");
  assert.ok(first.modal?.isOpen);
  first.record("dismissed");
  const later = new GuideService(join.plugin);
  later.check();
  assert.equal(later.status().value, "dismissed");
  assert.equal(later.modal, null);
  const setup = fixture({ admins: [], syncAdmins: [], members: [], actor: "" });
  const fresh = new GuideService(setup.plugin);
  fresh.check();
  assert.equal(fresh.status().value, "shown");
  fresh.record("done");
  const again = new GuideService(setup.plugin);
  again.check();
  assert.equal(again.status().value, "done");
  assert.equal(again.modal, null);
  const existing = new GuideService(fixture({ actor: "maint" }).plugin);
  existing.check();
  assert.equal(existing.status().value, "existing");
  assert.equal(existing.modal, null);
});

test("a guide that was never closed opens again at the next start; an unload does not count as closing it", () => {
  const vault = fixture();
  const first = new GuideService(vault.plugin);
  first.check();
  assert.equal(first.status().value, "shown");
  const modal = first.modal;
  first.dispose();
  assert.equal(modal.isOpen, false, "the unload closes it");
  assert.equal(vault.store.get("onboarding.v1"), "shown", "and records no decision");
  const next = new GuideService(vault.plugin);
  next.check();
  assert.ok(next.modal?.isOpen, "it opens again");
  next.record("dismissed");
  const third = new GuideService(vault.plugin);
  third.check();
  assert.equal(third.modal, null);
  assert.equal(third.status().value, "dismissed");
});

test("the guide opens in the main window even while another window, such as Settings, is active", () => {
  const main = { document: { id: "main" } }, other = { document: { id: "settings" } };
  main.activeWindow = other; main.activeDocument = other.document;
  const seen = [];
  class WindowModal extends Modal { open() { seen.push([main.activeWindow === main, main.activeDocument === main.document]); super.open(); } }
  const { GuideService: Service } = loadLocal(path.resolve(__dirname, "../src/guide.js"), new Proxy({ Modal: WindowModal, setIcon: () => {} }, { get: (stubs, name) => (name in stubs ? stubs[name] : (stubs[name] = function Stub() {})) }));
  globalThis.window = main;
  try {
    const guide = new Service(fixture().plugin);
    guide.open();
  } finally { delete globalThis.window; }
  assert.deepEqual(seen, [[true, true]]);
  assert.equal(main.activeWindow, other, "the active window is given back");
  assert.equal(main.activeDocument, other.document);
});

test("the tour's progress is kept per device and account, and an unreadable record counts as none", () => {
  const { plugin, local } = fixture();
  const guide = new GuideService(plugin);
  guide.markSeen("panes");
  guide.markSeen("board");
  guide.markSeen("panes");
  assert.deepEqual(local.get("orbit-guide-progress:bob").seen, ["panes", "board"]);
  assert.deepEqual(guide.progress().seen, ["panes", "board"]);
  assert.equal(readProgress("{"), null);
  assert.equal(readProgress({ v: 2, seen: [] }), null);
  assert.deepEqual(readProgress({ v: 1, path: "elsewhere", seen: ["a", 3], tour: "done", solo: "yes" }), { path: null, seen: ["a"], tour: "done", solo: false });
});

test("the tour finds Board and Notify through their APIs, falling back only for an older plugin", () => {
  const { TOUR_STEPS } = loadLocal(path.resolve(__dirname, "../src/tour.js"), obsidian);
  const { app } = fixture();
  for (const id of ["board", "notify"]) {
    const step = TOUR_STEPS.find(s => s.id === id);
    const owner = { ribbon: { id: "old" } };
    app.plugins.plugins["orbit-" + id] = owner;
    assert.equal(step.anchor(app)?.id, "old");
    owner.api = { ribbonElement: () => ({ id: "new" }) };
    assert.equal(step.anchor(app)?.id, "new");
    owner.api.ribbonElement = () => null;
    assert.ok(step.anchor(app) === null);
  }
});

test("the guide shows a pending update from Sync's API or its previous reload queue", async t => {
  const { createListenerRegistry, createStubDocument } = await import("../../orbit-collab-core/test/helpers/stub-dom.mjs");
  const doc = createStubDocument(createListenerRegistry());
  const { plugin, app } = fixture(), guide = new GuideService(plugin);
  t.after(() => guide.dispose());
  const sync = { configSync: { reloads: new Map([["orbit-board", {}]]) } };
  app.plugins.plugins["orbit-sync"] = sync;
  guide.open();
  const modal = guide.modal;
  modal.contentEl = doc.createElement("div");
  modal.modalEl = doc.createElement("div");
  const waiting = () => { modal.render(); return Boolean(modal.contentEl.querySelector(".orbit-guide-update")); };
  assert.equal(waiting(), true);
  sync.api = { hasPendingReloads: () => false };
  assert.equal(waiting(), false);
  delete sync.configSync;
  sync.api.hasPendingReloads = () => true;
  assert.equal(waiting(), true);
});

test("the guide names the product in the interface language: the English name from suite.json, the Chinese one from the catalog", () => {
  const { createSandbox } = require("../../orbit-collab-core/test/load.cjs");
  const sandbox = createSandbox(obsidian);
  const i18n = sandbox.require(path.resolve(__dirname, "../../orbit-core/runtime/i18n.js"));
  const catalog = sandbox.require(path.resolve(__dirname, "../../orbit-core/locales/collab/identity.js"));
  const guide = sandbox.require(path.resolve(__dirname, "../src/guide.js"));
  const suite = require("../../orbit-collab-core/suite.json");
  i18n.configureI18n({ language: "en", catalogs: [catalog] });
  assert.equal(guide.suiteName(), suite.name);
  i18n.configureI18n({ language: "zh-CN", catalogs: [catalog] });
  const chinese = guide.suiteName();
  assert.notEqual(chinese, suite.name, "the Chinese interface does not show the English name");
  assert.match(chinese, /\p{Script=Han}/u);
});
