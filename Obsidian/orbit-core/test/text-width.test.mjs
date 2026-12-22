import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createObsidian } from "../../orbit-testkit/obsidian.mjs";

async function setup(t, { settings = {}, stored = null } = {}) {
  const host = createObsidian();
  const { app, obsidian, dom, clock } = host;
  const saved = [], forbidden = [];
  const plugin = new obsidian.Plugin(app, { id: "text-width" });
  Object.assign(plugin, {
    settings: { textWidthSlider: true, textWidthDefault: 0, textWidthSliderLength: 100, ...settings },
    localValue: () => stored,
    saveLocalValue: (key, value) => saved.push([key, value]),
    saveData: () => forbidden.push("saveData"),
    saveSettings: () => forbidden.push("saveSettings"),
  });
  t.after(async () => { plugin.unload(); await host.dispose(); });
  await plugin.load();
  const { TextWidth } = host.sandbox().source("orbit-core/ui/text-width.js");
  const width = new TextWidth(plugin);
  width.load();
  const event = (target, type) => target.dispatchEvent(new dom.window.Event(type, { bubbles: true }));
  return { doc: dom.document, clock, event, width, saved, forbidden };
}

describe("text width slider", async t => {
  it("sliding applies the width within the frame and stores it only when the slider is released", async t => {
    const { doc, clock, event, width, saved } = await setup(t);
    width.input.value = "40";
    event(width.input, "input");
    clock.frameSync();
    assert.equal(doc.body.style.getPropertyValue("--file-line-width"), "1100px");
    assert.equal(doc.body.style.getPropertyValue("--line-width"), "1100px");
    assert.deepEqual(saved, []);
    width.input.value = "45";
    event(width.input, "input");
    width.input.value = "50";
    event(width.input, "input");
    clock.frameSync();
    assert.equal(doc.body.style.getPropertyValue("--file-line-width"), "1200px");
    event(width.input, "change");
    assert.deepEqual(saved, [["orbit-text-width", 50]]);
  });

  it("the device width lives in local storage, never in data.json", async t => {
    const { width, saved, forbidden } = await setup(t);
    width.set(30);
    width.reset();
    assert.deepEqual(saved, [["orbit-text-width", 30], ["orbit-text-width", null]]);
    assert.deepEqual(forbidden, []);
  });

  it("while a device never moved its slider and the default is 0, nothing is set on the page", async t => {
    const { doc } = await setup(t);
    assert.equal(doc.body.style.getPropertyValue("--file-line-width"), "");
    assert.equal(doc.body.style.getPropertyValue("--line-width"), "");
  });
});
