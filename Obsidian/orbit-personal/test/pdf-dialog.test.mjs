import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { dialogApp, gate } from "./helpers/pdf-app.mjs";

describe("exporting from Orbit PDF's dialog", () => {
  it("asks for a place once although Export is pressed twice", async () => {
    const chosen = gate(), app = await dialogApp(["Set/One.md"], { save: () => chosen.opened });
    app.button("导出").click();
    app.button("导出").click();
    await app.settle(100);
    app.dialog.doExport();
    chosen.open({ canceled: false, filePath: app.at("Out/Result.pdf") });
    await app.settle(1000);
    assert.equal(app.asked.save.length, 1);
    assert.deepEqual((await app.read(app.at("Out/Result.pdf"))).notes, ["Set/One.md"]);
    await app.host.dispose();
  });

  it("asks in the window the person works in, also in a note's own window", async () => {
    const app = await dialogApp(["Set/One.md"], { save: async () => ({ canceled: true }) });
    app.button("导出").click();
    await app.settle(1000);
    app.host.dom.window.activeWindow = { electronWindow: "own window" };
    app.button("导出").click();
    await app.settle(1000);
    assert.deepEqual(app.asked.save, ["main window", "own window"]);
    await app.host.dispose();
  });

  it("is ready for another try after the save dialog is cancelled", async () => {
    const app = await dialogApp(["Set/One.md"], { save: async () => ({ canceled: true }) });
    app.button("导出").click();
    await app.settle(1000);
    assert.equal(app.plugin.dialogs.size, 1);
    assert.equal(app.button("导出").disabled, false);
    assert.equal(app.button("导出").classList.contains("is-loading"), false);
    await app.host.dispose();
  });

  it("counts a page range against the paper chosen a moment before Export", async () => {
    const app = await dialogApp();
    app.dialog.setRange("2-");
    app.select("A5", "A5");
    app.button("导出").click();
    await app.settle(1000);
    const result = await app.read(app.at("Out/Result.pdf"));
    assert.deepEqual([result.pageSize, result.pageRange], ["A5", "2-6"]);
    await app.host.dispose();
  });

  it("exports in the colors chosen while the preview was still being made", async () => {
    const printing = gate(), building = gate(), chosen = gate(), app = await dialogApp(["Set/One.md"], { save: () => chosen.opened });
    app.host.onBuild = () => building.opened;
    app.host.onPrint = async () => { app.host.onPrint = null; await printing.opened; };
    app.select("A5", "A5");
    await app.settle(400);
    app.button("深色").click();
    await app.settle(30);
    app.button("导出").click();
    await app.settle(40);
    printing.open();
    await app.settle(200);
    chosen.open({ canceled: false, filePath: app.at("Out/Result.pdf") });
    await app.settle(200);
    building.open();
    await app.settle(1000);
    assert.ok((await app.names(app.at("Out"))).includes("Result.pdf"), "the export was dropped");
    const result = await app.read(app.at("Out/Result.pdf"));
    assert.deepEqual([result.pageSize, result.theme], ["A5", "dark"]);
    assert.equal(app.plugin.dialogs.size, 0);
    await app.host.dispose();
  });

  it("shows no failure of a rendering that a newer one replaced", async () => {
    const app = await dialogApp(), first = gate();
    app.host.onBuild = async job => { if (job.builtFor === "dark") { await first.opened; throw new Error("The window is gone."); } };
    app.button("深色").click();
    await app.settle(100);
    app.button("与应用一致").click();
    await app.settle(1000);
    first.open();
    await app.settle(1000);
    assert.equal(app.root.querySelector(".st").hidden, true, app.root.querySelector(".st").textContent);
    assert.equal(app.button("导出").disabled, false);
    await app.host.dispose();
  });
});

describe("one PDF for each note from the dialog", () => {
  it("has no page range, because every note is exported whole", async () => {
    const app = await dialogApp(["Set/One.md", "Set/Two.md"]);
    app.dialog.setRange("2-3");
    app.button("每篇笔记一个 PDF").click();
    await app.settle(1000);
    assert.equal(app.root.querySelector(".rng").hidden, true);
    app.dialog.pickPage(2, false);
    assert.equal(app.dialog.pageRange, "");
    app.button("合并为一个 PDF").click();
    assert.equal(app.root.querySelector(".rng").hidden, false);
    await app.host.dispose();
  });

  it("stops after the note at hand when the dialog is closed, and says how many files there are", async () => {
    const app = await dialogApp(["Set/One.md", "Set/Two.md"]), printing = gate();
    app.button("每篇笔记一个 PDF").click();
    await app.settle(1000);
    app.host.onPrint = async () => { app.host.onPrint = null; await printing.opened; };
    app.button("导出").click();
    await app.settle(100);
    app.button("取消").click();
    printing.open();
    await app.settle(1000);
    assert.deepEqual(await app.names(app.at("Out")), ["One.pdf", "keep.txt"]);
    assert.ok(app.host.messages.some(text => text.includes("保存 1 个 PDF 文件")), app.host.messages.join(" | "));
    await app.host.dispose();
  });

  it("names the notes that could not be exported and keeps the files of the others", async () => {
    const app = await dialogApp(["Set/One.md", "Set/Two.md"]);
    app.button("每篇笔记一个 PDF").click();
    await app.settle(1000);
    app.host.onBuild = job => { if (job.files[0].path === "Set/One.md") throw new Error("Printing took too long."); };
    app.button("导出").click();
    await app.settle(1000);
    assert.deepEqual(await app.names(app.at("Out")), ["Two.pdf", "keep.txt"]);
    assert.ok(app.host.messages.some(text => text.includes("One") && text.includes("打印用时过长")), app.host.messages.join(" | "));
    await app.host.dispose();
  });
});

describe("the temporary files of the preview", () => {
  it("go when Obsidian reloads or quits while the dialog is open", async () => {
    const app = await dialogApp(), folder = app.dialog.tmpDir;
    assert.ok(app.host.disk.fs.existsSync(folder));
    app.host.dom.window.dispatchEvent(new app.host.dom.window.Event("pagehide"));
    assert.equal(app.host.disk.fs.existsSync(folder), false);
    await app.host.dispose();
  });
});
