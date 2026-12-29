import type { StillDocument } from "../shared/still.ts";
import type { StillPaperSize } from "../shared/still-theme.ts";
import { renderStillToWordBytes } from "./word/render.ts";

interface WordWorkerRequest {
  readonly id: number;
  readonly doc: StillDocument;
  readonly availableFonts?: readonly string[];
  readonly paperSize?: StillPaperSize;
}

self.onmessage = async ({ data }: MessageEvent<WordWorkerRequest>) => {
  const { id, doc, availableFonts, paperSize } = data;
  try {
    const result = await renderStillToWordBytes(
      doc,
      availableFonts ? new Set(availableFonts) : undefined,
      paperSize,
    );
    self.postMessage({ id, ok: true, result });
  } catch (error) {
    self.postMessage({
      id,
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
