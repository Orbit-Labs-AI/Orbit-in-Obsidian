import assert from "node:assert/strict";
import test from "node:test";
import { FakeElement, installGlobals } from "./fake-dom.mjs";
import { loadPlugin } from "./load-plugin.mjs";

class FakeSetting {
  static toggles = new Map();

  constructor(containerEl) {
    this.settingEl = containerEl.createDiv();
    this.nameEl = this.settingEl.createDiv();
  }

  setName(name) { this.name = name; return this; }
  setDesc() { return this; }
  setHeading() { return this; }
  setDisabled() { return this; }
  addToggle(build) {
    const control = { setValue: () => control, onChange: (handler) => { FakeSetting.toggles.set(this.name, handler); return control; } };
    build(control);
    return this;
  }
  addSlider(build) {
    const control = { setLimits: () => control, setValue: () => control, setDynamicTooltip: () => control, onChange: () => control };
    build(control);
    return this;
  }
  addDropdown(build) {
    const control = { addOptions: () => control, setValue: () => control, setDisabled: () => control, onChange: () => control };
    build(control);
    return this;
  }
  addButton(build) {
    const control = { setButtonText: () => control, setWarning: () => control, onClick: () => control };
    build(control);
    return this;
  }
}

test("turning short links on paste on or off re-renders no card", () => {
  const restore = installGlobals();
  try {
    const { TweetCardSettingTab, DEFAULTS, STRINGS } = loadPlugin(["TweetCardSettingTab", "DEFAULTS", "STRINGS"], { host: { Setting: FakeSetting } });
    let refreshes = 0, saves = 0;
    const plugin = {
      hydrated: true,
      settings: { ...DEFAULTS },
      offline: false,
      store: { entries: new Map() },
      app: {},
      teamSettings: () => null,
      identityLanguage: () => "en",
      saveSettings: () => { saves += 1; },
      applySettings() {},
      restyle() {},
      refreshViews: () => { refreshes += 1; },
    };
    const tab = new TweetCardSettingTab({}, plugin);
    tab.containerEl = new FakeElement("div");
    tab.display();
    FakeSetting.toggles.get(STRINGS.en.pasteLinks)(false);
    assert.equal(saves, 1);
    assert.equal(refreshes, 0);
  } finally {
    restore();
  }
});
