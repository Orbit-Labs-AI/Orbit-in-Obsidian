import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createEnv, destroyEnv } from "../../../orbit-collab-core/e2e/env.mjs";
import { Host } from "../../../orbit-collab-core/e2e/host.mjs";
import { buildPlugin, writePlugin } from "../../scripts/build.ts";

const PERSONAL_ROOT = process.env.ORBIT_PERSONAL_ROOT || "/Users/example/.cache/orbit-test/wt/personal/Obsidian/orbit-personal";
const OUT_DIR = process.env.EXPORT_E2E_OUT || "";
const RADICALS = /[\u2E80-\u2FDF]/;
const T3 = "```";

const PICTURE_SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="100"><rect width="240" height="100" fill="#2563eb"/><text x="20" y="58" fill="#ffffff" font-size="22">Orbit SVG</text></svg>';

const wideTable = cols => [
  "| " + Array.from({ length: cols }, (_, i) => "Column" + (i + 1)).join(" | ") + " |",
  "|" + " --- |".repeat(cols),
  "| " + Array.from({ length: cols }, (_, i) => "Val" + (i + 1) * 17).join(" | ") + " |",
].join("\n");

const SHOWCASE_MD = [
  "---",
  "tags: [导出, sample]",
  "added: 2026-12-29",
  "nested:",
  "  key: value",
  'ref: "[[Other|the other note]]"',
  "---",
  "# 第一章 开始",
  "",
  "中文与 English 混排：长门见车页，目录与广告，飘来，又一口。日本語テスト、한국어 테스트。==高亮文字== 与 [[Other]]、[[Nowhere]]、[外部链接](https://example.invalid/)。",
  "",
  "> [!tip]- 折叠提示",
  "> FOLDED-TEXT inside callout with **bold** and `code`.",
  "",
  "## 表格 Tables",
  "",
  "| 名称 | 数量 | 说明 |",
  "| --- | ---: | --- |",
  "| 甲 | 12 | 第一项 |",
  "| 乙 | 3,456 | 第二项文字较长，测试表格单元格对齐与换行 |",
  "",
  wideTable(16),
  "",
  "## 公式与图表",
  "",
  "行内公式 $e^{i\\pi}+1=0$ 与独立公式：",
  "",
  "$$",
  "\\hat\\beta = \\arg\\min_{\\beta} \\sum_{i=1}^{n}(y_i - x_i^{\\top}\\beta)^2",
  "$$",
  "",
  T3 + "mermaid",
  "flowchart LR",
  "  A[收集] --> B{检查}",
  "  B -->|通过| C[发布]",
  T3,
  "",
  "## 代码与嵌入",
  "",
  T3 + "js",
  "export function summarize(items) { return items.reduce((acc, item) => acc + item.value + ' — a deliberately long line of code to verify wrapping behavior inside PDF export', ''); }",
  T3,
  "",
  "![[picture.svg]]",
  "",
  "![[Other]]",
  "",
  "正文中的脚注[^1]。",
  "",
  "[^1]: FOOTNOTE-TEXT 脚注内容。",
  "",
  "最后一行 LAST-LINE。",
].join("\n");

const OTHER_MD = "# Other heading\n\nEMBEDDED-TEXT with [section link](#Other heading).\n";
const FONTS_MD = "目录与广告，飘来，又一口。\n";

const LONG_CHUNK = [
  "## 章节 {i}",
  "",
  "这是一段用于测试超过十万字长文档导出一致性的中文与 English 混合段落。长门见车页，确保字体嵌入与文字选择正常。".repeat(12),
  "",
  "| 栏一 | 栏二 | 栏三 |",
  "| --- | --- | --- |",
  "| 数据 {i}-A | 数值 {i}00 | 说明文字与公式 $a^2 + b^2 = c^2$ |",
  "",
  T3 + "ts",
  "const value_{i} = { index: {i}, label: 'long-note-chunk' };",
  T3,
  "",
].join("\n");

const LONG_100K_MD = "# 长文档十万字测试\n\n" + Array.from({ length: 135 }, (_, i) => LONG_CHUNK.replaceAll("{i}", String(i + 1))).join("\n");

const FAILED_CARD_MD = [
  "# Card Failure Test",
  "",
  "Before failed cards.",
  "",
  '<div class="orbit-card"><div class="orbit-card__status">CARD-PREVIEW-UNAVAILABLE</div><button class="orbit-card__retry">ORBIT-RETRY-BTN</button></div>',
  "",
  '<div class="tweet-card"><div class="tweet-card__status">TEAM-PREVIEW-UNAVAILABLE</div><button class="tweet-card__retry">TEAM-RETRY-BTN</button></div>',
  "",
  "After failed cards.",
].join("\n");

const LONG_EMBED_MD = [
  "EMBED-START-LINE 第一段嵌入正文，应当与嵌入标题位于同一页。",
  "",
  ...Array.from({ length: 10 }, (_, i) => "嵌入段落 " + (i + 1) + "：保持标题与内容连在一起，不让标题孤零零地留在页尾。".repeat(3)),
].join("\n\n");

const EMBED_BREAK_MD = [
  "# 嵌入标题分页测试",
  "",
  ...Array.from({ length: 21 }, (_, i) => "占位段落 " + (i + 1) + "：用于把下方的嵌入笔记推到第一页的页尾边缘。"),
  "",
  "![[LongEmbed]]",
].join("\n\n");

const NOTES = {
  "Notes/Showcase.md": SHOWCASE_MD,
  "Notes/Other.md": OTHER_MD,
  "Notes/Fonts.md": FONTS_MD,
  "Notes/Long100k.md": LONG_100K_MD,
  "Notes/FailedCard.md": FAILED_CARD_MD,
  "Notes/LongEmbed.md": LONG_EMBED_MD,
  "Notes/EmbedBreak.md": EMBED_BREAK_MD,
  "Set/1 One.md": "# One\n\nFIRST-NOTE with [[2 Two]]\n",
  "Set/2 Two.md": "# Two\n\nSECOND-NOTE with [[1 One]]\n",
  "Set/10 Ten.md": "# Ten\n\nTENTH-NOTE\n",
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function populateVault(vaultDir) {
  await mkdir(path.join(vaultDir, "Notes"), { recursive: true });
  await mkdir(path.join(vaultDir, "Set"), { recursive: true });
  for (const [rel, content] of Object.entries(NOTES)) {
    await writeFile(path.join(vaultDir, rel), content, "utf8");
  }
  await writeFile(path.join(vaultDir, "Notes", "picture.svg"), PICTURE_SVG, "utf8");
}

const readPdf = (host, file) => host.eval(async filePath => {
  const lib = window.pdfjsLib || (await import("/lib/pdfjs/pdf.min.mjs"), window.pdfjsLib);
  lib.GlobalWorkerOptions.workerSrc ||= "/lib/pdfjs/pdf.worker.min.mjs";
  const bytes = new Uint8Array(await window.require("fs").promises.readFile(filePath));
  const byteLength = bytes.byteLength;
  const pdf = await lib.getDocument({ data: bytes }).promise;
  const pages = [];
  const outline = [];
  const walk = items => {
    for (const item of items || []) {
      outline.push(item.title);
      walk(item.items);
    }
  };
  for (let n = 1; n <= pdf.numPages; n++) {
    const page = await pdf.getPage(n);
    const view = page.getViewport({ scale: 1 });
    const { items } = await page.getTextContent();
    const links = (await page.getAnnotations())
      .filter(item => item.subtype === "Link")
      .map(item => item.unsafeUrl || item.url || (item.dest ? "#" : ""));
    pages.push({
      width: Math.round((view.width * 25.4) / 72),
      height: Math.round((view.height * 25.4) / 72),
      links,
      right: Math.max(0, ...items.filter(item => item.str.trim()).map(item => item.transform[4] + item.width)) * 25.4 / 72,
      text: items.map(item => item.str).join("").replace(/\s+/g, ""),
    });
  }
  walk(await pdf.getOutline());
  await pdf.destroy();
  return {
    bytes: byteLength,
    count: pages.length,
    pages,
    outline: outline.map(title => title.replace(/\s+/g, " ")),
    text: pages.map(p => p.text).join(""),
  };
}, file);

const comparePdfPages = (host, oldFile, newFile, pageNumbers, saveDir, prefix) => host.eval(
  async (oldPath, newPath, nums, outDir, pfx) => {
    const fs = window.require("fs");
    const pathMod = window.require("path");
    const BufferMod = window.require("buffer").Buffer;
    const lib = window.pdfjsLib || (await import("/lib/pdfjs/pdf.min.mjs"), window.pdfjsLib);
    lib.GlobalWorkerOptions.workerSrc ||= "/lib/pdfjs/pdf.worker.min.mjs";
    const oldPdf = await lib.getDocument({ data: new Uint8Array(await fs.promises.readFile(oldPath)) }).promise;
    const newPdf = await lib.getDocument({ data: new Uint8Array(await fs.promises.readFile(newPath)) }).promise;

    const renderPage = async (pdf, n) => {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 1.2 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      return { canvas, data: ctx.getImageData(0, 0, canvas.width, canvas.height).data, width: canvas.width, height: canvas.height };
    };

    const diffs = [];
    for (const n of nums) {
      if (n > oldPdf.numPages || n > newPdf.numPages) continue;
      const a = await renderPage(oldPdf, n);
      const b = await renderPage(newPdf, n);
      if (outDir) {
        fs.writeFileSync(pathMod.join(outDir, pfx + "-old-p" + n + ".png"), BufferMod.from(a.canvas.toDataURL("image/png").split(",")[1], "base64"));
        fs.writeFileSync(pathMod.join(outDir, pfx + "-new-p" + n + ".png"), BufferMod.from(b.canvas.toDataURL("image/png").split(",")[1], "base64"));
      }
      if (a.width !== b.width || a.height !== b.height) {
        diffs.push({ page: n, sizeMismatch: [a.width, a.height, b.width, b.height], diffRatio: 1 });
        continue;
      }
      let differing = 0;
      let maxDiff = 0;
      const total = a.width * a.height;
      for (let i = 0; i < a.data.length; i += 4) {
        const d = Math.max(
          Math.abs(a.data[i] - b.data[i]),
          Math.abs(a.data[i + 1] - b.data[i + 1]),
          Math.abs(a.data[i + 2] - b.data[i + 2]),
        );
        if (d > 8) differing++;
        if (d > maxDiff) maxDiff = d;
      }
      diffs.push({ page: n, totalPixels: total, differingPixels: differing, diffRatio: differing / total, maxDiff });
    }
    await oldPdf.destroy();
    await newPdf.destroy();
    return { oldCount: oldPdf.numPages, newCount: newPdf.numPages, diffs };
  },
  oldFile,
  newFile,
  pageNumbers,
  saveDir,
  prefix,
);

const answerDialogs = (host, answer) => host.eval(ans => window.require("@electron/remote").require("vm").runInThisContext(`(() => {
  const { dialog } = process.mainModule.require("electron");
  const answer = ${JSON.stringify(ans)};
  globalThis.__pdfAsked = [];
  dialog.showSaveDialog = async (_over, options) => {
    __pdfAsked.push(options?.defaultPath || "");
    return answer.file ? { canceled: false, filePath: answer.file } : { canceled: true };
  };
  dialog.showOpenDialog = async () => {
    __pdfAsked.push("folder");
    return answer.folder ? { canceled: false, filePaths: [answer.folder] } : { canceled: true };
  };
  return true;
})()`), answer);

const remains = host => host.eval(() => ({
  windows: window.require("@electron/remote").BrowserWindow.getAllWindows().length,
  folders: window.require("fs").readdirSync(window.require("os").tmpdir()).filter(name => name.startsWith("orbit-pdf-")).length,
}));

const openDialog = async (host, trigger = () => window.app.commands.executeCommandById("workspace:export-pdf")) => {
  await host.eval(trigger);
  await host.waitFor(
    () => Boolean(document.querySelector(".orbit-pdf-dialog .pg canvas")) && !document.querySelector(".orbit-pdf-dialog").classList.contains("is-updating"),
    [],
    { timeout: 30_000, interval: 100, label: "PDF preview ready" },
  );
};

async function shot(host, name) {
  if (!OUT_DIR) return;
  const { data } = await host.cdp.send("Page.captureScreenshot", { format: "png" });
  await writeFile(path.join(OUT_DIR, name + ".png"), Buffer.from(data, "base64"));
}

const report = { checks: [], comparisons: {}, timings: {} };
const check = (name, ok, detail) => {
  report.checks.push({ name, ok: Boolean(ok), detail });
  console.log((ok ? "PASS" : "FAIL") + ": " + name + (ok ? "" : " :: " + JSON.stringify(detail)));
  assert.ok(ok, name + ": " + JSON.stringify(detail));
};

if (OUT_DIR) await mkdir(OUT_DIR, { recursive: true });
const orbitFiles = await buildPlugin();
const env = await createEnv({ devices: [{ name: "new-orbit", login: "maint" }, { name: "old-personal", login: "maint" }] });
const exportsDir = path.join(env.root, "exports");
await mkdir(exportsDir, { recursive: true });

let hostNew = null;
let hostOld = null;

try {
  const newDev = env.devices[0];
  const oldDev = env.devices[1];
  await populateVault(newDev.vault);
  await populateVault(oldDev.vault);

  const newConfig = path.join(newDev.vault, ".obsidian");
  await writeFile(path.join(newConfig, "community-plugins.json"), "[]");
  writePlugin(path.join(newConfig, "plugins", "orbit"), orbitFiles);

  const legacyDir = path.join(newConfig, "plugins", "orbit-pdf");
  await mkdir(legacyDir, { recursive: true });
  const legacyPayload = JSON.stringify({
    pageSize: "B5",
    landscape: true,
    scale: 85,
    headerLeft: "{{title}}",
    customCss: "h1 { letter-spacing: 0.4px; }",
    openAfterExport: false,
  });
  await writeFile(path.join(legacyDir, "data.json"), legacyPayload, "utf8");

  const hasPersonal = existsSync(path.join(PERSONAL_ROOT, "build.mjs"));
  if (hasPersonal) {
    const oldBuild = path.join(env.root, "personal-build");
    execFileSync(process.execPath, [path.join(PERSONAL_ROOT, "build.mjs"), "--out", oldBuild], { stdio: "pipe" });
    const oldConfig = path.join(oldDev.vault, ".obsidian");
    await writeFile(path.join(oldConfig, "community-plugins.json"), "[]");
    const destOldPlugin = path.join(oldConfig, "plugins", "orbit-pdf");
    await mkdir(destOldPlugin, { recursive: true });
    for (const file of ["main.js", "manifest.json", "styles.css"]) {
      const src = path.join(oldBuild, "orbit-pdf", file);
      if (existsSync(src)) await writeFile(path.join(destOldPlugin, file), await readFile(src));
    }
  }

  hostNew = new Host(newDev, { log: console.log });
  await hostNew.launch();
  await hostNew.openVault();
  await hostNew.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });
  const enNew = await hostNew.enablePlugins(["orbit"]);
  assert.deepEqual(enNew.errors, {}, JSON.stringify(enNew));
  await hostNew.waitFor(() => Boolean(window.app?.plugins?.plugins?.orbit?.exportPdf && window.app.commands.commands["orbit:export.run"]), [], { timeout: 30_000, label: "orbit loaded" });

  const startRemains = await remains(hostNew);

  const migrated = await hostNew.eval(() => ({
    settings: window.app.plugins.plugins.orbit.exportPdf.settings,
    available: window.app.plugins.plugins.orbit.exportPdf.availability(),
  }));
  check(
    "Legacy orbit-pdf/data.json settings are read on startup without writing back",
    migrated.available.available === true
      && migrated.settings.pageSize === "B5"
      && migrated.settings.landscape === true
      && migrated.settings.scale === 85
      && migrated.settings.headerLeft === "{{title}}"
      && migrated.settings.customCss === "h1 { letter-spacing: 0.4px; }"
      && (await readFile(path.join(legacyDir, "data.json"), "utf8")) === legacyPayload,
    migrated,
  );

  await hostNew.eval(async () => {
    window.localStorage.setItem("language", "zh-CN");
    const mod = window.app.plugins.plugins.orbit.exportPdf;
    mod.settings.pageSize = "A4";
    mod.settings.landscape = false;
    mod.settings.scale = 100;
    mod.settings.headerLeft = "";
    mod.choose({ replaceBuiltin: true, customCss: "" });
    mod.settings.openAfterExport = false;
    await mod.saveSettings();
  });
  check(
    "Saving Orbit settings never touches legacy orbit-pdf/data.json",
    (await readFile(path.join(legacyDir, "data.json"), "utf8")) === legacyPayload,
    { legacyIntact: true },
  );

  const exportNew = (notes, target, options = {}) => hostNew.eval(async (n, dst, opts) => {
    try {
      const t0 = performance.now();
      const res = await window.app.plugins.plugins.orbit.exportPdf.exportFile(n, dst, { openAfterExport: false, ...opts });
      return { ...res, ms: Math.round(performance.now() - t0) };
    } catch (err) {
      return { error: err?.message || String(err) };
    }
  }, notes, target, options);

  const newShowcasePath = path.join(exportsDir, "new-showcase.pdf");
  const newShowcaseRes = await exportNew("Notes/Showcase.md", newShowcasePath, { showProperties: true, headerLeft: "{{title}}" });
  const newShowcase = await readPdf(hostNew, newShowcasePath);
  report.timings.newShowcaseMs = newShowcaseRes.ms;

  check(
    "Showcase PDF has A4 pages, bookmarks, CJK text without radicals, properties, folded callouts, embeds, footnotes, and links",
    newShowcase.pages.every(p => p.width === 210 && p.height === 297)
      && newShowcase.outline.join("|") === "Showcase|第一章 开始|表格 Tables|公式与图表|代码与嵌入|Other heading"
      && newShowcase.text.includes("长门见车页")
      && newShowcase.text.includes("日本語テスト")
      && newShowcase.text.includes("한국어테스트")
      && newShowcase.text.includes("FOLDED-TEXT")
      && newShowcase.text.includes("EMBEDDED-TEXT")
      && newShowcase.text.includes("FOOTNOTE-TEXT")
      && newShowcase.text.includes('{"key":"value"}')
      && newShowcase.text.includes("Column16")
      && !RADICALS.test(newShowcase.text)
      && newShowcase.pages[0].links.some(l => l.startsWith("obsidian://open") && l.includes("Other"))
      && newShowcase.pages[0].links.includes("https://example.invalid/")
      && !newShowcase.pages[0].links.some(l => l.includes("Nowhere")),
    { count: newShowcase.count, outline: newShowcase.outline, links0: newShowcase.pages[0].links },
  );

  const newPlainLinksPath = path.join(exportsDir, "new-plain-links.pdf");
  await exportNew("Notes/Showcase.md", newPlainLinksPath, { internalLinks: "plain" });
  const newPlainLinks = await readPdf(hostNew, newPlainLinksPath);
  check(
    "internalLinks=plain turns links to other notes into plain text without obsidian:// URLs",
    !newPlainLinks.pages.flatMap(p => p.links).some(l => l.startsWith("obsidian://")),
    newPlainLinks.pages[0].links,
  );

  const newCssPath = path.join(exportsDir, "new-css.pdf");
  await exportNew("Notes/Fonts.md", newCssPath, { customCss: "#p p::after { content: ' CUSTOM-CSS-MARK'; }" });
  const newCss = await readPdf(hostNew, newCssPath);
  check("Own customCss applies to exported PDFs", newCss.text.includes("CUSTOM-CSS-MARK"), newCss.text);

  for (const font of ["Songti SC", "Heiti SC"]) {
    const fp = path.join(exportsDir, "new-font-" + font.replace(/\s+/g, "-") + ".pdf");
    await exportNew("Notes/Fonts.md", fp, { fontFamily: '"' + font + '"' });
    const parsed = await readPdf(hostNew, fp);
    check("CJK text in " + font + " stays selectable and searchable without radicals", parsed.text.includes("目录与广告，飘来，又一口。") && !RADICALS.test(parsed.text), parsed.text);
  }

  const newLongPath = path.join(exportsDir, "new-long100k.pdf");
  const newLongRes = await exportNew("Notes/Long100k.md", newLongPath);
  const newLong = await readPdf(hostNew, newLongPath);
  report.timings.newLong100kMs = newLongRes.ms;
  report.timings.longChars = LONG_100K_MD.length;
  check(
    "100,000+ character note exports cleanly with selectable text",
    LONG_100K_MD.length > 100_000 && newLong.count >= 20 && newLong.text.includes("章节135") && !RADICALS.test(newLong.text),
    { chars: LONG_100K_MD.length, pages: newLong.count, bytes: newLong.bytes, ms: newLongRes.ms },
  );

  const newCardPath = path.join(exportsDir, "new-failed-card.pdf");
  await exportNew("Notes/FailedCard.md", newCardPath);
  const newCard = await readPdf(hostNew, newCardPath);
  check(
    "Survey row 7 repair: failed link card Retry buttons are hidden in new PDF",
    newCard.text.includes("CARD-PREVIEW-UNAVAILABLE")
      && newCard.text.includes("TEAM-PREVIEW-UNAVAILABLE")
      && !newCard.text.includes("ORBIT-RETRY-BTN")
      && !newCard.text.includes("TEAM-RETRY-BTN"),
    newCard.text,
  );

  const newEmbedPath = path.join(exportsDir, "new-embed-break.pdf");
  await exportNew("Notes/EmbedBreak.md", newEmbedPath);
  const newEmbed = await readPdf(hostNew, newEmbedPath);
  const embedTitlePageNew = newEmbed.pages.findIndex(p => p.text.includes("LongEmbed"));
  const embedBodyPageNew = newEmbed.pages.findIndex(p => p.text.includes("EMBED-START-LINE"));
  check(
    "Survey row 8 repair: embedded note title does not stand alone at the end of a page",
    embedTitlePageNew >= 0 && embedTitlePageNew === embedBodyPageNew,
    { embedTitlePageNew, embedBodyPageNew, pages: newEmbed.count },
  );

  const newMergePath = path.join(exportsDir, "new-merge.pdf");
  await exportNew(["Set/1 One.md", "Set/2 Two.md", "Set/10 Ten.md"], newMergePath, { pageSize: "A5" });
  const newMerge = await readPdf(hostNew, newMergePath);
  check(
    "Several notes merge into one PDF on separate pages with internal cross-note links",
    newMerge.count === 3
      && ["FIRST-NOTE", "SECOND-NOTE", "TENTH-NOTE"].every((txt, idx) => newMerge.pages[idx].text.includes(txt))
      && newMerge.pages[1].links.includes("#"),
    { count: newMerge.count, links1: newMerge.pages[1].links },
  );

  const rangeTarget = path.join(exportsDir, "new-range.pdf");
  await exportNew("Notes/Long100k.md", rangeTarget, { pageRange: "2-3, 5" });
  const newRange = await readPdf(hostNew, rangeTarget);
  const beforeBad = await readFile(rangeTarget);
  const badRes = await exportNew("Notes/Long100k.md", rangeTarget, { pageRange: "900-901" });
  check(
    "Page range exports exact pages and an invalid range errors without overwriting existing file",
    newRange.count === 3
      && [2, 3, 5].every((p, idx) => newRange.pages[idx].text === newLong.pages[p - 1].text)
      && Boolean(badRes.error)
      && beforeBad.equals(await readFile(rangeTarget)),
    { rangeCount: newRange.count, badRes },
  );

  if (hasPersonal) {
    hostOld = new Host(oldDev, { log: console.log });
    await hostOld.launch();
    await hostOld.openVault();
    await hostOld.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });
    const enOld = await hostOld.enablePlugins(["orbit-pdf"]);
    assert.deepEqual(enOld.errors, {}, JSON.stringify(enOld));
    await hostOld.waitFor(() => Boolean(window.app?.plugins?.plugins?.["orbit-pdf"]), [], { timeout: 30_000, label: "old orbit-pdf loaded" });
    await hostOld.eval(() => {
      window.localStorage.setItem("language", "zh-CN");
      const p = window.app.plugins.plugins["orbit-pdf"];
      p.settings.pageSize = "A4";
      p.settings.landscape = false;
      p.settings.scale = 100;
      p.settings.margin = "normal";
      p.settings.includeTitle = true;
      p.settings.headerLeft = "";
      p.settings.customCss = "";
      p.settings.openAfterExport = false;
    });

    const exportOld = (notes, target, options = {}) => hostOld.eval(async (n, dst, opts) => {
      const t0 = performance.now();
      const res = await window.app.plugins.plugins["orbit-pdf"].exportFile(n, dst, { openAfterExport: false, ...opts });
      return { ...res, ms: Math.round(performance.now() - t0) };
    }, notes, target, options);

    const oldShowcasePath = path.join(exportsDir, "old-showcase.pdf");
    const oldShowcaseRes = await exportOld("Notes/Showcase.md", oldShowcasePath, { showProperties: true, headerLeft: "{{title}}" });
    const oldShowcase = await readPdf(hostOld, oldShowcasePath);
    report.timings.oldShowcaseMs = oldShowcaseRes.ms;

    const showcaseDiff = await comparePdfPages(
      hostNew,
      oldShowcasePath,
      newShowcasePath,
      Array.from({ length: Math.max(oldShowcase.count, newShowcase.count) }, (_, i) => i + 1),
      OUT_DIR,
      "showcase",
    );
    report.comparisons.showcase = {
      oldCount: oldShowcase.count,
      newCount: newShowcase.count,
      sameOutline: oldShowcase.outline.join("|") === newShowcase.outline.join("|"),
      sameText: oldShowcase.pages.every((p, i) => p.text === newShowcase.pages[i]?.text),
      diffs: showcaseDiff.diffs,
    };
    check(
      "Old vs New Showcase.md produces identical pages (text, outline, dimensions, and page-by-page pictures)",
      oldShowcase.count === newShowcase.count
        && oldShowcase.outline.join("|") === newShowcase.outline.join("|")
        && oldShowcase.pages.every((p, i) => p.text === newShowcase.pages[i]?.text && p.width === newShowcase.pages[i]?.width && p.height === newShowcase.pages[i]?.height)
        && showcaseDiff.diffs.every(d => d.diffRatio < 0.005),
      report.comparisons.showcase,
    );

    const oldLongPath = path.join(exportsDir, "old-long100k.pdf");
    const oldLongRes = await exportOld("Notes/Long100k.md", oldLongPath);
    const oldLong = await readPdf(hostOld, oldLongPath);
    report.timings.oldLong100kMs = oldLongRes.ms;
    const samplePages = [1, Math.ceil(oldLong.count / 2), oldLong.count];
    const longDiff = await comparePdfPages(hostNew, oldLongPath, newLongPath, samplePages, OUT_DIR, "long100k");
    report.comparisons.long100k = {
      oldCount: oldLong.count,
      newCount: newLong.count,
      sameText: oldLong.pages.every((p, i) => p.text === newLong.pages[i]?.text),
      diffs: longDiff.diffs,
    };
    check(
      "Old vs New Long100k.md (100k+ chars) produces identical pages (text and sampled pictures)",
      oldLong.count === newLong.count
        && oldLong.pages.every((p, i) => p.text === newLong.pages[i]?.text)
        && longDiff.diffs.every(d => d.diffRatio < 0.005),
      report.comparisons.long100k,
    );

    const oldCardPath = path.join(exportsDir, "old-failed-card.pdf");
    await exportOld("Notes/FailedCard.md", oldCardPath);
    const oldCard = await readPdf(hostOld, oldCardPath);
    await comparePdfPages(hostNew, oldCardPath, newCardPath, [1], OUT_DIR, "failed-card");
    report.comparisons.failedCard = {
      oldHadOrbitRetry: oldCard.text.includes("ORBIT-RETRY-BTN"),
      oldHadTeamRetry: oldCard.text.includes("TEAM-RETRY-BTN"),
      newHadOrbitRetry: newCard.text.includes("ORBIT-RETRY-BTN"),
      newHadTeamRetry: newCard.text.includes("TEAM-RETRY-BTN"),
    };
    check(
      "Old vs New FailedCard.md confirms named repair (survey row 7): old printed Retry, new hides it",
      oldCard.text.includes("ORBIT-RETRY-BTN") && !newCard.text.includes("ORBIT-RETRY-BTN") && !newCard.text.includes("TEAM-RETRY-BTN"),
      report.comparisons.failedCard,
    );

    const oldEmbedPath = path.join(exportsDir, "old-embed-break.pdf");
    await exportOld("Notes/EmbedBreak.md", oldEmbedPath);
    const oldEmbed = await readPdf(hostOld, oldEmbedPath);
    const oldTitlePage = oldEmbed.pages.findIndex(p => p.text.includes("LongEmbed"));
    const oldBodyPage = oldEmbed.pages.findIndex(p => p.text.includes("EMBED-START-LINE"));
    await comparePdfPages(hostNew, oldEmbedPath, newEmbedPath, [1, 2], OUT_DIR, "embed-break");
    report.comparisons.embedBreak = { oldTitlePage, oldBodyPage, embedTitlePageNew, embedBodyPageNew };
    check(
      "Old vs New EmbedBreak.md confirms named repair (survey row 8): old orphaned embed title on page 1, new keeps title with body on page 2",
      oldTitlePage === 0 && oldBodyPage === 1 && embedTitlePageNew === 1 && embedBodyPageNew === 1,
      report.comparisons.embedBreak,
    );
  }

  await hostNew.eval(async () => {
    const file = window.app.vault.getAbstractFileByPath("Notes/Showcase.md");
    const leaf = window.app.workspace.getLeaf(false);
    await leaf.openFile(file, { state: { mode: "preview" } });
  });
  await sleep(500);

  await openDialog(hostNew);
  const dialogFacts = await hostNew.eval(() => {
    const root = document.querySelector(".orbit-pdf-dialog");
    const left = node => Math.round(node.getBoundingClientRect().left);
    const slider = root.querySelector('input[type="range"]');
    return {
      title: root.querySelector("h2").textContent,
      titleLeft: left(root.querySelector("h2")),
      paneLeft: left(root.querySelector(".pn")),
      bar: root.querySelector(".mt").textContent,
      fill: slider.style.getPropertyValue("--slider-fill-ratio"),
      pages: root.querySelectorAll(".pg").length,
      canvases: root.querySelectorAll(".pg canvas").length,
      error: root.querySelector(".st").hidden ? "" : root.querySelector(".st").textContent,
    };
  });
  check(
    "Obsidian's workspace:export-pdf opens Orbit's dialog with live preview, aligned title and slider fill",
    dialogFacts.title === "导出笔记"
      && dialogFacts.canvases >= 1
      && !dialogFacts.error
      && dialogFacts.bar.includes("210 × 297 mm")
      && Math.abs(dialogFacts.titleLeft - dialogFacts.paneLeft) <= 2
      && Math.abs(Number(dialogFacts.fill) - 70 / 170) < 0.001,
    dialogFacts,
  );
  await shot(hostNew, "dialog-light-zh");

  await hostNew.eval(() => {
    document.body.classList.remove("theme-light");
    document.body.classList.add("theme-dark");
  });
  await sleep(150);
  await shot(hostNew, "dialog-dark-zh");

  await hostNew.cdp.send("Emulation.setDeviceMetricsOverride", { width: 640, height: 900, deviceScaleFactor: 1, mobile: false });
  await sleep(150);
  await shot(hostNew, "dialog-narrow-dark-zh");
  const narrowWidths = await hostNew.eval(() =>
    [".pn", ".sd"].map(sel => Math.round(document.querySelector(".orbit-pdf-dialog " + sel).getBoundingClientRect().width)),
  );
  check("In a narrow window (640px) the options stack cleanly at the same width as the preview", Math.abs(narrowWidths[0] - narrowWidths[1]) <= 2, narrowWidths);

  await hostNew.eval(() => {
    document.body.classList.remove("theme-dark");
    document.body.classList.add("theme-light");
  });
  await hostNew.cdp.send("Emulation.setDeviceMetricsOverride", { width: 1360, height: 960, deviceScaleFactor: 1, mobile: false });

  await hostNew.eval(() => {
    for (const d of [...window.app.plugins.plugins.orbit.exportModule.dialogs]) d.close();
    window.localStorage.setItem("language", "en");
    window.app.workspace.trigger("orbit-language:changed");
  });
  await sleep(150);
  await openDialog(hostNew);
  const enTitle = await hostNew.eval(() => document.querySelector(".orbit-pdf-dialog h2")?.textContent || "");
  check("Switching language to English renders the export dialog in English", enTitle === "Export note", { enTitle });
  await shot(hostNew, "dialog-light-en");
  await hostNew.eval(() => {
    document.body.classList.remove("theme-light");
    document.body.classList.add("theme-dark");
  });
  await sleep(150);
  await shot(hostNew, "dialog-dark-en");
  await hostNew.eval(() => {
    document.body.classList.remove("theme-dark");
    document.body.classList.add("theme-light");
    for (const d of [...window.app.plugins.plugins.orbit.exportModule.dialogs]) d.close();
    window.localStorage.setItem("language", "zh-CN");
    window.app.workspace.trigger("orbit-language:changed");
  });
  await sleep(150);
  await openDialog(hostNew);

  await answerDialogs(hostNew, { file: path.join(exportsDir, "from-dialog.pdf") });
  await hostNew.eval(() => {
    const sel = [...document.querySelectorAll(".orbit-pdf-dialog select")].find(n => [...n.options].some(o => o.value === "Letter"));
    sel.value = "Letter";
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    const btn = [...document.querySelectorAll(".orbit-pdf-dialog button")].find(b => b.textContent.trim() === "导出");
    btn.click();
  });
  await hostNew.waitFor(() => !document.querySelector(".orbit-pdf-dialog"), [], { timeout: 30_000, label: "dialog closed after export" });
  const fromDialog = await readPdf(hostNew, path.join(exportsDir, "from-dialog.pdf"));
  check("Exporting from the dialog uses the newly selected Letter paper", fromDialog.pages[0].width === 216 && fromDialog.pages[0].height === 279, fromDialog.pages[0]);

  const quickTarget = path.join(exportsDir, "quick-export.pdf");
  await answerDialogs(hostNew, { file: quickTarget });
  await hostNew.eval(() => window.app.commands.executeCommandById("orbit:export.quick-pdf"));
  await hostNew.waitFor(p => window.require("fs").existsSync(p), [quickTarget], { timeout: 30_000, label: "quick export written" });
  const quickPdf = await readPdf(hostNew, quickTarget);
  check("Quick export command exports the current note with remembered Letter paper", quickPdf.pages[0].width === 216 && quickPdf.pages[0].height === 279, quickPdf.pages[0]);

  const eachDir = path.join(exportsDir, "each");
  await mkdir(eachDir, { recursive: true });
  await writeFile(path.join(eachDir, "1 one.pdf"), "my notes", "utf8");
  await openDialog(hostNew, () => {
    const mod = window.app.plugins.plugins.orbit.exportPdf;
    mod.openDialog(mod.adapter.listNotesInFolder("Set"), "Set");
  });
  await answerDialogs(hostNew, { folder: eachDir });
  await hostNew.eval(() => {
    const sepBtn = [...document.querySelectorAll(".orbit-pdf-dialog button")].find(b => b.textContent.trim() === "每篇笔记一个 PDF");
    sepBtn.click();
    const expBtn = [...document.querySelectorAll(".orbit-pdf-dialog button")].find(b => b.textContent.trim() === "导出");
    expBtn.click();
  });
  await hostNew.waitFor(() => !document.querySelector(".orbit-pdf-dialog"), [], { timeout: 30_000, label: "batch separate export closed" });
  const eachNames = (await readdir(eachDir)).sort();
  check(
    "Batch separate export avoids overwriting case-colliding files and exports every note",
    eachNames.join("|") === "1 One 2.pdf|1 one.pdf|10 Ten.pdf|2 Two.pdf" && (await readFile(path.join(eachDir, "1 one.pdf"), "utf8")) === "my notes",
    eachNames,
  );

  for (const delay of [0, 60, 150, 250]) {
    await hostNew.eval(async ms => {
      const mod = window.app.plugins.plugins.orbit.exportPdf;
      mod.openDialog([mod.adapter.getNoteByPath("Notes/Long100k.md")]);
      await new Promise(r => setTimeout(r, ms));
      for (const d of [...window.app.plugins.plugins.orbit.exportModule.dialogs]) d.close();
    }, delay);
  }
  await sleep(1200);
  const afterRapid = await remains(hostNew);
  check("Closing dialogs mid-preview leaves zero extra windows and zero temporary folders", afterRapid.windows === startRemains.windows && afterRapid.folders === 0, { startRemains, afterRapid });

  await openDialog(hostNew);
  await hostNew.eval(async () => {
    await window.app.plugins.disablePlugin("orbit");
  });
  await sleep(800);
  const afterDisable = await remains(hostNew);
  const builtinRestored = await hostNew.eval(async () => {
    window.app.commands.executeCommandById("workspace:export-pdf");
    await new Promise(r => setTimeout(r, 300));
    const modal = document.querySelector(".modal-container .modal");
    const isBuiltin = modal ? !modal.classList.contains("orbit-pdf-dialog") : false;
    modal?.parentElement?.querySelector(".modal-bg")?.click();
    return isBuiltin;
  });
  check(
    "Disabling Orbit closes its dialog, leaves zero windows/temp dirs, and restores Obsidian's built-in export",
    afterDisable.windows === startRemains.windows && afterDisable.folders === 0 && builtinRestored === true,
    { afterDisable, builtinRestored },
  );

  await hostNew.cdp.send("Performance.enable");
  const measureDom = async () => {
    await hostNew.cdp.send("HeapProfiler.collectGarbage");
    const { metrics } = await hostNew.cdp.send("Performance.getMetrics");
    return {
      nodes: metrics.find(m => m.name === "Nodes").value,
      listeners: metrics.find(m => m.name === "JSEventListeners").value,
    };
  };
  const beforeCycles = await measureDom();
  await hostNew.eval(async () => {
    for (let i = 0; i < 5; i++) {
      await window.app.plugins.enablePlugin("orbit");
      await window.app.plugins.disablePlugin("orbit");
    }
  });
  const afterCycles = await measureDom();
  report.lifecycle = { beforeCycles, afterCycles };
  check(
    "Five enable/disable cycles after Lucide icon cache warmup leak zero DOM nodes and zero JS event listeners",
    afterCycles.nodes <= beforeCycles.nodes && afterCycles.listeners <= beforeCycles.listeners,
    { beforeCycles, afterCycles },
  );

  await hostNew.cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  const originBefore = await hostNew.eval(() => performance.timeOrigin);
  await hostNew.eval(() => window.app.emulateMobile(true));
  await hostNew.waitFor(orig => performance.timeOrigin !== orig && window.app?.workspace?.layoutReady, [originBefore], { timeout: 60_000, label: "phone emulation reload" });
  const phoneState = await hostNew.eval(async () => {
    await window.app.plugins.enablePlugin("orbit");
    const plugin = window.app.plugins.plugins.orbit;
    const avail = plugin.exportPdf.availability();
    const cmds = Object.keys(window.app.commands.commands).filter(id => id.startsWith("orbit:export"));
    let rejected = "";
    try {
      await plugin.exportPdf.exportFile("Notes/Showcase.md", "/tmp/never.pdf");
    } catch (err) {
      rejected = err?.message || String(err);
    }
    await window.app.plugins.disablePlugin("orbit");
    return { mobile: window.app.isMobile, avail, cmds, rejected };
  });
  check(
    "On phone emulation, PDF export reports unavailable and refuses, and only the commands for Word are registered",
    phoneState.mobile === true && phoneState.avail.available === false && phoneState.cmds.sort().join("|") === "orbit:export.run|orbit:export.run-word" && phoneState.rejected.length > 0,
    phoneState,
  );

  const orbitErrors = hostNew.consoleErrors.filter(line => /orbit/i.test(line));
  check("No Orbit console errors during the full desktop + phone E2E scenario", orbitErrors.length === 0, orbitErrors.slice(0, 5));

  if (OUT_DIR) {
    await writeFile(path.join(OUT_DIR, "report.json"), JSON.stringify(report, null, 2));
  }
  console.log("ALL " + report.checks.length + " E2E CHECKS PASSED");
} finally {
  if (hostNew) await hostNew.quit().catch(() => {});
  if (hostOld) await hostOld.quit().catch(() => {});
  await destroyEnv(env.root);
}
