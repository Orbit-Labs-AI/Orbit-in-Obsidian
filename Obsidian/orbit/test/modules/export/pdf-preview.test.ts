import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PdfJsLib } from "../../../src/platform/export-adapter.ts";
import { PREVIEW_CANVASES_MAX, PREVIEW_CANVAS_MAX_PIXELS, PdfPreview } from "../../../src/modules/export/pdf/preview.ts";

const PAGES = 100;
const A4_POINTS = Object.freeze({ width: 595, height: 842 });
const WIDE_SLOT_PX = 4000;
const CARD_POINTS = Object.freeze({ width: 255, height: 142 });
const CARD_SLOT_PX = 390;
const CARDS_IN_VIEW = 14;
const settle = () => new Promise(resolve => setImmediate(resolve));

class FakeElement {
  tagName: string;
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  classes = new Set<string>();
  attributes = new Map<string, string>();
  clientWidth = 0;
  scrollTop = 0;
  width = 0;
  height = 0;
  textContent = "";
  ownerDocument: FakeDocument;
  classList = {
    toggle: (name: string, force?: boolean) => {
      if (force === undefined) {
        if (this.classes.has(name)) this.classes.delete(name);
        else this.classes.add(name);
      } else if (force) this.classes.add(name);
      else this.classes.delete(name);
    },
  };

  constructor(tag: string, ownerDocument: FakeDocument) {
    this.tagName = tag.toUpperCase();
    this.ownerDocument = ownerDocument;
  }

  get className() { return [...this.classes].join(" "); }
  set className(val: string) {
    this.classes.clear();
    for (const part of val.split(" ").filter(Boolean)) this.classes.add(part);
  }
  get scrollHeight() { return 1000; }
  appendChild(child: FakeElement) {
    child.remove();
    child.parent = this;
    this.children.push(child);
    return child;
  }
  remove() {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  addEventListener() {}
  getContext() { return {}; }
  descendants(): FakeElement[] {
    return this.children.flatMap(child => [child, ...child.descendants()]);
  }
  querySelectorAll(selector: string): FakeElement[] {
    return this.descendants().filter(node =>
      selector === "canvas" ? node.tagName === "CANVAS" : node.classes.has(selector.slice(1)),
    );
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

interface FakeObserver {
  callback: (entries: { target: FakeElement; isIntersecting: boolean }[]) => void;
  targets: FakeElement[];
  disconnected: boolean;
}

interface FakeDocument {
  defaultView: {
    devicePixelRatio: number;
    IntersectionObserver: new (cb: FakeObserver["callback"]) => { observe(t: FakeElement): void; disconnect(): void };
  };
  createElement(tag: string): FakeElement;
}

function previewEnvironment(opts: { slotWidth?: number; points?: { width: number; height: number } } = {}) {
  const slotWidth = opts.slotWidth ?? 810;
  const points = opts.points ?? A4_POINTS;
  const observers: FakeObserver[] = [];
  const createdTags: string[] = [];

  const doc: FakeDocument = {
    defaultView: {
      devicePixelRatio: 2,
      IntersectionObserver: class {
        callback: FakeObserver["callback"];
        targets: FakeElement[] = [];
        disconnected = false;
        constructor(callback: FakeObserver["callback"]) {
          this.callback = callback;
          observers.push(this);
        }
        observe(target: FakeElement) {
          target.clientWidth = slotWidth;
          this.targets.push(target);
        }
        disconnect() {
          this.disconnected = true;
        }
      },
    },
    createElement(tag: string) {
      createdTags.push(tag);
      return new FakeElement(tag, doc);
    },
  };

  const page = {
    getViewport: ({ scale }: { scale: number }) => ({ width: points.width * scale, height: points.height * scale }),
    render: () => ({ promise: Promise.resolve() }),
  };
  const pdf = { numPages: PAGES, getPage: async () => page, destroy() {} };
  const loadPdfJs = async (): Promise<PdfJsLib> => ({
    getDocument: () => ({ promise: Promise.resolve(pdf) }),
  });
  const container = new FakeElement("div", doc);
  return { container, observers, loadPdfJs, createdTags, doc };
}

const heldPixels = (container: FakeElement) =>
  container.querySelectorAll("canvas").reduce((sum, canvas) => sum + canvas.width * canvas.height, 0);

describe("the PDF preview", () => {
  it("holds canvases only for the pages near the view while scrolling through a long PDF", { tags: ["export.pdf-dialog"] }, async () => {
    const { container, observers, loadPdfJs } = previewEnvironment();
    const preview = new PdfPreview(container as unknown as HTMLElement, { loadPdfJs });
    await preview.show(new Uint8Array(1));
    const observer = observers.at(-1)!;
    const slots = observer.targets;
    let mostPixels = 0;
    for (let index = 0; index < PAGES; index++) {
      const entries = [{ target: slots[index]!, isIntersecting: true }];
      if (index >= 3) entries.push({ target: slots[index - 3]!, isIntersecting: false });
      observer.callback(entries);
      await settle();
      mostPixels = Math.max(mostPixels, heldPixels(container));
    }
    assert.ok(container.querySelectorAll("canvas").length <= PREVIEW_CANVASES_MAX);
    assert.ok(mostPixels <= PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS);
    preview.destroy();
    assert.equal(container.querySelectorAll("canvas").length, 0);
  });

  it("keeps at most a fixed number of canvases when many wide pages come into view at once", async () => {
    const { container, observers, loadPdfJs } = previewEnvironment({ slotWidth: WIDE_SLOT_PX });
    const preview = new PdfPreview(container as unknown as HTMLElement, { loadPdfJs });
    await preview.show(new Uint8Array(1));
    const observer = observers.at(-1)!;
    observer.callback(observer.targets.map(target => ({ target, isIntersecting: true })));
    for (let turn = 0; turn < 5; turn++) await settle();
    const canvases = container.querySelectorAll("canvas");
    assert.ok(canvases.length <= PREVIEW_CANVASES_MAX);
    assert.ok(canvases.every(canvas => canvas.width * canvas.height <= PREVIEW_CANVAS_MAX_PIXELS));
    preview.destroy();
  });

  it("draws every page in view when pages are as small as cards", async () => {
    const { container, observers, loadPdfJs } = previewEnvironment({ slotWidth: CARD_SLOT_PX, points: CARD_POINTS });
    const preview = new PdfPreview(container as unknown as HTMLElement, { loadPdfJs });
    await preview.show(new Uint8Array(1));
    const observer = observers.at(-1)!;
    const inView = observer.targets.slice(0, CARDS_IN_VIEW);
    observer.callback(inView.map(target => ({ target, isIntersecting: true })));
    for (let turn = 0; turn < 5; turn++) await settle();
    assert.equal(inView.filter(slot => slot.querySelector("canvas")).length, CARDS_IN_VIEW);
    preview.destroy();
  });

  it("renders into a pop-out window using container.ownerDocument and disconnects its observer on destroy", async () => {
    const { container, observers, loadPdfJs, createdTags } = previewEnvironment({ slotWidth: 600 });
    const preview = new PdfPreview(container as unknown as HTMLElement, { loadPdfJs });
    const info = await preview.show(new Uint8Array(1));
    assert.ok(info);
    assert.equal(info.pages, PAGES);
    assert.ok(createdTags.includes("canvas"));
    assert.equal(observers.length, 1);
    assert.equal(container.querySelectorAll(".pnum").length, PAGES);
    preview.destroy();
    assert.equal(observers[0]!.disconnected, true);
  });
});
