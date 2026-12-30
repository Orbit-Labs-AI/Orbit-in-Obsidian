// The export dialog in the real Obsidian, by real clicks: node test/modules/export/dialog.app.check.ts [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { openOrbitApp } from "../../e2e/app.ts";
import { Hand, pastFirstPage, walk } from "../../e2e/hand.ts";
import { collectText, validateDocxPackage } from "./word/ooxml-validator.ts";
import { pressMenuEntry } from "./helpers/menu-entry.ts";

const MOD = process.platform === "darwin" ? 4 : 2;
const { shots } = appCheckArgs();
const guide = `---\nauthor: 林澈\n---\n\n## 停泊费用\n\n小型帆船每晚停泊费为 **40 克朗**，即 $f = 4 \\cdot l$，见 [[Rules|规定]]。%%只给自己看%%\n\n> [!note] 冬季开放时间\n> 十一月至次年三月仅开放东侧泊位。\n\n| 船型 | 每晚 |\n| --- | ---: |\n| 小型帆船 | 40 |\n| 机动艇 | 65 |\n\n\`\`\`mermaid\nflowchart LR\n  A[查潮位] --> B[进港]:::ok\n\`\`\`\n\n\`\`\`heatmap\ntitle: 一周的船\ncolumns [周一, 周二]\nrow 东侧 [2, 9]\n\`\`\`\n\n- [x] 更新码头指示牌\n- [ ] 核对冬季费率表\n\n${"港口全年开放，夜间请减速。\n\n".repeat(80)}`;
const session = await openOrbitApp({ name: "export-dialog", deadlineMs: 170_000, seedFiles: { "Harbour.md": guide, "Rules.md": "# Rules\n", "Set/One.md": "# One\n", "Set/Two.md": "# Two\n" } });
const hand = new Hand((method, params) => session.host.cdp!.send(method, params), shots && join(shots, "")), out = join(session.vault, "..", "exported");
const ready = () => hand.until("the export runs", () => (window as any).app?.plugins?.plugins?.orbit?.exportModule && (window as any).app.commands.commands["orbit:export.run-word"]);
const drawn = () => hand.until("the pages stand", () => document.querySelector(".orbit-dialog .orbit-export-page canvas") && !document.querySelector(".orbit-dialog .orbit-loading-state"));
const gone = () => hand.until("the dialog is gone", () => !document.querySelector(".orbit-dialog"));
const says = (words: string) => hand.until(`it says ${words}`, (words: string) => document.querySelector(".orbit-dialog")?.textContent?.includes(words), words);
const note = (path: string) => hand.run(async (path: string) => { const { app } = window as any; await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path)); }, path);
const command = (id: string) => hand.run((id: string) => { (window as any).app.commands.executeCommandById(id); }, id);
const windows = () => hand.run(() => (window as any).require("@electron/remote").BrowserWindow.getAllWindows().length);
const answer = (file: string | null, folder: string | null = null) => hand.run((file, folder) => { (window as any).require("@electron/remote").require("vm").runInThisContext(`(() => {
  const { dialog } = process.mainModule.require("electron");
  dialog.showSaveDialog = async () => (${JSON.stringify(file ? { canceled: false, filePath: file } : { canceled: true })});
  dialog.showOpenDialog = async () => (${JSON.stringify(folder ? { canceled: false, filePaths: [folder] } : { canceled: true })});
})()`); }, file, folder);
/** What a step before has left open is closed, so that one failure stays one. */
const fresh = async () => { if (await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))) await hand.key("Escape", "Escape", 27); await gone(); };
const menuOf = async (path: string) => {
  await hand.run((path: string) => { const { app } = window as any; app.workspace.leftSplit.expand(); app.internalPlugins.getEnabledPluginById("file-explorer").revealInFolder(app.vault.getAbstractFileByPath(path)); }, path);
  const row = `.nav-files-container [data-path="${path}"]`;
  await hand.until("the row stands", (row: string) => document.querySelector(row)?.getClientRects().length, row);
  const { left, top, height } = await hand.run((row: string) => document.querySelector(row)!.getBoundingClientRect().toJSON(), row) as DOMRect;
  await hand.click(left + 30, top + height / 2, "right");
  await hand.until("the menu stands", () => document.querySelector(".menu .menu-item"));
};
let before = 0;

await walk(session, hand, "export-dialog", ready, [
  ["Obsidian's own command opens it with real pages, and what the PDF will tell of the vault", async () => {
    await mkdir(out, { recursive: true });
    await hand.run(() => { const { vault } = (window as any).app; vault.setConfig("nativeMenus", false); });
    await note("Harbour.md");
    before = await windows();
    await command("workspace:export-pdf");
    await drawn();
    await says("the paths of notes");
    assert.deepEqual(await hand.run(async () => {
      const { exportModule: module } = (window as any).app.plugins.plugins.orbit, job = module.pdf.createDocument(module.notesIn(["Harbour.md"]), "Harbour");
      try { await job.build(module.pdf.settings); return [...job.root.querySelectorAll(".mermaid")].map(one => (one as HTMLElement).querySelectorAll(":scope > svg").length); } finally { job.destroy(); }
    }), [1], "a diagram is in the file, although nobody has scrolled to it");
    assert.deepEqual(await hand.run(() => document.querySelectorAll(".modal-container .modal").length), 0);
    await hand.picture("1-pdf-en");
  }],
  ["Markdown keeps the selected reader and properties across a format change", async () => {
    await hand.press("Markdown", "Markdown");
    await hand.press("reader", "GitHub and the like");
    await hand.press("other editor", "Any other editor, or a mail");
    await hand.press("properties", "No properties");
    await hand.reach("include author", () => document.querySelector(".orbit-layer .orbit-checkbox"));
    await hand.key("Escape", "Escape", 27);
    await says("1 property");
    await hand.press("PDF", "PDF");
    await drawn();
    await hand.press("Markdown", "Markdown");
    await says("Any other editor, or a mail");
    await says("1 property");
    await hand.press("PDF", "PDF");
    await drawn();
  }],
  ["paper and pages are chosen by clicks, and the file has them", async () => {
    await answer(join(out, "Harbour.pdf"));
    await hand.press("paper", "A4");
    await hand.press("A5", "A5");
    await says("A5");
    await hand.press("the options", "Options");
    await hand.reach("open when saved", () => [...document.querySelectorAll(".orbit-dialog [role=switch]")].at(-1));
    await hand.until("nothing is opened on this computer", () => [...document.querySelectorAll(".orbit-dialog [role=switch]")].at(-1)!.getAttribute("aria-checked") === "false");
    await hand.press("the options", "Options");
    await drawn();
    await hand.reach("the number below the first page", () => document.querySelector('.orbit-dialog [data-page="1"] .orbit-export-number'));
    await hand.until("the range begins with page 2", () => document.querySelector<HTMLInputElement>(".orbit-dialog .orbit-action-row input")?.value.startsWith("2-"));
    await hand.picture("2-pages-en");
    await hand.press("export", "Export");
    await gone();
    const pdf = await readFile(join(out, "Harbour.pdf"));
    assert.equal(pdf.subarray(0, 5).toString("latin1"), "%PDF-");
    await hand.until("the print window is closed", async (before: number) => (window as any).require("@electron/remote").BrowserWindow.getAllWindows().length === before, before);
  }],
  ["Word shows the document and what is left out, and the file holds the text without it", async () => {
    await fresh();
    await answer(join(out, "Harbour.docx"));
    await command("orbit:export.run-word");
    await hand.until("the sheet stands", () => document.querySelector(".orbit-export-sheet table"));
    await hand.press("the options", "Options");
    await says("differences in Word");
    await hand.press("the options", "Options");
    await hand.until("the formula is drawn", () => document.querySelector(".orbit-export-sheet mjx-container") && !document.querySelector(".orbit-export-sheet")!.textContent!.includes("cdot"));
    await hand.until("both diagrams stand in the sheet", () => [...document.querySelectorAll<HTMLImageElement>(".orbit-export-sheet img")].filter(one => one.naturalWidth > 200).length === 2);
    await hand.picture("3-word-en");
    await hand.key("Enter", "Enter", 13, MOD);
    await gone();
    const { errors, xml } = validateDocxPackage(new Uint8Array(await readFile(join(out, "Harbour.docx")))), text = collectText(xml.get("word/document.xml")!);
    assert.deepEqual(errors, []);
    assert.ok(text.includes("小型帆船每晚停泊费为") && !text.includes("只给自己看"));
    assert.ok(!/flowchart|columns/.test(text), "diagrams are pictures in the file, not their source");
  }],
  ["Word draws the first heatmap after Orbit restarts", async () => {
    await fresh();
    await hand.run(async () => {
      const { plugins } = (window as any).app;
      await plugins.disablePlugin("orbit");
      await plugins.enablePlugin("orbit");
    });
    await ready();
    assert.ok(await hand.run(async () => {
      const { wordAdapter } = (window as any).app.plugins.plugins.orbit.exportModule;
      return Boolean(await wordAdapter.drawDiagram("heatmap", "columns [a]\nrow b [1]", "Harbour.md"));
    }));
  }],
  ["the menu of a folder exports each note into a file of its own, with the paper of the last time", async () => {
    await fresh();
    const existing = await readdir(out);
    await answer(null, out);
    await menuOf("Set");
    await pressMenuEntry(hand, "Export…");
    await drawn();
    await says("A5");
    await hand.press("several notes", "One file");
    await hand.press("one for each", "One file for each note");
    await hand.press("export", "Export");
    await gone();
    assert.deepEqual((await readdir(out)).sort(), [...existing, "One.pdf", "Two.pdf"].sort());
  }],
  ["closing it while pages are printed leaves no window behind", async () => {
    for (const wait of [0, 80, 200]) {
      await command("orbit:export.open");
      await new Promise(done => setTimeout(done, wait));
      await hand.key("Escape", "Escape", 27);
      await gone();
    }
    await hand.until("no window is left", (before: number) => (window as any).require("@electron/remote").BrowserWindow.getAllWindows().length === before, before);
  }],
  ["after a restart in Chinese and dark the last options are there", async () => {
    await hand.run(() => {
      localStorage.setItem("language", "zh");
      const { vault } = (window as any).app;
      vault.setConfig("theme", "obsidian");
      return vault.saveConfig?.();
    });
    await session.relaunch();
    await ready();
    await hand.until("Obsidian restarted in dark mode", () => document.body.classList.contains("theme-dark"));
    await note("Harbour.md");
    await command("orbit:export.open");
    await drawn();
    await says("A5");
    await hand.picture("4-pdf-zh-dark");
    const [light, greenFill] = await hand.run(async () => {
      const { exportModule } = (window as any).app.plugins.plugins.orbit;
      const { png } = await exportModule.wordAdapter.drawDiagram("mermaid", "flowchart LR\n  A[查潮位] --> B[进港]:::ok", "Harbour.md");
      const bitmap = await createImageBitmap(new Blob([png])), on = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      on.drawImage(bitmap, 0, 0);
      const { data } = on.getImageData(0, 0, bitmap.width, bitmap.height), all = data.length / 4;
      let light = 0, greenFill = 0;
      for (let at = 0; at < data.length; at += 4) {
        const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!, darkest = Math.min(r, g, b);
        if (darkest <= 200) continue;
        light += 1;
        const x = (at / 4) % bitmap.width;
        if (x >= bitmap.width / 2 && g > r && g > b && g - darkest > 12) greenFill += 1;
      }
      return [light / all, greenFill / all] as const;
    });
    assert.ok(light > 0.8, `the Word diagram stays on light paper in dark mode: ${light}`);
    assert.ok(greenFill > 0.05, `the right-hand :::ok node keeps its light green fill in Word: ${greenFill}`);
    await hand.press("close", "关闭");
    await gone();
  }],
  ["on a phone without printing, Word saves in the vault", async () => {
    await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
    await hand.run(() => { setTimeout(() => (window as any).app.emulateMobile(true), 0); });
    await new Promise(done => setTimeout(done, 2500));
    await hand.until("the phone stands", () => (window as any).app?.isMobile && (window as any).app.workspace.layoutReady);
    await ready();
    await pastFirstPage(hand);
    assert.deepEqual(await hand.run(() => Object.keys((window as any).app.commands.commands).filter(id => id.startsWith("orbit:export")).sort()), ["orbit:export.copy-markdown", "orbit:export.open", "orbit:export.run-markdown", "orbit:export.run-word"]);
    await note("Harbour.md");
    await command("orbit:export.open");
    await hand.until("the sheet stands", () => document.querySelector(".orbit-export-sheet table"));
    const geometry = await hand.run(() => {
      const frame = document.querySelector(".orbit-dialog")!.getBoundingClientRect(), wrong: string[] = [];
      const bar = document.querySelector<HTMLElement>(".orbit-dialog .orbit-action-row:has(.orbit-picker-trigger)");
      if (!bar) wrong.push("no narrow format bar");
      else {
        if (bar.scrollWidth > bar.clientWidth + 1) wrong.push("bar overflows horizontally");
        for (const el of [bar, ...bar.querySelectorAll<HTMLElement>(".orbit-segmented-option, .orbit-picker-trigger, .orbit-picker-val")]) {
          const rect = el.getBoundingClientRect(), range = document.createRange();
          range.selectNodeContents(el);
          if (!rect.width || rect.left < frame.left - 1 || rect.right > frame.right + 1 || rect.left < -1 || rect.right > innerWidth + 1) wrong.push("outside dialog/viewport: " + el.className);
          if (el.scrollWidth > el.clientWidth + 1 || range.getBoundingClientRect().right > rect.right + 1) wrong.push("text clipped: " + el.className + " " + el.textContent);
        }
      }
      return wrong;
    });
    assert.deepEqual(geometry, [], "format controls fit at 390x844 in real Obsidian");
    await hand.press("options", "选项");
    await says("保存在这个仓库里");
    if (!await hand.run(() => (window as any).app.plugins.plugins.orbit.exportModule.canPrint)) await says("1.16");
    await hand.press("preview", "预览");
    await hand.picture("5-phone-zh-dark");
    await hand.press("export", "导出");
    await gone();
    await hand.until("the file is in the vault", () => (window as any).app.vault.getFiles().some(({ extension }: { extension: string }) => extension === "docx"));
  }],
], /** Obsidian's own rail of the iPhone, on the frame after the emulated phone has loaded anew. */ /reading 'containerEl'\)\s+at app:\/\/obsidian\.md\/app\.js:\S+\s*$/);
