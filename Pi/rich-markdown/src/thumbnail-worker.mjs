import { parentPort } from 'node:worker_threads';
import { Resvg } from '@resvg/resvg-js';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
const fail = () => { throw new Error('Image cannot be thumbnailed.'); };

function dimensions(widthPx, heightPx) {
  if (!Number.isInteger(widthPx) || !Number.isInteger(heightPx) || widthPx < 1 || heightPx < 1 ||
      widthPx > 8192 || heightPx > 8192 || widthPx * heightPx > 4_000_000) fail();
  return { widthPx, heightPx };
}

// Inspect the actual bytes independently of the host's dimension helper. No
// native raster decoder sees an unchecked size, including GIF frame sizes and
// WebP's separate canvas/bitstream sizes. Only a generated SVG is ever parsed.
function png(bytes) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) fail();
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
    // APNG and unknown critical chunks retain references. Strip ancillary
    // metadata (notably compressed profiles/text) before native decoding.
    if (type === 'acTL' || (!['IHDR', 'PLTE', 'IDAT', 'IEND'].includes(type) && /^[A-Z]/.test(type))) fail();
    if (['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND'].includes(type)) parts.push(bytes.subarray(offset, end));
    if (type === 'IDAT' && length > 0) hasData = true;
    if (type === 'IEND') {
      if (length !== 0 || end !== bytes.length || !hasData) fail();
      return { ...size, bytes: Buffer.concat(parts) };
    }
    offset = end;
  }
  fail();
}

function jpeg(bytes) {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) fail();
  let size;
  let scan = false;
  let hadScan = false;
  let offset = 2;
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
  fail();
}

function gif(bytes) {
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
    // A thumbnail needs only the first frame. Do not let native decoding walk
    // unbounded animation frames or encounter a later oversized frame.
    return { ...size, bytes: Buffer.concat([bytes.subarray(0, offset), Buffer.from([0x3b])]) };
  }
  fail();
}

function webp(bytes) {
  if (bytes.length < 30 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WEBP' ||
      bytes.readUInt32LE(4) + 8 !== bytes.length) fail();
  let canvas;
  let image;
  for (let offset = 12; offset + 8 <= bytes.length;) {
    const type = bytes.toString('ascii', offset, offset + 4);
    const length = bytes.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length + (length & 1);
    if (end > bytes.length) fail();
    if (type === 'ANIM' || type === 'ANMF') fail();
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

function thumbnail(request) {
  const { base64, mime, columns, cellAspect, widthPx: expectedWidth, heightPx: expectedHeight } = request;
  if (typeof base64 !== 'string' || base64.length < 4 || base64.length > MAX_BASE64 || base64.length % 4 !== 0 ||
      /[^A-Za-z0-9+/=]/.test(base64) || !Number.isInteger(columns) || columns < 1 || columns > 64 ||
      !Number.isFinite(cellAspect) || cellAspect <= 0) fail();
  dimensions(expectedWidth, expectedHeight);
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_BYTES || bytes.toString('base64') !== base64) fail();
  const parse = { 'image/png': png, 'image/jpeg': jpeg, 'image/gif': gif, 'image/webp': webp }[mime];
  if (!parse) fail();
  const source = parse(bytes);
  if (source.widthPx !== expectedWidth || source.heightPx !== expectedHeight) fail();

  // A half-block pixel's physical aspect is 2 * cell.width / cell.height.
  // Neither output dimension exceeds its source dimension, even for tiny
  // rasters on unusually wide/tall cells. Rounding is at most half a sample.
  const scale = Math.min(1, columns / source.widthPx, 1 / cellAspect, 40 / source.heightPx / cellAspect);
  const widthPx = Math.max(1, Math.min(columns, source.widthPx, Math.round(source.widthPx * scale)));
  const heightPx = Math.max(1, Math.min(40, source.heightPx, Math.round(source.heightPx * scale * cellAspect)));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${widthPx}" height="${heightPx}"><image width="${widthPx}" height="${heightPx}" preserveAspectRatio="none" xlink:href="data:${mime};base64,${source.bytes.toString('base64')}"/></svg>`;
  const renderer = new Resvg(svg, { font: { loadSystemFonts: false }, logLevel: 'off' });
  if (!renderer.innerBBox() || renderer.imagesToResolve().length) fail();
  const rendered = renderer.render();
  if (rendered.width !== widthPx || rendered.height !== heightPx) fail();
  const pixels = Uint8Array.from(rendered.pixels);
  if (pixels.length !== widthPx * heightPx * 4) fail();
  let visible = false;
  for (let offset = 0; offset < pixels.length; offset += 4) {
    const alpha = pixels[offset + 3];
    if (!alpha) continue;
    visible = true;
    // resvg's raw pixels are premultiplied. Expose straight RGBA so callers can
    // blend once onto any surface without dark fringes or double alpha.
    if (alpha < 255) for (let channel = 0; channel < 3; channel++) {
      pixels[offset + channel] = Math.min(255, Math.round(pixels[offset + channel] * 255 / alpha));
    }
  }
  // resvg silently omits some broken/unsupported rasters. An entirely invisible
  // result (also a fully transparent image) is more useful as a reference.
  if (!visible) fail();
  return { columns: widthPx, rows: Math.ceil(heightPx / 2), widthPx, heightPx, pixels };
}

parentPort?.on('message', ({ id, request }) => {
  try {
    const result = thumbnail(request);
    parentPort.postMessage({ id, result }, [result.pixels.buffer]);
  } catch {
    // Never forward decoder diagnostics, source bytes, paths, or URLs.
    parentPort.postMessage({ id });
  }
});
