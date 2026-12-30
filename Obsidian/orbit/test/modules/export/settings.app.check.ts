// The two settings of the export in the real Obsidian, over what orbit-pdf had stored: node test/modules/export/settings.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, shows, walk } from "../../e2e/hand.ts";

const { shots } = appCheckArgs();
const oldCss = "h1 { color: teal }", css = "h1 { color: crimson }";
const session = await openOrbitApp({
  name: "export-settings", deadlineMs: 170_000,
  seedFiles: { "Alpha.md": "# Alpha\n\nA note.\n", ".obsidian/plugins/orbit-pdf/data.json": JSON.stringify({ replaceBuiltin: false, customCss: oldCss, pageSize: "A5" }) },
});
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, ""));
const ready = () => hand.until("the export runs", () => (window as any).app?.plugins?.plugins?.orbit?.exportPdf && (window as any).app.commands.commands["orbit:export.run-word"]);
const said = (words: string) => [...document.querySelectorAll<HTMLElement>(".setting-item")].some(one => one.innerText.replace(/\s+/g, " ").includes(words));
const found = (name: string, what: string) => { const text = (document.querySelector<HTMLElement>(".orbit-setting-find-results")?.innerText ?? "").replace(/\s+/g, " "); return text.includes(name) && text.includes(what); };
const switchOf = (name: string) => [...document.querySelectorAll<HTMLElement>("button[role=switch]")].find(one => { const id = one.getAttribute("aria-labelledby"); return !!id && document.getElementById(id)?.textContent?.trim() === name; }) ?? null;
const switchIs = (name: string, on: boolean) => { const one = [...document.querySelectorAll<HTMLElement>("button[role=switch]")].find(item => { const id = item.getAttribute("aria-labelledby"); return !!id && document.getElementById(id)?.textContent?.trim() === name; }); return !!one && (one.getAttribute("aria-checked") === "true") === on; };
const intoField = (name: string) => {
  const field = [...document.querySelectorAll<HTMLTextAreaElement>("textarea")].find(one => { const id = one.getAttribute("aria-labelledby"); return !!id && document.getElementById(id)?.textContent?.trim() === name; });
  if (!field) return false;
  field.focus();
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "");
  field.dispatchEvent(new Event("input", { bubbles: true }));
  return true;
};
const close = () => hand.run(() => { (window as any).app.setting.close(); });
const values = () => hand.run(() => { const { replaceBuiltin, customCss, pageSize } = (window as any).app.plugins.plugins.orbit.exportPdf.settings; return [replaceBuiltin, customCss, pageSize]; });
const open = (page?: string) => hand.run(async page => { const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.open"), page ? { page } : {}); }, page ?? null);
const search = async (words: string) => {
  await hand.run(() => {
    const field = document.querySelector<HTMLInputElement>(".orbit-setting-find input")!;
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await hand.type(words);
};
/** A choice in the slip carries a line of its own when it is the default. */
const menu = async () => {
  await hand.run(async () => { const { app } = window as any; await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath("Alpha.md")); });
  await hand.until("the note stands", () => document.querySelector(".workspace-leaf.mod-active .view-action[aria-label='More options'], .workspace-leaf.mod-active .view-action[aria-label='更多选项']"));
  await hand.run(() => { document.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-action[aria-label='More options'], .workspace-leaf.mod-active .view-action[aria-label='更多选项']")!.click(); });
  await hand.until("the menu stands", () => document.querySelector(".menu .menu-item"));
  return hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu .menu-item-title")].map(one => one.innerText.trim()).filter(words => words.includes("PDF") || /^(Export|导出)…$/.test(words)));
};
const dialogs = () => hand.run(() => ({ orbit: document.querySelectorAll(".orbit-dialog").length, own: document.querySelectorAll(".modal-container .modal").length }));
const leave = async () => { await hand.key("Escape", "Escape", 27); await hand.until("the dialog is gone", () => !document.querySelector(".modal-container .modal, .orbit-dialog")); };
const chooses = async (picture: string, entry: string, orbit: boolean) => {
  await hand.press("the entry", entry);
  await hand.until("a dialog stands", () => document.querySelector(".modal-container .modal, .orbit-dialog"));
  await new Promise(done => setTimeout(done, 1200));
  await hand.picture(picture);
  assert.deepEqual(await dialogs(), { orbit: orbit ? 1 : 0, own: orbit ? 0 : 1 });
  await leave();
};
const builtin = async (orbit: boolean) => {
  await hand.run(() => { (window as any).app.commands.executeCommandById("workspace:export-pdf"); });
  await hand.until("a dialog stands", () => document.querySelector(".modal-container .modal, .orbit-dialog"));
  assert.deepEqual(await dialogs(), { orbit: orbit ? 1 : 0, own: orbit ? 0 : 1 });
  await leave();
};

await walk(session, hand, "export-settings", ready, [
  ["uses the earlier PDF layout before any Orbit setting has been saved, and shows the Orbit choices the export uses", async () => {
    await hand.run(async () => { const { vault } = (window as any).app; vault.setConfig("nativeMenus", false); const { orbit } = (window as any).app.plugins.plugins.orbit.running; await orbit.me.call(orbit.named("config.update"), { set: { "system.module-guides": false }, for: "device" }); });
    await hand.until("the last options are read", () => (window as any).app.plugins.plugins.orbit.exportPdf.settings.pageSize === "A5");
    assert.deepEqual(await values(), [true, "", "A5"]);
  }],
  ["Orbit has one entry under Community plugins", async () => {
    await open();
    await hand.until("the pages stand", said, "Features");
    const entries = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".vertical-tab-nav-item")].map(one => one.innerText.trim()).filter(words => words.includes("Orbit")));
    assert.deepEqual(entries, ["Orbit in Obsidian"]);
    await hand.picture("1-one-entry");
  }],
  ["both settings are found in English", async () => {
    await search("pdf export uses obsidian default");
    await hand.until("the first is found", found, "Replace built-in PDF export", "on this device to Orbit's export dialog");
    await hand.picture("2-find-replace-en");
    await search("css for pdf");
    await hand.until("the second is found", found, "Extra CSS for PDF export", "Custom CSS rules applied after Orbit's built-in print styles");
    await hand.picture("3-find-css-en");
    await close();
  }],
  ["before any Orbit setting is saved, Orbit's default takes over the built-in entry and both exports open Orbit's dialog", async () => {
    assert.deepEqual((await menu()).sort(), ["Export to PDF...", "Export…"].sort());
    await hand.picture("4-menu-on-en");
    await chooses("5-dialog-on-en", "Export to PDF...", true);
    await builtin(true);
  }],
  ["switched off and back on on the page, without a restart: every change follows at once", async () => {
    for (const [on, page, dialog] of [[false, "6-page-off-en", "6b-dialog-off-en"], [true, "7-page-on-en", "7b-dialog-on-en"]] as const) {
      await open("writing");
      await hand.until("the switch stands before the press", switchIs, "Replace built-in PDF export", !on);
      await hand.reach("the switch", switchOf, "Replace built-in PDF export");
      await hand.until("the switch shows it", switchIs, "Replace built-in PDF export", on);
      await hand.until("the export has it", (on: boolean) => (window as any).app.plugins.plugins.orbit.exportPdf.settings.replaceBuiltin === on, on);
      await hand.picture(page);
      await close();
      assert.equal((await menu()).length, 2);
      await chooses(dialog, "Export to PDF...", on);
      await builtin(on);
    }
  }],
  ["the CSS is changed in its field and counts at once", async () => {
    await open();
    await search("css for pdf");
    await hand.until("the field stands", intoField, "Extra CSS for PDF export");
    await hand.picture("8-css-field-en");
    await hand.type(css);
    await hand.run(() => { (document.activeElement as HTMLElement).blur(); });
    await hand.until("the export has it", (css: string) => (window as any).app.plugins.plugins.orbit.exportPdf.settings.customCss === css, css);
    await close();
  }],
  ["both are there after a restart in Chinese, and are found there", async () => {
    await hand.run(() => { localStorage.setItem("language", "zh"); });
    await session.relaunch();
    await ready();
    await hand.until("the choices are read", (css: string) => (window as any).app.plugins.plugins.orbit.exportPdf.settings.customCss === css, css);
    assert.deepEqual(await values(), [true, css, "A5"]);
    await hand.run(() => { (window as any).app.changeTheme("obsidian"); });
    await open();
    await search("导出 PDF 还是旧的样式");
    await hand.until("the first is found", found, "Orbit 的 PDF 导出", "命令打开 Orbit 的导出弹窗");
    await hand.picture("9-find-replace-zh");
    await search("PDF 导出附加样式");
    await hand.until("the second is found", found, "PDF 导出附加样式", "添加仅在导出 PDF 时生效的自定义 CSS 规则");
    await hand.picture("10-find-css-zh");
  }],
  ["switched back in the results, Obsidian has its own export again", async () => {
    await search("Orbit 的 PDF 导出");
    await hand.reach("the switch", switchOf, "Orbit 的 PDF 导出");
    await hand.until("the export has it", () => (window as any).app.plugins.plugins.orbit.exportPdf.settings.replaceBuiltin === false);
    await close();
    const entries = await menu();
    assert.equal(entries.length, 2, entries.join());
    assert.ok(entries.includes("导出…"));
    await hand.picture("11-menu-off-zh");
    await chooses("12-dialog-off-zh", entries.find(words => words !== "导出…")!, false);
  }],
  ["the old file is as it was", async () => {
    const { readFile } = await import("node:fs/promises");
    assert.deepEqual(JSON.parse(await readFile(join(session.vault, ".obsidian/plugins/orbit-pdf/data.json"), "utf8")), { replaceBuiltin: false, customCss: oldCss, pageSize: "A5" });
    assert.ok(!await hand.run(shows, "undefined"));
  }],
]);
