// One's own private note exported to Markdown, Word and PDF, and refused in a shared folder: node test/modules/export/own-private.app.check.ts [formats|shared] [folder for pictures]
import { appCheckArgs } from "../../kit/app-parts.ts";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import zlib from "node:zlib";
import { openOrbitApp } from "../../e2e/app.ts";
import { pastFirstPage, type Hand } from "../../e2e/hand.ts";
import { closeOrbitLayers, makeHand, ready, still, waitFor } from "../../e2e/walk-kit.ts";
import { pressMenuEntry } from "./helpers/menu-entry.ts";
import { tinyPng } from "./helpers/word-host.ts";
import { collectText, readZipEntries, validateDocxPackage } from "./word/ooxml-validator.ts";

export const appParts = ["formats", "shared"] as const;
const { part, shots } = appCheckArgs(appParts);
const outDir = shots ?? join(process.cwd(), "own-private-out");
mkdirSync(outDir, { recursive: true });

const OTHER_TITLE = "另一篇秘密笔记";
const OTHER_BODY = "OTHER_PRIVATE_BODY_ZK88";
const OTHER_HEAD = "OTHER_PRIVATE_TITLE_XQ7";
const ZH_OTHER_TITLE = "私有另一篇标题绝密词";
const ZH_OTHER_BODY = "私密正文暗号七七";
const LONG_TITLE = "关于二〇二六年冬季海港泊位费用调整与私人预算安排的详细备忘录最终修订版";
const CANARY = "ZH_ROOT_CANARY_8822";
const zhBody = [
  "# " + LONG_TITLE,
  "",
  "中文私有正文标记 " + CANARY + " 保留。",
  "",
  "| 泊位 | 租金 |",
  "| --- | ---: |",
  "| 东三 | 三百 |",
  "",
  "![[good-pic.png]]",
  "",
  "私有链接：[[私有/" + ZH_OTHER_TITLE + "]]。",
  "",
  "私有嵌入：![[私有/" + ZH_OTHER_TITLE + "]]",
  "",
  "缺失图：![[missing-zh-pic.png]]",
  "",
].join("\n");
const seeds: Record<string, string | Buffer> = {
  "Private/另一篇秘密笔记.md": "# " + OTHER_HEAD + "\n\n" + OTHER_BODY + "\n",
  ["私有/" + LONG_TITLE + ".md"]: zhBody,
  ["私有/" + ZH_OTHER_TITLE + ".md"]: "# " + ZH_OTHER_TITLE + "\n\n" + ZH_OTHER_BODY + "\n",
  "Images/good-pic.png": Buffer.from(tinyPng()),
  "Shared/keep.txt": "shared folder marker\n",
};
const notePath = "私有/" + LONG_TITLE + ".md";
const forbids = [OTHER_TITLE, OTHER_BODY, OTHER_HEAD, ZH_OTHER_TITLE, ZH_OTHER_BODY, "私有/" + ZH_OTHER_TITLE];

function walkFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else out.push(full);
  }
  return out.sort();
}
function docxInfo(bytes: Uint8Array) {
  const entries = readZipEntries(bytes), validated = validateDocxPackage(bytes);
  const xmlText = [...entries.entries()].filter(([name]) => name.endsWith(".xml") || name.endsWith(".rels")).map(([, data]) => new TextDecoder().decode(data)).join("\n");
  return {
    errors: validated.errors,
    text: collectText(validated.xml.get("word/document.xml")!),
    xmlText,
    coreXml: new TextDecoder().decode(entries.get("docProps/core.xml") ?? new Uint8Array()),
    media: [...entries.keys()].filter(name => name.startsWith("word/media/")),
  };
}
function pdfRawScan(bytes: Uint8Array) {
  const latin = Buffer.from(bytes).toString("latin1"), inflated: string[] = [];
  const re = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(latin))) {
    const dict = latin.slice(Math.max(0, match.index - 400), match.index);
    if (!dict.includes("FlateDecode")) continue;
    const end = latin.indexOf("endstream", match.index);
    if (end < 0) continue;
    try { inflated.push(zlib.inflateSync(Buffer.from(bytes.subarray(match.index + match[0].length, end))).toString("latin1")); } catch { /* not plain zlib */ }
    re.lastIndex = end + 9;
  }
  return { raw: latin, inflated: inflated.join("\n") };
}
const answerDialogs = (hand: Hand, file: string | null, folder: string | null = null) => hand.run((file: string | null, folder: string | null) => {
  const save = JSON.stringify(file ? { canceled: false, filePath: file } : { canceled: true });
  const open = JSON.stringify(folder ? { canceled: false, filePaths: [folder] } : { canceled: true });
  (window as any).require("@electron/remote").require("vm").runInThisContext("(() => { const { dialog } = process.mainModule.require('electron'); dialog.showSaveDialog = async () => (" + save + "); dialog.showOpenDialog = async () => (" + open + "); })()");
}, file, folder);
const menuOf = async (hand: Hand, path: string) => {
  await hand.run(async (path: string) => {
    const { app } = window as any;
    app.workspace.leftSplit.expand();
    app.internalPlugins.getEnabledPluginById("file-explorer").revealInFolder(app.vault.getAbstractFileByPath(path));
    await app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(path));
  }, path);
  const row = '.nav-files-container [data-path="' + path + '"]';
  await hand.until("the file row stands", (row: string) => Boolean(document.querySelector(row)?.getClientRects().length), row);
  const rect = await hand.run((row: string) => document.querySelector(row)!.getBoundingClientRect().toJSON(), row) as DOMRect;
  await hand.click(rect.left + 30, rect.top + rect.height / 2, "right");
  await hand.until("the menu stands", () => Boolean(document.querySelector(".menu .menu-item")));
};
const openFormat = async (hand: Hand, path: string, format: "md" | "docx" | "pdf"): Promise<{ menuText: string; dialogText: string }> => {
  await closeOrbitLayers(hand);
  await menuOf(hand, path);
  const menuText = await hand.run(() => [...document.querySelectorAll<HTMLElement>(".menu .menu-item")].map(el => el.innerText.trim()).join(" | "));
  assert.ok(menuText.includes("导出…"), "note menu lacks 导出…: " + menuText);
  await pressMenuEntry(hand, "导出…");
  await hand.until("export dialog open", () => Boolean(document.querySelector(".orbit-dialog")));
  const label = format === "pdf" ? "PDF" : format === "docx" ? "Word" : "Markdown";
  await hand.press("format " + label, label);
  if (format === "pdf") await hand.until("PDF pages drawn", () => Boolean(document.querySelector(".orbit-dialog .orbit-export-page canvas")) && !document.querySelector(".orbit-dialog .orbit-loading-state"));
  else if (format === "docx") await hand.until("Word sheet drawn", () => Boolean(document.querySelector(".orbit-export-sheet")) && !document.querySelector(".orbit-dialog .orbit-loading-state") && (document.querySelector(".orbit-export-sheet")?.textContent ?? "").trim().length > 5);
  else await hand.until("Markdown bundled", () => !document.querySelector(".orbit-dialog .orbit-loading-state") && (document.querySelector(".orbit-dialog [data-markdown]")?.textContent ?? "").trim().length > 20);
  const dialogText = await hand.run(() => document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "");
  return { menuText, dialogText };
};

const session = await openOrbitApp({ name: "own-private-" + part, deadlineMs: 180_000, seedFiles: seeds });
const hand = makeHand(session, shots, "own-private-" + part + "-", 20_000);
const settle = () => still(hand);
let failed = 0;

async function exportTo(hand: Hand, format: "md" | "docx" | "pdf", target: { file?: string; folder?: string }, tag: string, expectReady = true) {
  const seen = await openFormat(hand, notePath, format);
  await answerDialogs(hand, target.file ?? null, target.folder ?? null);
  await hand.picture(tag + "-dialog");
  await hand.press("save export", "导出");
  if (expectReady) await waitFor("the export dialog closes", async () => !(await hand.run(() => Boolean(document.querySelector(".orbit-dialog")))), 40_000);
  return seen;
}

try {
  await session.launch({ enableOrbit: true });
  await ready(hand, "orbit:board.open");
  await pastFirstPage(hand);
  await hand.run(() => { localStorage.setItem("language", "zh"); (window as any).app.vault.setConfig("nativeMenus", false); });
  await session.relaunch({ enableOrbit: false });
  await ready(hand, "orbit:board.open");
  await hand.run(() => {
    localStorage.setItem("language", "zh");
    const plugin = (window as any).app.plugins.plugins.orbit;
    if (plugin.shell?.host?.language) plugin.shell.host.language.value = "zh";
    if (plugin.exportModule?.pdf?.settings) plugin.exportModule.pdf.settings.openAfterExport = false;
    (window as any).app.vault.setConfig("nativeMenus", false);
  });
  await session.host.cdp!.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await settle();

  if (part === "formats") {
    const mdDir = join(outDir, "md");
    mkdirSync(mdDir, { recursive: true });
    await exportTo(hand, "md", { folder: mdDir }, "md");
    const mdFiles = walkFiles(mdDir).filter(file => file.endsWith(".md"));
    assert.ok(mdFiles.length >= 1, "no Markdown written in " + mdDir);
    const mdText = readFileSync(mdFiles[0]!, "utf8");
    assert.ok(mdText.includes(CANARY), "Markdown lacks the root body: " + mdText.slice(0, 300));
    for (const word of forbids) {
      assert.ok(!mdText.includes(word), "Markdown leaks " + JSON.stringify(word));
      assert.ok(!mdFiles.some(file => file.includes(word)), "a written Markdown file name leaks " + word);
    }

    const wordFile = join(outDir, "note.docx");
    await exportTo(hand, "docx", { file: wordFile }, "word");
    assert.ok(existsSync(wordFile), "docx not written at " + wordFile);
    const word = docxInfo(new Uint8Array(readFileSync(wordFile)));
    assert.deepEqual(word.errors, [], "docx OOXML validator errors");
    assert.ok(word.text.includes(CANARY), "Word lacks the root body: " + word.text.slice(0, 300));
    assert.ok(word.media.length >= 1, "good picture missing from Word media");
    for (const word_ of forbids) {
      assert.ok(!word.xmlText.includes(word_), "docx XML leaks " + JSON.stringify(word_));
      assert.ok(!word.coreXml.includes(word_), "docx properties leak " + JSON.stringify(word_));
    }

    const pdfFile = join(outDir, "note.pdf");
    await exportTo(hand, "pdf", { file: pdfFile }, "pdf");
    assert.ok(existsSync(pdfFile), "pdf not written at " + pdfFile);
    const bytes = new Uint8Array(readFileSync(pdfFile));
    assert.equal(Buffer.from(bytes.subarray(0, 5)).toString("latin1"), "%PDF-");
    const b64 = Buffer.from(bytes).toString("base64");
    const view = await hand.run(async (b64: string) => {
      const { exportModule } = (window as any).app.plugins.plugins.orbit;
      const pdfjs = await exportModule.adapter.loadPdfJs();
      const doc = await pdfjs.getDocument({ data: Uint8Array.from(atob(b64), ch => ch.charCodeAt(0)) }).promise;
      try {
        const parts: string[] = [];
        for (let p = 1; p <= doc.numPages; p++) {
          const page = await doc.getPage(p), tc = await page.getTextContent();
          parts.push(tc.items.map((it: any) => it.str ?? "").join(""));
        }
        let outline = "", meta = "";
        try { outline = JSON.stringify(await doc.getOutline()) || ""; } catch { /* none */ }
        try { const m = await doc.getMetadata(); meta = JSON.stringify(m?.info || {}) + JSON.stringify(m?.metadata ? m.metadata.getAll?.() ?? "" : ""); } catch { /* none */ }
        return { pages: doc.numPages, text: parts.join("\n"), outline, meta };
      } finally { await doc.destroy(); }
    }, b64);
    assert.ok(view.pages >= 1, "pdf has no pages");
    assert.ok(view.text.includes(CANARY) || view.text.includes("船位费") || view.text.includes("泊位"), "pdf text lacks root content: " + view.text.slice(0, 400));
    for (const word of forbids) {
      assert.ok(!view.text.includes(word), "pdf text leaks " + JSON.stringify(word));
      assert.ok(!view.outline.includes(word), "pdf outline leaks " + JSON.stringify(word));
      assert.ok(!view.meta.includes(word), "pdf metadata leaks " + JSON.stringify(word));
    }
    const raw = pdfRawScan(bytes);
    for (const word of forbids.filter(one => /^[\x20-\x7E]+$/.test(one))) assert.ok(!(raw.raw + "\n" + raw.inflated).includes(word), "pdf raw or inflated stream leaks " + word);
    console.log("PASS own-private formats: Markdown, Word and PDF carry the private note; no other private text, title or path leaks");
  } else {
    const writer = await hand.run(async () => {
      const { app } = window as any, { exportModule } = app.plugins.plugins.orbit;
      const out: Record<string, unknown> = {};
      out.defaultPath = await exportModule.wordAdapter.saveWordToVault("WalkVaultDefault", new Uint8Array([80, 75, 3, 4]).buffer as ArrayBuffer, undefined, undefined, true);
      out.zhPath = await exportModule.wordAdapter.saveWordToVault("WalkVaultZh", new Uint8Array([80, 75, 3, 4]).buffer as ArrayBuffer, "私有", undefined, true);
      const before = app.vault.getFiles().filter((f: any) => f.path.startsWith("Shared/")).map((f: any) => f.path);
      try {
        await exportModule.wordAdapter.saveWordToVault("WalkVaultShared", new Uint8Array([80, 75, 3, 4]).buffer as ArrayBuffer, "Shared", undefined, true);
        out.sharedRefused = false;
      } catch (error: any) {
        out.sharedRefused = true;
        out.sharedCode = error?.code ?? null;
        out.sharedSays = error?.says?.zh ?? String(error?.message ?? error);
      }
      out.before = before;
      out.after = app.vault.getFiles().filter((f: any) => f.path.startsWith("Shared/")).map((f: any) => f.path);
      return out;
    });
    assert.ok(String(writer["defaultPath"]).startsWith("Private/"), "default vault path: " + String(writer["defaultPath"]));
    assert.ok(String(writer["zhPath"]).startsWith("私有/"), "zh vault path: " + String(writer["zhPath"]));
    assert.equal(writer["sharedRefused"], true, "the vault writer refused Shared");
    assert.match(String(writer["sharedSays"]), /私有|共享|备份/);
    assert.deepEqual(writer["after"], writer["before"], "files in Shared changed");

    const sharedWord = join(session.vault, "Shared", "ui-shared-copy.docx");
    await exportTo(hand, "docx", { file: sharedWord }, "word-shared", false);
    await waitFor("the refusal sentence appears in the export dialog or a notice", async () => {
      const text = await hand.run(() => {
        const dialog = document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "";
        const notices = [...document.querySelectorAll<HTMLElement>(".notice, [class*=toast]")].filter(one => one.getClientRects().length > 0).map(one => one.innerText).join(" ");
        return dialog + " " + notices;
      });
      return /共享的或会被备份|私有文件夹/.test(text) && /改选|系统保存窗口/.test(text);
    }, 15_000);
    await hand.picture("word-shared-refused");
    assert.equal(existsSync(sharedWord), false, "Word private copy was written into Shared of the vault");
    await closeOrbitLayers(hand);

    const privateWord = join(session.vault, "Private", "ui-private-copy.docx");
    await exportTo(hand, "docx", { file: privateWord }, "word-private");
    assert.equal(existsSync(privateWord), true, "Word private copy was not written into Private of the vault");
    await closeOrbitLayers(hand);

    const mdSharedFolder = join(session.vault, "Shared");
    const beforeShared = walkFiles(mdSharedFolder);
    await exportTo(hand, "md", { folder: mdSharedFolder }, "md-shared", false);
    await waitFor("the Markdown refusal appears in the export dialog or a notice", async () => {
      const text = await hand.run(() => {
        const dialog = document.querySelector<HTMLElement>(".orbit-dialog")?.innerText ?? "";
        const notices = [...document.querySelectorAll<HTMLElement>(".notice, [class*=toast]")].filter(one => one.getClientRects().length > 0).map(one => one.innerText).join(" ");
        return dialog + " " + notices;
      });
      return /共享的或会被备份|私有文件夹/.test(text) && /改选|系统保存窗口/.test(text);
    }, 15_000);
    await hand.picture("md-shared-refused");
    assert.deepEqual(walkFiles(mdSharedFolder), beforeShared, "Markdown private copy was written into Shared of the vault");
    console.log("PASS own-private shared: vault writer and desktop dialog refuse Shared before writing; Private succeeds");
  }
  const errors = session.host.consoleErrors.filter(one => /orbit/i.test(one) && !/共享的或会被备份/.test(one));
  assert.deepEqual(errors.slice(0, 3), [], "no unexpected Orbit console errors");
} catch (error) {
  failed = 1;
  console.log("FAIL " + ((error as Error)?.stack ?? error));
  await hand.failure("own-private-" + part, error).catch(() => {});
} finally {
  await closeOrbitLayers(hand).catch(() => {});
  await session.close().catch(() => {});
}
process.exit(failed ? 1 : 0);
