import { Refusal, type Gesture } from "../../kernel/index.ts";
import type { BorrowedReport } from "../borrowed.ts";
import type { SaveAs } from "../../contracts/services.ts";

export function sanitizeSaveName(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/^[. ]+|[. ]+$/g, "");
  return cleaned || "export";
}

function requireGesture(by: Gesture): void {
  if (!by || typeof by !== "object") {
    throw new Refusal("not-allowed", {
      en: "Saving a file requires a direct user action.",
      zh: "另存文件需要用户直接操作。",
    });
  }
}

interface FilePickerWindow {
  showSaveFilePicker?: (options?: { suggestedName?: string }) => Promise<{
    readonly name: string;
    createWritable(): Promise<{ write(data: BufferSource): Promise<void>; close(): Promise<void> }>;
  }>;
}

export function createBrowserSaveAs(win?: FilePickerWindow): SaveAs | undefined {
  const picker = win?.showSaveFilePicker;
  if (typeof picker !== "function") return undefined;
  return {
    async save(name, data, by) {
      requireGesture(by);
      const safe = sanitizeSaveName(name);
      try {
        const handle = await picker.call(win, { suggestedName: safe });
        const writable = await handle.createWritable();
        try {
          const copy = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
          await writable.write(copy);
        } finally {
          await writable.close();
        }
        return handle.name || safe;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return null;
        throw new Refusal("failed", { en: "Could not save the file.", zh: "无法保存文件。" });
      }
    },
  };
}

export async function createObsidianSaveAs(options: {
  readonly desktop: boolean;
  readonly borrowed: BorrowedReport;
}): Promise<SaveAs | undefined> {
  if (options.desktop) {
    if (!options.borrowed.has("electronDialog")) return undefined;
    const mod = await import("../desktop/save-as.ts");
    const desktopSave = mod.createDesktopSaveAs();
    if (!desktopSave) return undefined;
    return {
      async save(name, data, by) {
        requireGesture(by);
        return await desktopSave(sanitizeSaveName(name), data);
      },
    };
  }
  const win = typeof window !== "undefined" ? window as unknown as FilePickerWindow : undefined;
  return createBrowserSaveAs(win);
}
