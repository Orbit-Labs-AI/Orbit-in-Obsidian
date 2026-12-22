import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const clip = require("../ui/image-clipboard.js");

function createRasterEnv({ pngBytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), failImage = false, dpr = 2 } = {}) {
  const calls = { createdUrls: [], revokedUrls: [], fillRects: [], drawImages: [], canvases: [] };
  const win = {
    devicePixelRatio: dpr,
    URL: {
      createObjectURL(blob) {
        const url = `blob:mock-${calls.createdUrls.length + 1}`;
        calls.createdUrls.push({ url, type: blob.type, size: blob.size });
        return url;
      },
      revokeObjectURL(url) {
        calls.revokedUrls.push(url);
      },
    },
    Image: class FakeImage {
      constructor() {
        this.naturalWidth = 600;
        this.naturalHeight = 400;
      }
      set src(val) {
        this._src = val;
        queueMicrotask(() => {
          if (failImage) this.onerror?.(new Error("decode error"));
          else this.onload?.();
        });
      }
      get src() { return this._src; }
    },
    XMLSerializer: class FakeSerializer {
      serializeToString(node) { return node.outerHTML; }
    },
  };
  const doc = {
    defaultView: win,
    createElement(tag) {
      assert.equal(tag, "canvas");
      const canvas = {
        width: 0,
        height: 0,
        getContext(kind) {
          assert.equal(kind, "2d");
          return {
            fillStyle: "",
            fillRect(x, y, w, h) { calls.fillRects.push({ x, y, w, h, fill: this.fillStyle }); },
            drawImage(img, x, y, w, h) { calls.drawImages.push({ img, x, y, w, h }); },
          };
        },
        toBlob(cb, mime) {
          assert.equal(mime, "image/png");
          cb(new Blob([pngBytes], { type: "image/png" }));
        },
      };
      calls.canvases.push(canvas);
      return canvas;
    },
  };
  return { doc, win, calls, pngBytes };
}

test("isConvertibleImageFile accepts SVG/WebP/GIF/AVIF/BMP/TIFF and rejects PNG/JPEG/Markdown", () => {
  for (const ext of ["svg", "SVG", "webp", "gif", "avif", "bmp", "tiff", "tif"]) {
    assert.equal(clip.isConvertibleImageFile({ extension: ext }), true, ext);
  }
  for (const ext of ["png", "PNG", "jpg", "jpeg", "md", "pdf", ""]) {
    assert.equal(clip.isConvertibleImageFile({ extension: ext }), false, ext);
  }
  assert.equal(clip.isConvertibleImageFile(null), false);
});

test("normalizeSvgMarkup ensures xmlns and numeric width/height derived from viewBox", () => {
  const noSize = clip.normalizeSvgMarkup('<svg viewBox="0 0 960 700"><rect/></svg>');
  assert.equal(noSize.width, 960);
  assert.equal(noSize.height, 700);
  assert.match(noSize.markup, /xmlns="http:\/\/www\.w3\.org\/2000\/svg"/);
  assert.match(noSize.markup, /width="960"/);
  assert.match(noSize.markup, /height="700"/);

  const pct = clip.normalizeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 320 180"></svg>');
  assert.equal(pct.width, 320);
  assert.equal(pct.height, 180);
  assert.match(pct.markup, /width="320"/);
  assert.match(pct.markup, /height="180"/);
  assert.doesNotMatch(pct.markup, /100%/);
});

test("copying an SVG reads only root dimensions, not stroke, metadata or quoted label text", () => {
  const cases = [
    ['<svg stroke-width="1.5" viewBox="0 0 24 24"/>', 24, 24],
    ['<svg stroke-width="2" width="300" height="200"/>', 300, 200],
    ['<svg data-width="7" data-height="9" width="300" height="200"/>', 300, 200],
    ['<svg data-viewBox="0 0 1 2" data-xmlns="other" viewBox="0 0 300 200"/>', 300, 200],
    [`<svg aria-label="a > b width='3'" width="100%" viewBox="0 0 300 200"/>`, 300, 200],
  ];
  for (const [svg, w, h] of cases) {
    const { width, height, markup } = clip.normalizeSvgMarkup(svg);
    assert.deepEqual([width, height], [w, h], svg);
    assert.ok(markup.includes(' xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(markup.includes(` width="${w}"`) && markup.includes(` height="${h}"`));
    if (svg.includes("aria-label")) assert.ok(markup.includes(`aria-label="a > b width='3'"`));
    assert.doesNotMatch(markup, /100%/);
  }
});

test("fitScale caps canvas dimensions at 4096px and 16MP", () => {
  assert.equal(clip.fitScale(960, 700, 2), 2);
  const big = clip.fitScale(5000, 3000, 2);
  assert.ok(5000 * big <= 4096.01);
  assert.ok(5000 * big * 3000 * big <= 16777216.01);
});

test("copyImageFile rasterizes SVG binary at 2x PNG, revokes ObjectURL, and writes via Electron remote clipboard", async () => {
  const env = createRasterEnv();
  const svgXml = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 700" width="960" height="700"><rect width="960" height="700"/></svg>';
  const file = {
    extension: "svg",
    vault: { readBinary: async () => new TextEncoder().encode(svgXml).buffer },
  };
  let writtenBuf = null;
  let copiedCount = 0;
  const fakeElectron = {
    nativeImage: {
      createFromBuffer(buf) {
        writtenBuf = buf;
        return { isEmpty: () => false, buf };
      },
    },
    remote: {
      clipboard: {
        writeImage(img) {
          assert.equal(img.buf, writtenBuf);
        },
      },
    },
  };

  const ok = await clip.copyImageFile(file, {
    doc: env.doc,
    win: env.win,
    electron: fakeElectron,
    onCopied: () => { copiedCount += 1; },
  });

  assert.equal(ok, true);
  assert.equal(copiedCount, 1);
  assert.equal(env.calls.createdUrls.length, 1);
  assert.equal(env.calls.createdUrls[0].type, "image/svg+xml;charset=utf-8");
  assert.deepEqual(env.calls.revokedUrls, [env.calls.createdUrls[0].url]);
  assert.equal(env.calls.canvases[0].width, 1920);
  assert.equal(env.calls.canvases[0].height, 1400);
  assert.equal(env.calls.fillRects.length, 0);
  assert.deepEqual(new Uint8Array(writtenBuf), env.pngBytes);
});

test("writePngToClipboard falls back to navigator.clipboard.write when Electron is absent", async () => {
  const written = [];
  const win = {
    ClipboardItem: class FakeClipboardItem {
      constructor(data) { this.data = data; }
    },
    navigator: {
      clipboard: {
        async write(items) { written.push(...items); },
      },
    },
  };
  const bytes = new Uint8Array([137, 80, 78, 71]);
  const ok = await clip.writePngToClipboard(bytes, { win, electron: null });
  assert.equal(ok, true);
  assert.equal(written.length, 1);
  assert.equal(written[0].data["image/png"].type, "image/png");
  assert.deepEqual(new Uint8Array(await written[0].data["image/png"].arrayBuffer()), bytes);
});

test("copySvgElement inlines computed CSS styles, fills diagram background with padding, and reports errors cleanly", async () => {
  const env = createRasterEnv();
  const stylesWritten = [];
  const makeNode = (tag, attrs = {}, children = []) => ({
    nodeType: 1,
    tagName: tag,
    namespaceURI: "http://www.w3.org/2000/svg",
    attrs: { ...attrs },
    children,
    style: {
      setProperty(k, v) { stylesWritten.push([tag, k, v]); },
      removeProperty() {},
    },
    getAttribute(k) { return this.attrs[k] ?? null; },
    setAttribute(k, v) { this.attrs[k] = String(v); },
    cloneNode() {
      const copy = makeNode(tag, this.attrs, children.map((c) => c.cloneNode()));
      copy.outerHTML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 120" width="240" height="120"></svg>`;
      return copy;
    },
  });

  const rect = makeNode("rect", { width: "100", height: "40" });
  const svg = makeNode("svg", { viewBox: "0 0 240 120", width: "240", height: "120" }, [rect]);
  svg.parentElement = { classList: { contains: (c) => c === "mermaid" }, parentElement: null };
  svg.ownerDocument = env.doc;
  env.win.getComputedStyle = (el) => {
    if (el === svg) return { backgroundColor: "rgba(0, 0, 0, 0)", getPropertyValue: (p) => (p === "color" ? "rgb(20, 20, 19)" : "") };
    if (el === svg.parentElement) return { backgroundColor: "rgb(250, 249, 246)" };
    if (el === rect) return { getPropertyValue: (p) => ({ fill: "rgb(240, 244, 249)", stroke: "rgb(59, 91, 140)", rx: "4px" }[p] || "") };
    return { getPropertyValue: () => "" };
  };

  let copied = 0;
  let failed = 0;
  const fakeElectron = {
    nativeImage: { createFromBuffer: (buf) => ({ isEmpty: () => false, buf }) },
    clipboard: { writeImage() {} },
  };
  const ok = await clip.copySvgElement(svg, {
    doc: env.doc,
    win: env.win,
    electron: fakeElectron,
    onCopied: () => { copied += 1; },
    onFailed: () => { failed += 1; },
  });

  assert.equal(ok, true);
  assert.equal(copied, 1);
  assert.equal(failed, 0);
  assert.equal(env.calls.canvases[0].width, (240 + 32) * 2);
  assert.equal(env.calls.canvases[0].height, (120 + 32) * 2);
  assert.equal(env.calls.fillRects[0].fill, "rgb(250, 249, 246)");
  assert.equal(env.calls.drawImages[0].x, 32);
  assert.equal(env.calls.drawImages[0].y, 32);
  assert.ok(stylesWritten.some(([t, k, v]) => t === "rect" && k === "fill" && v === "rgb(240, 244, 249)"));
  assert.ok(stylesWritten.some(([t, k, v]) => t === "rect" && k === "rx" && v === "4px"));

  const failEnv = createRasterEnv({ failImage: true });
  let failErr = null;
  const failOk = await clip.copySvgElement(svg, {
    doc: failEnv.doc,
    win: failEnv.win,
    electron: fakeElectron,
    onFailed: (e) => { failErr = e; },
  });
  assert.equal(failOk, false);
  assert.ok(failErr instanceof Error);
  assert.deepEqual(failEnv.calls.revokedUrls, [failEnv.calls.createdUrls[0].url]);
});

test("patchImageCopyMenu replaces Obsidian Copy image callback for SVG/WebP and leaves PNG untouched", async () => {
  const makeMenu = () => {
    let origCalled = 0;
    const item = {
      section: "image",
      icon: "lucide-copy",
      callback: () => { origCalled += 1; },
      onClick(fn) { this.callback = fn; return this; },
    };
    return { menu: { items: [item] }, item, getOrigCalled: () => origCalled };
  };

  const pngCase = makeMenu();
  assert.equal(clip.patchImageCopyMenu(pngCase.menu, { extension: "png" }), false);
  pngCase.item.callback();
  assert.equal(pngCase.getOrigCalled(), 1);

  const env = createRasterEnv();
  const svgCase = makeMenu();
  let copied = 0;
  const svgFile = {
    extension: "svg",
    vault: { readBinary: async () => new TextEncoder().encode('<svg viewBox="0 0 100 50"></svg>').buffer },
  };
  const patched = clip.patchImageCopyMenu(svgCase.menu, svgFile, {
    doc: env.doc,
    win: env.win,
    electron: { nativeImage: { createFromBuffer: () => ({ isEmpty: () => false }) }, clipboard: { writeImage() {} } },
    onCopied: () => { copied += 1; },
  });
  assert.equal(patched, true);
  svgCase.item.callback();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(svgCase.getOrigCalled(), 0);
  assert.equal(copied, 1);
});
