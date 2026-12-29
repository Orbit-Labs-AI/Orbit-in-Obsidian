import type { BorrowedReport } from "../borrowed.ts";
import type { Printing } from "../../contracts/services.ts";
import { createMobilePrinting, probeMobilePdf, type MobilePdfPort } from "../mobile-pdf.ts";
import { Refusal } from "../../kernel/index.ts";

export function requirePdf(data: Uint8Array): Uint8Array {
  const read = new TextDecoder();
  if (!/^%PDF-\d\.\d/.test(read.decode(data.subarray(0, 8))) || !/%%EOF\s*$/.test(read.decode(data.subarray(-1024)))) {
    throw new Refusal("failed", { en: "The printer did not return a complete PDF.", zh: "打印服务没有返回完整的 PDF 文件。" });
  }
  return data;
}

export interface PrintingController {
  readonly service: Printing;
  readonly activeCount: number;
  dispose(): Promise<void>;
}

export async function createObsidianPrinting(options: {
  readonly desktop: boolean;
  readonly borrowed: BorrowedReport;
  readonly signal: AbortSignal;
  readonly platform?: object | null | undefined;
  readonly mobilePdf?: MobilePdfPort | null;
}): Promise<PrintingController | undefined> {
  if (options.desktop) {
    if (!options.borrowed.has("electronPrint")) return undefined;
    const mod = await import("../desktop/printing.ts");
    return mod.createDesktopPrinting({ signal: options.signal });
  }
  const port = options.mobilePdf !== undefined ? options.mobilePdf : probeMobilePdf({ platform: options.platform });
  if (!port) return undefined;
  return createMobilePrinting({ port, signal: options.signal });
}
