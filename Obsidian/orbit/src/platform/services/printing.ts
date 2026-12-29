import type { BorrowedReport } from "../borrowed.ts";
import type { Printing } from "../../contracts/services.ts";

export interface PrintingController {
  readonly service: Printing;
  readonly activeCount: number;
  dispose(): Promise<void>;
}

export async function createObsidianPrinting(options: {
  readonly desktop: boolean;
  readonly borrowed: BorrowedReport;
  readonly signal: AbortSignal;
}): Promise<PrintingController | undefined> {
  if (!options.desktop || !options.borrowed.has("electronPrint")) return undefined;
  const mod = await import("../desktop/printing.ts");
  return mod.createDesktopPrinting({ signal: options.signal });
}
