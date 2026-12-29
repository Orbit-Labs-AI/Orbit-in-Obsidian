import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import {
  ExportModule,
  ExportRefusalError,
  inspectNotesForWord,
  readImageDimensions,
} from "../../../src/modules/export/index.ts";
import { createMockPdfWorld } from "./helpers/pdf-host.ts";
import { createMockWordAdapter, tinyPng } from "./helpers/word-host.ts";
import { collectText, validateDocxPackage, walkXml, type XmlNode } from "./word/ooxml-validator.ts";

const RICH_ZH = [
  "---",
  "title: 项目交付说明",
  "author: 林清远",
  "date: 2026-12-29",
  "internal_secret: PRIVATE_VAL_42",
  "---",
  "",
  "## 一、核心结论",
  "",
  "本期完成 **Word 原生导出**，公式 $a^2 + b^2 = c^2$ 与脚注[^1] 均可用。%%PRIVATE_COMMENT%% ^hidden-para",
  "",
  "参阅 [[私密目录/内部方案|公开方案名称]]。",
  "",
  "| 模块 | 状态 |",
  "| --- | ---: |",
  "| 导出 | 完成 |",
  "",
  "![[chart.png|架构图|320]]",
  "",
  "[^1]: 脚注正文。",
].join("\n");

const SECOND_NOTE = [
  "# 附注文档",
  "",
  "第二篇笔记内容[^1]。",
  "",
  "[^1]: 第二篇的脚注。",
].join("\n");

describe("ExportModule, export.run operation, unified dialog, and phone gating", () => {
  it("runs export.run for single, merged, and separate Word exports and reads written .docx files back", async () => {
    const world = await createMockPdfWorld({
      files: { "Report.md": RICH_ZH, "Extra.md": SECOND_NOTE },
      language: "zh-CN",
    });
    const word = createMockWordAdapter({
      assets: { "chart.png": tinyPng() },
      existingFiles: { "/out/report.docx": new Uint8Array([1, 2, 3]) },
    });
    const mod = new ExportModule(world.adapter, word.adapter);

    try {
      await mod.start();
      assert.deepEqual(mod.availableFormats(), ["pdf", "docx"]);

      const stages: string[] = [];
      const single = await mod.run(
        { files: ["Report.md"], format: "docx", destination: "/exports/Report.docx", openAfter: true },
        { onProgress: p => stages.push(p.stage) },
      );
      assert.deepEqual(single.written, ["/exports/Report.docx"]);
      assert.ok(single.bytes > 1000);
      assert.ok(stages.includes("freeze") && stages.includes("render") && stages.includes("write"));
      assert.deepEqual(word.opened, ["/exports/Report.docx"]);
      assert.ok(single.omissions.some(o => o.kind === "properties"));
      assert.ok(single.omissions.some(o => o.kind === "comment"));
      assert.ok(single.omissions.some(o => o.kind === "block-id"));
      assert.ok(single.omissions.some(o => o.kind === "vault-link"));

      const writtenBytes = word.written.get("/exports/Report.docx")!;
      const validated = validateDocxPackage(writtenBytes);
      assert.deepEqual(validated.errors, []);
      const docText = collectText(validated.xml.get("word/document.xml")!);
      assert.ok(docText.includes("项目交付说明"));
      assert.ok(docText.includes("公开方案名称"));
      assert.ok(!docText.includes("PRIVATE_VAL_42"));
      assert.ok(!docText.includes("PRIVATE_COMMENT"));
      assert.ok(!docText.includes("hidden-para"));
      assert.ok(!docText.includes("私密目录"));

      const maths: XmlNode[] = [];
      walkXml(validated.xml.get("word/document.xml")!, n => {
        if (n.tag === "m:oMath") maths.push(n);
      });
      assert.ok(maths.length >= 1);

      const merged = await mod.run({
        files: ["Report.md", "Extra.md"],
        format: "docx",
        multiMode: "merge",
        destination: "/exports/Merged.docx",
      });
      const mergedValidated = validateDocxPackage(word.written.get("/exports/Merged.docx")!);
      assert.deepEqual(mergedValidated.errors, []);
      const mergedText = collectText(mergedValidated.xml.get("word/document.xml")!);
      assert.ok(mergedText.includes("项目交付说明") && mergedText.includes("第二篇笔记内容"));
      assert.ok(merged.written.length === 1);

      const sep = await mod.run({
        files: ["Report.md", "Extra.md"],
        format: "docx",
        multiMode: "separate",
        destination: "/out",
      });
      assert.deepEqual(sep.written, ["/out/Report 2.docx", "/out/Extra.docx"]);
      assert.deepEqual(validateDocxPackage(word.written.get("/out/Report 2.docx")!).errors, []);
      assert.deepEqual(validateDocxPackage(word.written.get("/out/Extra.docx")!).errors, []);
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("refuses missing notes, unsupported markdown format, invalid PDF range, and PDF on phone", async () => {
    const phoneReason = { zh: "手机端不支持打印窗口 PDF 导出。", en: "PDF export via a print window is not available on this device." };
    const world = await createMockPdfWorld({
      files: { "Note.md": "# Hi\n" },
      available: { available: false, reason: phoneReason },
    });
    const word = createMockWordAdapter({ isMobile: true });
    const mod = new ExportModule(world.adapter, word.adapter);

    try {
      await mod.start();
      await assert.rejects(
        () => mod.run({ files: ["Missing.md"], format: "docx" }),
        err => err instanceof ExportRefusalError && err.code === "no-note",
      );
      await assert.rejects(
        () => mod.run({ files: ["Note.md"], format: "pdf" }),
        err => err instanceof ExportRefusalError && err.code === "no-printing",
      );
      await assert.rejects(
        () => mod.run({ files: ["Note.md"], format: "markdown" }),
        err => err instanceof ExportRefusalError && err.code === "unsupported-format",
      );
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("offers Word beside PDF in the one desktop dialog, shows omissions before writing, and exports Word on click", async () => {
    const world = await createMockPdfWorld({
      files: { "Report.md": RICH_ZH },
      language: "zh-CN",
    });
    const word = createMockWordAdapter({
      assets: { "chart.png": tinyPng() },
      savePath: "/exports/FromDialog.docx",
    });
    const mod = new ExportModule(world.adapter, word.adapter);

    try {
      await mod.start();
      const dialog = mod.openDialog([world.note("Report.md")], { format: "pdf" })!;
      assert.ok(dialog);
      const root = world.dom.document.querySelector(".orbit-pdf-dialog") as HTMLElement;
      assert.ok(root);
      const formatBtns = root.querySelectorAll(".orbit-export-format .orbit-ui-segmented-btn");
      assert.equal(formatBtns.length, 2);

      const wordBtn = root.querySelector('.orbit-export-format button[data-id="docx"]') as HTMLButtonElement;
      assert.ok(wordBtn);
      wordBtn.click();

      for (let i = 0; i < 40; i++) {
        if (root.querySelector(".orbit-word-omissions-list")) break;
        await new Promise(r => setTimeout(r, 15));
      }

      const omissionsText = root.querySelector(".orbit-word-omissions")!.textContent ?? "";
      assert.ok(omissionsText.includes("已移除笔记属性"));
      assert.ok(omissionsText.includes("已移除笔记注释"));
      assert.ok(omissionsText.includes("已将指向库内其他笔记的链接转为纯文字"));
      assert.equal(word.written.size, 0, "file must not be written before user clicks Export");

      await dialog.doExport();
      const written = word.written.get("/exports/FromDialog.docx");
      assert.ok(written && written.byteLength > 1000);
      assert.deepEqual(validateDocxPackage(written).errors, []);
      assert.ok(world.messages.some(m => m.includes("Word 文档已保存")));
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("offers only Word on a phone, never touches desktop backend, and saves .docx into the vault", async () => {
    const phoneReason = { zh: "手机端不支持打印窗口 PDF 导出。", en: "PDF export via a print window is not available on this device." };
    const world = await createMockPdfWorld({
      files: { "MobileNote.md": RICH_ZH },
      available: { available: false, reason: phoneReason },
      language: "en",
    });
    const word = createMockWordAdapter({
      isMobile: true,
      assets: { "chart.png": tinyPng() },
    });
    const mod = new ExportModule(world.adapter, word.adapter);

    try {
      await mod.start();
      assert.deepEqual(mod.availableFormats(), ["docx"]);
      assert.equal(world.commands.has("orbit:export.run-pdf"), false);
      assert.equal(world.commands.has("orbit:export.quick-pdf"), false);
      assert.equal(world.commands.has("orbit:export.run"), true);
      assert.equal(world.commands.has("orbit:export.run-word"), true);
      assert.equal(world.module.builtinPatched, false);
      assert.equal(world.resources.desktopLoads, 0);
      assert.equal(word.getDesktopLoads(), 0);

      const dialog = mod.openDialog([world.note("MobileNote.md")])!;
      assert.ok(dialog);
      assert.equal(dialog.format, "docx");
      const root = world.dom.document.querySelector(".orbit-pdf-dialog") as HTMLElement;
      assert.ok(root);
      assert.equal(root.querySelector(".orbit-export-format"), null, "phone must not offer PDF switcher");

      for (let i = 0; i < 40; i++) {
        if (root.querySelector(".orbit-word-omissions-list")) break;
        await new Promise(r => setTimeout(r, 15));
      }
      const omissionsText = root.querySelector(".orbit-word-omissions")!.textContent ?? "";
      assert.ok(omissionsText.includes("Note properties omitted"));

      await dialog.doExport();
      assert.equal(world.resources.desktopLoads, 0);
      assert.equal(word.getDesktopLoads(), 0);
      assert.equal(word.vaultWritten.size, 1);
      const [savedPath, bytes] = Array.from(word.vaultWritten.entries())[0]!;
      assert.match(savedPath, /\.docx$/);
      assert.deepEqual(validateDocxPackage(bytes).errors, []);
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("shows the same choice for several notes and for opening the file in both formats", async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "a", "B.md": "b" }, language: "en" });
    const mod = new ExportModule(world.adapter, createMockWordAdapter().adapter);
    try {
      await mod.start();
      const dialog = mod.openDialog([world.note("A.md"), world.note("B.md")], { format: "docx" })!;
      const root = world.dom.document.querySelector(".orbit-pdf-dialog") as HTMLElement;
      const state = () => ({
        several: Array.from(root.querySelectorAll('[role="radio"][aria-checked="true"]'), node => (node as HTMLElement).dataset["id"])
          .filter(id => id === "merge" || id === "separate"),
        open: Array.from(root.querySelectorAll('[role="switch"]'))
          .filter(node => /^Open the /.test(node.getAttribute("aria-label") ?? "")).map(node => node.getAttribute("aria-checked")),
      });
      (root.querySelector('button[data-id="separate"]') as HTMLElement).click();
      (Array.from(root.querySelectorAll('[role="switch"]')).find(node => /^Open the /.test(node.getAttribute("aria-label") ?? "")) as HTMLElement).click();
      const chosen = { several: ["separate"], open: [String(dialog.s.openAfterExport)] };
      assert.equal(dialog.s.multiMode, "separate");
      assert.deepEqual(state(), chosen);
      dialog.setFormat("pdf");
      assert.deepEqual(state(), chosen);
      (root.querySelector('button[data-id="merge"]') as HTMLElement).click();
      dialog.setFormat("docx");
      assert.deepEqual(state(), { ...chosen, several: ["merge"] });
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("says after writing what the Word file shows differently and what the summary could not know", async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "$\\badmacro{x}$\n\n```mermaid\nbroken\n```" }, language: "en" });
    const word = createMockWordAdapter({ savePath: "/out/a.docx" });
    const mod = new ExportModule(world.adapter, { ...word.adapter, renderMermaid: async () => null });
    try {
      await mod.start();
      const dialog = mod.openDialog([world.note("A.md")], { format: "docx" })!;
      for (let i = 0; i < 40 && !world.dom.document.querySelector(".orbit-word-card"); i++) await new Promise(r => setTimeout(r, 15));
      await dialog.doExport();
      const said = world.messages.join("\n");
      assert.match(said, /Word document saved/);
      assert.match(said, /formula.*badmacro/i);
      assert.match(said, /Mermaid diagrams could not be rendered/);
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("says before a PDF is written that links hold the vault's name and paths, with Text only one click away", { tags: ["export.pdf-links"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "a" }, language: "en" });
    let links = 0;
    world.onBuild = job => { job.vaultLinks = () => links; };
    const mod = new ExportModule(world.adapter, createMockWordAdapter().adapter);
    mod.pdf.createDocument = (files, title) => world.module.createDocument(files, title);
    try {
      await mod.start();
      const open = async () => {
        const dialog = mod.openDialog([world.note("A.md")], { format: "pdf" })!;
        await world.settle(1000);
        const root = world.dom.document.querySelector(".orbit-pdf-dialog") as HTMLElement;
        return { dialog, line: root.querySelector(".orbit-vault-links") as HTMLElement };
      };
      const without = await open();
      assert.equal(without.line.hidden, true);
      without.dialog.close();

      links = 2;
      const { dialog, line } = await open();
      assert.equal(line.hidden, false);
      assert.match(line.textContent ?? "", /name of the vault and the paths of the linked notes/);
      (line.querySelector("button") as HTMLElement).click();
      assert.equal(dialog.s.internalLinks, "plain");
      assert.equal(line.hidden, true);
      const plain = world.dom.document.querySelector('.orbit-pdf-dialog button[data-id="plain"]')!;
      assert.equal(plain.getAttribute("aria-checked"), "true");
    } finally {
      mod.stop();
      world.dispose();
    }
  });

  it("keeps Word library lazily loaded and reads PNG/SVG dimensions cleanly", async () => {
    const dir = resolve(import.meta.dirname, "../../../src/modules/export");
    for (const file of ["note.ts", "run.ts", "module.ts", "index.ts", "pdf/dialog.ts"]) {
      const src = readFileSync(resolve(dir, file), "utf8");
      const staticWord = /^\s*import\s+(?!type\b)[^;]*["'](?:\.\/word|docx)/m;
      assert.equal(staticWord.test(src), false, file + " must not statically import word engine or docx");
    }

    assert.deepEqual(readImageDimensions("png", tinyPng()), { width: 4, height: 3 });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"></svg>');
    assert.deepEqual(readImageDimensions("svg", svg), { width: 320, height: 180 });

    const world = await createMockPdfWorld({ files: { "A.md": "# Title\n\nHello" } });
    const word = createMockWordAdapter();
    try {
      const inspected = await inspectNotesForWord([world.note("A.md")], world.adapter, word.adapter, "A");
      assert.equal(inspected.stats.notes, 1);
      assert.equal(inspected.omissions.length, 0);
    } finally {
      world.dispose();
    }
  });
});
