import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PdfJsLib } from "../../../src/platform/export-adapter.ts";
import { Life, state } from "../../../src/ui/index.ts";
import { PREVIEW_CANVASES_MAX, PREVIEW_CANVAS_MAX_PIXELS, PdfPreview } from "../../../src/modules/export/pdf/preview.ts";

const PAGES = 100;
const A4_POINTS = Object.freeze({ width: 595, height: 842 });
const WIDE_SLOT_PX = 4000;
const NARROW_POINTS = Object.freeze({ width: 227, height: 842 });
const NARROW_PLACE_PX = 320;
const CARD_POINTS = Object.freeze({ width: 255, height: 142 });
const CARD_SLOT_PX = 390;
const CARDS_IN_VIEW = 14;
const settle = () => new Promise(resolve => setImmediate(resolve));

class FakeElement {
  tagName: string;
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  dataset: Record<string, string> = {};
  style: Record<string, string | ((name: string, value: string) => void)> = { setProperty: (name: string, value: string) => { this.style[name] = value; } };
  listeners = new Map<string, ((event: unknown) => void)[]>();
  classes = new Set<string>();
  attributes = new Map<string, string>();
  clientWidth = 0;
  scrollTop = 0;
  scrollLeft = 0;
  tabIndex = -1;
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
  get scrollHeight() { return this.children.reduce((sum, child) => sum + laidOut(child, this).height, 0); }
  get scrollWidth() { return this.children.reduce((most, child) => Math.max(most, laidOut(child, this).width), 0); }
  set className(val: string) {
    this.classes.clear();
    for (const part of val.split(" ").filter(Boolean)) this.classes.add(part);
  }
  append(...children: FakeElement[]) {
    for (const child of children) {
      child.remove();
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (!this.parent) return;
    const idx = this.parent.children.indexOf(this);
    if (idx >= 0) this.parent.children.splice(idx, 1);
    this.parent = null;
  }
  setAttribute(name: string, value: string) { this.attributes.set(name, String(value)); }
  toggleAttribute(name: string, on: boolean) { if (on) this.attributes.set(name, ""); else this.attributes.delete(name); }
  hasAttribute(name: string) { return this.attributes.has(name); }
  scrollIntoView() {}
  addEventListener(type: string, run: (event: unknown) => void) { this.listeners.set(type, [...this.listeners.get(type) ?? [], run]); }
  fire(type: string, event: object = {}) { for (const run of this.listeners.get(type) ?? []) run({ target: this, preventDefault() {}, ...event }); }
  removeEventListener() {}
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

/** The table of sheets as dialog.css lays it out where the place is narrower than the sheets: one sheet wide, each as high as its paper. */
function laidOut(pages: FakeElement, place: FakeElement): { width: number; height: number } {
  const sheet = Math.min(parseFloat(String(pages.style["--orbit-export-wide"])), place.clientWidth), tall = sheet / Number(pages.style["--orbit-export-ratio"]);
  const count = pages.children.length;
  if (place.hasAttribute("data-close")) return { width: sheet, height: count * (tall + 18) + (count - 1) * 26 };
  return { width: count * sheet + (count - 1) * 26, height: tall + 44 };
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

function previewEnvironment(opts: { slotWidth?: number; points?: { width: number; height: number }; pages?: number } = {}) {
  const slotWidth = opts.slotWidth ?? 810;
  const paper = { points: opts.points ?? A4_POINTS, pages: opts.pages ?? PAGES };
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
    getViewport: ({ scale }: { scale: number }) => ({ width: paper.points.width * scale, height: paper.points.height * scale }),
    render: () => ({ promise: Promise.resolve() }),
  };
  const pdf = { get numPages() { return paper.pages; }, getPage: async () => page, destroy() {} };
  const loadPdfJs = async (): Promise<PdfJsLib> => ({
    getDocument: () => ({ promise: Promise.resolve(pdf) }),
  });
  const container = new FakeElement("div", doc);
  container.clientWidth = slotWidth;
  const life = new Life({ win: state(doc.defaultView as never), clock: { now: () => 0, after: () => () => {} }, report: error => { throw error; } });
  const pressed: [page: number, through: boolean][] = [];
  const preview = new PdfPreview(container as unknown as HTMLElement, life, loadPdfJs, (page, through) => { pressed.push([page, through]); });
  /** The view has come to these pages, or has left them. */
  const see = (pages: readonly number[], isIntersecting = true) => { for (const page of pages) observers[page]!.callback([{ target: observers[page]!.targets[0]!, isIntersecting }]); };
  return { container, observers, preview, life, see, createdTags, pressed, paper };
}

const heldPixels = (container: FakeElement) =>
  container.querySelectorAll("canvas").reduce((sum, canvas) => sum + canvas.width * canvas.height, 0);

describe("the PDF preview", () => {
  it("holds canvases only for the pages near the view while scrolling through a long PDF", { tags: ["export.pdf-dialog"] }, async () => {
    const { container, preview, life, see } = previewEnvironment();
    await preview.show(new Uint8Array(1));
    let mostPixels = 0;
    for (let index = 0; index < PAGES; index++) {
      see([index]);
      if (index >= 3) see([index - 3], false);
      await settle();
      mostPixels = Math.max(mostPixels, heldPixels(container));
    }
    assert.ok(container.querySelectorAll("canvas").length <= PREVIEW_CANVASES_MAX);
    assert.ok(mostPixels <= PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS);
    life.end();
    assert.equal(container.querySelectorAll("canvas").length, 0);
  });

  it("keeps at most a fixed number of canvases when many wide pages come into view at once", async () => {
    const { container, preview, observers, see } = previewEnvironment({ slotWidth: WIDE_SLOT_PX });
    await preview.show(new Uint8Array(1));
    see([...observers.keys()]);
    for (let turn = 0; turn < 5; turn++) await settle();
    const canvases = container.querySelectorAll("canvas");
    assert.ok(canvases.length > 0 && canvases.length <= PREVIEW_CANVASES_MAX);
    assert.ok(canvases.every(canvas => canvas.width * canvas.height <= PREVIEW_CANVAS_MAX_PIXELS));
  });

  it("draws every page in view when pages are as small as cards", async () => {
    const { preview, observers, see } = previewEnvironment({ slotWidth: CARD_SLOT_PX, points: CARD_POINTS });
    await preview.show(new Uint8Array(1));
    see(Array.from({ length: CARDS_IN_VIEW }, (_, index) => index));
    for (let turn = 0; turn < 5; turn++) await settle();
    assert.equal(observers.slice(0, CARDS_IN_VIEW).filter(({ targets }) => targets[0]!.querySelector("canvas")).length, CARDS_IN_VIEW);
  });

  it("a press on a page brings it to reading size and back, sharper; one on its number only tells which page is meant", { tags: ["export.pdf-dialog"] }, async () => {
    const { container, preview, pressed, observers } = previewEnvironment({ slotWidth: 300 });
    await preview.show(new Uint8Array(1));
    observers[2]!.callback([{ target: observers[2]!.targets[0]!, isIntersecting: true }]);
    await settle();
    const slot = container.querySelectorAll(".orbit-export-page")[2]!, number = slot.querySelector(".orbit-export-number")!, width = () => slot.querySelector("canvas")!.width;
    const small = width();
    slot.clientWidth = 900;
    slot.fire("click");
    await settle();
    assert.deepEqual([container.hasAttribute("data-close"), pressed], [true, []]);
    assert.ok(width() > small * 2, `${small} to ${width()}`);
    assert.equal(slot.querySelectorAll("canvas").length, 1);
    slot.fire("click");
    slot.fire("click", { target: number, shiftKey: true });
    assert.deepEqual([container.hasAttribute("data-close"), pressed], [false, [[3, true]]]);
    preview.choose(page => page !== 3);
    assert.deepEqual([container.hasAttribute("data-some"), slot.hasAttribute("data-left-out"), number.attributes.get("aria-checked")], [true, true, "false"]);
    preview.choose(null);
    assert.deepEqual([container.hasAttribute("data-some"), slot.hasAttribute("data-left-out"), number.attributes.get("aria-checked")], [false, false, "true"]);
  });

  it("a change of paper on a narrow look keeps the pages left out and the place in the document, to a tall paper and back", { tags: ["export.pdf-paper"] }, async () => {
    const { container, preview, paper } = previewEnvironment({ slotWidth: NARROW_PLACE_PX, pages: 3 });
    const leftOut = () => container.querySelectorAll(".orbit-export-page").filter(slot => slot.hasAttribute("data-left-out")).map(slot => slot.dataset.page);
    const share = () => container.hasAttribute("data-close") ? container.scrollTop / container.scrollHeight : container.scrollLeft / container.scrollWidth;
    await preview.show(new Uint8Array(1));
    preview.choose(page => page !== 2);
    container.scrollLeft = container.scrollWidth / 2;
    paper.points = NARROW_POINTS;
    paper.pages = 5;
    await preview.show(new Uint8Array(1));
    assert.deepEqual([container.hasAttribute("data-tall"), container.hasAttribute("data-close"), container.hasAttribute("data-some"), leftOut()], [true, true, true, ["2"]]);
    assert.ok(Math.abs(share() - 0.5) < 1e-6, `half way through 3 sheets, the reader is ${share()} of the way through 5, not 0.5`);
    container.scrollTop = container.scrollHeight / 2;
    paper.points = A4_POINTS;
    paper.pages = 3;
    await preview.show(new Uint8Array(1));
    assert.deepEqual([container.hasAttribute("data-tall"), container.hasAttribute("data-close"), container.hasAttribute("data-some"), leftOut()], [false, false, true, ["2"]]);
    assert.ok(Math.abs(share() - 0.5) < 1e-6, `half way through 5 sheets, the reader is ${share()} of the way through 3, not 0.5`);
  });

  it("draws with the window it stands in, numbers every page, and leaves no observer and no page behind", async () => {
    const { container, preview, life, observers, createdTags } = previewEnvironment({ slotWidth: 600 });
    assert.equal((await preview.show(new Uint8Array(1)))?.pages, PAGES);
    assert.ok(createdTags.includes("canvas"));
    assert.equal(container.querySelectorAll(".orbit-export-number").length, PAGES);
    await preview.show(new Uint8Array(1));
    assert.equal(container.querySelectorAll(".orbit-export-pages").length, 1);
    life.end();
    assert.ok(observers.every(({ disconnected }) => disconnected));
    assert.equal(container.children.length, 0);
  });
});
