import { Refusal } from "../../kernel/index.ts";
import type { Clipboard, ClipboardData } from "../../contracts/services.ts";

export function detectImageMime(bytes: Uint8Array): string {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 4 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return "image/png";
}

function toBlobPart(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

export interface WebClipboardLike {
  writeText?(text: string): Promise<void>;
  write?(items: ClipboardItem[]): Promise<void>;
}

export function createClipboard(options: {
  readonly web?: WebClipboardLike | undefined;
  readonly desktopWrite?: ((data: ClipboardData) => Promise<void>) | undefined;
}): Clipboard | undefined {
  const { web, desktopWrite } = options;
  const hasWebText = typeof web?.writeText === "function";
  const hasWebRich = typeof web?.write === "function" && typeof ClipboardItem === "function";
  if (!hasWebText && !hasWebRich && !desktopWrite) return undefined;

  return {
    async write(data) {
      if (desktopWrite) {
        try {
          await desktopWrite(data);
          return;
        } catch {
          if (!hasWebText && !hasWebRich) {
            throw new Refusal("failed", { en: "Could not write to the clipboard.", zh: "无法写入剪贴板。" });
          }
        }
      }
      const wantsRich = data.html !== undefined || data.picture !== undefined;
      if (wantsRich && hasWebRich) {
        const items: Record<string, Blob> = {
          "text/plain": new Blob([data.text], { type: "text/plain" }),
        };
        if (data.html !== undefined) items["text/html"] = new Blob([data.html], { type: "text/html" });
        if (data.picture !== undefined) {
          items[detectImageMime(data.picture)] = new Blob([toBlobPart(data.picture)], { type: detectImageMime(data.picture) });
        }
        try {
          await web!.write!([new ClipboardItem(items)]);
          return;
        } catch {
          if (!hasWebText) throw new Refusal("failed", { en: "Could not write to the clipboard.", zh: "无法写入剪贴板。" });
        }
      }
      if (wantsRich && (data.picture || !data.text)) throw new Refusal("off", {
        en: "Only text can be copied on this device.",
        zh: "这台设备只能复制文字。",
      });
      if (hasWebText) {
        try {
          await web!.writeText!(data.text);
          return;
        } catch {
          throw new Refusal("failed", { en: "Could not write to the clipboard.", zh: "无法写入剪贴板。" });
        }
      }
      throw new Refusal("off", { en: "Clipboard access is not available on this device.", zh: "这台设备不支持写入剪贴板。" });
    },
  };
}

export async function createObsidianClipboard(options: { readonly desktop: boolean }): Promise<Clipboard | undefined> {
  let desktopWrite: ((data: ClipboardData) => Promise<void>) | undefined;
  if (options.desktop) {
    try {
      const mod = await import("../desktop/clipboard.ts");
      desktopWrite = mod.createDesktopClipboardWriter();
    } catch {}
  }
  const web = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
  return createClipboard({ web, desktopWrite });
}
