import type { BorrowedReport } from "../borrowed.ts";
import type { Printing } from "../../contracts/services.ts";
import { createMobilePrinting, probeMobilePdf, type MobilePdfPort } from "../mobile-pdf.ts";

export interface PrintingController {
  readonly service: Printing;
  readonly activeCount: number;
  dispose(): Promise<void>;
}

export async function createObsidianPrinting(options: {
  readonly desktop: boolean;
  readonly borrowed: BorrowedReport;
  readonly signal: AbortSignal;
  readonly platform?: { readonly canExportPdf?: boolean };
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
