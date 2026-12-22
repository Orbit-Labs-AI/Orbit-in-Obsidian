import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createAdapter } from "../../orbit-testkit/adapter.mjs";
import { createClock } from "../../orbit-testkit/clock.mjs";
import { createMemoryDisk } from "../../orbit-testkit/disk.mjs";

import { bootPlugin, cm, documentFixture, host, identityStub, loadLocal, srcDir, storageApp } from "./helpers-margin.mjs";

const team = { margin: true, marginAutoFold: false, marginWidth: 340 };
const file = ".obsidian/plugins/orbit-comments/data.json";
const broken = '{ "margin": true, "marginWi';

async function settingsScene(t, text = JSON.stringify(team)) {
  const app = storageApp(documentFixture()), notices = [], writes = [];
  app.plugins.plugins["orbit-identity"] = { api: identityStub().api, settings: { language: "en" } };
  const clock = createClock(), on = work => clock.until(work);
  const disk = createMemoryDisk({ [file]: text }, { clock });
  const adapter = createAdapter(disk, { clock });
  Object.assign(app.vault, { configDir: ".obsidian", adapter });
  const Plugin = loadLocal(path.join(srcDir, "plugin.js"), { ...host, Notice: class { constructor(message) { notices.push(message); } } }, { overrides: cm, globals: clock.globals() });
  const plugin = await on(bootPlugin(Plugin, app, {
    loadData: async () => { try { return JSON.parse(disk.text(file)); } catch { return undefined; } },
    saveData: async data => { writes.push(data); await adapter.write(file, JSON.stringify(data)).catch(() => {}); },
  }));
  t.after(() => { plugin.onunload(); adapter.unwatch(); disk.dispose(); });
  const copies = () => disk.paths().filter(p => p.includes("data.unreadable-")).map(p => disk.text(p));
  return { plugin, disk, notices, writes, copies, on, shown: () => Plugin.teamValues(plugin.settings) };
}

test("unreadable external settings leave the margin as it was and a device choice still stays local", async t => {
  const { plugin, disk, shown, writes, on, copies } = await settingsScene(t);
  assert.deepEqual(shown(), team);
  disk.outside.write(file, broken);
  await on(plugin.onExternalSettingsChange());
  assert.deepEqual(shown(), team);
  await on(plugin.updateSettings({ showResolved: true }));
  assert.equal(plugin.settings.showResolved, true);
  assert.equal(writes.length, 0);
  assert.equal(disk.text(file), broken);
  assert.deepEqual(shown(), team);
  plugin.app.plugins.plugins["orbit-sync"] = { api: { teamSettings: () => ({ managed: false, policy: "local" }) } };
  await on(plugin.updateSettings({ margin: false }));
  assert.deepEqual(copies(), [broken]);
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a member can change a margin setting after startup damage, but only after the damaged file is kept", async t => {
  const { plugin, writes, disk, copies, on } = await settingsScene(t, broken);
  assert.equal(writes.length, 0);
  assert.deepEqual(copies(), [broken]);
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(plugin.settings.margin, false);
  assert.equal(JSON.parse(disk.text(file)).margin, false);
  assert.deepEqual(copies(), [broken]);
});

test("an explicit edit cannot overwrite a damaged settings file if a copy cannot be kept", async t => {
  const { plugin, writes, disk, notices, on } = await settingsScene(t);
  disk.outside.write(file, broken);
  disk.faults.fail("writeFile", { path: /data\.unreadable-/, times: 3, code: "ENOSPC" });
  await on(plugin.onExternalSettingsChange());
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(writes.length, 0);
  assert.equal(disk.text(file), broken);
  assert.equal(plugin.settings.margin, true);
  assert.match(notices.at(-1), /no copy of it could be kept/);
});

test("an edit after a repair starts from the restored settings rather than startup defaults", async t => {
  const { plugin, writes, disk, on } = await settingsScene(t, broken);
  disk.outside.write(file, JSON.stringify(team));
  await on(plugin.updateSettings({ margin: false }));
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a maintainer waits for Sync to restore a damaged file instead of sharing startup defaults", async t => {
  const { plugin, writes, disk, copies, notices, on } = await settingsScene(t, broken);
  plugin.app.plugins.enabledPlugins = new Set(["orbit-sync"]);
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(disk.text(file), broken);
  assert.match(notices.at(-1), /permissions are not ready/);
  const policy = { managed: true, editable: false, maintainers: [] };
  plugin.app.plugins.plugins["orbit-sync"] = { api: { teamSettings: () => policy } };
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(disk.text(file), broken);
  assert.match(notices.at(-1), /permissions are not ready/);
  Object.assign(policy, { editable: true, maintainers: ["alice"] });
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(disk.text(file), null);
  assert.deepEqual(copies(), [broken]);
  assert.match(notices.at(-1), /Sync restores the team settings/);
  await on(plugin.onExternalSettingsChange());
  await on(plugin.updateSettings({ margin: false }));
  assert.equal(writes.length, 0);
  assert.equal(disk.text(file), null);
  disk.outside.write(file, JSON.stringify(team));
  await on(plugin.updateSettings({ margin: false }));
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a margin change waits for an external read and preserves the settings just received", async t => {
  const { plugin, disk, writes, shown } = await settingsScene(t);
  const gate = Promise.withResolvers(), newer = { ...team, marginWidth: 370 };
  plugin.loadData = () => gate.promise;
  const read = plugin.onExternalSettingsChange();
  const change = plugin.updateSettings({ margin: false });
  disk.outside.write(file, JSON.stringify(newer));
  gate.resolve(newer);
  await Promise.all([read, change]);
  assert.deepEqual(writes, [{ ...newer, margin: false }]);
  assert.deepEqual(shown(), writes[0]);
});

test("if Obsidian drops a save Comments reports it, and if another save wins Comments shows that version", async t => {
  const { plugin, disk, notices, shown } = await settingsScene(t);
  disk.faults.fail("writeFile", { path: file, code: "ENOSPC" });
  await plugin.updateSettings({ margin: false });
  assert.ok(notices.some(message => message.includes("Comments settings were not saved.")));
  assert.deepEqual(shown(), team);
  const replaced = { ...team, marginWidth: 310 };
  plugin.saveData = async () => disk.outside.write(file, JSON.stringify(replaced));
  await plugin.updateSettings({ margin: false });
  assert.deepEqual(shown(), replaced);
});

test("a full device store cannot silently lose the resolved-thread choice", async t => {
  const { plugin, notices, writes } = await settingsScene(t);
  plugin.app.storageLimit = 0;
  await plugin.updateSettings({ showResolved: true });
  assert.ok(notices.some(message => message.includes("Comments settings were not saved.")));
  assert.equal(writes.length, 0);
});

test("Each account keeps its own choice of showing resolved threads, and the installed build's choice is its first default", () => {
  const settings = loadLocal(path.join(srcDir, "plugin.js"), host);
  const app = storageApp(documentFixture());
  app.saveLocalStorage("orbit-comments-show-resolved", true);
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, true);
  settings.saveDeviceSettings(app, { showResolved: false }, "alice");
  assert.equal(app.loadLocalStorage("orbit-comments-show-resolved:alice"), false);
  assert.equal(app.loadLocalStorage("orbit-comments-show-resolved"), true);
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, false);
  assert.equal(settings.deviceSettings(app, null, "bob").showResolved, true);
  settings.saveDeviceSettings(app, { showResolved: true }, "bob");
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, false);
  assert.equal(settings.deviceSettings(app, null, "bob").showResolved, true);
});

test("Under team settings the shared controls are read-only and this device's own choice stays editable", () => {
  const controls = [];
  class Setting {
    constructor() { this.entry = { name: "", disabled: false }; controls.push(this.entry); }
    setName(name) { this.entry.name = name; return this; }
    setDesc() { return this; }
    addToggle(build) { build(this.control()); return this; }
    addSlider(build) { build(this.control()); return this; }
    control() {
      const entry = this.entry, control = { setValue: () => control, onChange: () => control, setLimits: () => control, setDynamicTooltip: () => control, setDisabled: value => { entry.disabled = value; return control; } };
      return control;
    }
  }
  const obsidian = { ...host, Setting, PluginSettingTab: class {} };
  const i18n = loadLocal(path.join(srcDir, "../../orbit-core/runtime/i18n.js"), host);
  i18n.configureI18n({ language: () => "en" });
  const { displaySettings } = loadLocal(path.join(srcDir, "plugin.js"), obsidian, { overrides: { "../../orbit-core/runtime/i18n": i18n } });
  const doc = documentFixture(), containerEl = doc.createElement("div");
  containerEl.createEl = (tag, { cls, text }) => { const el = doc.createElement(tag); el.className = cls; el.textContent = text; containerEl.appendChild(el); return el; };
  const plugin = {
    settings: { margin: true, marginAutoFold: true, marginWidth: 280, showResolved: false },
    app: { plugins: { plugins: { "orbit-sync": { api: { teamSettings: () => ({ managed: true, editable: false, maintainers: ["lead"], local: ["marginWidth"] }) } } } } },
  };
  displaySettings({ containerEl }, plugin, () => {});
  const disabled = Object.fromEntries(controls.map(entry => [entry.name, entry.disabled]));
  assert.deepEqual(disabled, { "Comments in the margin": true, "Fold comments when not in use": true, "Margin width": false, "Show resolved threads": false });
  assert.ok(containerEl.textContent.includes("@lead"));
});
