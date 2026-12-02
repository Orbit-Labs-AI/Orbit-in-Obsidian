import { parentPort } from 'node:worker_threads';
import { Resvg } from '@resvg/resvg-js';
import { boundedRaster } from './raster.mjs';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_BASE64 = 4 * Math.ceil(MAX_BYTES / 3);
const fail = () => { throw new Error('Image cannot be thumbnailed.'); };

function thumbnail(request) {
  const { base64, mime, columns, cellAspect, widthPx: expectedWidth, heightPx: expectedHeight } = request;
  if (typeof base64 !== 'string' || base64.length < 4 || base64.length > MAX_BASE64 || base64.length % 4 !== 0 ||
      /[^A-Za-z0-9+/=]/.test(base64) || !Number.isInteger(columns) || columns < 1 || columns > 64 ||
      !Number.isFinite(cellAspect) || cellAspect <= 0) fail();
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > MAX_BYTES || bytes.toString('base64') !== base64) fail();
  const source = boundedRaster(bytes, mime);
  if (source.widthPx !== expectedWidth || source.heightPx !== expectedHeight) fail();

  // A half-block pixel's physical aspect is 2 * cell.width / cell.height.
  // Neither output dimension exceeds its source dimension, even for tiny
  // rasters on unusually wide/tall cells. Rounding is at most half a sample.
  const scale = Math.min(1, columns / source.widthPx, 1 / cellAspect, 40 / source.heightPx / cellAspect);
  const widthPx = Math.max(1, Math.min(columns, source.widthPx, Math.round(source.widthPx * scale)));
  const heightPx = Math.max(1, Math.min(40, source.heightPx, Math.round(source.heightPx * scale * cellAspect)));
  // Standard W3C SVG/XLink XML namespace URIs (not network endpoints).
  const svgNs = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');
  const xlinkNs = ['http:', '', 'www.w3.org', '1999', 'xlink'].join('/');
  const svg = `<svg xmlns="${svgNs}" xmlns:xlink="${xlinkNs}" width="${widthPx}" height="${heightPx}"><image width="${widthPx}" height="${heightPx}" preserveAspectRatio="none" xlink:href="data:${mime};base64,${source.bytes.toString('base64')}"/></svg>`;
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
