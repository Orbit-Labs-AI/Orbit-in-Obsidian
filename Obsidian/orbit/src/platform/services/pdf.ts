import { listExcerpts } from "../../contracts/search.ts";
import type { Pdf } from "../../contracts/services.ts";
import { Refusal } from "../../kernel/index.ts";

export const pdfPageLimit = 2_000;

interface PdfJsTextItem {
  readonly str?: string;
  readonly hasEOL?: boolean;
}
interface PdfJsPage {
  getTextContent(): Promise<{ readonly items: readonly PdfJsTextItem[] }>;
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

export function createPdf(load: () => Promise<PdfJs | undefined>): Pdf {
  return {
    async *read(bytes, signal) {
      if (signal.aborted) throw new Refusal("stopped", { en: "Reading stopped.", zh: "读取已停止。" });
      if (!bytes.byteLength) throw new Refusal("damaged", listExcerpts.refuses.damaged);
      let lib: PdfJs | undefined;
      try { lib = await load(); }
      catch { throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]); }
      if (!lib) throw new Refusal("no-reader", listExcerpts.refuses["no-reader"]);
      let pdf: PdfJsDocument;
      try {
        pdf = await lib.getDocument({ data: bytes }).promise;
      } catch (error) {
        if (error instanceof Refusal) throw error;
        throw refusalOf(error);
      }
      let failure: unknown;
      try {
        if (pdf.numPages > pdfPageLimit) throw new Refusal("too-large", listExcerpts.refuses["too-large"]);
        for (let page = 1; page <= pdf.numPages; page++) {
          if (signal.aborted) throw new Refusal("stopped", { en: "Reading stopped.", zh: "读取已停止。" });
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
        try { await pdf.destroy(); }
        catch (error) { throw failure ?? refusalOf(error); }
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
