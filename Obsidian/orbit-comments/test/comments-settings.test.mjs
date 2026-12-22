import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { bootPlugin, cm, documentFixture, host, identityStub, loadLocal, srcDir, storageApp } from "./helpers-margin.mjs";

const team = { margin: true, marginAutoFold: false, marginWidth: 340 };

async function settingsScene(t, text = JSON.stringify(team)) {
  const app = storageApp(documentFixture()), notices = [], writes = [], copies = [];
  app.plugins.plugins["orbit-identity"] = { api: identityStub().api, settings: { language: "en" } };
  const disk = { text };
  Object.assign(app.vault.adapter, {
    read: async () => disk.text,
    readBinary: async () => new TextEncoder().encode(disk.text),
    exists: async () => false,
    writeBinary: async (_path, bytes) => copies.push(new TextDecoder().decode(bytes)),
  });
  const Plugin = loadLocal(path.join(srcDir, "plugin.js"), { ...host, Notice: class { constructor(message) { notices.push(message); } } }, { overrides: cm });
  const plugin = await bootPlugin(Plugin, app, {
    loadData: async () => { try { return JSON.parse(disk.text); } catch { return undefined; } },
    saveData: async data => { writes.push(data); if (!disk.fail) disk.text = JSON.stringify(disk.replaced || data); },
  });
  t.after(() => plugin.onunload());
  return { plugin, disk, notices, writes, copies, shown: () => Plugin.teamValues(plugin.settings) };
}

test("unreadable external settings leave the margin as it was and a device choice still stays local", async t => {
  const { plugin, disk, shown, writes } = await settingsScene(t);
  assert.deepEqual(shown(), team);
  disk.text = "{";
  await plugin.onExternalSettingsChange();
  assert.deepEqual(shown(), team);
  await plugin.updateSettings({ showResolved: true });
  assert.equal(plugin.settings.showResolved, true);
  assert.equal(writes.length, 0);
  await plugin.updateSettings({ margin: false });
  assert.equal(writes.length, 0);
  assert.equal(disk.text, "{");
  assert.deepEqual(shown(), team);
});

test("even with a copy kept, unreadable settings at startup cannot be overwritten by defaults", async t => {
  const { plugin, writes, disk, copies } = await settingsScene(t, "{");
  await plugin.updateSettings({ margin: false });
  assert.equal(writes.length, 0);
  assert.ok(copies.includes("{"));
  disk.text = JSON.stringify(team);
  await plugin.updateSettings({ margin: false });
  assert.deepEqual(writes, [{ ...team, margin: false }]);
});

test("a margin change waits for an external read and preserves the settings just received", async t => {
  const { plugin, disk, writes, shown } = await settingsScene(t);
  const gate = Promise.withResolvers(), newer = { ...team, marginWidth: 370 };
  plugin.loadData = () => gate.promise;
  const read = plugin.onExternalSettingsChange();
  const change = plugin.updateSettings({ margin: false });
  disk.text = JSON.stringify(newer);
  gate.resolve(newer);
  await Promise.all([read, change]);
  assert.deepEqual(writes, [{ ...newer, margin: false }]);
  assert.deepEqual(shown(), writes[0]);
});

test("if Obsidian drops a save Comments reports it, and if another save wins Comments shows that version", async t => {
  const { plugin, disk, notices, shown } = await settingsScene(t);
  disk.fail = true;
  await plugin.updateSettings({ margin: false });
  assert.ok(notices.some(message => message.includes("Comments settings were not saved.")));
  assert.deepEqual(shown(), team);
  disk.fail = false;
  disk.replaced = { ...team, marginWidth: 310 };
  await plugin.updateSettings({ margin: false });
  assert.deepEqual(shown(), disk.replaced);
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
