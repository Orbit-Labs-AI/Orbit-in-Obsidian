import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGate, createMockPdfWorld, openTestDialog, type MockPdfHostOptions } from "./helpers/pdf-host.ts";

const NOTES = {
  "Set/One.md": "# One\n",
  "Set/Two.md": "# Two\n",
};
const PAGES: Readonly<Record<string, number>> = Object.freeze({ A4: 3, A5: 6 });

async function dialogApp(paths: readonly string[] = ["Set/One.md"], options: MockPdfHostOptions = {}) {
  const world = await createMockPdfWorld({
    files: NOTES,
    existingOutFiles: { "/out/keep.txt": "" },
    pagesFor: payload => PAGES[String(payload.pageSize)] ?? 3,
    saveDialog: options.saveDialog ?? (async () => "/out/Result.pdf"),
    folderDialog: options.folderDialog ?? (async () => "/out"),
    ...options,
  });
  await world.module.start();
  const dialog = await openTestDialog(world, paths);
  const doc = world.dom.document;
  const root = doc.querySelector(".orbit-pdf-dialog") as HTMLElement;
  const button = (text: string) =>
    Array.from(root.querySelectorAll("button")).find(node => node.textContent?.trim() === text)!;
  const select = (optionValue: string, nextValue: string) => {
    const node = Array.from(root.querySelectorAll("select")).find(item =>
      Array.from(item.querySelectorAll("option")).some(entry => entry.value === optionValue),
    )!;
    node.value = nextValue;
    node.dispatchEvent(new world.dom.window.Event("change", { bubbles: true }));
  };
  const type = (node: HTMLInputElement, text: string) => {
    node.focus();
    node.value = text;
    node.dispatchEvent(new world.dom.window.Event("input", { bubbles: true }));
  };
  return { world, dialog, root, button, select, type };
}

describe("exporting from the PDF dialog", () => {
  it("asks for a save path once even if Export is clicked twice", async () => {
    const chosen = createGate<string | null>();
    const app = await dialogApp(["Set/One.md"], { saveDialog: () => chosen.opened });
    try {
      app.button("导出").click();
      app.button("导出").click();
      await app.world.settle(100);
      void app.dialog.doExport();
      chosen.open("/out/Result.pdf");
      await app.world.settle(1000);
      assert.equal(app.world.asked.save.length, 1);
      assert.deepEqual(app.world.readJsonFile("/out/Result.pdf").notes, ["Set/One.md"]);
    } finally {
      app.world.dispose();
    }
  });

  it("stays ready for another try after the save dialog is cancelled", async () => {
    const app = await dialogApp(["Set/One.md"], { saveDialog: async () => null });
    try {
      app.button("导出").click();
      await app.world.settle(1000);
      assert.equal(app.world.module.dialogs.size, 1);
      assert.equal(app.button("导出").disabled, false);
      assert.equal(app.button("导出").classList.contains("is-loading"), false);
    } finally {
      app.world.dispose();
    }
  });

  it("counts a page range against the paper chosen right before Export", { tags: ["export.pdf-dialog"] }, async () => {
    const app = await dialogApp();
    try {
      app.dialog.setRange("2-");
      app.select("A5", "A5");
      app.button("导出").click();
      await app.world.settle(1000);
      const result = app.world.readJsonFile("/out/Result.pdf");
      assert.deepEqual([result.pageSize, result.pageRange], ["A5", "2-6"]);
    } finally {
      app.world.dispose();
    }
  });

  it("exports in the theme chosen while a preview was still rendering", { tags: ["export.pdf-dialog"] }, async () => {
    const printing = createGate<void>();
    const building = createGate<void>();
    const chosen = createGate<string | null>();
    const app = await dialogApp(["Set/One.md"], { saveDialog: () => chosen.opened });
    try {
      app.world.onBuild = async () => {
        await building.opened;
      };
      app.world.onPrint = async () => {
        app.world.onPrint = null;
        await printing.opened;
      };
      app.select("A5", "A5");
      await app.world.settle(400);
      app.button("深色").click();
      await app.world.settle(30);
      app.button("导出").click();
      await app.world.settle(40);
      printing.open();
      await app.world.settle(200);
      chosen.open("/out/Result.pdf");
      await app.world.settle(200);
      building.open();
      await app.world.settle(1000);
      const result = app.world.readJsonFile("/out/Result.pdf");
      assert.deepEqual([result.pageSize, result.theme], ["A5", "dark"]);
      assert.equal(app.world.module.dialogs.size, 0);
    } finally {
      app.world.dispose();
    }
  });

  it("ignores an error from a stale render superseded by a newer theme", async () => {
    const app = await dialogApp();
    const first = createGate<void>();
    try {
      app.world.onBuild = async (_job, settings) => {
        if (settings.theme === "dark") {
          await first.opened;
          throw new Error("The window is gone.");
        }
      };
      app.button("深色").click();
      await app.world.settle(100);
      app.button("与应用一致").click();
      await app.world.settle(1000);
      first.open();
      await app.world.settle(1000);
      const banner = app.root.querySelector(".st") as HTMLElement;
      assert.equal(banner.hidden, true, banner.textContent || "");
      assert.equal(app.button("导出").disabled, false);
    } finally {
      app.world.dispose();
    }
  });

  it("syncs custom width across Custom and Single modes, clamps out-of-range input, and fills scale slider track", { tags: ["export.pdf-paper"] }, async () => {
    const app = await dialogApp(["Set/One.md"], { settings: { scale: 115 } });
    try {
      const slider = app.root.querySelector('input[type="range"]') as HTMLInputElement;
      assert.equal(slider.style.getPropertyValue("--slider-fill-ratio"), "0.5");
      app.type(slider, "200");
      assert.equal(slider.style.getPropertyValue("--slider-fill-ratio"), "1");

      app.select("Custom", "Custom");
      const widthInputs = Array.from(app.root.querySelectorAll<HTMLInputElement>('input[type="number"]'))
        .filter(node => node.min === "30" && node.max === "3000");
      app.type(widthInputs[0]!, "120");
      app.select("Single", "Single");
      assert.deepEqual([app.dialog.s.customWidth, widthInputs[1]!.value], [120, "120"]);
      app.type(widthInputs[1]!, "2");
      widthInputs[1]!.dispatchEvent(new app.world.dom.window.Event("change", { bubbles: true }));
      assert.deepEqual([app.dialog.s.customWidth, widthInputs[1]!.value], [30, "30"]);
    } finally {
      app.world.dispose();
    }
  });

  it("hides page range in separate mode, stops after current note on cancel, and reports partial failures", { tags: ["export.pdf-batch"] }, async () => {
    const app = await dialogApp(["Set/One.md", "Set/Two.md"]);
    try {
      app.dialog.setRange("2-3");
      app.button("每篇笔记一个 PDF").click();
      await app.world.settle(1000);
      assert.equal((app.root.querySelector(".rng") as HTMLElement).hidden, true);
      app.dialog.pickPage(2, false);
      assert.equal(app.dialog.pageRange, "");

      const printing = createGate<void>();
      app.world.onPrint = async () => {
        app.world.onPrint = null;
        await printing.opened;
      };
      app.button("导出").click();
      await app.world.settle(100);
      app.button("取消").click();
      printing.open();
      await app.world.settle(1000);
      const saved = Array.from(app.world.writtenFiles.keys()).sort();
      assert.deepEqual(saved, ["/out/One.pdf", "/out/keep.txt"]);
      assert.ok(app.world.messages.some(m => m.includes("保存 1 个 PDF 文件")));
    } finally {
      app.world.dispose();
    }

    const app2 = await dialogApp(["Set/One.md", "Set/Two.md"]);
    try {
      app2.button("每篇笔记一个 PDF").click();
      await app2.world.settle(1000);
      app2.world.onBuild = job => {
        if (job.files[0]?.path === "Set/One.md") throw new Error("Printing took too long.");
      };
      app2.button("导出").click();
      await app2.world.settle(1000);
      assert.deepEqual(Array.from(app2.world.writtenFiles.keys()).sort(), ["/out/Two.pdf", "/out/keep.txt"]);
      assert.ok(app2.world.messages.some(m => m.includes("One") && m.includes("打印用时过长")));
    } finally {
      app2.world.dispose();
    }
  });

  it("changes segmented choices with arrow keys, Home, and End and moves focus and tabIndex", async () => {
    const app = await dialogApp(["Set/One.md", "Set/Two.md"], { language: "en" });
    try {
      const dispatchKey = (target: HTMLElement, key: string) => {
        const ev = new app.world.dom.window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        target.dispatchEvent(ev);
        return ev;
      };

      const portrait = app.button("Portrait");
      const landscape = app.button("Landscape");
      portrait.focus();
      assert.equal(portrait.tabIndex, 0);
      assert.equal(landscape.tabIndex, -1);

      const evRight = dispatchKey(portrait, "ArrowRight");
      assert.equal(evRight.defaultPrevented, true);
      assert.equal(app.dialog.s.landscape, true);
      assert.equal(landscape.getAttribute("aria-checked"), "true");
      assert.equal(landscape.tabIndex, 0);
      assert.equal(portrait.tabIndex, -1);
      assert.equal(app.world.dom.document.activeElement, landscape);

      dispatchKey(landscape, "ArrowLeft");
      assert.equal(app.dialog.s.landscape, false);
      assert.equal(portrait.getAttribute("aria-checked"), "true");

      const light = app.button("Light");
      const dark = app.button("Dark");
      const asApp = app.button("As in the app");
      light.focus();
      dispatchKey(light, "End");
      assert.equal(app.dialog.s.theme, "app");
      assert.equal(asApp.getAttribute("aria-checked"), "true");
      dispatchKey(asApp, "ArrowRight");
      assert.equal(app.dialog.s.theme, "light");
      dispatchKey(light, "ArrowDown");
      assert.equal(app.dialog.s.theme, "dark");
      assert.equal(dark.getAttribute("aria-checked"), "true");
      dispatchKey(dark, "Home");
      assert.equal(app.dialog.s.theme, "light");

      const allPages = app.button("All");
      const somePages = app.button("Some pages");
      allPages.focus();
      dispatchKey(allPages, "ArrowRight");
      assert.equal(somePages.getAttribute("aria-checked"), "true");

      const onePdf = app.button("One PDF");
      const sepPdf = app.button("One PDF for each note");
      onePdf.focus();
      dispatchKey(onePdf, "ArrowRight");
      assert.equal(app.dialog.s.multiMode, "separate");
      assert.equal(sepPdf.getAttribute("aria-checked"), "true");
    } finally {
      app.world.dispose();
    }
  });

  it("keeps cached preview PDF bytes intact when PDF.js transfers its input buffer to a worker", async () => {
    const app = await dialogApp(["Set/One.md"]);
    try {
      assert.ok(app.dialog.last && app.dialog.last.bytes.byteLength > 0);
      assert.ok(app.dialog.last.bytes.buffer.byteLength > 0);
      app.button("导出").click();
      await app.world.settle(1000);
      const written = app.world.writtenFiles.get("/out/Result.pdf");
      assert.ok(written && written.byteLength > 0);
      assert.deepEqual(app.world.readJsonFile("/out/Result.pdf").notes, ["Set/One.md"]);
    } finally {
      app.world.dispose();
    }
  });
});
