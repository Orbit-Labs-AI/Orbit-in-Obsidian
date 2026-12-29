import type { StillImageData, StillRasterKind } from "../../../shared/still.ts";

export type ClampedSize = {
  readonly widthPx: number;
  readonly heightPx: number;
};

export type ImageValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: string };

export function clampPictureSize(
  widthPx: number,
  heightPx: number,
  maxWidthPx: number,
  maxHeightPx: number,
): ClampedSize {
  const safeMaxW = Math.max(24, maxWidthPx);
  const safeMaxH = Math.max(24, maxHeightPx);
  const rawW = Number.isFinite(widthPx) && widthPx > 0 ? widthPx : Math.min(320, safeMaxW);
  const rawH = Number.isFinite(heightPx) && heightPx > 0 ? heightPx : Math.round(rawW * 0.6);
  const scale = Math.min(1, safeMaxW / rawW, safeMaxH / rawH);
  return {
    widthPx: Math.max(1, Math.round(rawW * scale)),
    heightPx: Math.max(1, Math.round(rawH * scale)),
  };
}

let crcTable: Uint32Array | undefined;

function getCrcTable(): Uint32Array {
  if (crcTable) return crcTable;
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  crcTable = table;
  return table;
}

function crc32(bytes: Uint8Array): number {
  const table = getCrcTable();
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = table[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function zlibStore(raw: Uint8Array): Uint8Array {
  const chunks: Uint8Array[] = [new Uint8Array([0x78, 0x01])];
  let pos = 0;
  while (pos < raw.length || pos === 0) {
    const blockLen = Math.min(65535, raw.length - pos);
    const isFinal = pos + blockLen >= raw.length ? 1 : 0;
    const header = new Uint8Array(5);
    header[0] = isFinal;
    header[1] = blockLen & 0xff;
    header[2] = (blockLen >>> 8) & 0xff;
    const nlen = (~blockLen) & 0xffff;
    header[3] = nlen & 0xff;
    header[4] = (nlen >>> 8) & 0xff;
    chunks.push(header, raw.subarray(pos, pos + blockLen));
    pos += blockLen;
    if (raw.length === 0) break;
  }
  const trailer = new Uint8Array(4);
  new DataView(trailer.buffer).setUint32(0, adler32(raw), false);
  chunks.push(trailer);
  const total = chunks.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export function makeSolidPng(width: number, height: number, rgb: readonly [number, number, number]): Uint8Array {
  const w = Math.max(1, Math.min(64, Math.round(width)));
  const h = Math.max(1, Math.min(64, Math.round(height)));
  const stride = 1 + w * 3;
  const raw = new Uint8Array(stride * h);
  for (let y = 0; y < h; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0;
    const isBorder = y === 0 || y === h - 1;
    for (let x = 0; x < w; x++) {
      const p = rowStart + 1 + x * 3;
      const edge = isBorder || x === 0 || x === w - 1;
      raw[p] = edge ? 203 : rgb[0];
      raw[p + 1] = edge ? 213 : rgb[1];
      raw[p + 2] = edge ? 225 : rgb[2];
    }
  }
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, w, false);
  view.setUint32(4, h, false);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const sig = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", zlibStore(raw));
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  for (const part of [sig, c1, c2, c3]) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

export function isImageDataEmpty(data: StillImageData): boolean {
  if (data.kind === "svg") return data.svg.trim().length === 0;
  return data.bytes.byteLength === 0;
}

export function hasValidRasterSignature(kind: StillRasterKind, bytes: Uint8Array): boolean {
  if (kind === "png") {
    return (
      bytes.byteLength >= 8 &&
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }
  if (kind === "jpg") {
    return bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  if (kind === "gif") {
    return (
      bytes.byteLength >= 6 &&
      bytes[0] === 0x47 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) &&
      bytes[5] === 0x61
    );
  }
  if (kind === "bmp") {
    return bytes.byteLength >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d;
  }
  return false;
}

export function validateImageData(data: StillImageData): ImageValidationResult {
  if (data.kind === "svg") {
    const trimmed = data.svg.trim();
    if (!trimmed) return { ok: false, reason: "Empty SVG markup" };
    if (!/^<(?:\?xml\b[\s\S]*?<svg\b|svg\b)/i.test(trimmed) || !/<\/svg\s*>$/i.test(trimmed)) {
      return { ok: false, reason: "Markup is not a valid <svg> document" };
    }
    return { ok: true };
  }
  if (data.bytes.byteLength === 0) {
    return { ok: false, reason: "Empty image bytes" };
  }
  if (!hasValidRasterSignature(data.kind, data.bytes)) {
    return { ok: false, reason: "Image bytes do not match declared " + data.kind.toUpperCase() + " format" };
  }
  return { ok: true };
}
