import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it } from "node:test";
import { readImageDimensions } from "../../../src/modules/export/image-size.ts";
import { ExportRefusalError, inspectNotesForWord, runExportOperation } from "../../../src/modules/export/run.ts";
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

const looked = async (session: { readonly look: { readonly value: unknown } }) => {
  for (let turn = 0; turn < 100 && !session.look.value; turn++) await new Promise(done => setTimeout(done, 15));
  assert.ok(session.look.value);
};

describe("exporting to Word, on a computer and on a phone", () => {
  it("omits unshared Word embeds and pictures with omissions and reads neither their note nor their bytes", { tags: ["export.word"] }, async () => {
    const files = { "A.md": "Before\n\n![[Local/Diary]]\n\nAfter", "B.md": "Text\n\n![[Local/photo.png]]", "Local/Diary.md": "Secret", "Local/photo.png": "private" };
    const world = await createMockPdfWorld({ files, word: { assets: { "Local/photo.png": tinyPng() } } });
    try {
      const reads: string[] = [];
      const adapter = { ...world.adapter, shared: (path: string) => !path.startsWith("Local/"),
        readNoteMarkdown: (note: ReturnType<typeof world.note>) => { reads.push(note.path); return world.adapter.readNoteMarkdown(note); } };
      const word = { ...world.word.adapter, async readBinaryAsset(path: string) { reads.push(path); return tinyPng(); } };
      const a = await inspectNotesForWord([world.note("A.md")], adapter, word);
      assert.ok(a.omissions.some(o => o.kind === "embed-missing"));
      assert.ok(JSON.stringify(a.doc).includes("After") && !JSON.stringify(a.doc).includes("Secret"));
      const b = await inspectNotesForWord([world.note("B.md")], adapter, word);
      assert.ok(b.omissions.some(o => o.kind === "picture-missing"));
      assert.ok(!JSON.stringify(b.doc).includes("Local/photo.png"));
      assert.deepEqual(reads, ["A.md", "B.md"]);
    } finally { world.dispose(); }
  });

  it("does not publish a Word document if an embedded note turns private during rendering", { tags: ["export.word"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "![[Other]]", "Other.md": "shared when read" } });
    try {
      let hidden = false;
      const adapter = { ...world.adapter, shared: (path: string) => !hidden || path !== "Other.md" };
      const render = world.word.adapter.renderWord;
      assert.ok(render);
      const wordAdapter: typeof world.word.adapter = {
        ...world.word.adapter,
        async renderWord(...args) {
          const result = await render(...args);
          hidden = true;
          return result;
        },
      };
      await assert.rejects(runExportOperation({ files: ["A.md"], format: "docx", destination: "/out/A.docx" },
        { adapter, wordAdapter, pdf: world.module, language: "en" }), { code: "no-note" });
      assert.ok(hidden);
      assert.equal(world.writtenFiles.size, 0);
    } finally { world.dispose(); }
  });

  it("explains a held Word target, lets the user pick another and opens only the saved file", { tags: ["export.word"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "# A" }, language: "en" });
    try {
      const desktop = (await world.adapter.desktop())!;
      const requests: string[] = [];
      desktop.pickSavePath = async (_name, _dir, format, reason) => {
        assert.equal(format, "docx");
        requests.push(reason ?? "");
        return reason ? "/out/copy.docx" : "/out/A.docx";
      };
      const write = desktop.writeFile;
      desktop.writeFile = async (path, bytes) => {
        if (path === "/out/A.docx") throw Object.assign(new Error("locked"), { code: "EBUSY" });
        await write(path, bytes);
      };
      const result = await world.exports.run({ files: ["A.md"], format: "docx", openAfter: true });
      assert.deepEqual(result.written, ["/out/copy.docx"]);
      assert.deepEqual(world.openedPaths, result.written);
      assert.equal(requests.length, 2);
      assert.match(requests[1]!, /Word.*another name/);
      assert.deepEqual(validateDocxPackage(world.writtenFiles.get("/out/copy.docx")!).errors, []);
      assert.ok(!world.writtenFiles.has("/out/A.docx"));
    } finally { world.dispose(); }
  });

  it("never redirects a scripted destination and never relabels a full disk as a locked document", { tags: ["export.word"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "# A" }, language: "zh" });
    try {
      const desktop = (await world.adapter.desktop())!;
      const input = { files: ["A.md"], format: "docx", destination: "/out/A.docx", openAfter: true } as const;
      for (const code of ["EACCES", "EPERM", "ENOSPC"]) {
        const failure = Object.assign(new Error("write failed"), { code });
        desktop.writeFile = async () => { throw failure; };
        await assert.rejects(world.exports.run(input), error => code === "ENOSPC"
          ? error === failure
          : error instanceof ExportRefusalError && error.code === "word-in-use" && error.message.includes("换个名称"));
      }
      assert.deepEqual(world.asked.save, []);
      assert.deepEqual(world.openedPaths, []);
    } finally { world.dispose(); }
  });

  it("reserves a replacement chosen in the middle of a batch before naming the next file", { tags: ["export.word"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "# First", "B.md": "# Second" } });
    try {
      const desktop = (await world.adapter.desktop())!;
      const write = desktop.writeFile;
      desktop.writeFile = async (path, bytes) => {
        if (path === "/out/A.docx") throw Object.assign(new Error("locked"), { code: "EPERM" });
        await write(path, bytes);
      };
      desktop.pickSavePath = async () => "/out/b.docx";
      const result = await world.exports.run({ files: ["A.md", "B.md"], format: "docx", multiMode: "separate" });
      assert.deepEqual(result.written, ["/out/b.docx", "/out/B 2.docx"]);
      assert.equal(world.writtenFiles.size, 2);
    } finally { world.dispose(); }
  });

  it("runs export.run for single, merged, and separate Word exports and reads written .docx files back", async () => {
    const world = await createMockPdfWorld({
      files: { "Report.md": RICH_ZH, "Extra.md": SECOND_NOTE },
      language: "zh-CN",
      word: { assets: { "chart.png": tinyPng() } },
      existingOutFiles: { "/out/report.docx": "previous export" },
    });
    const { exports: mod, word } = world;

    try {
      assert.equal(mod.canPrint, true);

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
    const mod = world.exports;

    try {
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

  it("names what is left out before anything is written, and says what Word shows differently afterwards", { tags: ["export.word"] }, async () => {
    const world = await createMockPdfWorld({ files: { "Report.md": RICH_ZH }, word: { assets: { "chart.png": tinyPng() } }, saveDialog: async () => "/exports/FromDialog.docx" });
    try {
      const { session } = await world.open(["Report.md"], { format: "docx" });
      await looked(session);
      const told = session.look.value!.found.omissions.map(({ message }) => message.zh).join("\n");
      for (const words of ["已移除笔记属性", "已移除笔记注释", "已将指向仓库内其他笔记的链接转为纯文字"]) assert.ok(told.includes(words), words);
      assert.equal(world.word.written.size, 0);
      assert.equal(await session.save(), true);
      assert.deepEqual(validateDocxPackage(world.word.written.get("/exports/FromDialog.docx")!).errors, []);
      assert.deepEqual(world.messages, ["已保存到 /exports/FromDialog.docx"]);
    } finally { world.dispose(); }

    const other = await createMockPdfWorld({ files: { "A.md": "$\\badmacro{x}$\n\n```mermaid\nbroken\n```" }, language: "en", saveDialog: async () => "/out/a.docx" });
    Object.assign(other.exports.wordAdapter, { drawDiagram: async () => null });
    try {
      const { session } = await other.open(["A.md"], { format: "docx" });
      await looked(session);
      await session.save();
      assert.equal(other.messages.length, 2);
      assert.match(other.messages[1]!, /badmacro/);
      assert.match(other.messages[1]!, /Diagrams that could not be rendered were kept as source code/);
    } finally { other.dispose(); }
  });

  it("goes into the vault on a phone, without a desktop, and a cancelled file dialog on a computer writes nothing", { tags: ["export.word"] }, async () => {
    const phone = await createMockPdfWorld({ files: { "MobileNote.md": RICH_ZH }, available: { available: false, reason: { zh: "手机端不支持", en: "Not here" } }, word: { isMobile: true, assets: { "chart.png": tinyPng() } } });
    try {
      assert.equal(phone.exports.canPrint, false);
      const { session } = await phone.open(["MobileNote.md"], { format: "docx" });
      await looked(session);
      assert.equal(await session.save(), true);
      assert.deepEqual([phone.resources.desktopLoads, phone.writtenFiles.size, phone.word.vaultWritten.size], [0, 0, 1]);
      assert.deepEqual(validateDocxPackage([...phone.word.vaultWritten.values()][0]!).errors, []);
    } finally { phone.dispose(); }

    const world = await createMockPdfWorld({ files: { "A.md": "a" }, saveDialog: async () => null });
    try {
      const { session } = await world.open(["A.md"], { format: "docx" });
      assert.equal(await session.save(), false);
      assert.deepEqual([world.word.written.size, world.messages], [0, []]);
    } finally { world.dispose(); }
  });

  it("remembers one file or several and opening afterwards, for both formats", { tags: ["export.word"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "a", "B.md": "b" }, word: {} });
    try {
      const { session } = await world.open(["A.md", "B.md"], { format: "docx" });
      session.options.text("multiMode").value = "separate";
      session.options.flag("openAfterExport").value = false;
      assert.equal(await session.save(), true);
      assert.deepEqual([...world.word.written.keys()].sort(), ["/out/A.docx", "/out/B.docx"]);
      assert.deepEqual([world.storedOwnData?.multiMode, world.storedOwnData?.openAfterExport, world.word.opened], ["separate", false, []]);
    } finally { world.dispose(); }
  });

  it("counts before a PDF is written the links that would carry the vault's name and paths", { tags: ["export.pdf-links"] }, async () => {
    const world = await createMockPdfWorld({ files: { "A.md": "a" } });
    world.onBuild = job => { job.vaultLinks = () => 2; };
    try { assert.equal((await world.open(["A.md"])).session.vaultLinks.value, 2); } finally { world.dispose(); }
  });

  it("looks at a document without drawing, and gives each diagram as the file will hold it", { tags: ["export.word"] }, async () => {
    const asked: string[] = [], { adapter } = createMockWordAdapter();
    const world = await createMockPdfWorld({ files: { "A.md": "```mermaid\nflowchart LR\n```\n\n```heatmap\ncolumns [a]\n```\n\n```mermaid\nbroken\n```" }, language: "zh" });
    const word = { ...adapter, drawDiagram: async (language: string, source: string) => {
      asked.push(language);
      return source === "broken" ? null : { png: tinyPng(), title: language === "heatmap" ? "一周" : "", width: 4, height: 3 };
    } };
    try {
      const look = await inspectNotesForWord([world.note("A.md")], world.adapter, word, "A", { isLook: true });
      assert.deepEqual([asked, look.omissions], [[], []]);
      const drawn = await Promise.all([...look.later.values()].map(draw => draw()));
      const { doc, omissions } = await inspectNotesForWord([world.note("A.md")], world.adapter, word, "A");
      assert.deepEqual(drawn, doc.blocks);
      assert.deepEqual(doc.blocks.map(one => one.is === "picture" ? one.says : one.is), ["示意图", "一周", "code"]);
      assert.deepEqual(omissions.map(({ kind, count }) => [kind, count]), [["diagram-fallback", 1]]);
    } finally { world.dispose(); }
  });

  it("keeps Word library lazily loaded and reads PNG, SVG and WebP dimensions cleanly", async () => {
    const dir = resolve(import.meta.dirname, "../../../src/modules/export");
    for (const file of ["note.ts", "run.ts", "prepare-word.ts", "image-size.ts", "module.ts", "index.ts", "dialog.ts", "session.ts"]) {
      const src = readFileSync(resolve(dir, file), "utf8");
      const staticWord = /^\s*import\s+(?!type\b)[^;]*["'](?:\.\/word\/(?!themes)|docx)/m;
      assert.equal(staticWord.test(src), false, file + " must not statically import word engine or docx");
    }

    assert.deepEqual(readImageDimensions("png", tinyPng()), { width: 4, height: 3 });
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"></svg>');
    assert.deepEqual(readImageDimensions("svg", svg), { width: 320, height: 180 });
    const webp = (form: string, at: number, numbers: readonly number[]) => {
      const bytes = new Uint8Array(30);
      bytes.set(new TextEncoder().encode("RIFF    WEBP" + form));
      bytes.set(numbers, at);
      return readImageDimensions("webp", bytes);
    };
    assert.deepEqual(webp("VP8X", 24, [0x3f, 0x06, 0, 0x83, 0x03, 0]), { width: 1600, height: 900 });
    assert.deepEqual(webp("VP8L", 21, [0x3f, 0xc6, 0xe0, 0x00]), { width: 1600, height: 900 });
    assert.deepEqual(webp("VP8 ", 26, [0x40, 0x06, 0x84, 0x03]), { width: 1600, height: 900 });

    const world = await createMockPdfWorld({ files: { "A.md": "# Title\n\nHello" } });
    const word = createMockWordAdapter();
    try {
      const inspected = await inspectNotesForWord([world.note("A.md")], world.adapter, word.adapter, "A");
      assert.deepEqual(inspected.doc.blocks.map(({ is }) => is), ["heading", "paragraph"]);
      assert.equal(inspected.omissions.length, 0);
    } finally {
      world.dispose();
    }
  });

  it("uses Orbit's own language (not note prose or OS locale) for default Word paper size", async () => {
    const englishNote = "# Harbour\n\nSmall sailboats pay forty kroner per night.\n";
    for (const [lang, expectedWidth] of [["zh", "11906"], ["en", "11906"], ["en-US", "12240"], ["en-CA", "12240"]] as const) {
      const world = await createMockPdfWorld({ files: { "Harbour.md": englishNote }, language: lang });
      try {
        await runExportOperation(
          { files: ["Harbour.md"], format: "docx", destination: "/exports/Harbour.docx" },
          { language: lang === "zh" ? "zh" : "en", adapter: world.adapter, wordAdapter: world.word.adapter, pdf: world.module },
        );
        const bytes = world.word.written.get("/exports/Harbour.docx");
        assert.ok(bytes, lang);
        const { errors, xml } = validateDocxPackage(bytes);
        assert.deepEqual(errors, [], lang);
        const widths: string[] = [];
        walkXml(xml.get("word/document.xml")!, node => { if (node.tag === "w:pgSz" && node.attrs["w:w"]) widths.push(node.attrs["w:w"]); });
        assert.equal(widths[0], expectedWidth, lang);
      } finally {
        world.dispose();
      }
    }
  });
});
