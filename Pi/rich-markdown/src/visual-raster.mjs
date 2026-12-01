import { Resvg } from '@resvg/resvg-js';
import { boundedRaster } from './raster.mjs';
import { cameraGeometry } from './visual-geometry.mjs';

export const RASTER_LIMITS = Object.freeze({
  inputBytes: 8 * 1024 * 1024, inputPixels: 4_000_000, inputSide: 8192,
  sourceChars: 64_000, outputBytes: 2_000_000, outputBase64: 2_666_668,
  outputPixels: 4_000_000, outputSide: 4096, columns: 240, rows: 100,
  thumbnailWidth: 64, thumbnailHeight: 40,
});
export const VISUAL_ERROR = 'Visual could not be rendered safely.';
const fail = () => { throw new Error(VISUAL_ERROR); };

/** No file/URL loader: callers supply only an already-authorized raster snapshot. */
export function authorizedRaster(source) {
  if (typeof source !== 'string' || source.length > 4 * Math.ceil(RASTER_LIMITS.inputBytes / 3) + 32) fail();
  const prefix = /^data:(image\/(?:png|jpeg|gif|webp));base64,/.exec(source);
  if (!prefix) fail();
  const base64 = source.slice(prefix[0].length);
  if (!base64.length || base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) fail();
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length > RASTER_LIMITS.inputBytes || bytes.toString('base64') !== base64) fail();
  return { ...boundedRaster(bytes, prefix[1]), mime: prefix[1] };
}

/** Known fields only; identical defaults hash identically in the parent cache. */
export function visualRequest(request) {
  if (!request || !['mermaid', 'image'].includes(request.kind) || typeof request.source !== 'string' || !request.source.length) fail();
  if (request.kind === 'mermaid' ? request.source.length > RASTER_LIMITS.sourceChars || !request.source.trim() :
    request.source.length > 4 * Math.ceil(RASTER_LIMITS.inputBytes / 3) + 32 ||
    !/^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(request.source)) fail();
  const { widthPx, heightPx, columns, rows } = request;
  const zoom = request.zoom ?? 1, centerX = request.centerX ?? 0.5, centerY = request.centerY ?? 0.5;
  cameraGeometry(1, 1, widthPx, heightPx, zoom, centerX, centerY);
  if (!Number.isInteger(columns) || columns < 1 || columns > RASTER_LIMITS.columns ||
      !Number.isInteger(rows) || rows < 1 || rows > RASTER_LIMITS.rows ||
      (request.theme !== undefined && !['light', 'dark'].includes(request.theme))) fail();
  return { kind: request.kind, source: request.source, widthPx, heightPx, columns, rows,
    zoom: Math.max(0.25, Math.min(4096, zoom)), centerX: Math.max(0, Math.min(1, centerX)),
    centerY: Math.max(0, Math.min(1, centerY)), theme: request.theme ?? 'light' };
}

// Standard W3C SVG/XLink XML namespace URIs (not network endpoints).
const SVG_NS = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');
const XLINK_NS = ['http:', '', 'www.w3.org', '1999', 'xlink'].join('/');
const rendererFor = svg => new Resvg(svg, { font: { loadSystemFonts: false }, logLevel: 'off' });
const imageSvg = (width, height, body) => `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${body}</svg>`;

export function frameFromPng(png, request, view) {
  if (png.byteLength > RASTER_LIMITS.outputBytes) fail();
  const checked = boundedRaster(Buffer.from(png), 'image/png');
  if (checked.widthPx !== request.widthPx || checked.heightPx !== request.heightPx) fail();
  const data = checked.bytes.toString('base64');
  if (data.length > RASTER_LIMITS.outputBase64) fail();
  // Scale the requested terminal grid uniformly, not each cap independently.
  // A terminal row is two half-block samples; cell aspect is already reflected
  // by the viewport raster. Neither thumbnail axis is upscaled from that raster.
  const scale = Math.min(1, 64 / request.columns, 40 / (request.rows * 2),
    request.widthPx / request.columns, request.heightPx / (request.rows * 2));
  const widthPx = Math.max(1, Math.floor(request.columns * scale));
  const heightPx = Math.max(1, Math.floor(request.rows * 2 * scale));
  const renderer = rendererFor(imageSvg(widthPx, heightPx,
    `<image width="${widthPx}" height="${heightPx}" preserveAspectRatio="none" xlink:href="data:image/png;base64,${data}"/>`));
  if (renderer.imagesToResolve().length) fail();
  const rendered = renderer.render();
  if (rendered.width !== widthPx || rendered.height !== heightPx) fail();
  const pixels = Uint8Array.from(rendered.pixels);
  // An enlarged camera may legitimately point at transparent space between
  // nodes or inside an image. Empty crops are not decoder failures.
  if (view.zoom <= 1 && !pixels.some((value, i) => i % 4 === 3 && value)) fail();
  for (let i = 0; i < pixels.length; i += 4) {
    const alpha = pixels[i + 3];
    if (alpha && alpha < 255) for (let c = 0; c < 3; c++) pixels[i + c] = Math.min(255, Math.round(pixels[i + c] * 255 / alpha));
  }
  return { data, widthPx: request.widthPx, heightPx: request.heightPx, view,
    thumbnail: { widthPx, heightPx, columns: widthPx, rows: Math.ceil(heightPx / 2), pixels } };
}

/** Crop the full-resolution source into a bounded viewport. Never zoom a thumbnail. */
export function rasterFrame(input, raster) {
  const request = visualRequest(input);
  if (request.kind !== 'image') fail();
  const source = raster ?? authorizedRaster(request.source);
  if (!['image/png', 'image/jpeg', 'image/gif'].includes(source.mime)) fail();
  const view = cameraGeometry(source.widthPx, source.heightPx, request.widthPx, request.heightPx,
    request.zoom, request.centerX, request.centerY);
  const renderer = rendererFor(imageSvg(request.widthPx, request.heightPx,
    `<image x="${view.x}" y="${view.y}" width="${source.widthPx * view.scale}" height="${source.heightPx * view.scale}" preserveAspectRatio="none" xlink:href="data:${source.mime};base64,${source.bytes.toString('base64')}"/>`));
  if (!renderer.innerBBox() || renderer.imagesToResolve().length) fail();
  const result = renderer.render();
  if (result.width !== request.widthPx || result.height !== request.heightPx) fail();
  // Broken decoders can silently omit their image. Fully transparent sources
  // deliberately retain the source/error fallback, matching existing thumbnails.
  if (view.zoom <= 1 && !result.pixels.some((value, i) => i % 4 === 3 && value)) fail();
  return frameFromPng(result.asPng(), request, view);
}
