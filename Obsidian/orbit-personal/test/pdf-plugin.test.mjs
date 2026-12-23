import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { pdfApp } from "./helpers/pdf-app.mjs";

const NOTES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n", "Set/Sub/One.md": "# One again\n" };

describe("Orbit PDF beside Obsidian and other plugins", () => {
  it("leaves Obsidian's own export alone after it is turned off, also when another plugin wrapped the export in between", async () => {
    const world = await pdfApp({ files: NOTES }), { prototype } = world.MarkdownView, opened = [];
    world.plugin.openDialog = files => opened.push(files.length);
    const replaced = prototype.printToPdf;
    prototype.printToPdf = function () { return replaced.apply(this, arguments); };
    new world.MarkdownView(world.file("Set/One.md")).printToPdf();
    assert.deepEqual([opened.length, world.host.builtinExports ?? 0], [1, 0]);
    await world.host.unload("orbit-pdf");
    new world.MarkdownView(world.file("Set/One.md")).printToPdf();
    assert.deepEqual([opened.length, world.host.builtinExports], [1, 1]);
    await world.host.dispose();
  });

  it("names its commands in the chosen language although Orbit in Obsidian Personal starts after it", async () => {
    const world = await pdfApp({ files: NOTES });
    world.host.dom.window.localStorage.setItem("language", "zh");
    world.host.app.workspace.trigger("orbit-language:changed");
    assert.match(world.host.app.commands.commands["orbit-pdf:export"].name, /将当前笔记导出为 PDF$/);
    world.host.app.plugins.plugins["orbit-personal"] = { settings: { language: "en" } };
    world.host.app.workspace.trigger("orbit-personal:loaded");
    assert.match(world.host.app.commands.commands["orbit-pdf:export"].name, /Export the current note to PDF$/);
    delete world.host.app.plugins.plugins["orbit-personal"];
    await world.host.dispose();
  });
});
