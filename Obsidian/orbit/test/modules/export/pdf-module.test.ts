import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGate, createMockPdfWorld } from "./helpers/pdf-host.ts";

const NOTES = {
  "Set/One.md": "# One\n",
  "Set/Two.md": "# Two\n",
  "Set/Sub/One.md": "# One again\n",
};

describe("ExportPdfModule lifecycle, menus, batch export, and platform gating", () => {
  it("replaces Obsidian's built-in export and restores it on stop even when another plugin wrapped it", async () => {
    const world = await createMockPdfWorld({ files: NOTES });
    try {
      await world.module.start();
      const opened: number[] = [];
      world.module.openDialog = files => {
        opened.push(files.length);
        return null;
      };
      const wrapped = world.builtinState.proto.printToPdf;
      world.builtinState.proto.printToPdf = note => wrapped(note);

      world.builtinState.proto.printToPdf(world.note("Set/One.md"));
      assert.deepEqual([opened.length, world.builtinState.calls], [1, 0]);

      world.module.stop();
      world.builtinState.proto.printToPdf(world.note("Set/One.md"));
      assert.deepEqual([opened.length, world.builtinState.calls], [1, 1]);
    } finally {
      world.dispose();
    }
  });

  it("never leaks built-in export patch or commands if stopped before loadSettings resolves", async () => {
    const world = await createMockPdfWorld({ files: NOTES });
    const release = createGate<void>();
    const origLoad = world.adapter.loadSettings.bind(world.adapter);
    world.adapter.loadSettings = async () => {
      await release.opened;
      return origLoad();
    };
    try {
      const starting = world.module.start();
      world.module.stop();
      release.open();
      await starting;
      assert.equal(world.commands.size, 0);
      assert.equal(world.ribbons.length, 0);
      assert.equal(world.module.builtinPatched, false);
    } finally {
      world.dispose();
    }
  });

  it("relabels commands and ribbon live on language change and clears cssCache on css-change", async () => {
    const world = await createMockPdfWorld({ files: NOTES, language: "zh-CN" });
    try {
      await world.module.start();
      assert.match(world.commands.get("orbit:export.run-pdf")!.name, /将当前笔记导出为 PDF$/);
      assert.equal(world.ribbons[0]!.label, "导出为 PDF");

      world.language = "en";
      world.triggerLanguageChange();
      assert.match(world.commands.get("orbit:export.run-pdf")!.name, /Export the current note to PDF$/);
      assert.equal(world.ribbons[0]!.label, "Export to PDF");

      world.module.cssCache.set("app://theme.css", "body{}");
      const v0 = world.module.cssVersion;
      world.triggerCssChange();
      assert.equal(world.module.cssCache.size, 0);
      assert.equal(world.module.cssVersion, v0 + 1);
    } finally {
      world.dispose();
    }
  });

  it("exports one PDF per note without overwriting case-colliding files, reports failures, and stops when requested", async () => {
    const world = await createMockPdfWorld({
      files: NOTES,
      existingOutFiles: { "/out/one.pdf": "annotated", "/out/Two.pdf": "older" },
    });
    try {
      await world.module.start();
      const files = ["Set/One.md", "Set/Two.md", "Set/Sub/One.md"].map(p => world.note(p));
      await world.module.exportSeparately(files, world.module.settings, "/out");
      assert.equal(new TextDecoder().decode(world.writtenFiles.get("/out/one.pdf")), "annotated");
      assert.equal(new TextDecoder().decode(world.writtenFiles.get("/out/Two.pdf")), "older");
      assert.deepEqual(
        Array.from(world.writtenFiles.keys()).sort(),
        ["/out/One 2.pdf", "/out/One 3.pdf", "/out/Two 2.pdf", "/out/Two.pdf", "/out/one.pdf"],
      );
    } finally {
      world.dispose();
    }

    const world2 = await createMockPdfWorld({ files: NOTES, existingOutFiles: { "/out/keep.txt": "" } });
    try {
      await world2.module.start();
      let stop = false;
      world2.onPrint = () => {
        stop = true;
      };
      const res = await world2.module.exportSeparately(
        ["Set/One.md", "Set/Two.md"].map(p => world2.note(p)),
        world2.module.settings,
        "/out",
        { stopped: () => stop },
      );
      assert.equal(res.count, 1);
      assert.deepEqual(Array.from(world2.writtenFiles.keys()).sort(), ["/out/One.pdf", "/out/keep.txt"]);
    } finally {
      world2.dispose();
    }
  });

  it("supports quickExport with last options, remembers lastDir, and opens file when openAfterExport is enabled", async () => {
    const world = await createMockPdfWorld({
      files: NOTES,
      saveDialog: async () => "/exports/One.pdf",
    });
    try {
      await world.module.start();
      await world.module.quickExport(world.note("Set/One.md"));
      assert.ok(world.writtenFiles.has("/exports/One.pdf"));
      assert.equal(world.module.settings.lastDir, "/exports");
      assert.deepEqual(world.openedPaths, ["/exports/One.pdf"]);
    } finally {
      world.dispose();
    }
  });

  it("is not offered on phones or where printing is unavailable, reports why, and never touches the desktop backend", async () => {
    const phoneReason = { zh: "手机端不支持打印窗口 PDF 导出。", en: "PDF export via a print window is not available on this device." };
    const world = await createMockPdfWorld({
      files: NOTES,
      available: { available: false, reason: phoneReason },
    });
    try {
      await world.module.start();
      assert.deepEqual(world.module.availability(), { available: false, reason: phoneReason });
      assert.equal(world.commands.size, 0);
      assert.equal(world.ribbons.length, 0);
      assert.equal(world.module.builtinPatched, false);
      assert.equal(world.resources.desktopLoads, 0);

      const dialog = world.module.openDialog([world.note("Set/One.md")]);
      assert.equal(dialog, null);
      assert.ok(world.messages.some(m => m.includes("手机端不支持")));
      await assert.rejects(() => world.module.exportFile("Set/One.md", "/out/no.pdf"), /手机端不支持/);
      assert.equal(world.resources.desktopLoads, 0);
    } finally {
      world.dispose();
    }
  });
});
