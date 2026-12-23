"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createObsidian } = require("../../orbit-testkit/obsidian.mjs");

const DAY = 86400000;

function fixture(t, { actor = "bob", admins = ["maint"], syncAdmins = ["maint"], members = ["maint", "bob"], age = 1000, ready = true } = {}) {
  const host = createObsidian();
  const { app, clock } = host, { source } = host.sandbox();
  const { GuideService, readProgress } = source("orbit-identity/src/guide.js");
  const store = new Map(), services = [];
  const accountStore = { get: key => store.get(key), setMany: values => { for (const [key, value] of Object.entries(values)) store.set(key, value); } };
  for (const [id, name] of [["orbit-identity", "Orbit Identity"], ["orbit-board", "Orbit Board"]]) {
    app.plugins.enabledPlugins.add(id);
    app.plugins.manifests[id] = { id, name };
  }
  for (const id of ["orbit-board:new-task", "orbit-notify:open-bulletin"]) app.commands.addCommand({ id, callback() {} });
  const plugin = {
    app, disposed: false, syncFileAdmins: syncAdmins, extension: { ready },
    getActor: () => actor, isAdmin: login => admins.includes(login), admins: () => [...admins],
    journal: { get: (kind, login) => members.includes(login) ? { history: [{ at: new Date(clock.now() - age).toISOString() }] } : null },
    api: { getMembers: () => members.map(id => ({ id })), list: () => [] },
    reminderService: { accountStore: () => accountStore },
    subscribe: () => () => {}, openMemberCard() {},
  };
  function service() {
    const guide = new GuideService(plugin);
    services.push(guide);
    return guide;
  }
  t.after(async () => {
    for (const guide of services) guide.dispose();
    await host.dispose();
    clock.assertIdle();
  });
  return { ...host, source, store, service, readProgress };
}

test("a vault without maintainers is being set up, a new member joins, everyone else gets the tour", t => {
  assert.equal(fixture(t, { admins: [], syncAdmins: [] }).service().path(), "setup");
  assert.notEqual(fixture(t, { admins: [], syncAdmins: null }).service().path(), "setup", "maintainers not read yet decide nothing");
  assert.notEqual(fixture(t, { admins: [], syncAdmins: [], ready: false }).service().path(), "setup", "nor does a journal that has not loaded");
  assert.equal(fixture(t).service().path(), "join");
  assert.equal(fixture(t, { age: 2 * DAY }).service().path(), "tour");
  assert.equal(fixture(t, { actor: "maint" }).service().path(), "tour");
});

test("the person who sets a vault up gets a longer path than a member who joins; working alone drops the team steps", t => {
  const setup = fixture(t, { admins: [], syncAdmins: [], members: ["solo"], actor: "solo" });
  const guide = setup.service();
  assert.deepEqual(guide.steps().map(step => step.id), ["identity", "sync", "invite", "tour", "task"]);
  guide.saveProgress({ solo: true });
  const alone = guide.steps();
  assert.deepEqual(alone.map(step => step.id), ["identity", "sync", "tour"]);
  assert.equal(alone.find(step => step.id === "sync").done, true);
  const join = fixture(t).service();
  assert.deepEqual(join.steps().map(step => step.id), ["identity", "sync", "tour", "task"]);
  const tour = fixture(t, { actor: "maint" }).service();
  assert.deepEqual(tour.steps().map(step => step.id), ["identity", "sync", "tour", "task", "comment", "team"]);
});

test("the guide opens by itself once: for a new member and for the person who sets a vault up, never again after it is closed", t => {
  const join = fixture(t);
  const first = join.service();
  first.check();
  assert.equal(first.status().value, "shown");
  assert.ok(join.modals.has(first.modal));
  first.record("dismissed");
  const later = join.service();
  later.check();
  assert.equal(later.status().value, "dismissed");
  assert.ok(later.modal === null);
  const setup = fixture(t, { admins: [], syncAdmins: [], members: [], actor: "" });
  const fresh = setup.service();
  fresh.check();
  assert.equal(fresh.status().value, "shown");
  fresh.record("done");
  const again = setup.service();
  again.check();
  assert.equal(again.status().value, "done");
  assert.ok(again.modal === null);
  const existing = fixture(t, { actor: "maint" }).service();
  existing.check();
  assert.equal(existing.status().value, "existing");
  assert.ok(existing.modal === null);
});

test("a guide that was never closed opens again at the next start; an unload does not count as closing it", t => {
  const vault = fixture(t);
  const first = vault.service();
  first.check();
  assert.equal(first.status().value, "shown");
  const modal = first.modal;
  first.dispose();
  assert.ok(!vault.modals.has(modal), "the unload closes it");
  assert.equal(vault.store.get("onboarding.v1"), "shown", "and records no decision");
  const next = vault.service();
  next.check();
  assert.ok(vault.modals.has(next.modal), "it opens again");
  next.record("dismissed");
  const third = vault.service();
  third.check();
  assert.ok(third.modal === null);
  assert.equal(third.status().value, "dismissed");
});

test("the guide opens in the main window even while another window, such as Settings, is active", t => {
  const { dom, service, obsidian } = fixture(t);
  const main = dom.window, other = dom.openWindow();
  dom.focusWindow(other);
  Object.defineProperties(main, {
    activeWindow: { get: () => dom.activeWindow, set: win => dom.focusWindow(win) },
    activeDocument: { value: other.document, writable: true },
  });
  const seen = [], open = obsidian.Modal.prototype.open;
  obsidian.Modal.prototype.open = function () {
    seen.push([main.activeWindow === main, main.activeDocument === main.document]);
    return open.call(this);
  };
  const guide = service();
  guide.open();
  assert.deepEqual(seen, [[true, true]]);
  assert.ok(main.activeWindow === other, "the active window is given back");
  assert.ok(main.activeDocument === other.document);
  guide.dispose();
  dom.closeWindow(other);
});

test("the tour's progress is kept per device and account, and an unreadable record counts as none", t => {
  const { app, service, readProgress } = fixture(t);
  const guide = service();
  guide.markSeen("panes");
  guide.markSeen("board");
  guide.markSeen("panes");
  assert.deepEqual(app.loadLocalStorage("orbit-guide-progress:bob").seen, ["panes", "board"]);
  assert.deepEqual(guide.progress().seen, ["panes", "board"]);
  assert.equal(readProgress("{"), null);
  assert.equal(readProgress({ v: 2, seen: [] }), null);
  assert.deepEqual(readProgress({ v: 1, path: "elsewhere", seen: ["a", 3], tour: "done", solo: "yes" }), { path: null, seen: ["a"], tour: "done", solo: false });
});

test("the tour finds Board and Notify through their APIs, falling back only for an older plugin", t => {
  const { source, app } = fixture(t);
  const { TOUR_STEPS } = source("orbit-identity/src/tour.js");
  for (const id of ["board", "notify"]) {
    const step = TOUR_STEPS.find(s => s.id === id);
    const owner = { ribbon: { id: "old" } };
    app.plugins.plugins["orbit-" + id] = owner;
    assert.equal(step.anchor(app)?.id, "old");
    owner.api = { ribbonElement: () => ({ id: "new" }) };
    assert.equal(step.anchor(app)?.id, "new");
    owner.api.ribbonElement = () => null;
    assert.ok(step.anchor(app) === null);
    delete app.plugins.plugins["orbit-" + id];
  }
});

test("the guide shows a pending update from Sync's API or its previous reload queue", async t => {
  const { app, service } = fixture(t), guide = service();
  const sync = { configSync: { reloads: new Map([["orbit-board", {}]]) } };
  app.plugins.plugins["orbit-sync"] = sync;
  guide.open();
  const modal = guide.modal;
  const waiting = () => { modal.render(); return Boolean(modal.contentEl.querySelector(".orbit-guide-update")); };
  assert.equal(waiting(), true);
  sync.api = { hasPendingReloads: () => false };
  assert.equal(waiting(), false);
  delete sync.configSync;
  sync.api.hasPendingReloads = () => true;
  assert.equal(waiting(), true);
});

test("the guide names the product in the interface language: the English name from suite.json, the Chinese one from the catalog", t => {
  const { source } = fixture(t);
  const i18n = source("orbit-core/runtime/i18n.js");
  const catalog = source("orbit-core/locales/collab/identity.js");
  const guide = source("orbit-identity/src/guide.js");
  const suite = source("orbit-collab-core/suite.json");
  i18n.configureI18n({ language: "en", catalogs: [catalog] });
  assert.equal(guide.suiteName(), suite.name);
  i18n.configureI18n({ language: "zh-CN", catalogs: [catalog] });
  const chinese = guide.suiteName();
  assert.notEqual(chinese, suite.name, "the Chinese interface does not show the English name");
  assert.match(chinese, /\p{Script=Han}/u);
});
