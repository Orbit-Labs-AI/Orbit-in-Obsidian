import type { PdfJsDocument, PdfJsLib } from "../../../platform/export-adapter.ts";
import { clamp } from "./settings.ts";

export const PREVIEW_CANVASES_MAX = 8;
export const PREVIEW_CANVAS_MAX_PIXELS = 6_000_000;
const PREVIEW_PIXELS_MAX = PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS;

function dropCanvas(canvas: HTMLCanvasElement): void {
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

export interface PdfPreviewInfo {
  readonly pages: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface PdfPreviewOptions {
  readonly loadPdfJs: () => Promise<PdfJsLib>;
  readonly onPageClick?: (pageNumber: number, event: MouseEvent) => void;
  readonly label?: (pageNumber: number) => string;
}

function makeDiv(doc: Document, cls: string, text?: string): HTMLDivElement {
  const el = doc.createElement("div");
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
}

export class PdfPreview {
  private readonly el: HTMLElement;
  private readonly opts: PdfPreviewOptions;
  private tok = 0;
  private slots: HTMLDivElement[] = [];
  private includeFn: ((page: number) => boolean) | null = null;
  private obs: IntersectionObserver | null = null;
  private dropAll: (() => void) | null = null;
  private pdf: PdfJsDocument | null = null;

  constructor(el: HTMLElement, opts: PdfPreviewOptions) {
    this.el = el;
    this.opts = opts;
  }

  setSelection(fn: ((page: number) => boolean) | null): void {
    this.includeFn = fn;
    for (const slot of this.slots) {
      const pageNum = Number(slot.dataset.page);
      slot.classList.toggle("is-excluded", fn !== null && !fn(pageNum));
    }
  }

  async show(data: Uint8Array): Promise<PdfPreviewInfo | null> {
    const tok = ++this.tok;
    const lib = await this.opts.loadPdfJs();
    const pdf = await lib.getDocument({ data: data.slice() }).promise;
    if (tok !== this.tok) {
      void pdf.destroy();
      return null;
    }

    const box = this.el;
    const doc = box.ownerDocument;
    const win = (doc?.defaultView ?? (typeof window !== "undefined" ? window : globalThis)) as Window & typeof globalThis;
    const page1 = await pdf.getPage(1);
    const base = page1.getViewport({ scale: 1 });
    const natW = (base.width * 96) / 72;
    const prev = box.querySelector<HTMLElement>(".pgs");
    const scrollRatio = prev && prev.scrollHeight > 0 ? box.scrollTop / prev.scrollHeight : 0;

    const wrap = makeDiv(doc, "pgs");
    wrap.style.visibility = "hidden";
    box.appendChild(wrap);

    const slots: HTMLDivElement[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const slot = makeDiv(doc, "pg");
      slot.style.maxWidth = Math.round(natW * 1.15) + "px";
      slot.style.aspectRatio = String(base.width / base.height);
      slot.dataset.page = String(i);
      slot.appendChild(makeDiv(doc, "pnum", String(i)));
      if (this.opts.label) slot.setAttribute("aria-label", this.opts.label(i));
      const pageNum = i;
      slot.addEventListener("click", ev => this.opts.onPageClick?.(pageNum, ev));
      wrap.appendChild(slot);
      slots.push(slot);
    }

    const drawn = new Map<number, HTMLCanvasElement>();
    const busy = new Set<number>();
    const near = new Set<number>();
    const release = (n: number) => {
      const canvas = drawn.get(n);
      if (canvas) {
        drawn.delete(n);
        dropCanvas(canvas);
      }
    };
    const heldPixels = (): number => {
      let sum = 0;
      for (const canvas of drawn.values()) sum += canvas.width * canvas.height;
      return sum;
    };
    const dropAll = () => {
      for (const n of Array.from(drawn.keys())) release(n);
    };

    const draw = async (slot: HTMLDivElement): Promise<void> => {
      const n = Number(slot.dataset.page);
      if (drawn.has(n) || busy.has(n) || tok !== this.tok) return;
      busy.add(n);
      try {
        const page = n === 1 ? page1 : await pdf.getPage(n);
        const scale = Math.min(
          ((slot.clientWidth || Math.min(natW, 800)) / base.width) * (win?.devicePixelRatio || 1),
          16_000 / base.height,
          Math.sqrt(PREVIEW_CANVAS_MAX_PIXELS / (base.width * base.height)),
        );
        const viewport = page.getViewport({ scale });
        const canvas = doc.createElement("canvas");
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvasContext: canvas.getContext("2d"), viewport, canvas }).promise;
        if (tok !== this.tok || !near.has(n)) {
          dropCanvas(canvas);
          return;
        }
        for (const existing of Array.from(slot.querySelectorAll("canvas"))) {
          dropCanvas(existing);
        }
        slot.appendChild(canvas);
        drawn.set(n, canvas);
        while (heldPixels() > PREVIEW_PIXELS_MAX) {
          const evict = Array.from(drawn.keys()).find(k => !near.has(k)) ?? drawn.keys().next().value;
          if (evict === undefined) break;
          release(evict);
        }
      } catch {
        release(n);
      } finally {
        busy.delete(n);
      }
    };

    this.obs?.disconnect();
    const startIdx = clamp(Math.floor(scrollRatio * pdf.numPages), 0, Math.max(0, pdf.numPages - 1));
    const initial = slots.slice(startIdx, startIdx + 2);
    for (const slot of initial) near.add(Number(slot.dataset.page));
    await Promise.all(initial.map(draw));
    if (tok !== this.tok) {
      dropAll();
      wrap.remove();
      void pdf.destroy();
      return null;
    }

    this.dropAll?.();
    this.dropAll = dropAll;
    prev?.remove();
    wrap.style.visibility = "";
    this.slots = slots;
    this.setSelection(this.includeFn);
    box.scrollTop = scrollRatio * wrap.scrollHeight;

    const IO = win?.IntersectionObserver ?? globalThis.IntersectionObserver;
    if (IO) {
      this.obs = new IO(
        entries => {
          for (const entry of entries) {
            const target = entry.target as HTMLDivElement;
            const n = Number(target.dataset.page);
            if (entry.isIntersecting) {
              near.add(n);
              void draw(target);
            } else {
              near.delete(n);
              release(n);
            }
          }
        },
        { root: box, rootMargin: "600px 0px" },
      );
      for (const slot of slots) this.obs.observe(slot);
    }

    void this.pdf?.destroy();
    this.pdf = pdf;
    return {
      pages: pdf.numPages,
      widthMm: (base.width * 25.4) / 72,
      heightMm: (base.height * 25.4) / 72,
    };
  }

  destroy(): void {
    this.tok++;
    this.obs?.disconnect();
    this.obs = null;
    this.dropAll?.();
    this.dropAll = null;
    void this.pdf?.destroy();
    this.pdf = null;
    this.slots = [];
  }
}
