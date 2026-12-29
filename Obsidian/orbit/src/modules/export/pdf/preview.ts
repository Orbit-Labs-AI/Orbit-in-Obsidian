import type { PdfJsDocument, PdfJsLib } from "../../../platform/export-adapter.ts";
import type { Life } from "../../../ui/index.ts";
import { clamp } from "./settings.ts";

export const PREVIEW_CANVASES_MAX = 8;
export const PREVIEW_CANVAS_MAX_PIXELS = 6_000_000;
const PREVIEW_PIXELS_MAX = PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS;
const NEAR = "600px 0px";

export interface PdfPreviewInfo {
  readonly pages: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

interface Shown {
  readonly slots: readonly HTMLElement[];
  readonly pdf: PdfJsDocument | null;
  readonly life: Life;
}

function dropCanvas(canvas: HTMLCanvasElement): void {
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

/** The pages of a PDF below each other in a place that scrolls. Only the pages near the view are drawn. */
export class PdfPreview {
  readonly #place: HTMLElement;
  readonly #life: Life;
  readonly #load: () => Promise<PdfJsLib>;
  readonly #onPage: (page: number, toEnd: boolean) => void;
  #turn = 0;
  #shown: Shown | null = null;
  #chosen: ((page: number) => boolean) | null = null;

  constructor(place: HTMLElement, life: Life, load: () => Promise<PdfJsLib>, onPage: (page: number, toEnd: boolean) => void) {
    this.#place = place;
    this.#life = life;
    this.#load = load;
    this.#onPage = onPage;
    life.own(() => this.#clear());
  }

  choose(chosen: ((page: number) => boolean) | null): void {
    this.#chosen = chosen;
    this.#shown?.slots.forEach((slot, index) => slot.toggleAttribute("data-left-out", chosen !== null && !chosen(index + 1)));
  }

  /** Null when newer pages came meanwhile, or the place has gone. The pages before stay until the first new ones are drawn. */
  async show(bytes: Uint8Array): Promise<PdfPreviewInfo | null> {
    const turn = ++this.#turn, place = this.#place, view = place.ownerDocument;
    const pdf = await (await this.#load()).getDocument({ data: bytes.slice() }).promise;
    if (turn !== this.#turn) { void pdf.destroy(); return null; }
    const first = await pdf.getPage(1), base = first.getViewport({ scale: 1 }), wide = (base.width * 96) / 72;
    const life = this.#life.child(), drawn = new Map<number, HTMLCanvasElement>(), busy = new Set<number>(), near = new Set<number>();
    const pages = view.createElement("div");
    pages.className = "orbit orbit-export-pages";
    pages.style.visibility = "hidden";
    const slots = Array.from({ length: pdf.numPages }, (_, index) => {
      const slot = view.createElement("div"), number = view.createElement("span");
      slot.className = "orbit orbit-export-page";
      number.className = "orbit orbit-export-number";
      number.textContent = String(index + 1);
      slot.dataset.page = number.textContent;
      slot.style.maxWidth = Math.round(wide * 1.15) + "px";
      slot.style.aspectRatio = String(base.width / base.height);
      slot.append(number);
      life.on(slot, "click", event => this.#onPage(index + 1, event.shiftKey));
      return slot;
    });
    pages.append(...slots);
    place.append(pages);

    const release = (page: number) => {
      const canvas = drawn.get(page);
      if (canvas && drawn.delete(page)) dropCanvas(canvas);
    };
    const held = () => [...drawn.values()].reduce((sum, { width, height }) => sum + width * height, 0);
    const draw = async (page: number): Promise<void> => {
      if (drawn.has(page) || busy.has(page) || life.ended) return;
      busy.add(page);
      const slot = slots[page - 1]!, canvas = view.createElement("canvas");
      try {
        const sheet = page === 1 ? first : await pdf.getPage(page);
        const viewport = sheet.getViewport({ scale: Math.min(
          ((slot.clientWidth || Math.min(wide, 800)) / base.width) * (view.defaultView?.devicePixelRatio || 1),
          16_000 / base.height,
          Math.sqrt(PREVIEW_CANVAS_MAX_PIXELS / (base.width * base.height)),
        ) });
        canvas.className = "orbit";
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await sheet.render({ canvasContext: canvas.getContext("2d"), viewport, canvas }).promise;
        if (life.ended || !near.has(page)) { dropCanvas(canvas); return; }
        slot.append(canvas);
        drawn.set(page, canvas);
        while (held() > PREVIEW_PIXELS_MAX) release([...drawn.keys()].find(one => !near.has(one)) ?? drawn.keys().next().value!);
      } catch (error) {
        dropCanvas(canvas);
        if (!life.ended) throw error;
      } finally {
        busy.delete(page);
      }
    };
    life.own(() => { for (const page of [...drawn.keys()]) release(page); pages.remove(); void pdf.destroy(); });

    const before = this.#shown ? place.scrollTop / Math.max(1, place.scrollHeight) : 0;
    const start = clamp(Math.floor(before * slots.length), 0, slots.length - 1);
    const initial = [start + 1, start + 2].filter(page => page <= slots.length);
    for (const page of initial) near.add(page);
    try { await Promise.all(initial.map(draw)); } catch (error) { life.end(); throw error; }
    if (turn !== this.#turn) { life.end(); return null; }

    this.#shown?.life.end();
    this.#shown = { slots, pdf, life };
    this.choose(this.#chosen);
    pages.style.visibility = "";
    place.scrollTop = before * place.scrollHeight;
    slots.forEach((slot, index) => life.seen(slot, seen => {
      if (seen) { near.add(index + 1); void draw(index + 1).catch(error => { console.error(error); }); } else { near.delete(index + 1); release(index + 1); }
    }, { root: place, rootMargin: NEAR }));
    return { pages: slots.length, widthMm: (base.width * 25.4) / 72, heightMm: (base.height * 25.4) / 72 };
  }

  showHtml(html: string, info: PdfPreviewInfo): PdfPreviewInfo | null {
    const turn = ++this.#turn, place = this.#place, view = place.ownerDocument;
    if (this.#life.ended) return null;
    const life = this.#life.child();
    const pageW = Math.max(100, Math.round((info.widthMm * 96) / 25.4));
    const pageH = Math.max(100, Math.round((info.heightMm * 96) / 25.4));
    const pages = view.createElement("div");
    pages.className = "orbit orbit-export-pages";
    const slot = view.createElement("div");
    slot.className = "orbit orbit-export-page orbit-export-page-html";
    slot.style.maxWidth = Math.round(pageW * 1.15) + "px";
    slot.style.aspectRatio = String(info.widthMm / info.heightMm);
    const frame = view.createElement("iframe");
    frame.className = "orbit orbit-export-frame";
    frame.setAttribute("sandbox", "");
    frame.title = "PDF";
    frame.style.width = pageW + "px";
    frame.style.height = pageH + "px";
    frame.srcdoc = html;
    slot.append(frame);
    pages.append(slot);
    place.append(pages);

    const fit = (roomWidth?: number) => {
      const room = roomWidth || slot.clientWidth || Math.min(pageW, place.clientWidth || pageW);
      const scale = Math.min(1, room / pageW);
      frame.style.transform = `scale(${scale})`;
    };
    fit();
    life.size(slot, ({ width }) => fit(width));
    life.own(() => { pages.remove(); });
    if (turn !== this.#turn) { life.end(); return null; }
    this.#shown?.life.end();
    this.#shown = { slots: [slot], pdf: null, life };
    return info;
  }

  #clear(): void {
    this.#turn++;
    this.#shown?.life.end();
    this.#shown = null;
  }
}
