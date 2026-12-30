import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PrintDocument } from "../../../src/modules/export/pdf/engine.ts";
import { printRenderedPageToBytes } from "../../../src/modules/export/pdf/module.ts";
import { noteLanguage } from "../../../src/modules/export/note.ts";
import { DEFAULT_SETTINGS } from "../../../src/modules/export/pdf/settings.ts";
import { createGate, createMockPdfWorld } from "./helpers/pdf-host.ts";

const NOTES = {
  "Notes/Page.md": "# Page\nBody",
  "Notes/Other.md": "# Other\n",
  "Notes/Third.md": "# Third\n",
};

async function mountedNote(markup: string, files: Record<string, string> = NOTES) {
  const world = await createMockPdfWorld({ files, useRealEngine: true });
  await world.module.load();
  const file = world.note("Notes/Page.md");
  const job = new PrintDocument(world.module.engineHost, [file], "Page");
  const doc = world.dom.document;
  const root = doc.createElement("div");
  const page = doc.createElement("div");
  page.id = "pd-0";
  page.innerHTML = markup;
  root.appendChild(page);
  doc.body.appendChild(root);
  job.doc = doc;
  job.root = root;
  job.win = world.dom.window;
  job.docs.push({ file, idx: 0, el: page, viewEl: page, sz: page });
  return { world, job, page };
}

describe("the standalone PDF print engine", () => {
  it("prints a matching opening H1 only once and keeps its link target without hiding other note titles", { tags: ["export.pdf-engine"] }, async () => {
    const markup: Record<string, string> = {
      "Notes/Page.md": '<pre class="frontmatter">title: Page</pre><h1> <em>PAGE</em> </h1><p><a class="internal-link" data-href="#PAGE">Top</a></p>',
      "Notes/Other.md": "<h1>Another title</h1>",
      "Notes/Third.md": "<p>Introduction</p><h1>Third</h1>",
      "Notes/Last.md": "<h2>Last</h2>",
    };
    const world = await createMockPdfWorld({
      files: { ...NOTES, "Notes/Last.md": "## Last" }, useRealEngine: true,
      renderMarkdown: async (_, container, path) => { container.insertAdjacentHTML("beforeend", markup[path]!); },
    });
    const job = new PrintDocument(world.module.engineHost, Object.keys(markup).map(path => world.note(path)), "Report");
    try {
      await world.clock.until(job.build(DEFAULT_SETTINGS));
      await world.clock.until(job.apply(DEFAULT_SETTINGS));
      world.clock.assertIdle();
      const root = job.preparedPage().root;
      assert.deepEqual(Array.from(root.querySelectorAll(".inline-title"), title => title.textContent), ["Other", "Third", "Last"]);
      const opening = root.querySelector("h1")!;
      assert.equal(opening.querySelector("em")?.textContent, "PAGE");
      assert.ok(opening.id);
      assert.equal(root.querySelector("a.internal-link")?.getAttribute("href"), "#" + opening.id);
    } finally { job.destroy(); world.dispose(); }
  });

  for (const internalLinks of ["obsidian", "embed", "path"] as const) {
    it(`leaves a private PDF ${internalLinks} link as words without reading its note or showing its path`, { tags: ["export.pdf-links"] }, async () => {
      const { world, job } = await mountedNote('<a class="internal-link" data-href="Local/Diary">Diary</a>', {
        ...NOTES, "Local/Diary.md": "private",
      });
      try {
        let reads = 0;
        Object.assign(job.host, { shared: (path: string) => path !== "Local/Diary.md", readNoteMarkdown: async () => { reads++; return "private"; } });
        job.prepare();
        await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, internalLinks }));
        assert.equal(reads, 0);
        const anchor = job.root!.querySelector("a")!;
        assert.equal(anchor.getAttribute("href"), null);
        assert.equal(anchor.getAttribute("data-href"), null);
        assert.ok(!job.root!.innerHTML.includes("Local/Diary"));
        assert.ok(!job.root!.querySelector(".orbit-pdf-linked-note"));
        assert.ok(job.omissions.some(o => o.kind === "vault-link" && o.count === 1));
      } finally { job.destroy(); world.dispose(); }
    });

    it(`rechecks ${internalLinks} dependencies before handing a previously rendered PDF to its destination`, { tags: ["export.pdf-links"] }, async () => {
      const { world, job } = await mountedNote('<a class="internal-link" data-href="Other">Other</a>');
      let privateNow = false;
      try {
        Object.assign(job.host, { shared: (path: string) => !privateNow || path !== "Notes/Other.md" });
        job.prepare();
        await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, internalLinks }));
        if (internalLinks === "embed") assert.ok(job.root!.querySelector(".orbit-pdf-linked-note"));
        else if (internalLinks === "path") assert.equal(job.root!.querySelector("a")!.textContent, "Notes/Other.md");
        else assert.equal(job.root!.querySelector("a")!.getAttribute("href"), "obsidian://open?vault=TestVault&file=Notes%2FOther.md");
        privateNow = true;
        assert.throws(job.checkSources, { code: "no-note" });
      } finally { job.destroy(); world.dispose(); }
    });
  }

  it("skips unshared nested PDF embeds without reading them or stopping the host renderer", { tags: ["export.pdf-engine"] }, async () => {
    let rendered = 0;
    const reads: string[] = [];
    const world = await createMockPdfWorld({ files: { "A.md": "![[Other]]", "Other.md": "![[Local/photo.png]]", "Local/photo.png": "secret" },
      useRealEngine: true, renderMarkdown: async () => { rendered++; } });
    try {
      await world.module.load();
      const origRead = world.module.adapter.readNoteMarkdown;
      Object.assign(world.module.engineHost, {
        shared: (path: string) => !path.startsWith("Local/"),
        readNoteMarkdown: async (note: { path: string }) => { reads.push(note.path); return origRead(note as never); },
      });
      const bytes = await world.clock.until(world.module.exportToBytes("A.md"));
      assert.ok(bytes.byteLength > 0);
      assert.equal(rendered, 1);
      assert.ok(!reads.includes("Local/photo.png"));
    } finally { world.dispose(); }
  });

  it("keeps the language named in the note or reads the body, not the interface", () => {
    assert.equal(noteLanguage("Pages", "ja-JP"), "ja-JP");
    assert.equal(noteLanguage("标题 正文"), "zh-CN");
    assert.equal(noteLanguage("Notes of the meeting"), "en-US");
  });

  it("puts the installed CJK family before generic fonts on headings, body and cells", { tags: ["export.pdf-fonts"] }, async () => {
    const markup = '<h1 style="font-family:serif">标题</h1><p style="font-family:sans-serif">正文</p>'
      + '<table><tr><td style="font-family:system-ui">单元格</td></tr></table>';
    const { world, job, page } = await mountedNote(markup);
    try {
      Object.assign(job.host, { isMacOS: false });
      Object.assign(world.dom.window.HTMLCanvasElement.prototype, {
        getContext: () => ({
          font: "",
          measureText() { return { width: this.font.includes('"Noto Sans CJK SC"') ? 92 : 100 }; },
        }),
      });
      job.prepare();
      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS }));
      for (const node of page.querySelectorAll<HTMLElement>("h1,p,td")) {
        assert.match(node.style.fontFamily, /^"Noto Sans CJK SC",/);
      }
      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, cjkFont: "Other Font" }));
      assert.match(page.querySelector("td")!.style.fontFamily, /^"Other Font",\s*"Noto Sans CJK SC",\s*system-ui$/);
    } finally { job.destroy(); world.dispose(); }
  });

  it("prints light pages on white paper unless the ground of the theme is asked for, and dark pages always on theirs", { tags: ["export.pdf-paper", "export.pdf-dialog"] }, async () => {
    const { world, job } = await mountedNote("<p>正文</p>"), page = job.pageS = world.dom.document.createElement("style");
    const hasGround = async (more: Partial<typeof DEFAULT_SETTINGS>) => {
      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, ...more }));
      return /^@page\{size:[^}]*;background:/.test(page.textContent);
    };
    try {
      job.prepare();
      assert.deepEqual([await hasGround({}), await hasGround({ pageBackground: true })], [false, true]);
      assert.equal(await hasGround({ theme: "dark" }), true);
    } finally { job.destroy(); world.dispose(); }
  });

  it("applies custom CSS after the app's styles only in the PDF, leaving the source note untouched", { tags: ["export.pdf-css"] }, async () => {
    const world = await createMockPdfWorld({ files: NOTES, useRealEngine: true });
    const path = "Notes/Page.md", file = world.note(path), host = world.module.engineHost;
    const job = new PrintDocument(host, [file], "Page");
    try {
      const app = world.dom.document;
      app.head.appendChild(app.createElement("style")).textContent = "p { letter-spacing: 1px; }";
      const live = app.body.appendChild(app.createElement("p"));
      const settings = { ...DEFAULT_SETTINGS, customCss: "p { letter-spacing: 3px; }" };
      await world.clock.until(job.build(settings));
      await world.clock.until(job.apply(settings));
      const printed = job.preparedPage().root.querySelector("p")!;
      const spacing = (p: HTMLElement) => p.ownerDocument.defaultView!.getComputedStyle(p).getPropertyValue("letter-spacing");
      assert.equal(printed.textContent, NOTES[path]);
      assert.equal(spacing(printed), "3px");
      assert.equal(spacing(live), "1px");
      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS }));
      assert.equal(spacing(printed), "1px");
      assert.equal(await host.readNoteMarkdown(file), NOTES[path]);
    } finally { job.destroy(); world.dispose(); }
  });

  it("exposes the fully laid out page to a native printer only until the job closes", { tags: ["export.pdf-engine"] }, async () => {
    const { world, job, page } = await mountedNote("<h1>标题</h1><p>正文</p><table><tr><td>单元格</td></tr></table>");
    try {
      assert.throws(() => job.preparedPage(), /print window/);
      job.prepare();
      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, pageSize: "A5", landscape: true }));
      const ready = job.preparedPage();
      assert.equal(ready.title, "Page");
      assert.deepEqual([ready.geometry.width, ready.geometry.height], [210, 148]);
      assert.ok(ready.document.body.contains(page));
      assert.equal(ready.root.querySelector("td")!.textContent, "单元格");
      job.destroy();
      assert.throws(() => job.preparedPage(), /print window/);
    } finally { job.destroy(); world.dispose(); }
  });

  it("takes a rendered page, layout and options and gives bytes without knowing the dialog or plugin", { tags: ["export.pdf-engine"] }, async () => {
    const world = await createMockPdfWorld({ useRealEngine: true });
    try {
      const bytes = await world.clock.until(printRenderedPageToBytes(
        {
          title: "Standalone Report",
          html: "<h1>Heading One</h1><p>中文内容</p><div class=\"orbit-card__retry\">Retry</div>",
          cssClasses: ["custom-report"],
          extraCss: ".custom-report p { line-height: 1.8; }",
        },
        { ...DEFAULT_SETTINGS, pageSize: "A5", outline: true },
        world.module.engineHost,
      ));
      assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0);
      assert.equal(world.resources.totalWindowsOpened, 1);
      assert.equal(world.resources.totalWindowsClosed, 1);
      assert.equal(world.resources.openWindows, 0);
      assert.equal(world.resources.activeListeners, 0);
      assert.equal(world.resources.activeTimers, 0);
      assert.equal(world.resources.activeTempDirs, 0);
    } finally {
      world.dispose();
    }
  });

  it("renders note properties with nested values, links, tags and Obsidian property icons", { tags: ["export.pdf-properties"] }, async () => {
    const { world, job, page } = await mountedNote("");
    try {
      world.module.engineHost.getPropertyType = (name, value) => ({
        type: name === "created" && typeof value === "string" && /^\d{4}-/.test(value) ? "date" : "text",
        icon: name === "created" ? "lucide-calendar" : "lucide-text",
      });
      job.buildProps(page, {
        nested: { key: "value", list: [1, 2] },
        link: "[[Other|the other note]]",
        web: "https://example.org/a",
        tags: ["one", "two"],
        several: ["[[Third]]", { a: 1 }],
        empty: null,
        created: "2026-01-05",
      });
      const val = (key: string) => page.querySelector('[data-property-key="' + key + '"] .metadata-property-value')!;
      assert.equal(val("nested").textContent, '{"key":"value","list":[1,2]}');
      assert.equal(val("empty").textContent, "");
      assert.equal(val("link").textContent, "the other note");
      assert.equal(val("link").querySelector("a.internal-link")?.getAttribute("data-href"), "Other");
      assert.equal(val("web").querySelector("a.external-link")?.getAttribute("href"), "https://example.org/a");
      assert.deepEqual(
        Array.from(val("several").querySelectorAll<HTMLElement>(".multi-select-pill-content")).map(n => n.textContent),
        ["Third", '{"a":1}'],
      );
      assert.equal(val("created").getAttribute("data-property-type"), "date");
      assert.ok(page.querySelector('[data-property-key="created"] .metadata-property-icon svg')?.classList.contains("lucide-calendar"));
    } finally {
      job.destroy();
      world.dispose();
    }
  });

  it("resolves links from embedded notes to their own headings and marks missing targets unresolved", { tags: ["export.pdf-links"] }, async () => {
    const { world, job, page } = await mountedNote(
      '<h2 data-heading="Part">Part</h2>'
      + '<span class="internal-embed markdown-embed" src="Other"><h2 data-heading="Part">Part</h2>'
      + '<a class="internal-link" id="own" data-href="#Part">Part</a>'
      + '<a class="internal-link" id="missing" data-href="#Elsewhere">Elsewhere</a></span>'
      + '<a class="internal-link" id="page" data-href="#Part">Part</a>'
      + '<a class="internal-link" id="there" data-href="Other">Other</a>'
      + '<a class="internal-link" id="nowhere" data-href="Nowhere">Nowhere</a>',
    );
    try {
      job.prepare();
      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, internalLinks: "obsidian" }));
      const href = (id: string) => page.querySelector("#" + id)!.getAttribute("href");
      const headings = Array.from(page.querySelectorAll<HTMLElement>("h2"));
      assert.equal(href("page"), "#" + headings[0]!.id);
      assert.ok(headings[1]!.id);
      assert.equal(href("own"), "#" + headings[1]!.id);
      assert.equal(href("missing"), "obsidian://open?vault=TestVault&file=Notes%2FOther.md%23Elsewhere");
      assert.deepEqual([job.vaultLinks(false), job.vaultLinks(true)], [2, 2], "links to Other, not those inside the file or to nothing");
      assert.equal(page.querySelector("#there")!.classList.contains("is-unresolved"), false);
      assert.equal(page.querySelector("#nowhere")!.classList.contains("is-unresolved"), true);
    } finally {
      job.destroy();
      world.dispose();
    }
  });

  it("counts shrunken table borders at printed width for Single page height and restores inline styles", { tags: ["export.pdf-paper"] }, async () => {
    const { world, job, page } = await mountedNote(
      '<table class="fit" style="zoom: 0.4"><tr><td style="border-top-width: 1px; border-left-width: 1px">a</td><td>b</td></tr></table>'
      + '<table><tr><td style="border-top-width: 1px">c</td></tr></table>',
    );
    try {
      const readBorders = () =>
        Array.from(page.querySelectorAll("td")).map(cell =>
          ["top", "left"].map(side => (cell as HTMLElement).style.getPropertyValue("border-" + side + "-width")).join("|"),
        );
      const before = readBorders();
      let measured: string[] | null = null;
      page.getBoundingClientRect = (() => {
        measured = readBorders();
        return { height: 700 } as DOMRect;
      }) as typeof page.getBoundingClientRect;
      assert.equal(job.printedHeight(page), 700);
      assert.deepEqual(measured, ["2.5px|2.5px", "|", "1px|"]);
      assert.deepEqual(readBorders(), before);
    } finally {
      job.destroy();
      world.dispose();
    }
  });

  for (const stage of ["layout", "math", "resize"]) {
    it(`clears PDF waits when destroyed during ${stage}`, { tags: ["export.pdf-engine"] }, async () => {
      const { world, job } = await mountedNote('<span class="math math-inline is-loaded"></span>');
      try {
        let called = false;
        world.module.engineHost.finishRenderMath = () => { called = true; return new Promise<void>(() => {}); };
        world.dom.window.resizeTo = () => { called = true; };
        let settled = false;
        const rendering = (stage === "resize" ? job.apply(DEFAULT_SETTINGS) : job.settle()).then(() => { settled = true; });
        await world.clock.advance(stage === "math" ? 250 : 0);
        assert.equal(called, stage !== "layout");
        assert.equal(settled, false);
        job.destroy();
        await world.clock.advance(0);
        world.clock.assertIdle();
        assert.equal(settled, true);
        await rendering;
      } finally { job.destroy(); world.dispose(); }
    });
  }

  for (const outcome of ["load", "timeout"]) {
    it(`releases both PDF image listeners and the deadline on ${outcome}`, { tags: ["export.pdf-engine"] }, async () => {
      const { world, job, page } = await mountedNote('<img src="example.png">');
      try {
        const img = page.querySelector("img")!;
        const listeners = () => world.dom.listeners().filter(entry => entry.element === img).map(entry => entry.type).sort();
        const rendering = job.settle();
        await world.clock.advance(250);
        assert.deepEqual(listeners(), ["error", "load"]);
        if (outcome === "load") world.dom.loadImage(img);
        await world.clock.advance(outcome === "load" ? 0 : 10_000);
        assert.deepEqual(listeners(), []);
        world.clock.assertIdle();
        await rendering;
      } finally { job.destroy(); world.dispose(); }
    });
  }

  it("skips finishRenderMath when there is no math and bounds waiting when math is present", { tags: ["export.pdf-engine"] }, async () => {
    const world = await createMockPdfWorld({ useRealEngine: true });
    try {
      let mathCalls = 0;
      world.module.engineHost.finishRenderMath = () => {
        mathCalls++;
        return new Promise<void>(() => {});
      };
      const noMath = new PrintDocument(world.module.engineHost, [], "NoMath");
      noMath.win = world.dom.window;
      noMath.root = world.dom.document.createElement("div");
      const p1 = noMath.settle();
      await world.clock.advance(500);
      await p1;
      assert.equal(mathCalls, 0);
      world.clock.assertIdle();

      const withMath = new PrintDocument(world.module.engineHost, [], "Math");
      withMath.win = world.dom.window;
      const root = world.dom.document.createElement("div");
      const span = world.dom.document.createElement("span");
      span.className = "math math-inline is-loaded";
      root.appendChild(span);
      withMath.root = root;
      const p2 = withMath.settle();
      await world.clock.advance(4000);
      await p2;
      assert.equal(mathCalls, 1);
      world.clock.assertIdle();
      noMath.destroy();
      withMath.destroy();
    } finally {
      world.dispose();
    }
  });

  it("leaves an existing PDF untouched when printing fails on a bad page range", async () => {
    const world = await createMockPdfWorld({ files: NOTES, existingOutFiles: { "/out/existing.pdf": "OLD-PDF" } });
    try {
      await world.module.load();
      world.onPrint = () => {
        throw new Error("The PDF file was not written. Check that the page range fits the document.");
      };
      await assert.rejects(
        () => world.module.exportFile("Notes/Page.md", "/out/existing.pdf", { pageRange: "900-901" }),
        /The PDF file was not written/,
      );
      assert.equal(new TextDecoder().decode(world.writtenFiles.get("/out/existing.pdf")), "OLD-PDF");
      assert.equal(world.resources.openWindows, 0);
      assert.equal(world.resources.activeListeners, 0);
      assert.equal(world.resources.activeTimers, 0);
      assert.equal(world.resources.activeTempDirs, 0);
    } finally {
      world.dispose();
    }
  });

  it("closes the hidden window and leaves zero listeners, timers and temp files on every exit path (success, error, closing, stop)", async () => {
    const world = await createMockPdfWorld({ files: NOTES });
    try {
      await world.module.load();
      const assertZeroLeaks = (label: string) => {
        assert.equal(world.resources.openWindows, 0, label + ": openWindows");
        assert.equal(world.resources.activeListeners, 0, label + ": activeListeners");
        assert.equal(world.resources.activeTimers, 0, label + ": activeTimers");
        assert.equal(world.resources.activeTempDirs, 0, label + ": activeTempDirs");
      };

      await world.module.exportFile("Notes/Page.md", "/out/ok.pdf");
      assertZeroLeaks("success");

      world.onBuild = () => {
        throw new Error("render boom");
      };
      await assert.rejects(() => world.module.exportFile("Notes/Page.md", "/out/err.pdf"), /render boom/);
      assertZeroLeaks("error");

      world.onBuild = null;
      const printGate = createGate<void>();
      world.onPrint = async () => {
        await printGate.opened;
      };
      const opening = world.open(["Notes/Page.md"]);
      await world.settle(50);
      for (const dialog of world.exports.dialogs) dialog.close();
      printGate.open();
      await world.settle(50);
      assertZeroLeaks("cancelled");

      const unloadGate = createGate<void>();
      world.onPrint = async () => {
        await unloadGate.opened;
      };
      const again = world.open(["Notes/Page.md"]);
      await world.settle(50);
      world.exports.stop();
      unloadGate.open();
      await world.settle(50);
      await Promise.all([opening, again]);
      assertZeroLeaks("module stop");
      assert.equal(world.resources.totalWindowsOpened, world.resources.totalWindowsClosed);
      assert.ok(world.resources.totalWindowsOpened >= 4);
    } finally {
      world.dispose();
    }
  });

  it("preserves inline <code> elements with entities and links when rendering a note to PDF", async () => {
    const { world, page } = await mountedNote(
      '<p>Call <code>fn()</code> and <code>a &lt; b</code> and <code><a href="https://x.y">site</a></code>.</p>',
    );
    try {
      const codes = Array.from(page.querySelectorAll("code"));
      assert.equal(codes.length, 3);
      assert.equal(codes[0]!.textContent, "fn()");
      assert.equal(codes[1]!.textContent, "a < b");
      assert.equal(codes[2]!.querySelector("a")?.getAttribute("href"), "https://x.y");
      assert.equal(codes[2]!.textContent, "site");
      assert.equal(page.textContent?.includes("<code>"), false);

      const bytes = await world.clock.until(printRenderedPageToBytes(
        {
          title: "Code Note",
          html: page.innerHTML,
        },
        { ...DEFAULT_SETTINGS },
        world.module.engineHost,
      ));
      assert.ok(bytes instanceof Uint8Array && bytes.byteLength > 0);
    } finally {
      world.dispose();
    }
  });

  it("supports path text and embedded previews for external vault links and restores link markup cleanly on mode changes", { tags: ["export.pdf-links"] }, async () => {
    const files = {
      "Notes/Page.md": "# Page\nBody",
      "Notes/Other.md": "# Other\n\n## Details\nEmbedded details with [[Third]].\n",
      "Notes/Third.md": "# Third\n",
    };
    const { world, job, page } = await mountedNote(
      '<p><a class="internal-link" id="bare" data-href="Other">Other</a> '
      + '<a class="internal-link" id="alias" data-href="Other#Details"><code>see details</code></a></p>',
      files,
    );
    try {
      job.prepare();
      assert.deepEqual(job.vaultLinkPaths(false), ["Notes/Other.md"]);

      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, internalLinks: "path" }));
      assert.equal(page.querySelector("#bare")!.getAttribute("href"), null);
      assert.equal(page.querySelector("#bare")!.textContent, "Notes/Other.md");
      assert.equal(page.querySelector("#alias")!.getAttribute("href"), null);
      assert.equal(page.querySelector("#alias")!.textContent, "see details (Notes/Other.md#Details)");
      assert.equal(job.root!.querySelector(".orbit-pdf-linked-previews"), null);

      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, internalLinks: "embed" }));
      assert.equal(page.querySelector("#alias code")?.textContent, "see details");
      const preview = job.root!.querySelector<HTMLElement>('.orbit-pdf-linked-previews [data-linked-path="Notes/Other.md"]');
      assert.ok(preview, "embedded preview section renders linked note");
      assert.ok(preview.textContent?.includes("Embedded details"));
      assert.equal(page.querySelector("#bare")!.getAttribute("href"), "#" + preview.id);
      const aliasHref = page.querySelector("#alias")!.getAttribute("href");
      assert.ok(aliasHref && aliasHref.startsWith("#" + preview.id));
      for (const nested of preview.querySelectorAll("a.internal-link")) {
        assert.equal(nested.getAttribute("href"), null);
      }

      await world.clock.until(job.apply({ ...DEFAULT_SETTINGS, internalLinks: "plain" }));
      assert.equal(job.root!.querySelector(".orbit-pdf-linked-previews"), null);
      assert.equal(page.querySelector("#bare")!.getAttribute("href"), null);
      assert.equal(page.querySelector("#bare")!.textContent, "Other");
      assert.equal(page.querySelector("#alias code")?.textContent, "see details");
    } finally {
      job.destroy();
      world.dispose();
    }
  });
});
