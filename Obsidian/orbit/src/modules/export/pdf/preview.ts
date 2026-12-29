import type { PdfJsDocument, PdfJsLib } from "../../../platform/export-adapter.ts";
import type { Life } from "../../../ui/index.ts";
import { clamp } from "./settings.ts";

export const PREVIEW_CANVASES_MAX = 8;
export const PREVIEW_CANVAS_MAX_PIXELS = 6_000_000;
const PREVIEW_PIXELS_MAX = PREVIEW_CANVASES_MAX * PREVIEW_CANVAS_MAX_PIXELS;
const NEAR = "600px";
/** A page higher than this many times its width is read from the top; as a whole it would be a strip. */
const TALL = 2;
/** A picture drawn for less than this share of its present width is drawn again. */
const BLURRED = 0.8;
const SETTLES_MS = 160;
const LINE_PX = 16;

export interface PdfPreviewInfo {
  readonly pages: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

interface Shown {
  readonly slots: readonly HTMLElement[];
  readonly tall: boolean;
  readonly life: Life;
  readonly sharpen: () => void;
}

function dropCanvas(canvas: HTMLCanvasElement): void {
  canvas.remove();
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * The pages of a PDF as sheets on a table, each one whole. A press on a sheet brings it to reading size, and back again;
 * a press on the number below it takes the page out of the file. Only the pages near the view are drawn.
 */
export class PdfPreview {
  readonly #place: HTMLElement;
  readonly #life: Life;
  readonly #load: () => Promise<PdfJsLib>;
  readonly #onPage: (page: number, through: boolean) => void;
  #turn = 0;
  #shown: Shown | null = null;
  #chosen: ((page: number) => boolean) | null = null;
  #close = false;

  constructor(place: HTMLElement, life: Life, load: () => Promise<PdfJsLib>, onPage: (page: number, through: boolean) => void) {
    this.#place = place;
    this.#life = life;
    this.#load = load;
    this.#onPage = onPage;
    let rests: (() => void) | null = null;
    life.size(place, () => { rests?.(); rests = life.after(SETTLES_MS, () => { this.#shown?.sharpen(); }); });
    life.on(place, "wheel", event => { this.#roll(event); }, { passive: false });
    life.own(() => this.#clear());
  }

  /** Null while every page goes into the file. */
  choose(chosen: ((page: number) => boolean) | null): void {
    this.#chosen = chosen;
    this.#place.toggleAttribute("data-some", chosen !== null);
    this.#shown?.slots.forEach((slot, index) => {
      const goes = chosen === null || chosen(index + 1);
      slot.toggleAttribute("data-left-out", !goes);
      slot.querySelector(".orbit-export-number")?.setAttribute("aria-checked", String(goes));
    });
  }

  /** A wheel without a second direction moves along the sheets, and at their end what lies around them. */
  #roll(event: WheelEvent): void {
    const { deltaX, deltaY, deltaMode, ctrlKey } = event, place = this.#place, before = place.scrollLeft;
    if (place.hasAttribute("data-close") || ctrlKey || Math.abs(deltaX) >= Math.abs(deltaY)) return;
    place.scrollLeft += deltaY * (deltaMode === 1 ? LINE_PX : 1);
    if (place.scrollLeft !== before) event.preventDefault();
  }

  #look(page: number, close: boolean): void {
    const slot = this.#shown?.slots[page - 1];
    this.#close = close;
    this.#place.toggleAttribute("data-close", close);
    slot?.scrollIntoView({ block: "start", inline: "center" });
    this.#shown?.sharpen();
  }

  /** Null when newer pages came meanwhile, or the place has gone. The pages before stay until the first new ones are drawn. */
  async show(bytes: Uint8Array): Promise<PdfPreviewInfo | null> {
    const turn = ++this.#turn, place = this.#place, view = place.ownerDocument;
    const pdf: PdfJsDocument = await (await this.#load()).getDocument({ data: bytes.slice() }).promise;
    if (turn !== this.#turn) { void pdf.destroy(); return null; }
    const first = await pdf.getPage(1), base = first.getViewport({ scale: 1 }), wide = (base.width * 96) / 72, tall = base.height > base.width * TALL;
    const life = this.#life.child(), drawn = new Map<number, HTMLCanvasElement>(), busy = new Set<number>(), near = new Set<number>();
    const pages = view.createElement("div");
    pages.className = "orbit orbit-export-pages";
    pages.setAttribute("role", "list");
    pages.style.visibility = "hidden";
    pages.style.setProperty("--orbit-export-wide", `${Math.round(wide * 1.15)}px`);
    pages.style.setProperty("--orbit-export-ratio", String(base.width / base.height));
    const slots = Array.from({ length: pdf.numPages }, (_, index) => {
      const slot = view.createElement("div"), number = view.createElement("button"), page = index + 1;
      slot.className = "orbit orbit-export-page";
      slot.setAttribute("role", "listitem");
      slot.dataset.page = String(page);
      number.className = "orbit orbit-export-number";
      number.type = "button";
      number.setAttribute("role", "checkbox");
      number.tabIndex = index ? -1 : 0;
      number.textContent = String(page);
      slot.append(number);
      life.on(slot, "click", event => {
        if (event.target === number) this.#onPage(page, event.shiftKey);
        else if (!tall) this.#look(page, !this.#close);
      });
      life.on(number, "keydown", event => {
        const to = { ArrowRight: page + 1, ArrowDown: page + 1, ArrowLeft: page - 1, ArrowUp: page - 1, Home: 1, End: slots.length }[event.key], next = to && slots[to - 1]?.querySelector<HTMLElement>(".orbit-export-number");
        if (event.key === "Enter" && !event.metaKey && !event.ctrlKey && !tall) this.#look(page, !this.#close);
        else if (next) { number.tabIndex = -1; next.tabIndex = 0; next.focus(); } else return;
        event.preventDefault();
      });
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
      const slot = slots[page - 1]!, ratio = view.defaultView?.devicePixelRatio || 1, wanted = (slot.clientWidth || Math.min(wide, 800)) * ratio;
      const most = Math.sqrt(PREVIEW_CANVAS_MAX_PIXELS / (base.width * base.height)) * base.width;
      if (busy.has(page) || life.ended || (drawn.get(page)?.width ?? 0) >= Math.min(wanted, most) * BLURRED) return;
      busy.add(page);
      const canvas = view.createElement("canvas");
      try {
        const sheet = page === 1 ? first : await pdf.getPage(page);
        const viewport = sheet.getViewport({ scale: Math.min(wanted / base.width, 16_000 / base.height, most / base.width) });
        canvas.className = "orbit";
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));
        await sheet.render({ canvasContext: canvas.getContext("2d"), viewport, canvas }).promise;
        if (life.ended || !near.has(page)) { dropCanvas(canvas); return; }
        release(page);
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
    const come = (page: number) => { void draw(page).catch(error => { console.error(error); }); };
    life.own(() => { for (const page of [...drawn.keys()]) release(page); pages.remove(); void pdf.destroy(); });

    const at = () => place.hasAttribute("data-close") ? place.scrollTop / Math.max(1, place.scrollHeight) : place.scrollLeft / Math.max(1, place.scrollWidth);
    const before = this.#shown ? at() : 0, start = clamp(Math.floor(before * slots.length), 0, slots.length - 1);
    const initial = [start + 1, start + 2].filter(page => page <= slots.length);
    for (const page of initial) near.add(page);
    try { await Promise.all(initial.map(draw)); } catch (error) { life.end(); throw error; }
    if (turn !== this.#turn) { life.end(); return null; }

    this.#shown?.life.end();
    this.#shown = { slots, tall, life, sharpen: () => { for (const page of near) come(page); } };
    this.choose(this.#chosen);
    place.toggleAttribute("data-close", this.#close || tall);
    place.toggleAttribute("data-tall", tall);
    pages.style.visibility = "";
    if (place.hasAttribute("data-close")) place.scrollTop = before * place.scrollHeight; else place.scrollLeft = before * place.scrollWidth;
    slots.forEach((slot, index) => life.seen(slot, seen => {
      if (seen) { near.add(index + 1); come(index + 1); } else { near.delete(index + 1); release(index + 1); }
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
    pages.style.setProperty("--orbit-export-wide", `${Math.round(pageW * 1.15)}px`);
    pages.style.setProperty("--orbit-export-ratio", String(info.widthMm / info.heightMm));
    const slot = view.createElement("div");
    slot.className = "orbit orbit-export-page orbit-export-page-html";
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
    this.#shown = { slots: [slot], tall: false, life, sharpen: () => fit() };
    return info;
  }

  #clear(): void {
    this.#turn++;
    this.#shown?.life.end();
    this.#shown = null;
  }
}
