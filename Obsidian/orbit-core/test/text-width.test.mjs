import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";

import { createEnvironment, loadOrbitModule } from "./helpers/kit-dom.mjs";

function obsidianHelpers(env, node) {
  node.addClass = name => node.classList.add(name);
  node.setText = text => { node.textContent = String(text); };
  node.createSpan = ({ cls = "", attr = {} } = {}) => node.createEl("span", { cls, attr });
  node.createEl = (tag, { cls = "", attr = {} } = {}) => {
    const child = env.element(tag, { parent: node, className: cls, attributes: attr });
    return obsidianHelpers(env, child);
  };
  return node;
}

function fakePlugin(env, { settings = {}, stored = null } = {}) {
  const saved = [];
  const forbidden = [];
  const plugin = {
    app: { workspace: { on: () => ({}), getLeavesOfType: () => [], getActiveFile: () => null, iterateAllLeaves() {} }, metadataCache: { getFileCache: () => null } },
    settings: { textWidthSlider: true, textWidthDefault: 0, textWidthSliderLength: 100, ...settings },
    localValue: () => stored,
    saveLocalValue: (key, value) => saved.push([key, value]),
    saveData: () => forbidden.push("saveData"),
    saveSettings: () => forbidden.push("saveSettings"),
    addStatusBarItem: () => obsidianHelpers(env, env.element("div")),
    registerDomEvent: (target, type, listener) => target.addEventListener(type, listener),
    registerEvent() {},
    register() {},
  };
  return { plugin, saved, forbidden };
}

let previousDocument;
function setup(options) {
  const env = createEnvironment();
  previousDocument = globalThis.document;
  globalThis.document = env.doc;
  const module = loadOrbitModule("ui/text-width.js", { obsidian: { setIcon() {}, Notice: class {} } });
  const fake = fakePlugin(env, options);
  const width = new module.TextWidth(fake.plugin);
  width.load();
  return { env, width, ...fake };
}

afterEach(() => {
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
});

describe("text width slider", () => {
  it("sliding applies the width within the frame and stores it only when the slider is released", () => {
    const { env, width, saved } = setup();
    width.input.value = "40";
    env.event(width.input, "input");
    env.flushFrames();
    assert.equal(env.doc.body.style.getPropertyValue("--file-line-width"), "1100px");
    assert.equal(env.doc.body.style.getPropertyValue("--line-width"), "1100px");
    assert.deepEqual(saved, []);
    width.input.value = "45";
    env.event(width.input, "input");
    width.input.value = "50";
    env.event(width.input, "input");
    env.flushFrames();
    assert.equal(env.doc.body.style.getPropertyValue("--file-line-width"), "1200px");
    env.event(width.input, "change");
    assert.deepEqual(saved, [["orbit-text-width", 50]]);
  });

  it("the device width lives in local storage, never in data.json", () => {
    const { width, saved, forbidden } = setup();
    width.set(30);
    width.reset();
    assert.deepEqual(saved, [["orbit-text-width", 30], ["orbit-text-width", null]]);
    assert.deepEqual(forbidden, []);
  });

  it("while a device never moved its slider and the default is 0, nothing is set on the page", () => {
    const { env } = setup();
    assert.equal(env.doc.body.style.getPropertyValue("--file-line-width"), "");
    assert.equal(env.doc.body.style.getPropertyValue("--line-width"), "");
  });
});
