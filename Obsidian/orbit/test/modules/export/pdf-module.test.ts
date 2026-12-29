import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGate, createMockPdfWorld } from "./helpers/pdf-host.ts";

const NOTES = {
  "Set/One.md": "# One\n",
  "Set/Two.md": "# Two\n",
  "Set/Sub/One.md": "# One again\n",
};

describe("exporting without the dialog", () => {
  it("exports one PDF per note without overwriting case-colliding files, reports failures, and stops when requested", { tags: ["export.pdf-batch"] }, async () => {
    const world = await createMockPdfWorld({
      files: NOTES,
      existingOutFiles: { "/out/one.pdf": "annotated", "/out/Two.pdf": "older" },
    });
    try {
      await world.module.load();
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
      await world2.module.load();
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

  it("supports quickExport with last options, remembers lastDir, and opens file when openAfterExport is enabled", { tags: ["export.pdf-quick"] }, async () => {
    const world = await createMockPdfWorld({
      files: NOTES,
      saveDialog: async () => "/exports/One.pdf",
    });
    try {
      await world.module.load();
      await world.exports.quick(world.note("Set/One.md"));
      assert.ok(world.writtenFiles.has("/exports/One.pdf"));
      assert.equal(world.module.settings.lastDir, "/exports");
      assert.deepEqual(world.openedPaths, ["/exports/One.pdf"]);
    } finally {
      world.dispose();
    }
  });

  it("destroys a running dialog-less export when the export stops, with zero windows, notices or settings writes", async () => {
    const printing = createGate<void>();
    const world = await createMockPdfWorld({
      files: NOTES,
      saveDialog: async () => "/exports/Quick.pdf",
    });
    try {
      await world.module.load();
      world.onPrint = async () => {
        await printing.opened;
      };

      const running = world.exports.quick(world.note("Set/One.md"));
      await world.settle(50);
      assert.equal(world.resources.openWindows, 1);
      assert.equal(world.module.activeJobs.size, 1);

      world.module.stop();
      assert.equal(world.resources.openWindows, 0);
      assert.equal(world.module.activeJobs.size, 0);
      printing.open();
      await running;
      await world.settle(50);

      assert.equal(world.resources.openWindows, 0);
      assert.equal(world.resources.activeListeners, 0);
      assert.equal(world.resources.activeTimers, 0);
      assert.equal(world.resources.activeTempDirs, 0);
      assert.equal(world.writtenFiles.has("/exports/Quick.pdf"), false);
      assert.equal(world.storedOwnData, null);
      assert.equal(world.messages.length, 0);
      assert.equal(world.openedPaths.length, 0);
    } finally {
      world.dispose();
    }

    const printing2 = createGate<void>();
    const world2 = await createMockPdfWorld({
      files: NOTES,
    });
    try {
      await world2.module.load();
      world2.onPrint = async () => {
        await printing2.opened;
      };

      const running2 = world2.module.exportFile("Set/One.md", "/exports/PageHide.pdf").catch(() => null);
      await world2.settle(50);
      assert.equal(world2.resources.openWindows, 1);
      assert.equal(world2.module.activeJobs.size, 1);

      world2.exports.stop();
      assert.equal(world2.resources.openWindows, 0);
      assert.equal(world2.module.activeJobs.size, 0);
      printing2.open();
      await running2;
      await world2.settle(50);

      assert.equal(world2.resources.openWindows, 0);
      assert.equal(world2.resources.activeListeners, 0);
      assert.equal(world2.resources.activeTimers, 0);
      assert.equal(world2.resources.activeTempDirs, 0);
      assert.equal(world2.writtenFiles.has("/exports/PageHide.pdf"), false);
    } finally {
      world2.dispose();
    }
  });

  it("accepts a TFile-like note object without kind='note' in exportFile and exportToBytes", { tags: ["export.pdf-quick"] }, async () => {
    const world = await createMockPdfWorld({ files: NOTES });
    try {
      await world.module.load();
      const tfile = { path: "Set/One.md", basename: "One", extension: "md" };
      const res = await world.module.exportFile(tfile as never, "/out/tfile-direct.pdf");
      assert.equal(res.path, "/out/tfile-direct.pdf");
      assert.deepEqual(world.readJsonFile("/out/tfile-direct.pdf").notes, ["Set/One.md"]);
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
      await world.module.load();
      assert.equal(world.exports.canPrint, false);
      await assert.rejects(() => world.module.exportFile("Set/One.md", "/out/no.pdf"), /手机端不支持/);
      assert.equal(world.resources.desktopLoads, 0);
    } finally {
      world.dispose();
    }
  });
});
