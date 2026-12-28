import type { ClipboardData } from "../../contracts/services.ts";

export function createDesktopClipboardWriter(): ((data: ClipboardData) => Promise<void>) | undefined {
  return async (data: ClipboardData) => {
    const electron = await import("electron");
    if (!electron.clipboard || typeof electron.clipboard.write !== "function") {
      throw new Error("Electron clipboard unavailable");
    }
    const payload: { text?: string; html?: string; image?: ReturnType<typeof electron.nativeImage.createFromBuffer> } = {
      text: data.text,
    };
    if (data.html !== undefined) payload.html = data.html;
    if (data.picture !== undefined && electron.nativeImage?.createFromBuffer) {
      const img = electron.nativeImage.createFromBuffer(Buffer.from(data.picture.buffer, data.picture.byteOffset, data.picture.byteLength));
      if (!img.isEmpty()) payload.image = img;
    }
    electron.clipboard.write(payload);
  };
}
