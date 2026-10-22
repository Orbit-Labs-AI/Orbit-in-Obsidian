"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { loadLocal } = require("./load.cjs");
const notices = [];
class Empty {}
const host = Object.fromEntries(["Plugin", "PluginSettingTab", "Modal", "ItemView", "Component", "MarkdownView", "FuzzySuggestModal", "EditorSuggest", "Setting"].map(name => [name, Empty]));
host.Notice = class { constructor(text) { notices.push(text); } };
const Identity = loadLocal(path.join(__dirname, "../../orbit-identity/src/plugin.js"), host);
const { ReminderService } = loadLocal(path.join(__dirname, "../reminders.js"), host);

test("periodic failures stay in persistent diagnostics, recover, and never emit a toast", async () => {
  notices.length = 0;
  const plugin = Object.create(Identity.prototype);
  let changes = 0;
  Object.assign(plugin, { disposed: false, changed() { changes++; }, getActor: () => null,
    refresh: async () => { throw new Error("Offline fixture"); } });
  await plugin.backgroundRefresh(false);
  assert.equal(plugin.backgroundError, "Offline fixture");
  assert.ok(plugin.problems().includes("Offline fixture"));
  assert.equal(plugin.backgroundDepth, 0);
  assert.equal(notices.length, 0);
  plugin.refresh = async () => {};
  await plugin.backgroundRefresh(false);
  assert.equal(plugin.backgroundError, "");
  assert.ok(changes >= 2);
  assert.equal(notices.length, 0);
});

test("nested background feedback is silent without suppressing later explicit action feedback", () => {
  notices.length = 0;
  const plugin = Object.create(Identity.prototype);
  Object.assign(plugin, { disposed: false, backgroundDepth: 2, changed() {} });
  plugin.notifyError(new Error("Background fixture"));
  assert.equal(plugin.backgroundError, "Background fixture");
  assert.equal(notices.length, 0);
  plugin.backgroundDepth = 0;
  plugin.notifyError(new Error("Explicit action fixture"));
  assert.equal(notices.length, 1);
});

test("new reminders update the status and local receipts without popups or automatic acknowledgements", async () => {
  notices.length = 0;
  const status = {}, service = Object.create(ReminderService.prototype);
  let saves = 0;
  Object.assign(service, { plugin: { settings: { remindersEnabled: true }, getActor: () => "alice" },
    list: () => [{ id: "local-reminder", acknowledged: false }], state: { shown: {}, acknowledged: {} }, modals: new Set(),
    status: { setText(text) { status.text = text; }, setAttribute(key, value) { status[key] = value; } },
    save: async () => { saves++; } });
  await service.refresh(); await service.refresh();
  assert.match(status.text, /1/);
  assert.ok(status.title);
  assert.equal(saves, 1);
  assert.equal(notices.length, 0);
  assert.deepEqual(service.state.acknowledged, {});
});
