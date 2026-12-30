import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createClock } from "../../../../orbit-testkit/clock.mjs";
import { createDom } from "../../../../orbit-testkit/dom.mjs";
import type { NativePdfRequest } from "../../../src/contracts/services.ts";
import { Refusal } from "../../../src/kernel/index.ts";
import { MOBILE_PAPER_CHOICES, moreFor } from "../../../src/modules/export/options.ts";
import { computeGeometry } from "../../../src/modules/export/pdf/layout.ts";
import { DEFAULT_SETTINGS } from "../../../src/modules/export/pdf/settings.ts";
import { ExportRefusalError } from "../../../src/modules/export/run.ts";
import { probeBorrowed } from "../../../src/platform/borrowed.ts";
import type { MobilePdfBackend } from "../../../src/platform/export-adapter.ts";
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
import { createMockPdfWorld } from "./helpers/pdf-host.ts";

function createFakeMobileBackend(
  clock: ReturnType<typeof createClock>,
  language: string,
  sent: NativePdfRequest[],
  counters: { openSurfaces: number; totalSurfaces: number },
  readImageDataUrl?: (src: string) => Promise<string | null>,
): MobilePdfBackend {
  return {
    baseUrl: () => "capacitor://localhost/",
    openSurface() {
      const surfaceDom = createDom({ clock, language });
      const surfaceDoc = surfaceDom.document as unknown as Record<string, unknown>;
      surfaceDoc.open = () => {};
      surfaceDoc.write = (html: string) => {
        const headMatch = /<head>([\s\S]*?)<\/head>/i.exec(html);
        const bodyMatch = /<body>([\s\S]*?)<\/body>/i.exec(html);
        if (headMatch?.[1]) surfaceDom.document.head.innerHTML = headMatch[1];
        if (bodyMatch?.[1]) surfaceDom.document.body.innerHTML = bodyMatch[1];
      };
      surfaceDoc.close = () => {};
      surfaceDoc.fonts = { ready: Promise.resolve() };
      surfaceDoc.createTreeWalker = (root: Node) => {
        const nodes: Node[] = [];
        const walk = (node: Node) => {
          for (const child of Array.from(node.childNodes)) {
            if (child.nodeType === 3) nodes.push(child);
            walk(child);
          }
        };
        walk(root);
        let idx = 0;
        return { nextNode: () => nodes[idx++] ?? null };
      };
      counters.openSurfaces++;
      counters.totalSurfaces++;
      let closed = false;
      return {
        win: surfaceDom.window,
        doc: surfaceDom.document,
        resize() {},
        close() {
          if (closed) return;
          closed = true;
          counters.openSurfaces--;
        },
      };
    },
    prepareRequest(page, settings, options) {
      return serializePreparedPageForNative(page, settings, {
        baseUrl: "capacitor://localhost/_capacitor_file_/var/mobile/Containers/Data/Application/ABC/Documents/Vault/index.html",
        readImageDataUrl: readImageDataUrl ?? (async src => src.includes("harbour.png") ? "data:image/png;base64,iVBORw0KGgo=" : null),
        ...options,
      });
    },
    async printToPdf(request: NativePdfRequest, signal?: AbortSignal) {
      if (signal?.aborted) throw new Refusal("stopped", { en: "PDF printing was stopped.", zh: "PDF 打印已中止。" });
      sent.push(request);
    },
  };
}

describe("mobile native PDF port and printing service border", () => {
  it("probes Obsidian 1.16+ native printToPdf on mobile and refuses older Obsidian without it", { tags: ["export.pdf-engine"] }, async () => {
    const calls: NativePdfRequest[] = [];
    const cap116Proxy = new Proxy({}, {
      get: (_t, prop) => prop === "printToPdf" ? async (req: NativePdfRequest) => { calls.push(req); } : undefined,
    });
    const cap116 = {
      getPlatform: () => "ios",
      isNativePlatform: () => true,
      PluginHeaders: [{ name: "App", methods: [{ name: "getInfo", rtype: "promise" }, { name: "printToPdf", rtype: "promise" }] }],
      Plugins: { App: cap116Proxy },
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
      <style id="MJX-CHTML-styles"></style>
      <style>
        @import "file:///Users/alice/Vault/secret.css";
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
        <svg><image xlink:href="file:///Users/alice/secret.svg"></image></svg>
        <object data="/Users/alice/secret.bin"></object>
      </div>
    `;
    const root = doc.getElementById("p")!;
    const settings = { ...DEFAULT_SETTINGS, pageSize: "A5" as const, landscape: true, margin: "narrow" as const, scale: 90 };
    const geometry = computeGeometry(settings, 700);
    const hostDom = createDom({ clock, language: "zh-CN" });
    const hostMjx = hostDom.document.createElement("style");
    hostMjx.id = "MJX-CHTML-styles";
    Object.defineProperty(hostMjx, "sheet", { value: { cssRules: [{ cssText: ".mjx-math{font-size:110%}" }] } });
    hostDom.document.head.appendChild(hostMjx);
    const req = await serializePreparedPageForNative(
      { title: "Harbour", document: doc, root, geometry },
      settings,
      {
        hostDocument: hostDom.document,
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

  it("lays out and sends a single note to native printToPdf on mobile without desktop windows, warns on vault links, and strips them when switched to plain", { tags: ["export.pdf-dialog", "export.pdf-engine", "export.pdf-links"] }, async () => {
    const sent: NativePdfRequest[] = [];
    const counters = { openSurfaces: 0, totalSurfaces: 0 };
    let backend: MobilePdfBackend | null = null;
    const proxyBackend: MobilePdfBackend = {
      baseUrl: () => backend!.baseUrl(),
      openSurface: opts => backend!.openSurface(opts),
      prepareRequest: (page, settings, options) => backend!.prepareRequest(page, settings, options),
      printToPdf: (req, signal) => backend!.printToPdf(req, signal),
    };
    const world = await createMockPdfWorld({
      files: { "Harbour.md": "# Harbour\n\n![[missing.png]]\n", "Rules.md": "# Rules\n" },
      settings: { pageSize: "Single", customCss: "h1 { letter-spacing: 1px; }" },
      available: { available: true, mode: "mobile" },
      mobilePdf: proxyBackend,
      word: { isMobile: true },
      useRealEngine: true,
      async renderMarkdown(_md, container) {
        container.innerHTML = `
          <h2>停泊费用</h2>
          <p>见 <a class="internal-link" data-href="Rules">规定</a>，公式 <mjx-container><svg></svg></mjx-container></p>
          <img src="capacitor://localhost/_capacitor_file_/var/mobile/Containers/Vault/harbour.png">
        `;
        const img = container.querySelector("img");
        if (img) Object.defineProperty(img, "complete", { value: true, configurable: true });
      },
    });
    backend = createFakeMobileBackend(world.clock, "zh-CN", sent, counters);
    try {
      await world.module.load();
      world.module.choose({ replaceBuiltin: true, customCss: "h1 { letter-spacing: 1px; }" });
      assert.equal(world.exports.canPrint, true);
      assert.equal(world.exports.isMobilePdf, true);

      const { session, close } = await world.open(["Harbour.md"], { format: "pdf" });
      assert.equal(world.resources.desktopLoads, 0);
      assert.equal(counters.openSurfaces, 1);
      assert.equal(session.options.now.peek().pageSize, "A4");
      assert.equal(session.vaultLinks.value, 1);
      assert.ok(session.printed.value?.native?.html.includes("obsidian://open?vault=TestVault&amp;file=Rules.md"));

      session.options.text("pageSize").value = "A5";
      session.options.flag("landscape").value = true;
      await world.settle(600);
      assert.equal(session.printed.value?.native?.pageSize, "A5");
      assert.equal(session.printed.value?.native?.landscape, true);

      assert.equal(await world.clock.until(session.save()), true);
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.title, "Harbour");
      assert.equal(sent[0]!.pageSize, "A5");
      assert.equal(sent[0]!.landscape, true);
      assert.equal(sent[0]!.baseUrl, "capacitor://localhost/");
      assert.equal(containsDevicePath(sent[0]!.html), false);
      assert.ok(sent[0]!.html.includes("data:image/png;base64,iVBORw0KGgo="));
      assert.ok(sent[0]!.html.includes("<mjx-container"));
      assert.ok(sent[0]!.html.includes("letter-spacing: 1px"));
      assert.ok(sent[0]!.html.includes("obsidian://open?vault=TestVault&amp;file=Rules.md"));
      assert.deepEqual(world.messages, ["已交由系统导出 PDF", "请留意这份 PDF 中的以下内容：未能读取图片（1 张）：missing.png"]);

      session.options.text("internalLinks").value = "plain";
      await world.settle(600);
      assert.equal(session.options.now.peek().internalLinks, "plain");
      assert.equal(await world.clock.until(session.save()), true);
      assert.equal(sent.length, 2);
      assert.ok(!sent[1]!.html.includes("obsidian://open?"));

      world.messages.length = 0;
      await world.clock.until(world.exports.quick(world.note("Harbour.md")));
      assert.deepEqual(world.messages, ["已交由系统导出 PDF", "请留意这份 PDF 中的以下内容：未能读取图片（1 张）：missing.png"]);

      close();
      assert.equal(counters.openSurfaces, 0);
    } finally {
      world.dispose();
    }
  });

  it("refuses multi-note PDF on mobile with a clear explanation while allowing single-note run and hiding unsupported options", { tags: ["export.pdf-batch", "export.pdf-header"] }, async () => {
    assert.deepEqual(Object.keys(MOBILE_PAPER_CHOICES), ["A4", "A3", "A5", "Letter", "Legal", "Tabloid"]);
    const mobileGroups = moreFor(true);
    assert.equal(mobileGroups.some(g => g.id === "header"), false);
    assert.equal(mobileGroups.some(g => g.lines.some(l => l.key === "outline" || l.key === "openAfterExport")), false);

    const sent: NativePdfRequest[] = [];
    const counters = { openSurfaces: 0, totalSurfaces: 0 };
    let backend: MobilePdfBackend | null = null;
    const proxyBackend: MobilePdfBackend = {
      baseUrl: () => backend!.baseUrl(),
      openSurface: opts => backend!.openSurface(opts),
      prepareRequest: (page, settings, options) => backend!.prepareRequest(page, settings, options),
      printToPdf: (req, signal) => backend!.printToPdf(req, signal),
    };
    const world = await createMockPdfWorld({
      files: { "One.md": "# One\n", "Two.md": "# Two\n" },
      language: "en-US",
      available: { available: true, mode: "mobile" },
      mobilePdf: proxyBackend,
      word: { isMobile: true },
      useRealEngine: true,
    });
    backend = createFakeMobileBackend(world.clock, "en-US", sent, counters);
    try {
      await world.module.load();
      const { session, close } = await world.open(["One.md", "Two.md"], { format: "pdf" });
      assert.ok(session.refuse()?.[1].includes("one note at a time"));
      assert.equal(await session.save(), false);
      assert.equal(sent.length, 0);
      close();

      await assert.rejects(
        () => world.exports.run({ files: ["One.md", "Two.md"], format: "pdf" }),
        err => err instanceof ExportRefusalError && err.code === "no-printing",
      );
      await assert.rejects(
        () => world.exports.run({ files: ["One.md"], format: "pdf", pageRange: "1-2" }),
        err => err instanceof ExportRefusalError && err.code === "bad-range",
      );
      world.module.settings.pageSize = "Single";
      world.module.settings.headerLeft = "{{title}}";
      const single = await world.clock.until(world.exports.run({ files: ["One.md"], format: "pdf" }));
      assert.equal(sent.length, 1);
      assert.equal(sent[0]!.pageSize, "Letter");
      assert.ok(!sent[0]!.html.includes(' sg"') && !sent[0]!.html.includes(" sg "));
      assert.ok(!sent[0]!.html.includes("@top-left"));
      assert.ok(single.bytes > 0);
      assert.equal(counters.openSurfaces, 0);
    } finally {
      world.dispose();
    }
  });
});
