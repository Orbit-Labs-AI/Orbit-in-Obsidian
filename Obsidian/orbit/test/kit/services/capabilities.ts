import { Refusal, type Gesture, type Json } from "../../../src/kernel/index.ts";
import { sanitizeSaveName } from "../../../src/platform/services/index.ts";
import type { Clipboard, ClipboardData, Printing, SaveAs } from "../../../src/contracts/services.ts";

export interface FakeClipboard {
  readonly service: Clipboard;
  readonly written: ClipboardData[];
}

export function createFakeClipboard(): FakeClipboard {
  const written: ClipboardData[] = [];
  return {
    written,
    service: {
      async write(data) {
        written.push({
          text: data.text,
          ...(data.html !== undefined ? { html: data.html } : {}),
          ...(data.picture !== undefined ? { picture: new Uint8Array(data.picture) } : {}),
        });
      },
    },
  };
}

export interface FakeSaveAs {
  readonly service: SaveAs;
  readonly saved: { readonly name: string; readonly path: string; readonly data: Uint8Array }[];
  setNextPath(path: string | null): void;
}

export function createFakeSaveAs(): FakeSaveAs {
  const saved: { readonly name: string; readonly path: string; readonly data: Uint8Array }[] = [];
  let nextPath: string | null | undefined;
  return {
    saved,
    setNextPath(path) { nextPath = path; },
    service: {
      async save(name: string, data: Uint8Array, by: Gesture) {
        if (!by || typeof by !== "object") {
          throw new Refusal("not-allowed", { en: "Saving requires a user action.", zh: "另存文件需要用户操作。" });
        }
        const clean = sanitizeSaveName(name);
        if (nextPath === null) return null;
        const chosen = nextPath ?? "/exports/" + clean;
        nextPath = undefined;
        saved.push({ name: clean, path: chosen, data: new Uint8Array(data) });
        return chosen;
      },
    },
  };
}

export interface FakePrinting {
  readonly service: Printing;
  readonly calls: { readonly html: string; readonly options: Json }[];
  setHandler(handler: (html: string, options: Json, signal: AbortSignal) => Promise<Uint8Array>): void;
}

export function createFakePrinting(): FakePrinting {
  const calls: { readonly html: string; readonly options: Json }[] = [];
  let handler = async (html: string, _options: Json, signal: AbortSignal): Promise<Uint8Array> => {
    if (signal.aborted) throw new Refusal("stopped", { en: "Printing stopped.", zh: "打印已中止。" });
    return new TextEncoder().encode("%PDF-1.4\n% " + html.length + "\n%%EOF\n");
  };
  return {
    calls,
    setHandler(next) { handler = next; },
    service: {
      async pdf(html, options, signal) {
        calls.push({ html, options });
        return await handler(html, options, signal);
      },
    },
  };
}
