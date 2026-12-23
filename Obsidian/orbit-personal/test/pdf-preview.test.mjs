import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { requireWithObsidian } from "./helpers/obsidian.mjs";

const PAGES = 100;
const A4_POINTS = Object.freeze({ width: 595, height: 842 });
const WIDE_SLOT_PX = 4000;
const CARD_POINTS = Object.freeze({ width: 255, height: 142 });
const CARD_SLOT_PX = 390;
const CARDS_IN_VIEW = 14;
const settle = () => new Promise(resolve => setImmediate(resolve));

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase(); this.children = []; this.parent = null; this.dataset = {}; this.style = {};
    this.classes = new Set(); this.attributes = new Map(); this.clientWidth = 0; this.scrollTop = 0; this.width = 0; this.height = 0;
  }
  get scrollHeight() { return 1000; }
  createDiv({ cls = "", text } = {}) { const element = new FakeElement("div"); for (const name of cls.split(" ").filter(Boolean)) element.classes.add(name); element.textContent = text; return this.appendChild(element); }
  appendChild(child) { child.remove(); child.parent = this; this.children.push(child); return child; }
  remove() { if (!this.parent) return; this.parent.children.splice(this.parent.children.indexOf(this), 1); this.parent = null; }
  toggleClass(name, on) { if (on) this.classes.add(name); else this.classes.delete(name); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  addEventListener() {}
  getContext() { return {}; }
  descendants() { return this.children.flatMap(child => [child, ...child.descendants()]); }
  querySelectorAll(selector) { return this.descendants().filter(node => (selector === "canvas" ? node.tagName === "CANVAS" : node.classes.has(selector.slice(1)))); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function previewEnvironment({ slotWidth = 810, points = A4_POINTS } = {}) {
  const observers = [];
  globalThis.window = { devicePixelRatio: 2 };
  globalThis.createEl = tag => new FakeElement(tag);
  globalThis.createDiv = ({ cls = "" } = {}) => { const element = new FakeElement("div"); for (const name of cls.split(" ").filter(Boolean)) element.classes.add(name); return element; };
  globalThis.IntersectionObserver = class { constructor(callback) { this.callback = callback; this.targets = []; observers.push(this); } observe(target) { target.clientWidth = slotWidth; this.targets.push(target); } disconnect() { this.disconnected = true; } };
  const page = { getViewport: ({ scale }) => ({ width: points.width * scale, height: points.height * scale }), render: () => ({ promise: Promise.resolve() }) };
  const pdf = { numPages: PAGES, getPage: async () => page, destroy() {} };
  const require = requireWithObsidian(import.meta.url, { loadPdfJs: async () => ({ getDocument: () => ({ promise: Promise.resolve(pdf) }) }) });
  const preview = require("../plugins/orbit-pdf/src/preview.js");
  const container = new FakeElement("div");
  return { ...preview, container, observers };
}

const heldPixels = container => container.querySelectorAll("canvas").reduce((sum, canvas) => sum + canvas.width * canvas.height, 0);

describe("the PDF preview", () => {
  it("holds canvases only for the pages near the view while the person scrolls through a long PDF", async () => {
    const { PdfPreview, PREVIEW_CANVASES_MAX, PREVIEW_CANVAS_MAX_PIXELS, container, observers } = previewEnvironment();
    const preview = new PdfPreview(container, {});
    await preview.show(new Uint8Array(1));
    const observer = observers.at(-1), slots = observer.targets;
    let mostPixels = 0;
    for (let index = 0; index < PAGES; index++) {
      const entries = [{ target: slots[index], isIntersecting: true }];
      if (index >= 3) entries.push({ target: slots[index - 3], isIntersecting: false });
      observer.callback(entries);
      await settle();
      mostPixels = Math.max(mostPixels, heldPixels(container));
    }
    assert.ok(container.querySelectorAll("canvas").length <= PREVIEW_CANVASES_MAX);
    assert.ok(mostPixels <= PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS, `${mostPixels} pixels held at most`);
    preview.destroy();
    assert.equal(container.querySelectorAll("canvas").length, 0, "closing the preview releases every canvas");
  });

  it("keeps at most a fixed number of canvases when many pages come into view at once, each within a fixed size", async () => {
    const { PdfPreview, PREVIEW_CANVASES_MAX, PREVIEW_CANVAS_MAX_PIXELS, container, observers } = previewEnvironment({ slotWidth: WIDE_SLOT_PX });
    const preview = new PdfPreview(container, {});
    await preview.show(new Uint8Array(1));
    const observer = observers.at(-1);
    observer.callback(observer.targets.map(target => ({ target, isIntersecting: true })));
    for (let turn = 0; turn < 5; turn++) await settle();
    const canvases = container.querySelectorAll("canvas");
    assert.ok(canvases.length <= PREVIEW_CANVASES_MAX, `${canvases.length} canvases held`);
    assert.ok(canvases.every(canvas => canvas.width * canvas.height <= PREVIEW_CANVAS_MAX_PIXELS));
    preview.destroy();
  });

  it("draws every page in view when the pages are as small as cards", async () => {
    const { PdfPreview, container, observers } = previewEnvironment({ slotWidth: CARD_SLOT_PX, points: CARD_POINTS });
    const preview = new PdfPreview(container, {});
    await preview.show(new Uint8Array(1));
    const observer = observers.at(-1), inView = observer.targets.slice(0, CARDS_IN_VIEW);
    observer.callback(inView.map(target => ({ target, isIntersecting: true })));
    for (let turn = 0; turn < 5; turn++) await settle();
    assert.equal(inView.filter(slot => slot.querySelector("canvas")).length, CARDS_IN_VIEW);
    preview.destroy();
  });

  it("renders into a pop-out window using container.ownerDocument instead of global createEl/createDiv (MED-9)", async () => {
    const { PdfPreview } = previewEnvironment();
    const popObservers = [];
    const createdByPopDoc = [];
    const popWindow = {
      devicePixelRatio: 1.5,
      IntersectionObserver: class {
        constructor(callback) { this.callback = callback; this.targets = []; popObservers.push(this); }
        observe(target) { target.clientWidth = 600; this.targets.push(target); }
        disconnect() { this.disconnected = true; }
      },
    };
    const popDoc = {
      defaultView: popWindow,
      createElement(tag) { const node = new FakeElement(tag); node.ownerDocument = popDoc; createdByPopDoc.push(tag); return node; },
    };
    const container = new FakeElement("div");
    container.ownerDocument = popDoc;
    globalThis.createEl = () => { throw new Error("must not call main-window createEl"); };
    globalThis.createDiv = () => { throw new Error("must not call main-window createDiv"); };

    const preview = new PdfPreview(container, {});
    const info = await preview.show(new Uint8Array(1));
    assert.equal(info.pages, PAGES);
    assert.ok(createdByPopDoc.length >= 2 && createdByPopDoc.every(tag => tag === "canvas"));
    assert.equal(popObservers.length, 1);
    assert.equal(container.querySelectorAll(".pnum").length, PAGES);
    preview.destroy();
    assert.equal(popObservers[0].disconnected, true);
  });
});
