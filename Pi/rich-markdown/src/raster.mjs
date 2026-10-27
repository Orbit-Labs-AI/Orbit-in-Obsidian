// Native workers cannot use TypeScript stripping under node_modules.
// scripts/typecheck.mjs checks this implementation with the same strict options.
/** @returns {never} */
function fail() { throw new Error('Unsupported or unbounded image.'); }

/** @param {number} widthPx @param {number} heightPx */
function dimensions(widthPx, heightPx) {
  if (!Number.isInteger(widthPx) || !Number.isInteger(heightPx) || widthPx < 1 || heightPx < 1 ||
      widthPx > 8192 || heightPx > 8192 || widthPx * heightPx > 4_000_000) fail();
  return { widthPx, heightPx };
}

/** Validate embedded frame/bitstream sizes, not just the first canvas header.
 * PNG ancillary metadata is removed; GIF is reduced to its first frame. No
 * decoder, filesystem, network or terminal operation is performed here.
 * @param {Buffer} bytes
 * @param {string} mime
 * @returns {{ widthPx: number; heightPx: number; bytes: Buffer }} */
export function boundedRaster(bytes, mime) {
  if (bytes.length > 8 * 1024 * 1024) fail();
  if (mime === 'image/png') {
    if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) fail();
    /** @type {ReturnType<typeof dimensions> | undefined} */
    let size;
    let hasData = false;
    const parts = [bytes.subarray(0, 8)];
    for (let offset = 8; offset + 12 <= bytes.length;) {
      const length = bytes.readUInt32BE(offset);
      const end = offset + 12 + length;
      if (end > bytes.length) fail();
      const type = bytes.toString('ascii', offset + 4, offset + 8);
      if (!size && type !== 'IHDR') fail();
      if (type === 'IHDR') {
        if (size || length !== 13) fail();
        size = dimensions(bytes.readUInt32BE(offset + 8), bytes.readUInt32BE(offset + 12));
      }
      if (type === 'acTL' || (!['IHDR', 'PLTE', 'IDAT', 'IEND'].includes(type) && /^[A-Z]/.test(type))) fail();
      if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) parts.push(bytes.subarray(offset, end));
      if (type === 'IDAT' && length > 0) hasData = true;
      if (type === 'IEND') {
        if (!size || length !== 0 || end !== bytes.length || !hasData) fail();
        return { ...size, bytes: Buffer.concat(parts) };
      }
      offset = end;
    }
    return fail();
  }
  if (mime === 'image/jpeg') {
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail();
    /** @type {ReturnType<typeof dimensions> | undefined} */
    let size;
    let scan = false, hadScan = false, offset = 2;
    while (offset < bytes.length) {
      if (bytes[offset++] !== 0xff) { if (scan) continue; fail(); }
      while (bytes[offset] === 0xff) offset++;
      const marker = bytes[offset++];
      if (scan && (marker === 0 || (marker >= 0xd0 && marker <= 0xd7))) continue;
      if (marker === 0xd9) {
        if (!size || !hadScan) fail();
        return { ...size, bytes: bytes.subarray(0, offset) };
      }
      if (marker === 0xd8 || marker === 0xdc || offset + 2 > bytes.length) fail();
      const length = bytes.readUInt16BE(offset);
      if (length < 2 || offset + length > bytes.length) fail();
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        if (size || ![0xc0, 0xc1, 0xc2].includes(marker) || length < 8) fail();
        size = dimensions(bytes.readUInt16BE(offset + 5), bytes.readUInt16BE(offset + 3));
      }
      scan = marker === 0xda;
      if (scan) { if (!size) fail(); hadScan = true; }
      offset += length;
    }
    return fail();
  }
  if (mime === 'image/gif') {
    if (bytes.length < 14 || !/^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6))) fail();
    const size = dimensions(bytes.readUInt16LE(6), bytes.readUInt16LE(8));
    let offset = 13 + (bytes[10] & 0x80 ? 3 * (2 ** ((bytes[10] & 7) + 1)) : 0);
    const skipBlocks = () => {
      while (offset < bytes.length) {
        const length = bytes[offset++];
        if (offset + length > bytes.length) fail();
        offset += length;
        if (length === 0) return;
      }
      fail();
    };
    while (offset < bytes.length) {
      const marker = bytes[offset++];
      if (marker === 0x21) { offset++; skipBlocks(); continue; }
      if (marker !== 0x2c || offset + 9 > bytes.length) fail();
      const frame = dimensions(bytes.readUInt16LE(offset + 4), bytes.readUInt16LE(offset + 6));
      if (bytes.readUInt16LE(offset) + frame.widthPx > size.widthPx || bytes.readUInt16LE(offset + 2) + frame.heightPx > size.heightPx) fail();
      const packed = bytes[offset + 8];
      offset += 9 + (packed & 0x80 ? 3 * (2 ** ((packed & 7) + 1)) : 0);
      if (offset >= bytes.length || bytes[offset] < 2 || bytes[offset] > 8) fail();
      offset++;
      skipBlocks();
      return { ...size, bytes: Buffer.concat([bytes.subarray(0, offset), Buffer.from([0x3b])]) };
    }
    return fail();
  }
  if (mime === 'image/webp') {
    if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' ||
        bytes.readUInt32LE(4) + 8 !== bytes.length) fail();
    /** @type {ReturnType<typeof dimensions> | undefined} */
    let canvas;
    /** @type {ReturnType<typeof dimensions> | undefined} */
    let image;
    for (let offset = 12; offset + 8 <= bytes.length;) {
      const type = bytes.toString('ascii', offset, offset + 4);
      const length = bytes.readUInt32LE(offset + 4), start = offset + 8, end = start + length + (length & 1);
      if (end > bytes.length || type === 'ANIM' || type === 'ANMF') fail();
      if (type === 'VP8X') {
        if (canvas || length !== 10 || (bytes[start] & 2)) fail();
        canvas = dimensions(bytes.readUIntLE(start + 4, 3) + 1, bytes.readUIntLE(start + 7, 3) + 1);
      }
      if (type === 'VP8 ' || type === 'VP8L') {
        if (image) fail();
        if (type === 'VP8 ') {
          if (length < 10 || bytes[start + 3] !== 0x9d || bytes[start + 4] !== 1 || bytes[start + 5] !== 0x2a) fail();
          image = dimensions(bytes.readUInt16LE(start + 6) & 0x3fff, bytes.readUInt16LE(start + 8) & 0x3fff);
        } else {
          if (length < 5 || bytes[start] !== 0x2f) fail();
          const bits = bytes.readUInt32LE(start + 1);
          image = dimensions((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
        }
      }
      offset = end;
    }
    if (!image || (canvas && (canvas.widthPx !== image.widthPx || canvas.heightPx !== image.heightPx))) fail();
    return { ...image, bytes };
  }
  return fail();
}
