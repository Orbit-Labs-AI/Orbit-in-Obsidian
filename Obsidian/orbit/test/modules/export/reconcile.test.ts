import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PrintDocument } from "../../../src/modules/export/pdf/engine.ts";
import { DEFAULT_SETTINGS } from "../../../src/modules/export/pdf/settings.ts";
import { createMockPdfWorld, openTestDialog } from "./helpers/pdf-host.ts";

const NOTES = {
  "Set/One.md": "# Heading One\nBody with footnote[^1]\n\n[^1]: Note text",
  "Set/Other.md": "# Other Note\n",
};

describe("export reconciliation proofs", () => {
  it("enters page ranges by typing into the dialog input and clicking or Shift-clicking preview pages", { tags: ["export.pdf-dialog"] }, async () => {
    const world = await createMockPdfWorld({
      files: NOTES,
      pagesFor: payload => (payload.pageSize === "A5" ? 8 : 5),
      saveDialog: async () => "/out/Clicked.pdf",
    });
    await world.module.start();
    try {
      const dialog = await openTestDialog(world, ["Set/One.md"]);
      const root = world.dom.document.querySelector(".orbit-pdf-dialog") as HTMLElement;
      const rangeModeBtn = root.querySelector('button[data-id="range"]') as HTMLButtonElement;
      assert.ok(rangeModeBtn);
      rangeModeBtn.click();
      const input = root.querySelector('input[type="text"][placeholder="2-5, 8"]') as HTMLInputElement;
      assert.ok(input && !input.hidden);
      input.value = "2-4";
      input.dispatchEvent(new world.dom.window.Event("input", { bubbles: true }));
      assert.equal(dialog.pageRange, "2-4");

      const pages = Array.from(root.querySelectorAll<HTMLElement>(".pg[data-page]"));
      assert.ok(pages.length >= 4);
      pages[1]!.dispatchEvent(new world.dom.window.MouseEvent("click", { bubbles: true, shiftKey: false }));
      assert.equal(dialog.pageRange, "2-4");
      pages[2]!.dispatchEvent(new world.dom.window.MouseEvent("click", { bubbles: true, shiftKey: true }));
      assert.equal(dialog.pageRange, "2-3");

      const paperSelect = Array.from(root.querySelectorAll("select")).find(sel =>
        Array.from(sel.querySelectorAll("option")).some(opt => opt.value === "A5"),
      )!;
      paperSelect.value = "A5";
      paperSelect.dispatchEvent(new world.dom.window.Event("change", { bubbles: true }));
      await world.settle(500);
      assert.equal(dialog.pageCount, 8);
    } finally {
      world.dispose();
    }
  });

  it("applies all six header and footer slots and their font size into @page rules", { tags: ["export.pdf-header"] }, async () => {
    const world = await createMockPdfWorld({ files: NOTES, useRealEngine: true });
    await world.module.start();
    try {
      const file = world.note("Set/One.md");
      const job = new PrintDocument(world.module.engineHost, [file], "Annual Report");
      const doc = world.dom.document;
      const root = doc.createElement("div");
      const page = doc.createElement("div");
      page.id = "pd-0";
      page.innerHTML = "<h1>Annual Report</h1><p>Body</p>";
      root.appendChild(page);
      doc.body.appendChild(root);
      const pageS = doc.createElement("style");
      doc.head.appendChild(pageS);
      job.doc = doc;
      job.root = root;
      job.win = world.dom.window;
      job.pageS = pageS;
      job.docs.push({ file, idx: 0, el: page, viewEl: page, sz: page });

      await job.apply({
        ...DEFAULT_SETTINGS,
        headerLeft: "{{title}}",
        headerCenter: "Confidential",
        headerRight: "{{date}}",
        footerLeft: "{{vault}}",
        footerCenter: "{{page}} / {{pages}}",
        footerRight: "{{time}}",
        hfFontSize: 11,
      });

      const { date, time } = world.module.engineHost.formatDateNow();
      const css = pageS.textContent ?? "";
      assert.ok(css.includes('@top-left{content:"Annual Report";text-align:left;font:400 11pt/1.3'));
      assert.ok(css.includes('@top-center{content:"Confidential";text-align:center;font:400 11pt/1.3'));
      assert.ok(css.includes(`@top-right{content:"${date}";text-align:right;font:400 11pt/1.3`));
      assert.ok(css.includes('@bottom-left{content:"TestVault";text-align:left;font:400 11pt/1.3'));
      assert.ok(css.includes('@bottom-center{content:counter(page) " / " counter(pages);text-align:center;font:400 11pt/1.3'));
      assert.ok(css.includes(`@bottom-right{content:"${time}";text-align:right;font:400 11pt/1.3`));
      job.destroy();
    } finally {
      world.dispose();
    }
  });

  it("wires heading and footnote jumps, switches note links between obsidian:// and plain text, and enables PDF outline bookmarks", { tags: ["export.pdf-links"] }, async () => {
    const world = await createMockPdfWorld({ files: NOTES, useRealEngine: true });
    await world.module.start();
    try {
      const file = world.note("Set/One.md");
      const job = new PrintDocument(world.module.engineHost, [file], "One");
      const doc = world.dom.document;
      const root = doc.createElement("div");
      const page = doc.createElement("div");
      page.id = "pd-0";
      page.innerHTML =
        '<h1 data-heading="Intro">Intro</h1>'
        + '<a class="internal-link" id="head" data-href="#Intro">Intro</a>'
        + '<a class="footnote-link" id="fn" href="#fn-1">1</a>'
        + '<a class="internal-link" id="ext" data-href="Other">Other</a>'
        + '<section class="footnotes"><ol><li id="fn-1">Footnote body</li></ol></section>';
      root.appendChild(page);
      doc.body.appendChild(root);
      job.doc = doc;
      job.root = root;
      job.win = world.dom.window;
      job.pageS = doc.createElement("style");
      doc.head.appendChild(job.pageS);
      job.docs.push({ file, idx: 0, el: page, viewEl: page, sz: page });
      let seenPrintOpts: Record<string, unknown> | null = null;
      const internals = job as unknown as {
        desktop: unknown;
        handle: { printToBytes: (opts: unknown) => Promise<Uint8Array>; close: () => void };
      };
      internals.desktop = await world.module.engineHost.desktop();
      internals.handle = {
        printToBytes: async opts => {
          seenPrintOpts = opts as unknown as Record<string, unknown>;
          return new Uint8Array([37, 80, 68, 70]);
        },
        close() {},
      };

      job.prepare();
      await job.apply({ ...DEFAULT_SETTINGS, internalLinks: "obsidian" });
      assert.equal(page.querySelector("#head")!.getAttribute("href"), "#ph-0-0");
      assert.equal(page.querySelector("#fn")!.getAttribute("href"), "#fn-1");
      assert.ok((page.querySelector("#ext")!.getAttribute("href") ?? "").startsWith("obsidian://open?vault=TestVault&file="));

      await job.apply({ ...DEFAULT_SETTINGS, internalLinks: "plain" });
      assert.equal(page.querySelector("#head")!.getAttribute("href"), "#ph-0-0");
      assert.equal(page.querySelector("#fn")!.getAttribute("href"), "#fn-1");
      assert.equal(page.querySelector("#ext")!.getAttribute("href"), null);

      await job.printToBytes({ ...DEFAULT_SETTINGS, outline: true });
      assert.equal(seenPrintOpts?.["generateDocumentOutline"], true);
      assert.equal(seenPrintOpts?.["generateTaggedPDF"], true);
      job.destroy();
    } finally {
      world.dispose();
    }
  });
});
