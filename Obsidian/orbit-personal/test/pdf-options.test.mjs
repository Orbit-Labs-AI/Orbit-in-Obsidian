import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { dialogApp } from "./helpers/pdf-app.mjs";

describe("the options of Orbit PDF's dialog", () => {
  it("shows one custom width in both places that ask for it, and the width in use after a value out of range", async () => {
    const app = await dialogApp();
    app.select("Custom", "Custom");
    const [inBoth, alone] = [...app.root.querySelectorAll('input[type="number"]')].filter(node => node.min === "30" && node.max === "3000");
    app.type(inBoth, "120");
    app.select("Single", "Single");
    assert.deepEqual([app.dialog.s.customWidth, alone.value], [120, "120"]);
    app.type(alone, "2");
    alone.dispatchEvent(new app.host.dom.window.Event("change", { bubbles: true }));
    assert.deepEqual([app.dialog.s.customWidth, alone.value], [30, "30"]);
    await app.host.dispose();
  });

  it("fills the scale's track up to its thumb", async () => {
    const app = await dialogApp(["Set/One.md"], { settings: { scale: 115 } }), slider = app.root.querySelector('input[type="range"]');
    assert.equal(slider.style.getPropertyValue("--slider-fill-ratio"), "0.5");
    app.type(slider, "200");
    assert.equal(slider.style.getPropertyValue("--slider-fill-ratio"), "1");
    await app.host.dispose();
  });
});
