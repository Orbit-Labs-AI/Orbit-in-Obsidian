import { listExcerpts } from "../../contracts/search.ts";
import type { Pdf, PdfPageImage } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";

export const pdfPageLimit = 2_000;

interface PdfJsTextItem {
  readonly str?: string;
  readonly hasEOL?: boolean;
}
interface PdfJsViewport { readonly width: number; readonly height: number }
interface PdfJsRenderTask { readonly promise: Promise<unknown>; cancel?(): void }
interface PdfJsPage {
  getTextContent(): Promise<{ readonly items: readonly PdfJsTextItem[] }>;
  getViewport?(params: { readonly scale: number }): PdfJsViewport;
  render?(params: { readonly canvasContext: unknown; readonly viewport: PdfJsViewport; readonly background?: string }): PdfJsRenderTask;
  cleanup?(): void;
}

export interface PdfCanvas {
  width: number;
  height: number;
  getContext(kind: "2d"): { fillStyle: unknown; fillRect(x: number, y: number, width: number, height: number): void } | null;
  toDataURL(type: "image/png"): string;
}
interface PdfJsDocument {
  readonly numPages: number;
  getPage(page: number): Promise<PdfJsPage>;
  destroy(): Promise<void> | void;
}
interface PdfJs {
  getDocument(source: { readonly data: Uint8Array }): { readonly promise: Promise<PdfJsDocument> };
}

const cjk = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const open = /[([{]$/;
const tight = /^[.,;:!?)\]}%]/;

export function pdfPageWords(items: readonly PdfJsTextItem[]): string {
  let out = "";
  for (const item of items) {
    const str = typeof item.str === "string" ? item.str : "";
    if (str) {
      const last = out.at(-1) ?? "";
      const first = str[0] ?? "";
      if (last && !/\s/.test(last) && !/\s/.test(first) && !cjk.test(last) && !cjk.test(first) && !open.test(last) && !tight.test(first)) out += " ";
      out += str;
    }
    if (item.hasEOL) out += "\n";
  }
  return out.replace(/[ \t]+\n/g, "\n").trim();
}

function refusalOf(error: unknown): Refusal {
  const name = (error as { readonly name?: string } | null)?.name;
  if (name === "PasswordException") return new Refusal("locked", listExcerpts.refuses.locked);
  return new Refusal("damaged", listExcerpts.refuses.damaged);
}

const stoppedPdf = () => new Refusal("stopped", { en: "Reading stopped.", zh: "读取已停止。" });

async function openPdf(load: () => Promise<PdfJs | undefined>, bytes: Uint8Array, signal: AbortSignal): Promise<PdfJsDocument> {
  if (signal.aborted) throw stoppedPdf();
  if (!bytes.byteLength) throw new Refusal("damaged", listExcerpts.refuses.damaged);
  let lib: PdfJs | undefined;
  try { lib = await load(); }
  catch { throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]); }
  if (!lib) throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
  let pdf: PdfJsDocument;
  try { pdf = await lib.getDocument({ data: new Uint8Array(bytes) }).promise; }
  catch (error) {
    if (error instanceof Refusal) throw error;
    throw refusalOf(error);
  }
  if (pdf.numPages > pdfPageLimit) {
    try { await pdf.destroy(); } catch {}
    throw new Refusal("too-large", listExcerpts.refuses["too-large"]);
  }
  return pdf;
}

async function closePdf(pdf: PdfJsDocument, failure: unknown) {
  try { await pdf.destroy(); }
  catch (error) { throw failure ?? refusalOf(error); }
}

function browserCanvas(width: number, height: number): PdfCanvas {
  if (typeof document === "undefined") throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function pngBytes(dataUrl: string): Uint8Array {
  const comma = dataUrl.indexOf(",");
  const binary = comma >= 0 ? atob(dataUrl.slice(comma + 1)) : "";
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function createPdf(load: () => Promise<PdfJs | undefined>, makeCanvas?: (width: number, height: number) => PdfCanvas, options?: { readonly renderTimeoutMs?: number }): Pdf {
  const renderTimeoutMs = options?.renderTimeoutMs ?? 15_000;
  return {
    async *read(bytes, signal) {
      const pdf = await openPdf(load, bytes, signal);
      let failure: unknown;
      try {
        for (let page = 1; page <= pdf.numPages; page++) {
          if (signal.aborted) throw stoppedPdf();
          let items: readonly PdfJsTextItem[];
          try {
            items = (await (await pdf.getPage(page)).getTextContent()).items;
          } catch (error) {
            throw refusalOf(error);
          }
          yield { page, text: pdfPageWords(items) };
        }
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        await closePdf(pdf, failure);
      }
    },
    async render(bytes, pages, signal): Promise<readonly PdfPageImage[]> {
      const canvasFor = makeCanvas ?? browserCanvas;
      const pdf = await openPdf(load, bytes, signal);
      let failure: unknown;
      try {
        const out: PdfPageImage[] = [];
        for (const number of [...new Set(pages)]) {
          if (signal.aborted) throw stoppedPdf();
          if (!Number.isInteger(number) || number < 1 || number > pdf.numPages) continue;
          let page: PdfJsPage;
          try { page = await pdf.getPage(number); }
          catch (error) { throw refusalOf(error); }
          if (!page.getViewport || !page.render) throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
          const base = page.getViewport({ scale: 1 });
          const scale = Math.min(2, 2_000 / Math.max(base.width, base.height, 1));
          const viewport = page.getViewport({ scale });
          const canvas = canvasFor(Math.ceil(viewport.width), Math.ceil(viewport.height));
          const context = canvas.getContext("2d");
          if (!context) throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
          context.fillStyle = "#ffffff";
          context.fillRect(0, 0, canvas.width, canvas.height);
          const task = page.render({ canvasContext: context, viewport, background: "#ffffff" });
          const stop = AbortSignal.any([signal, AbortSignal.timeout(renderTimeoutMs)]);
          const cancel = () => { task.cancel?.(); };
          if (stop.aborted) cancel();
          else stop.addEventListener("abort", cancel, { once: true });
          let done = false;
          try {
            await Promise.race([
              task.promise,
              new Promise<never>((_resolve, reject) => {
                const fail = () => reject(signal.aborted ? stoppedPdf() : new Refusal("damaged", listExcerpts.refuses.damaged));
                if (stop.aborted) fail();
                else stop.addEventListener("abort", fail, { once: true });
              }),
            ]);
            done = true;
          } catch (error) {
            if (signal.aborted) throw stoppedPdf();
            if (error instanceof Refusal) throw error;
            throw refusalOf(error);
          } finally {
            stop.removeEventListener("abort", cancel);
            if (!done) task.cancel?.();
            page.cleanup?.();
          }
          const image = pngBytes(canvas.toDataURL("image/png"));
          canvas.width = 0;
          canvas.height = 0;
          out.push({ page: number, image });
        }
        return out;
      } catch (error) {
        failure = error;
        throw error;
      } finally {
        await closePdf(pdf, failure);
      }
    },
  };
}

export function createObsidianPdf(): Pdf {
  return createPdf(async () => {
    const { loadPdfJs } = await import("obsidian");
    return typeof loadPdfJs === "function" ? (await loadPdfJs()) as PdfJs : undefined;
  });
}
