import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { desktopExportFiles } from "../../src/platform/desktop/export-files.ts";
import { exportFolder, exportName } from "../../src/platform/export-files.ts";

describe("export file names", () => {
  it("keeps CJK titles, replaces forbidden characters and trims trailing dots", { tags: ["export.word", "export.pdf-batch"] }, () => {
    assert.equal(exportName("中文笔记", "pdf"), "中文笔记.pdf");
    assert.equal(exportName("项目汇报：第一章?", "docx"), "项目汇报：第一章.docx");
    assert.equal(exportName("  中文 笔记.  ", "pdf"), "中文 笔记.pdf");
    assert.equal(exportName("报告/初稿. ", "pdf"), "报告 初稿.pdf");
    assert.equal(exportName("CON 报告", "pdf"), "CON 报告.pdf");
  });

  it("escapes Windows-reserved stems with an extension, suffix or superscript digit", { tags: ["export.word", "export.pdf-batch"] }, () => {
    assert.equal(exportName("nul.txt", "docx"), "_nul.txt.docx");
    assert.equal(exportName("COM1", "pdf"), "_COM1.pdf");
    assert.equal(exportName("LPT9.report", "docx"), "_LPT9.report.docx");
    assert.equal(exportName("CON .pdf", "pdf"), "_CON .pdf");
    assert.equal(exportName("COM¹", "pdf"), "_COM¹.pdf");
    assert.equal(exportName("console", "pdf"), "console.pdf");
    assert.equal(exportName("COM10", "pdf"), "COM10.pdf");
  });

  it("adds the duplicate suffix before the extension among CJK, case-twin and remembered names", { tags: ["export.pdf-batch"] }, () => {
    const folder = exportFolder("/out", ["我的笔记.pdf", "Report.PDF"], (dir, name) => dir + "/" + name);
    assert.equal(folder.reserve("我的笔记", "pdf"), "/out/我的笔记 2.pdf");
    assert.equal(folder.reserve("我的笔记", "pdf"), "/out/我的笔记 3.pdf");
    assert.equal(folder.reserve("report", "pdf"), "/out/report 2.pdf");
    assert.equal(folder.reserve("新报告.PDF", "pdf"), "/out/新报告.PDF");
    assert.equal(folder.reserve("新报告", "pdf"), "/out/新报告 2.pdf");
    folder.remember("/out/我的笔记 4.pdf");
    assert.equal(folder.reserve("我的笔记", "pdf"), "/out/我的笔记 5.pdf");
  });

  it("returns null on a cancelled save or folder dialog and reserves duplicates from the folder on disk", { tags: ["export.pdf-batch"] }, async () => {
    let save: { canceled: boolean; filePath?: string } = { canceled: true };
    let open: { canceled: boolean; filePaths?: string[] } = { canceled: true };
    const dialog = { showSaveDialog: async () => save, showOpenDialog: async () => open };
    const electron = { remote: { getCurrentWindow: () => ({}), dialog } };
    const desktop = desktopExportFiles(async () => electron as unknown as typeof import("electron"));
    const dir = await mkdtemp(join(tmpdir(), "orbit-export-names-"));
    try {
      assert.equal(await desktop.pickSavePath("中文笔记", dir, "pdf"), null);
      save = { canceled: false };
      assert.equal(await desktop.pickSavePath("中文笔记", dir, "pdf"), null);
      save = { canceled: false, filePath: join(dir, "我的笔记") };
      assert.equal(await desktop.pickSavePath("我的笔记", dir, "pdf"), join(dir, "我的笔记.pdf"));
      assert.equal(await desktop.pickFolder(dir), null);
      open = { canceled: false, filePaths: [] };
      assert.equal(await desktop.pickFolder(dir), null);
      open = { canceled: false, filePaths: [dir] };
      assert.equal(await desktop.pickFolder(dir), dir);
      await writeFile(join(dir, "我的笔记.pdf"), "old");
      const folder = await desktop.folder(dir);
      assert.equal(folder.reserve("我的笔记", "pdf"), join(dir, "我的笔记 2.pdf"));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
