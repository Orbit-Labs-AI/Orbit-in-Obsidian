import type { StillRasterKind } from "../../shared/still.ts";

export function detectImageKind(target: string, bytes: Uint8Array): StillRasterKind | "svg" | "webp" | null {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpg";
  }
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) {
    return "gif";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "bmp";
  }
  const tag = (at: number) => String.fromCharCode(...bytes.subarray(at, at + 4));
  if (tag(0) === "RIFF" && tag(8) === "WEBP") return "webp";
  const lower = target.toLowerCase();
  if (lower.endsWith(".svg")) return "svg";
  if (lower.endsWith(".png")) return "png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "jpg";
  if (lower.endsWith(".gif")) return "gif";
  if (lower.endsWith(".bmp")) return "bmp";
  const head = new TextDecoder("utf-8").decode(bytes.subarray(0, 256)).trimStart();
  if (head.startsWith("<svg") || (head.startsWith("<?xml") && head.includes("<svg"))) return "svg";
  return null;
}

export function readImageDimensions(kind: StillRasterKind | "svg" | "webp", bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (kind === "png" && bytes.length >= 24) {
    const w = view.getUint32(16, false);
    const h = view.getUint32(20, false);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "gif" && bytes.length >= 10) {
    const w = view.getUint16(6, true);
    const h = view.getUint16(8, true);
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "bmp" && bytes.length >= 26) {
    const w = view.getInt32(18, true);
    const h = Math.abs(view.getInt32(22, true));
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "jpg" && bytes.length >= 4) {
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i++;
      if (i >= bytes.length) break;
      const marker = bytes[i++]!;
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (i + 2 > bytes.length) break;
      const segLen = view.getUint16(i, false);
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 7 < bytes.length) {
          const h = view.getUint16(i + 3, false);
          const w = view.getUint16(i + 5, false);
          if (w > 0 && h > 0) return { width: w, height: h };
        }
        break;
      }
      if (segLen < 2) break;
      i += segLen;
    }
  }
  if (kind === "webp" && bytes.length >= 30) {
    const form = String.fromCharCode(...bytes.subarray(12, 16)), packed = view.getUint32(21, true);
    const [w, h] = form === "VP8X" ? [(view.getUint32(24, true) & 0xffffff) + 1, (view.getUint32(26, true) >>> 8) + 1]
      : form === "VP8L" ? [(packed & 0x3fff) + 1, ((packed >>> 14) & 0x3fff) + 1]
      : [view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff];
    if (w > 0 && h > 0) return { width: w, height: h };
  }
  if (kind === "svg") {
    const text = new TextDecoder("utf-8").decode(bytes);
    const vb = /viewBox=["']\s*([\d.eE+-]+)[,\s]+([\d.eE+-]+)[,\s]+([\d.eE+-]+)[,\s]+([\d.eE+-]+)\s*["']/i.exec(text);
    const wAttr = /\bwidth=["']\s*([\d.]+)/i.exec(text);
    const hAttr = /\bheight=["']\s*([\d.]+)/i.exec(text);
    const w = wAttr ? Number.parseFloat(wAttr[1]!) : vb ? Number.parseFloat(vb[3]!) : 0;
    const h = hAttr ? Number.parseFloat(hAttr[1]!) : vb ? Number.parseFloat(vb[4]!) : 0;
    if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
      return { width: Math.round(w), height: Math.round(h) };
    }
  }
  return { width: 480, height: 300 };
}
