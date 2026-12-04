import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";

import { documentFixture, host, loadLocal, srcDir } from "./helpers-margin.mjs";

function storage(initial = {}) {
  const stored = new Map(Object.entries(initial));
  return { stored, app: { loadLocalStorage: key => (stored.has(key) ? stored.get(key) : null), saveLocalStorage: (key, value) => stored.set(key, value) } };
}

test("Each account keeps its own choice of showing resolved threads, and the installed build's choice is its first default", () => {
  const settings = loadLocal(path.join(srcDir, "plugin.js"), host);
  const { app, stored } = storage({ "orbit-comments-show-resolved": true });
  assert.equal(settings.deviceSettings(app, null, "alice").showResolved, true);
  settings.saveDeviceSettings(app, { showResolved: false }, "alice");
  assert.equal(stored.get("orbit-comments-show-resolved:alice"), false);
  assert.equal(stored.get("orbit-comments-show-resolved"), true);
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
