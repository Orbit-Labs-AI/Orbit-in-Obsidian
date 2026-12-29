import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createClock } from "../../../../orbit-testkit/clock.mjs";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import type { NativePdfRequest } from "../../../src/contracts/services.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import {
  containsDevicePath,
  createMobilePrinting,
  nativeMarginsFor,
  normalizeNativePageSize,
  probeMobilePdf,
  safeBaseUrl,
  serializePreparedPageForNative,
} from "../../../src/platform/mobile-pdf.ts";
import { createObsidianPrinting } from "../../../src/platform/services/printing.ts";
import { DEFAULT_SETTINGS } from "../../../src/modules/export/pdf/settings.ts";
import { computeGeometry } from "../../../src/modules/export/pdf/layout.ts";

describe("mobile native PDF port and printing service border", () => {
  it("probes Obsidian 1.16+ native printToPdf on mobile and refuses older Obsidian without it", { tags: ["export.pdf-engine"] }, async () => {
    const calls: NativePdfRequest[] = [];
    const cap116 = {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      PluginHeaders: [{ name: "App", methods: [{ name: "getInfo", rtype: "promise" }, { name: "printToPdf", rtype: "promise" }] }],
      Plugins: { App: { printToPdf: async (req: NativePdfRequest) => { calls.push(req); } } },
    };
    const port = probeMobilePdf({ platform: { canExportPdf: true }, win: { Capacitor: cap116, location: { href: "capacitor://localhost/index.html" } } as never });
    assert.ok(port);
    assert.equal(port.baseUrl(), "capacitor://localhost/");
    await port.printToPdf({ title: "Harbour", pageSize: "A4", landscape: false, marginsType: 0, html: "<!doctype html><html></html>", baseUrl: "capacitor://localhost/" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.title, "Harbour");

    const oldPluginProxy = new Proxy({}, { get: () => async () => { throw new Error("Unimplemented"); } });
    const capOld = {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      PluginHeaders: [{ name: "App", methods: [{ name: "getInfo", rtype: "promise" }] }],
      Plugins: { App: oldPluginProxy },
    };
    assert.equal(probeMobilePdf({ platform: { canExportPdf: false }, win: { Capacitor: capOld } as never }), null);
    assert.equal(probeMobilePdf({ platform: { canExportPdf: true }, win: { Capacitor: capOld } as never }), null);
    assert.equal(probeMobilePdf({ platform: { canExportPdf: true }, win: { Capacitor: { ...cap116, getPlatform: () => "web", isNativePlatform: () => false } } as never }), null);
  });

  it("dispatches createObsidianPrinting to mobile native printToPdf when present and returns undefined when absent", { tags: ["export.pdf-engine"] }, async () => {
    const borrowed = probeBorrowed({}, { desktop: false });
    const life = new AbortController();
    assert.equal(await createObsidianPrinting({ desktop: false, borrowed, signal: life.signal, mobilePdf: null }), undefined);

    const seen: NativePdfRequest[] = [];
    const port = {
      baseUrl: () => "capacitor://localhost/",
      printToPdf: async (req: NativePdfRequest) => { seen.push(req); },
    };
    const ctrl = await createObsidianPrinting({ desktop: false, borrowed, signal: life.signal, mobilePdf: port });
    assert.ok(ctrl);
    assert.equal(typeof ctrl.service.printToPdf, "function");

    await ctrl.service.printToPdf!({
      title: "Harbour",
      pageSize: "A5",
      landscape: true,
      marginsType: 2,
      html: "<!doctype html><html><body>Hi</body></html>",
      baseUrl: "capacitor://localhost/",
    }, new AbortController().signal);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]!.pageSize, "A5");
    assert.equal(seen[0]!.landscape, true);

    const aborted = new AbortController();
    aborted.abort();
    await assert.rejects(
      ctrl.service.printToPdf!({ title: "X", pageSize: "A4", landscape: false, marginsType: 0, html: "", baseUrl: "" }, aborted.signal),
      err => err instanceof Refusal && err.code === "stopped",
    );
    await assert.rejects(
      ctrl.service.pdf("<h1>X</h1>", {}, new AbortController().signal),
      err => err instanceof Refusal && err.code === "off",
    );
    await ctrl.dispose();
    const standalone = createMobilePrinting({ port, signal: life.signal });
    assert.equal(standalone.activeCount, 0);
  });

  it("maps paper presets and margins cleanly and removes every device path while keeping pictures, formulas and vault links", { tags: ["export.pdf-paper", "export.pdf-links"] }, async () => {
    assert.equal(normalizeNativePageSize("A5"), "A5");
    assert.equal(normalizeNativePageSize("Letter"), "Letter");
    assert.equal(normalizeNativePageSize("B5"), "A4");
    assert.equal(normalizeNativePageSize("Custom"), "A4");
    assert.equal(normalizeNativePageSize("Single"), "A4");
    assert.equal(nativeMarginsFor("normal"), 0);
    assert.equal(nativeMarginsFor("none"), 1);
    assert.equal(nativeMarginsFor("narrow"), 2);
    assert.equal(nativeMarginsFor("wide"), 0);
    assert.equal(nativeMarginsFor("custom"), 1);

    assert.equal(safeBaseUrl("capacitor://localhost/_capacitor_file_/var/mobile/Containers/Data/Application/123/Documents/Vault/index.html"), "capacitor://localhost/");
    assert.equal(safeBaseUrl("file:///Users/alice/Documents/Vault/index.html"), "");
    assert.equal(safeBaseUrl("app://obsidian.md/index.html"), "app://obsidian.md/");
    assert.equal(safeBaseUrl("app://9a8b7c6d/Users/alice/Vault/photo.png"), "");

    const clock = createClock({ platform: "darwin" });
    const dom = createDom({ clock, language: "zh-CN" });
    const doc = dom.document;
    doc.head.innerHTML = `
      <base href="file:///Users/alice/Vault/index.html">
      <script>window.__bad = 1;</script>
      <style id="MJX-CHTML-styles">.mjx-math{font-size:110%}</style>
      <style>
        .bg { background-image: url("app://9a8b7c6d/Users/alice/Vault/bg.png"); }
        .ios { background-image: url("capacitor://localhost/_capacitor_file_/var/mobile/Containers/app/bg.png"); }
        .ok { color: #222; }
        .trap::after { content: "</style><script>x</script>"; }
      </style>
    `;
    doc.body.className = "theme-light pb";
    doc.body.innerHTML = `
      <div id="p" class="pw">
        <h1>停泊费用</h1>
        <p><a class="internal-link" href="obsidian://open?vault=Harbour&amp;file=Rules.md">规定</a></p>
        <p><mjx-container class="MathJax"><svg viewBox="0 0 10 10"></svg></mjx-container></p>
        <img id="pic-ok" src="capacitor://localhost/_capacitor_file_/var/mobile/Containers/Vault/photo.png" alt="harbour">
        <img id="pic-miss" src="file:///Users/alice/Vault/missing.png" data-src="/Users/alice/Vault/missing.png" alt="missing">
        <a id="local-file" href="file:///Users/alice/Secret.pdf">local</a>
      </div>
    `;
    const root = doc.getElementById("p")!;
    const settings = { ...DEFAULT_SETTINGS, pageSize: "A5" as const, landscape: true, margin: "narrow" as const, scale: 90 };
    const geometry = computeGeometry(settings, 700);
    const req = await serializePreparedPageForNative(
      { title: "Harbour", document: doc, root, geometry },
      settings,
      {
        baseUrl: "file:///Users/alice/Vault/index.html",
        readImageDataUrl: async src => src.includes("photo.png") ? "data:image/png;base64,iVBORw0KGgo=" : null,
      },
    );

    assert.equal(req.title, "Harbour");
    assert.equal(req.pageSize, "A5");
    assert.equal(req.landscape, true);
    assert.equal(req.marginsType, 2);
    assert.equal(req.baseUrl, "");
    assert.ok(req.html.startsWith("<!doctype html>"));
    assert.ok(!req.html.includes("<script"));
    assert.ok(!req.html.includes("</style><script>"));
    assert.equal(containsDevicePath(req.html), false, req.html);
    assert.equal(containsDevicePath(req.baseUrl), false);
    assert.ok(req.html.includes("data:image/png;base64,iVBORw0KGgo="));
    assert.ok(!req.html.includes("/Users/alice"));
    assert.ok(!req.html.includes("/var/mobile"));
    assert.ok(!req.html.includes("_capacitor_file_"));
    assert.ok(!req.html.includes("file:///"));
    assert.ok(req.html.includes("obsidian://open?vault=Harbour&amp;file=Rules.md"));
    assert.ok(req.html.includes("<mjx-container"));
    assert.ok(req.html.includes(".mjx-math{font-size:110%}"));
    assert.ok(req.html.includes("zoom: 0.9") || req.html.includes("zoom:0.9"));
  });
});
