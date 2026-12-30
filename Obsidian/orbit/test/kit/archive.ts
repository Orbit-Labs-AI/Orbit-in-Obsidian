import { deflateRawSync } from "node:zlib";

export const bytes = (text: string) => new TextEncoder().encode(text);

/** A tar archive with the entries given, as a program that packs a build makes it. */
export function tar(entries: readonly { name: string; data?: Uint8Array; link?: string; mode?: number }[]): Uint8Array {
  const blocks: Uint8Array[] = [];
  for (const one of entries) {
    const header = new Uint8Array(512), data = one.data ?? new Uint8Array();
    const put = (at: number, value: string, length: number) => header.set(bytes(value).subarray(0, length), at);
    put(0, one.name, 100);
    put(100, (one.mode ?? 0o644).toString(8).padStart(7, "0") + "\0", 8);
    put(124, data.length.toString(8).padStart(11, "0") + "\0", 12);
    header[156] = (one.link ? "2" : "0").charCodeAt(0);
    if (one.link) put(157, one.link, 100);
    header.set(bytes("ustar\0"), 257);
    blocks.push(header, data, ...(data.length % 512 ? [new Uint8Array(512 - data.length % 512)] : []));
  }
  return Buffer.concat([...blocks, new Uint8Array(1024)]);
}

/** A zip archive whose entries are stored or deflated, with the modes of a Unix maker. */
export function zip(entries: readonly { name: string; data: Uint8Array; store?: boolean; mode?: number }[]): Uint8Array {
  const parts: Uint8Array[] = [], central: Uint8Array[] = [];
  let offset = 0;
  for (const one of entries) {
    const name = bytes(one.name), packed = one.store ? one.data : deflateRawSync(one.data), method = one.store ? 0 : 8;
    const local = new Uint8Array(30 + name.length), lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(8, method, true);
    lv.setUint32(18, packed.length, true); lv.setUint32(22, one.data.length, true); lv.setUint16(26, name.length, true); local.set(name, 30);
    const dir = new Uint8Array(46 + name.length), dv = new DataView(dir.buffer);
    dv.setUint32(0, 0x02014b50, true); dv.setUint16(4, (3 << 8) | 20, true); dv.setUint16(10, method, true);
    dv.setUint32(20, packed.length, true); dv.setUint32(24, one.data.length, true); dv.setUint16(28, name.length, true);
    dv.setUint32(38, (((one.mode ?? 0o644) | 0o100000) << 16) >>> 0, true); dv.setUint32(42, offset, true); dir.set(name, 46);
    parts.push(local, packed); central.push(dir); offset += local.length + packed.length;
  }
  const size = central.reduce((sum, one) => sum + one.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, entries.length, true); ev.setUint16(10, entries.length, true); ev.setUint32(12, size, true); ev.setUint32(16, offset, true);
  return Buffer.concat([...parts, ...central, end]);
}
