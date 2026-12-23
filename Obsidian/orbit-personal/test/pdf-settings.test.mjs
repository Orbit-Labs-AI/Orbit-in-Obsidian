import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pdfApp } from "./helpers/pdf-app.mjs";

const NOTES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n", "Set/Sub/One.md": "# One again\n" };

describe("Orbit PDF's settings file", () => {
  it("starts with the options in use when the settings file cannot be read, keeps a copy of the file and writes no options over it after an export", async () => {
    const world = await pdfApp({ files: NOTES, storedSettings: '{"pageSize":"A5","customCss":"h1{color:red}' });
    assert.equal(world.plugin.settings.pageSize, "A4");
    await world.plugin.rememberSettings({ ...world.plugin.settings, pageSize: "A3" }, world.at("Set"));
    assert.equal(world.host.disk.text(world.dataPath), '{"pageSize":"A5","customCss":"h1{color:red}');
    const kept = (await world.names(world.at(".obsidian/plugins/orbit-pdf"))).filter(name => name.startsWith("data.unreadable-"));
    assert.equal(kept.length, 1);
    await world.host.dispose();
  });

  it("goes on with an export whose options could not be saved and says so", async () => {
    const world = await pdfApp({ files: NOTES, settings: { pageSize: "A4" } });
    world.host.disk.faults.fail("writes", { path: world.dataPath, code: "ENOSPC", times: 9 });
    await world.plugin.rememberSettings({ ...world.plugin.settings, pageSize: "A3" }, world.at("Set"));
    assert.ok(world.host.messages.some(text => text.includes("设置没有保存")), world.host.messages.join(" | "));
    assert.equal(world.plugin.settings.pageSize, "A3");
    await world.host.dispose();
  });

  it("takes over options that another device or a sync tool wrote while Obsidian was open", async () => {
    const world = await pdfApp({ files: NOTES, settings: { pageSize: "A4", customCss: "" } });
    await world.plugin.saveData({ pageSize: "Legal", customCss: "p{color:blue}", unknown: 1 });
    await world.plugin.onExternalSettingsChange();
    assert.equal(world.plugin.settings.pageSize, "Legal");
    assert.equal(world.plugin.settings.customCss, "p{color:blue}");
    assert.equal(Object.hasOwn(world.plugin.settings, "unknown"), false);
    await world.host.dispose();
  });

  it("replaces a stored option of the wrong kind by its default", async () => {
    const world = await pdfApp({ files: NOTES, settings: { pageSize: "A5", customCss: null, scale: "wide", outline: "yes" } });
    const { DEFAULT_SETTINGS } = world.plugin.internals;
    assert.deepEqual([world.plugin.settings.pageSize, world.plugin.settings.customCss, world.plugin.settings.scale, world.plugin.settings.outline], ["A5", "", DEFAULT_SETTINGS.scale, true]);
    await world.host.dispose();
  });
});
