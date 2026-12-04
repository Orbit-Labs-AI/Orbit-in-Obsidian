import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { requireWithObsidian } from "./helpers/obsidian.mjs";

const opened = [];
class Modal {
  constructor(app) { this.app = app; this.contentEl = { empty() {} }; }
  open() { opened.push(this); this.isOpen = true; }
  close() { if (!this.isOpen) return; this.isOpen = false; this.onClose?.(); }
}
const settings = [];
class Setting {
  constructor(container) { this.container = container; settings.push(this); }
  setName(name) { this.name = name; return this; }
  setDesc(desc) { this.desc = desc; return this; }
  setHeading() { return this; }
  addDropdown(build) { const control = { addOption: () => control, setValue: () => control, onChange: () => control }; build(control); return this; }
  addToggle(build) { const control = { setValue: () => control, onChange: () => control }; build(control); return this; }
  addSlider(build) { const control = { setLimits: () => control, setValue: () => control, setDynamicTooltip: () => control, onChange: () => control }; build(control); return this; }
  addButton(build) { const control = { setButtonText: text => { control.text = text; return control; }, onClick: action => { control.action = action; return control; } }; build(control); this.button = control; return this; }
}
const require = requireWithObsidian(import.meta.url, { Modal, Setting });
const { GuideService } = require("../plugins/orbit-personal/src/guide.js");
const { PersonalSettingsTab } = require("../plugins/orbit-personal/src/settings-tab.js");
const OrbitPersonalPlugin = require("../plugins/orbit-personal/src/plugin.js");
const { t } = require("../../orbit-core/runtime/i18n");

function fixture({ guide, tasks = [], active = null, manifests = ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-pdf"], enabled = manifests } = {}) {
  const saved = [];
  const app = {
    plugins: { manifests: Object.fromEntries(manifests.map(id => [id, { name: id.replace("orbit-", "Orbit ") }])), enabledPlugins: new Set(enabled) },
    commands: { commands: { "orbit-board:new-task": {}, "orbit-notify:open-inbox": {} }, executeCommandById: () => true },
    workspace: { getActiveFile: () => active },
  };
  const plugin = {
    app, disposed: false, settings: guide === undefined ? {} : { guide }, dialogs: new Set(), saved,
    async updateSettings(patch) { this.settings = { ...this.settings, ...patch }; saved.push(patch.guide); },
    workspaceService: { list: () => tasks }, openHistory: async () => {}, notifyError: error => { throw error; },
  };
  return plugin;
}
const settle = () => new Promise(resolve => setImmediate(resolve));

describe("the getting started guide", () => {
  it("opens by itself once, on the vault where Orbit in Obsidian Personal has just created its store, and never again after the person closes it", async () => {
    const plugin = fixture();
    const first = new GuideService(plugin);
    assert.equal(await first.check({ created: true }), true);
    assert.equal(first.status().value, "shown");
    assert.ok(first.modal?.isOpen);
    first.modal.close();
    await settle();
    assert.equal(first.status().value, "dismissed");
    assert.equal(first.modal, null);
    const later = new GuideService(plugin);
    assert.equal(await later.check({ created: true }), false);
    assert.equal(later.modal, null);
    assert.deepEqual(plugin.saved, ["shown", "dismissed"]);
  });

  it("stays closed on a vault that held Orbit in Obsidian Personal before, an update or a second device, and records that", async () => {
    const plugin = fixture();
    const guide = new GuideService(plugin);
    assert.equal(await guide.check({ created: false }), false);
    assert.equal(guide.modal, null);
    assert.equal(guide.status().value, "existing");
    assert.equal(await new GuideService(plugin).check({ created: true }), false, "a store made again later shows nothing");
    assert.equal(await guide.check({ created: true }), false, "and one start checks once");
  });

  it("opens again at the next start when it was never closed; an unload does not count as closing it", async () => {
    const plugin = fixture();
    const first = new GuideService(plugin);
    await first.check({ created: true });
    const modal = first.modal;
    plugin.disposed = true;
    first.dispose();
    await settle();
    assert.equal(modal.isOpen, false, "the unload closes it");
    assert.equal(plugin.settings.guide, "shown", "and records no decision");
    plugin.disposed = false;
    const next = new GuideService(plugin);
    assert.equal(await next.check({ created: false }), true, "it opens again");
    next.modal.close();
    await settle();
    assert.equal(plugin.settings.guide, "dismissed");
  });

  it("opens from the command and from the settings whatever was recorded, and a person's close records it as closed", async () => {
    const plugin = fixture({ guide: "existing" });
    plugin.guide = new GuideService(plugin);
    const commands = [];
    OrbitPersonalPlugin.prototype.registerCommands.call({ ...plugin, addCommand: command => commands.push(command), registerEvent() {}, app: { ...plugin.app, workspace: { on: () => ({}) } } });
    const command = commands.find(item => item.id === "open-guide");
    assert.ok(command, "the command exists");
    command.callback();
    assert.ok(plugin.guide.modal?.isOpen, "the command opens it");
    plugin.guide.modal.close();
    await settle();
    assert.equal(plugin.settings.guide, "dismissed");
    const container = { empty() {}, addClass() {}, createEl() { return {}; } };
    settings.length = 0;
    const tab = new PersonalSettingsTab(plugin.app, plugin);
    tab.containerEl = container;
    plugin.settings = { ...plugin.settings, language: "en", remindersEnabled: true, textWidthSlider: true, textWidthDefault: 0, textWidthSliderLength: 120 };
    tab.display();
    const row = settings.find(item => item.button);
    assert.ok(row, "the settings hold a button");
    assert.equal(row.name, t("Getting started"));
    row.button.action();
    assert.ok(plugin.guide.modal?.isOpen, "the settings open it");
    assert.equal(plugin.guide.open(), plugin.guide.modal, "a second request shows the same dialog");
  });

  it("opens in the main window even while another window is active", () => {
    const main = { document: { id: "main" } }, other = { document: { id: "other" } };
    main.activeWindow = other; main.activeDocument = other.document;
    const seen = [];
    globalThis.window = main;
    const before = opened.length;
    try {
      const guide = new GuideService(fixture());
      const open = Modal.prototype.open;
      Modal.prototype.open = function () { seen.push([main.activeWindow === main, main.activeDocument === main.document]); return open.call(this); };
      try { guide.open(); } finally { Modal.prototype.open = open; }
    } finally { delete globalThis.window; }
    assert.equal(opened.length, before + 1);
    assert.deepEqual(seen, [[true, true]]);
    assert.equal(main.activeWindow, other, "the active window is given back");
    assert.equal(main.activeDocument, other.document);
  });

  it("names the plugins that arrived and the first steps with what a person can do there", () => {
    const empty = new GuideService(fixture());
    assert.deepEqual(empty.arrived().map(item => item.id), ["orbit-personal", "orbit-board", "orbit-notify", "orbit-split-explorer", "orbit-pdf"]);
    assert.deepEqual(new GuideService(fixture({ enabled: ["orbit-personal", "orbit-board"] })).arrived().map(item => item.id), ["orbit-personal", "orbit-board"], "only what is enabled");
    const steps = empty.steps();
    assert.deepEqual(steps.map(step => step.id), ["task", "notify", "history", "agents"]);
    assert.deepEqual(steps.map(step => step.done), [false, null, null, null]);
    assert.deepEqual(steps.map(step => Boolean(step.action)), [true, true, false, false], "the history needs an open note");
    const note = { path: "Notes/Plan.md", extension: "md" };
    const withNote = new GuideService(fixture({ tasks: [{ id: "t1" }], active: note })).steps();
    assert.equal(withNote[0].done, true, "a task exists");
    assert.equal(Boolean(withNote[2].action), true);
    const banned = /\b(team|member|assignee|owner|author|mention|permission|decision|vote|maintainer|admin)s?\b/i;
    for (const text of [...steps.flatMap(step => [step.title, step.text, step.label || ""]), ...empty.arrived().map(item => item.text)]) assert.equal(banned.test(text), false, text);
  });
});
