import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { loadOrbitModule } from "./helpers/kit-dom.mjs";
import { createControlsEnvironment } from "./helpers/controls-dom.mjs";

const settle = () => new Promise(resolve => setImmediate(resolve));

function withObsidianHelpers(env) {
  const proto = Object.getPrototypeOf(env.doc.body);
  if (Object.hasOwn(proto, "createEl")) return env;
  Object.assign(proto, {
    createEl(tag, { cls, text } = {}) {
      const node = env.doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined) node.textContent = String(text);
      this.appendChild(node);
      return node;
    },
    createDiv(options) { return this.createEl("div", options); },
    createSpan(options) { return this.createEl("span", options); },
    empty() { for (const child of [...this.childNodes]) this.removeChild(child); },
    setText(text) { this.textContent = String(text); },
    addClass(...names) { this.classList.add(...names); },
    removeClass(...names) { this.classList.remove(...names); },
  });
  return env;
}

function obsidianStubs(env, { locale = "en" } = {}) {
  class TAbstractFile {}
  class TFile extends TAbstractFile {}
  class TFolder extends TAbstractFile {
    isRoot() { return this.path === "/"; }
  }
  class ButtonComponent {
    constructor(parent) {
      this.buttonEl = parent.createEl("button");
      this.clicks = [];
      this.buttonEl.addEventListener("click", () => { for (const handler of this.clicks) handler(); });
    }
    setButtonText(text) { this.buttonEl.textContent = text; return this; }
    setCta() { return this; }
    setWarning() { return this; }
    setDisabled(disabled) { this.buttonEl.disabled = disabled; return this; }
    onClick(handler) { this.clicks.push(handler); return this; }
  }
  class Setting {
    constructor(parent) {
      this.settingEl = parent.createDiv({ cls: "setting-item" });
      this.nameEl = this.settingEl.createDiv({ cls: "setting-item-name" });
      this.descEl = this.settingEl.createDiv({ cls: "setting-item-description" });
      this.controlEl = this.settingEl.createDiv({ cls: "setting-item-control" });
    }
    setName(text) { this.nameEl.textContent = text; return this; }
    setDesc(text) { this.descEl.textContent = text; return this; }
    setClass(name) { this.settingEl.classList.add(name); return this; }
    addButton(build) { build(new ButtonComponent(this.controlEl)); return this; }
  }
  class SettingGroup {
    constructor(parent) { this.groupEl = parent.createDiv({ cls: "setting-group" }); }
    setHeading(text) { this.groupEl.createDiv({ cls: "setting-group-heading", text }); return this; }
    addSetting(build) { build(new Setting(this.groupEl)); return this; }
  }
  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = env.doc.body.createDiv({ cls: "modal" });
      this.titleEl = this.modalEl.createDiv({ cls: "modal-title" });
      this.contentEl = this.modalEl.createDiv({ cls: "modal-content" });
    }
    open() { this.onOpen(); }
    close() { this.onClose(); this.modalEl.remove(); }
  }
  class AbstractInputSuggest {
    constructor(app, inputEl) { this.app = app; this.inputEl = inputEl; this.closed = 0; }
    close() { this.closed++; }
    setValue(value) { this.value = value; }
  }
  class PluginSettingTab {
    constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = env.doc.body.createDiv(); }
  }
  return {
    TAbstractFile, TFile, TFolder, Setting, SettingGroup, Modal, AbstractInputSuggest, PluginSettingTab,
    ItemView: class {},
    debounce: fn => Object.assign(fn, { cancel() {}, run() {} }),
    normalizePath: path => path,
    moment: { locale: () => locale },
  };
}

function entry(index, extra = {}) {
  return { v: 1, id: `${index}-aaaaaa-0`, time: new Date(Date.UTC(2026, 10, 1, 9, index)).toISOString(), device: "aaaaaa", type: "rules", changes: [], ...extra };
}

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

describe("split-explorer kit text", () => {
  it("the kit's own words follow Split View's language from the first use of the loading kit, and loading the strings sets up no kit text", () => {
    const env = withObsidianHelpers(createControlsEnvironment());
    const obsidian = obsidianStubs(env);
    const i18n = loadOrbitModule("runtime/i18n.js");
    const strings = loadOrbitModule("split-explorer/strings-core.js", { obsidian, modules: { "../runtime/i18n": i18n } });
    strings.setLanguage("zh");
    assert.equal(i18n.t("Retry"), "Retry");
    const modals = loadOrbitModule("split-explorer/modals.js", { obsidian, modules: { "../runtime/i18n": i18n, "./strings-core": strings } });
    modals.loadingKit();
    assert.equal(i18n.t("Retry"), "重试");
    strings.setLanguage("en");
    assert.equal(i18n.t("Retry"), "Retry");
  });
});

describe("split-explorer path suggestions", () => {
  it("the path suggester reads the vault's paths once while the member types, and suggests the 30 shortest matches in name order", () => {
    const env = withObsidianHelpers(createControlsEnvironment());
    const obsidian = obsidianStubs(env);
    const { PathSuggest } = loadOrbitModule("split-explorer/modals.js", { obsidian });
    const root = Object.assign(new obsidian.TFolder(), { path: "/", name: "" });
    const items = [root];
    for (let index = 0; index < 400; index++) items.push(Object.assign(new obsidian.TFile(), { path: `Notes/${"x".repeat(index % 17)}Plan ${index}.md` }));
    let listings = 0;
    const app = { vault: { getAllLoadedFiles: () => { listings++; return items; } } };
    const suggest = new PathSuggest(app, env.doc.createElement("input"), () => {});
    const expected = query => items
      .filter(item => item !== root && item.path.toLowerCase().includes(query.toLowerCase()))
      .sort((a, b) => a.path.length - b.path.length || a.path.localeCompare(b.path))
      .slice(0, 30);
    for (const query of ["p", "pl", "pla", "plan 1", "PLAN 12"]) assert.deepEqual(suggest.getSuggestions(query), expected(query), query);
    assert.equal(listings, 1);
    suggest.close();
    assert.equal(suggest.closed, 1);
    suggest.getSuggestions("plan");
    assert.equal(listings, 2, "a new typing session lists the vault again");
  });
});

describe("split-explorer history window", () => {
  it("the history window shows its frame and a skeleton at once, then the entries, and draws nothing after it closes", async () => {
    const env = withObsidianHelpers(createControlsEnvironment());
    const obsidian = obsidianStubs(env);
    const { HistoryModal } = loadOrbitModule("split-explorer/modals.js", { obsidian });
    const load = deferred();
    const plugin = {
      settings: { history: true },
      historyViews: new Set(),
      historyReadFailed: false,
      loadHistory: () => load.promise,
      renderEntries: (add, listed) => { for (const item of listed) add(setting => setting.setName(item.id)); },
      promptSnapshot: () => {},
    };
    const modal = new HistoryModal({}, plugin);
    modal.open();
    const list = modal.contentEl.querySelector(".split-explorer-history-list");
    assert.ok(modal.contentEl.querySelector(".setting-item"), "the save row is there before the history loads");
    assert.ok(list.querySelector(".orbit-ui-skeleton"), "a skeleton stands in for the entries");
    load.resolve([entry(1), entry(2), entry(3, { type: "rename", from: "a", to: "b" })]);
    await settle();
    assert.equal(list.querySelector(".orbit-ui-skeleton"), null);
    assert.deepEqual(list.querySelectorAll(".setting-item-name").map(node => node.textContent), ["1-aaaaaa-0", "2-aaaaaa-0"]);
    const late = deferred();
    plugin.loadHistory = () => late.promise;
    for (const redraw of plugin.historyViews) redraw();
    modal.close();
    assert.equal(plugin.historyViews.size, 0);
    late.resolve([entry(9)]);
    await settle();
    assert.equal(modal.contentEl.childNodes.length, 0);
  });

  it("a newer history request owns the list, so an older load that finishes later never replaces it", async () => {
    const env = withObsidianHelpers(createControlsEnvironment());
    const obsidian = obsidianStubs(env);
    const { HistoryModal } = loadOrbitModule("split-explorer/modals.js", { obsidian });
    const first = deferred();
    const second = deferred();
    const loads = [first.promise, second.promise];
    const plugin = {
      settings: { history: true }, historyViews: new Set(), historyReadFailed: false,
      loadHistory: () => loads.shift(),
      renderEntries: (add, listed) => { for (const item of listed) add(setting => setting.setName(item.id)); },
    };
    const modal = new HistoryModal({}, plugin);
    modal.open();
    for (const redraw of plugin.historyViews) redraw();
    second.resolve([entry(2)]);
    await settle();
    first.resolve([entry(1)]);
    await settle();
    const names = modal.contentEl.querySelector(".split-explorer-history-list").querySelectorAll(".setting-item-name").map(node => node.textContent);
    assert.deepEqual(names, ["2-aaaaaa-0"]);
    modal.close();
  });
});

describe("split-explorer settings history", () => {
  it("the Recent changes group shows a skeleton until the history loads, updates in place when the history changes, and stops when the tab hides", async () => {
    const env = withObsidianHelpers(createControlsEnvironment());
    const obsidian = obsidianStubs(env);
    const { SplitExplorerSettingTab } = loadOrbitModule("split-explorer/settings-tab.js", { obsidian });
    const first = deferred();
    const plugin = {
      settings: { history: true },
      historyViews: new Set(),
      historyReadFailed: false,
      loadHistory: () => first.promise,
      renderEntries: (add, listed) => { for (const item of listed) add(setting => setting.setName(item.id)); },
      promptSnapshot: () => {},
      settleGit: () => {},
    };
    const tab = new SplitExplorerSettingTab({}, plugin);
    const container = env.doc.body.createDiv();
    tab.renderHistory(container);
    const recent = container.querySelector(".split-explorer-recent");
    assert.ok(recent.querySelector(".orbit-ui-skeleton"));
    first.resolve([entry(1), entry(2)]);
    await settle();
    assert.equal(recent.querySelector(".orbit-ui-skeleton"), null);
    assert.deepEqual(recent.querySelectorAll(".setting-item-name").map(node => node.textContent), ["1-aaaaaa-0", "2-aaaaaa-0"]);
    plugin.loadHistory = async () => [entry(3), entry(1), entry(2)];
    for (const redraw of plugin.historyViews) redraw();
    await settle();
    assert.equal(recent.querySelector(".orbit-ui-skeleton"), null, "a quiet refresh shows no skeleton over the list");
    assert.deepEqual(recent.querySelectorAll(".setting-item-name").map(node => node.textContent), ["3-aaaaaa-0", "1-aaaaaa-0", "2-aaaaaa-0"]);
    const late = deferred();
    plugin.loadHistory = () => late.promise;
    for (const redraw of plugin.historyViews) redraw();
    tab.hide();
    assert.equal(plugin.historyViews.size, 0);
    late.resolve([entry(9)]);
    await settle();
    assert.deepEqual(recent.querySelectorAll(".setting-item-name").map(node => node.textContent), ["3-aaaaaa-0", "1-aaaaaa-0", "2-aaaaaa-0"]);
  });
});

describe("split-explorer settings actions", () => {
  it("a draft's Save button is pressed at once, refuses a second click while saving, and a failed save releases it and keeps the draft", async () => {
    const env = withObsidianHelpers(createControlsEnvironment());
    const obsidian = obsidianStubs(env);
    const { SplitExplorerSettingTab } = loadOrbitModule("split-explorer/settings-tab.js", { obsidian });
    const save = deferred();
    let saves = 0;
    const reports = [];
    const plugin = {
      historyViews: new Set(),
      report: (...args) => reports.push(args),
      saveRulesEdit: () => { saves++; return save.promise; },
    };
    const tab = new SplitExplorerSettingTab({}, plugin);
    let displays = 0;
    tab.display = () => { displays++; };
    const parent = env.doc.body.createDiv();
    const setting = new obsidian.Setting(parent);
    setting.addTextArea = build => build({ setValue() { return this; }, onChange(handler) { this.change = handler; setting.change = handler; return this; }, inputEl: {} });
    tab.draftArea(setting, "vault", "/A\n", 8);
    setting.change("/A\n/B");
    const button = parent.querySelectorAll("button")[0];
    button.click();
    assert.equal(button.getAttribute("aria-disabled"), "true");
    button.click();
    assert.equal(saves, 1);
    save.resolve(Promise.reject(new Error("disk full")));
    await settle();
    await settle();
    assert.equal(button.getAttribute("aria-disabled"), null);
    assert.equal(displays, 1);
    assert.deepEqual(tab.drafts.vault, { value: "/A\n/B", before: "/A\n" });
    assert.equal(reports.length, 1);
    assert.equal(reports[0][1], "settings.action");
  });
});
