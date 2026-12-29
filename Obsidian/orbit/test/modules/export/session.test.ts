import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createGate, createMockPdfWorld, type MockPdfHostOptions } from "./helpers/pdf-host.ts";

const NOTES = { "Set/One.md": "# One\n", "Set/Two.md": "# Two\n" };
const PAGES: Readonly<Record<string, number>> = { A4: 3, A5: 6 };

async function opened(paths: readonly string[] = ["Set/One.md"], options: MockPdfHostOptions = {}, format: "pdf" | "docx" = "pdf") {
  const world = await createMockPdfWorld({
    files: NOTES, existingOutFiles: { "/out/keep.txt": "" }, pagesFor: ({ pageSize }) => PAGES[String(pageSize)] ?? 3,
    saveDialog: async () => "/out/Result.pdf", folderDialog: async () => "/out", ...options,
  });
  await world.module.load();
  return { world, ...await world.open(paths, { format }) };
}
const saved = ({ writtenFiles }: { writtenFiles: Map<string, Uint8Array> }) => [...writtenFiles.keys()].sort();

describe("one export to PDF", () => {
  it("stays as it is when the person cancels the file dialog, and writes nothing", async () => {
    const { world, session } = await opened(undefined, { saveDialog: async () => null });
    try {
      assert.equal(await session.save(), false);
      assert.deepEqual([saved(world), session.failed.value, world.storedOwnData], [["/out/keep.txt"], null, null]);
    } finally { world.dispose(); }
  });

  it("exports only page 2 after switching from Word to PDF on narrow Options without a preview", { tags: ["export.pdf-dialog"] }, async () => {
    const { world, session } = await opened(undefined, {}, "docx");
    try {
      session.narrow.value = true;
      session.tab.value = "options";
      world.onBuild = job => { job.vaultLinks = () => 1; };
      session.format.value = "pdf";
      session.pages.value = "some";
      session.range.value = "2";
      assert.equal(await session.save(), true);
      assert.equal(world.readJsonFile("/out/Result.pdf").pageRange, "2");
      assert.equal(world.prints.at(-1)?.options.pageRanges, "2");
      assert.equal(session.vaultLinks.value, 1);
      assert.equal(world.dom.document.querySelectorAll("[data-page]").length, 0);
    } finally { world.dispose(); }
  });

  it("keeps pages 1-3 when narrow Options changes a three-page A4 preview to six A5 pages", { tags: ["export.pdf-paper"] }, async () => {
    const { world, session, hidePreview } = await opened();
    try {
      assert.equal(session.printed.value?.info.pages, 3);
      session.narrow.value = true;
      session.tab.value = "options";
      hidePreview();
      session.options.text("pageSize").value = "A5";
      session.pages.value = "some";
      session.range.value = "1–3";
      assert.equal(await session.save(), true);
      const { pageSize, pageRange } = world.readJsonFile("/out/Result.pdf");
      assert.deepEqual([pageSize, pageRange, world.prints.at(-1)?.settings?.pageCount], ["A5", "1-3", 6]);
    } finally { world.dispose(); }
  });

  it("refuses a page missing from the final layout before opening the file dialog", { tags: ["export.pdf-paper"] }, async () => {
    const { world, session, hidePreview } = await opened(undefined, { settings: { pageSize: "A5" } });
    try {
      hidePreview();
      session.options.text("pageSize").value = "A4";
      session.pages.value = "some";
      session.range.value = "5";
      assert.equal(await session.save(), false);
      assert.equal(session.refuse()?.[1], "These pages are not in the document.");
      assert.deepEqual([world.asked.save, saved(world)], [[], ["/out/keep.txt"]]);
    } finally { world.dispose(); }
  });

  it("counts a page range against the paper that was chosen right before", { tags: ["export.pdf-paper"] }, async () => {
    const { world, session } = await opened();
    try {
      session.pages.value = "some";
      session.range.value = "2-";
      session.options.text("pageSize").value = "A5";
      const saving = session.save();
      await world.settle(1000);
      assert.equal(await saving, true);
      const { pageSize, pageRange } = world.readJsonFile("/out/Result.pdf");
      assert.deepEqual([pageSize, pageRange], ["A5", "2-6"]);
      assert.deepEqual(world.messages, ["已保存到 /out/Result.pdf"]);
      assert.deepEqual(world.openedPaths, ["/out/Result.pdf"]);
    } finally { world.dispose(); }
  });

  it("refuses pages that are not in the document, in words", async () => {
    const { world, session } = await opened();
    try {
      session.pages.value = "some";
      session.range.value = "9";
      assert.deepEqual(session.refuse(), ["文档中没有这些页面。", "These pages are not in the document."]);
      session.pages.value = "all";
      assert.equal(session.refuse(), null);
    } finally { world.dispose(); }
  });

  it("saves the theme and the paper chosen last, while an older preview is still being printed", { tags: ["export.pdf-dialog"] }, async () => {
    const printing = createGate<void>(), building = createGate<void>(), { world, session } = await opened();
    try {
      world.onBuild = () => building.opened;
      world.onPrint = async () => { world.onPrint = null; await printing.opened; };
      session.options.text("pageSize").value = "A5";
      await world.settle(400);
      session.options.text("theme").value = "dark";
      const saving = session.save();
      await world.settle(400);
      printing.open();
      building.open();
      await world.settle(1000);
      assert.equal(await saving, true);
      const { pageSize, theme } = world.readJsonFile("/out/Result.pdf");
      assert.deepEqual([pageSize, theme], ["A5", "dark"]);
    } finally { world.dispose(); }
  });

  it("says nothing of an error of a preview that a newer choice has replaced, and shows one that counts, with a way to try again", async () => {
    const first = createGate<void>(), { world, session } = await opened();
    try {
      world.onBuild = async (_job, { theme }) => { if (theme === "dark") { await first.opened; throw new Error("The window is gone."); } };
      session.options.text("theme").value = "dark";
      await world.settle(400);
      session.options.text("theme").value = "app";
      first.open();
      await world.settle(10);
      assert.equal(session.failed.value, null);
      await world.settle(1000);
      assert.deepEqual([session.failed.value, session.printed.value?.info.pages], [null, 3]);
      world.onBuild = () => { throw new Error("Printing took too long."); };
      session.options.text("theme").value = "light";
      await world.settle(1000);
      assert.deepEqual(session.failed.value, ["打印用时过长。", "Printing took too long."]);
      world.onBuild = null;
      session.draw();
      await world.settle(1000);
      assert.deepEqual([session.failed.value, session.drawing.value], [null, false]);
    } finally { world.dispose(); }
  });

  it("keeps the pages it has while Word is looked at, and prints them no second time", async () => {
    const { world, session } = await opened();
    try {
      const { length } = world.prints;
      session.format.value = "docx";
      for (let turn = 0; turn < 60 && !session.look.value; turn++) await new Promise(done => setTimeout(done, 15));
      assert.ok(session.look.value);
      session.format.value = "pdf";
      const place = world.dom.document.createElement("div");
      session.show(place, world.exports.ui.host.life.child());
      await world.settle(1000);
      assert.deepEqual([world.prints.length, place.querySelectorAll("[data-page]").length], [length, 3]);
    } finally { world.dispose(); }
  });

  it("leaves a page out by the number below it and takes it back, with Shift all from the last one on, and a press on the page changes nothing", { tags: ["export.pdf-dialog"] }, async () => {
    const { world, session } = await opened(undefined, { pagesFor: () => 5 });
    try {
      const press = (find: string, shiftKey = false) => { world.dom.document.querySelector(find)!.dispatchEvent(new world.dom.window.MouseEvent("click", { bubbles: true, shiftKey })); return [session.pages.value, session.range.value]; };
      const page = (number: number, shiftKey = false) => press(`[data-page="${number}"] .orbit-export-number`, shiftKey);
      assert.deepEqual([page(2), page(4), page(5, true), page(2), page(4), page(5)], [["some", "1, 3-5"], ["some", "1, 3, 5"], ["some", "1, 3"], ["some", "1-3"], ["some", "1-4"], ["all", ""]]);
      assert.deepEqual([page(1), page(5, true)], [["some", "2-5"], ["all", ""]], "after the last page has gone, all are back");
      assert.deepEqual(press('[data-page="3"]'), ["all", ""]);
    } finally { world.dispose(); }
  });

  it("hands the bytes over whole although the preview gives its copy away", async () => {
    const { world, session } = await opened();
    try {
      assert.ok(session.printed.value!.bytes.byteLength > 0);
      await session.save();
      assert.deepEqual(world.readJsonFile("/out/Result.pdf").notes, ["Set/One.md"]);
    } finally { world.dispose(); }
  });

  it("closes the print window when the export is closed in the middle, and leaves no file", async () => {
    const printing = createGate<void>(), { world, session, close } = await opened();
    try {
      world.onPrint = () => printing.opened;
      session.options.text("pageSize").value = "A5";
      await world.settle(400);
      const saving = session.save();
      close();
      assert.equal(world.resources.openWindows, 0);
      printing.open();
      await world.settle(1000);
      assert.equal(await saving, true);
      assert.deepEqual([saved(world), world.messages], [["/out/keep.txt"], []]);
    } finally { world.dispose(); }
  });
});

describe("several notes", () => {
  it("are written one by one, stop when the export is closed, and pages can't be chosen then", { tags: ["export.pdf-batch"] }, async () => {
    const printing = createGate<void>(), { world, session, close } = await opened(["Set/One.md", "Set/Two.md"]);
    try {
      session.pages.value = "some";
      session.range.value = "2-3";
      session.options.text("multiMode").value = "separate";
      assert.equal(session.chosen.value.ranges.length, 0);
      session.pick(3, false);
      assert.equal(session.range.value, "2-3");
      world.onPrint = async () => { world.onPrint = null; await printing.opened; };
      const saving = session.save();
      await world.settle(100);
      assert.deepEqual(session.doing.value, ["正在导出第 1 篇，共 2 篇…", "Exporting 1 of 2…"]);
      close();
      printing.open();
      await world.settle(1000);
      assert.equal(await saving, true);
      assert.deepEqual([saved(world), world.messages], [["/out/One.pdf", "/out/keep.txt"], ["已保存到 /out"]]);
    } finally { world.dispose(); }
  });

  it("are all tried, and those that failed are named with the reason", { tags: ["export.pdf-batch"] }, async () => {
    const { world, session } = await opened(["Set/One.md", "Set/Two.md"]);
    try {
      session.options.text("multiMode").value = "separate";
      world.onBuild = ({ files }) => { if (files[0]?.path === "Set/One.md") throw new Error("Printing took too long."); };
      assert.equal(await session.save(), true);
      assert.deepEqual(saved(world), ["/out/Two.pdf", "/out/keep.txt"]);
      assert.equal(world.messages[1], "没有导出One：打印用时过长。");
    } finally { world.dispose(); }
  });
});

describe("the options", () => {
  it("keep numbers within their limits and fall back while a field is empty", { tags: ["export.pdf-paper"] }, async () => {
    const { world, session: { options } } = await opened(undefined, { settings: { scale: 115 } });
    try {
      const width = options.text("customWidth"), read = (typed: string) => { width.value = typed; return options.now.value.customWidth; };
      assert.deepEqual([options.now.value.scale, read("120"), read("2"), read("9999"), read("")], [115, 120, 30, 3000, 210]);
    } finally { world.dispose(); }
  });

  it("count what was changed under Advanced, and reset exactly that", { tags: ["export.pdf-replace"] }, async () => {
    const { world, session: { options } } = await opened(undefined, { settings: { pageSize: "A5", scale: 80, outline: false, headerLeft: "Draft" } });
    try {
      assert.equal(options.changed.value, 3);
      options.reset();
      const { pageSize, scale, outline, headerLeft } = options.now.value;
      assert.deepEqual([options.changed.value, pageSize, scale, outline, headerLeft], [0, "A5", 100, true, ""]);
    } finally { world.dispose(); }
  });

  it("are remembered with the folder when a file is written", { tags: ["export.pdf-replace"] }, async () => {
    const { world, session } = await opened();
    try {
      session.options.text("margin").value = "wide";
      await session.save();
      assert.deepEqual([world.storedOwnData?.margin, world.storedOwnData?.lastDir, world.storedOwnData && "customCss" in world.storedOwnData], ["wide", "/out", false]);
    } finally { world.dispose(); }
  });
});
