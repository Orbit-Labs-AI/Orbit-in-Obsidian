import { parentPort } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import 'mathjax-full/js/input/tex/AllPackages.js';
import { Resvg } from '@resvg/resvg-js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
// No autoload, require, html, or external image packages. Nothing is fetched.
const packages = [
  'base', 'ams', 'newcommand', 'configmacros', 'boldsymbol', 'braket',
  'cancel', 'color', 'bbox', 'mathtools', 'cases', 'textmacros', 'unicode',
];

const GEOMETRY_LIMITS = Object.freeze({
  sourceChars: 8192, svgChars: 1_000_000, entries: 128, bytes: 4_000_000, attempts: 4096,
});
// Only hashes and uncolored SVG strings survive a job; never retain a TeX jax,
// document, source string, or theme/viewport-specific geometry in this LRU.
const geometries = new Map();
const attempted = new Set();
let geometryBytes = 0;
let geometryHits = 0;
let geometryTypesets = 0;

/** Numeric diagnostics only, also useful for checking warm-layout reuse. */
export function geometryCacheStatus() {
  return { cached: geometries.size, bytes: geometryBytes, attempted: attempted.size,
    hits: geometryHits, typesets: geometryTypesets, limits: { ...GEOMETRY_LIMITS } };
}

function rememberGeometry(key, geometry) {
  geometries.set(key, geometry);
  geometryBytes += geometry?.bytes ?? 0;
  while (geometries.size > GEOMETRY_LIMITS.entries || geometryBytes > GEOMETRY_LIMITS.bytes) {
    const oldest = geometries.keys().next().value;
    geometryBytes -= geometries.get(oldest)?.bytes ?? 0;
    geometries.delete(oldest);
  }
}

function geometryFor(source, mode) {
  if (typeof source !== 'string' || source.length > GEOMETRY_LIMITS.sourceChars || !source.trim()) {
    throw new Error('Formula exceeds the rendering limit.');
  }
  if (mode !== 'inline' && mode !== 'display') throw new Error('Invalid math mode.');
  const key = createHash('sha256').update(`${mode}:${source.length}:`).update(source).digest('hex');
  if (geometries.has(key)) {
    const geometry = geometries.get(key);
    geometries.delete(key);
    geometries.set(key, geometry);
    geometryHits++;
    if (!geometry) throw new Error('Formula has no cached geometry.');
    return geometry;
  }
  // Failed and evicted shapes must not restart expensive typesetting on every
  // resize/theme change. A new worker (or /reload) gets a fresh bounded budget.
  if (attempted.has(key) || attempted.size >= GEOMETRY_LIMITS.attempts) {
    throw new Error('Formula geometry budget exhausted.');
  }
  attempted.add(key);
  geometryTypesets++;
  let geometry;
  try {
    // A fresh input jax prevents macros and equation counters leaking between messages.
    const input = new TeX({
      packages,
      maxBuffer: 16384,
      maxMacros: 1000,
      formatError(_jax, error) { throw error; },
    });
    const output = new SVG({ fontCache: 'none' });
    const document = mathjax.document('', { InputJax: input, OutputJax: output });
    // Canonical font metrics make the paths independent of output size. Only
    // rasterization below depends on cells, emPx, foreground, or device pixels.
    const node = document.convert(source, { display: mode === 'display', em: 16, ex: 8 });
    // Inline MathJax can silently omit a tag rather than emit a percentage-width
    // SVG. Check parsed tag state too, including tags introduced through macros.
    const tags = input.parseOptions.tags;
    if ([tags.currentTag, ...tags.history].some(tag => tag.tag != null && !tag.noTag)) {
      throw new Error('Formula needs a container-aware layout.');
    }
    const svgNode = adaptor.firstChild(node);
    // Unknown glyphs become font-dependent SVG text. Reject them rather than
    // replacing intact source/Unicode with an image silently missing characters.
    if (adaptor.tags(svgNode, 'text').length) throw new Error('Formula needs an unavailable font.');
    const width = adaptor.getAttribute(svgNode, 'width');
    const height = adaptor.getAttribute(svgNode, 'height');
    // Tagged/full-width layouts use percentages and no root viewBox. Until a
    // container-aware layout is provided, preserve their native/source fallback.
    if (!/^\d+(?:\.\d+)?ex$/.test(width) || !/^\d+(?:\.\d+)?ex$/.test(height) ||
        !adaptor.getAttribute(svgNode, 'viewBox')) throw new Error('Formula needs a container-aware layout.');
    const exWidth = Number.parseFloat(width);
    const exHeight = Number.parseFloat(height);
    const viewBox = adaptor.getAttribute(svgNode, 'viewBox').split(/\s+/u).map(Number);
    if (!Number.isFinite(exWidth) || !Number.isFinite(exHeight) || viewBox.length !== 4 ||
        viewBox.some(value => !Number.isFinite(value)) || viewBox[2] <= 0 || viewBox[3] <= 0) {
      throw new Error('Formula has no usable view box.');
    }
    // Table separators, frames, and dashed lines depend on these rules. An SVG
    // fragment without its stylesheet can silently lose mathematical notation.
    const styles = output.styleSheet(document);
    if (styles) adaptor.append(svgNode, styles);
    const svg = adaptor.outerHTML(svgNode);
    if (svg.length > GEOMETRY_LIMITS.svgChars) throw new Error('Formula exceeds the SVG limit.');
    const inner = adaptor.innerHTML(svgNode);
    geometry = { exWidth, exHeight, viewBox, svg, inner, bytes: 2 * (svg.length + inner.length) };
    return geometry;
  } finally {
    rememberGeometry(key, geometry ?? null);
  }
}

function validForeground(foreground) {
  return typeof foreground === 'string' && /^#[\da-f]{6}$/i.test(foreground);
}

export function typesetSvg({ source, foreground, emPx, mode = 'display' }) {
  if (!validForeground(foreground) || !Number.isFinite(emPx) || emPx < 8 || emPx > 64) {
    throw new Error('Invalid rendering parameters.');
  }
  const geometry = geometryFor(source, mode);
  // Render at 2x resolution. The adapter scales back to terminal-cell dimensions.
  const widthPx = Math.max(1, Math.ceil(geometry.exWidth * emPx));
  const heightPx = Math.max(1, Math.ceil(geometry.exHeight * emPx));
  if (!Number.isFinite(widthPx * heightPx) || widthPx > 8192 || heightPx > 4096 || widthPx * heightPx > 4_000_000) {
    throw new Error('Typeset formula exceeds the pixel limit.');
  }
  const svg = geometry.svg.replace(/\bwidth="[^"]*"/, `width="${widthPx}"`)
    .replace(/\bheight="[^"]*"/, `height="${heightPx}"`).replaceAll('currentColor', foreground);
  return { svg, widthPx, heightPx, viewBox: [...geometry.viewBox],
    inner: geometry.inner.replaceAll('currentColor', foreground) };
}

const MAX_CELL_CANVAS = 4096;
const MAX_CELL_AREA = 4_000_000;
const MAX_PLACEHOLDER_DIMENSION = 297;

/**
 * Rasterize a formula onto an exact terminal-cell canvas. One pixel cell is
 * split into `dpr` device pixels so Kitty downscales a crisp image. The SVG is
 * positioned with the mathematical baseline taken from the MathJax view box,
 * which keeps one-row inline formulas aligned with the surrounding prose.
 */
export function typesetCells(request) {
  const { source, foreground, mode, cellWidthPx, cellHeightPx } = request;
  const maxColumns = Math.floor(Number(request.maxColumns));
  const maxRows = Math.floor(Number(request.maxRows));
  if (!Number.isFinite(cellWidthPx) || cellWidthPx < 4 || cellWidthPx > 256 ||
      !Number.isFinite(cellHeightPx) || cellHeightPx < 4 || cellHeightPx > 256 ||
      !Number.isFinite(maxColumns) || maxColumns < 1 || maxColumns > MAX_PLACEHOLDER_DIMENSION ||
      !Number.isFinite(maxRows) || maxRows < 1 || maxRows > MAX_PLACEHOLDER_DIMENSION ||
      (mode !== 'inline' && mode !== 'display') || !validForeground(foreground)) {
    throw new Error('Invalid cell rendering parameters.');
  }
  // Capacity is not allocation: large terminals may still render tiny formulas.
  // Bound the actual canvas after fitting, not maxColumns/maxRows times a cell.
  const { viewBox, inner } = geometryFor(source, mode);
  const [boxX, boxY, boxWidth, boxHeight] = viewBox;
  const widthEm = boxWidth / 1000;
  const heightEm = boxHeight / 1000;
  const aboveEm = Math.max(0, -boxY / 1000);
  const belowEm = Math.max(0, (boxY + boxHeight) / 1000);
  if (!(widthEm > 0) || !(heightEm > 0) || aboveEm + belowEm <= 0) throw new Error('Formula has no geometry.');
  if (mode === 'display' && (boxX !== 0 || aboveEm + belowEm < heightEm - 1e-6)) {
    // MathJax occasionally emits a non-zero x origin for labelled layouts;
    // there is no container-aware layout for those yet.
    throw new Error('Formula needs a container-aware layout.');
  }
  const inline = mode === 'inline';
  const usableWidth = Math.max(1, maxColumns * cellWidthPx - 1);
  const baseline = Math.round(cellHeightPx * 0.78);
  let rows = 1;
  let scale = cellHeightPx * (inline ? 0.95 : 1);
  scale = Math.min(scale, usableWidth / widthEm);
  if (inline) {
    const above = Math.max(1, baseline - 1);
    const below = Math.max(1, cellHeightPx - baseline - 1);
    scale = Math.min(scale, above / Math.max(aboveEm, 0.01), below / Math.max(belowEm, 0.01));
    // A sub-pixel formula is not an improvement over Pi's Unicode text.
    if (scale < cellHeightPx * 0.45) throw new Error('Inline formula would be illegible.');
  } else {
    scale = Math.min(scale, (maxRows * cellHeightPx - 1) / heightEm);
    rows = Math.max(1, Math.min(maxRows, Math.ceil(heightEm * scale / cellHeightPx)));
  }
  const columns = Math.max(1, Math.min(maxColumns, Math.ceil(widthEm * scale / cellWidthPx)));
  let dpr = 2;
  let canvasWidth = Math.round(columns * cellWidthPx * dpr);
  let canvasHeight = Math.round(rows * cellHeightPx * dpr);
  if (Math.max(canvasWidth, canvasHeight) > MAX_CELL_CANVAS || canvasWidth * canvasHeight > MAX_CELL_AREA) {
    dpr = 1;
    canvasWidth = Math.round(columns * cellWidthPx);
    canvasHeight = Math.round(rows * cellHeightPx);
  }
  if (Math.max(canvasWidth, canvasHeight) > MAX_CELL_CANVAS || canvasWidth * canvasHeight > MAX_CELL_AREA) {
    throw new Error('Formula canvas exceeds the pixel limit.');
  }
  const inkWidth = widthEm * scale * dpr;
  const inkHeight = heightEm * scale * dpr;
  const x = (canvasWidth - inkWidth) / 2;
  const y = inline ? baseline * dpr + boxY / 1000 * scale * dpr : (canvasHeight - inkHeight) / 2;
  const round = value => Math.round(value * 1000) / 1000;
  // Standard W3C SVG XML namespace URI (not a network endpoint).
  const svgNs = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');
  const outer = `<svg xmlns="${svgNs}" width="${canvasWidth}" height="${canvasHeight}" ` +
    `viewBox="0 0 ${canvasWidth} ${canvasHeight}"><svg x="${round(x)}" y="${round(y)}" ` +
    `width="${round(inkWidth)}" height="${round(inkHeight)}" ` +
    `viewBox="${boxX} ${boxY} ${boxWidth} ${boxHeight}">${inner.replaceAll('currentColor', foreground)}</svg></svg>`;
  const png = new Resvg(outer, { font: { loadSystemFonts: false } }).render().asPng();
  if (png.byteLength > 2_000_000) throw new Error('Typeset formula exceeds the image limit.');
  return {
    data: Buffer.from(png).toString('base64'),
    widthPx: canvasWidth, heightPx: canvasHeight, columns, rows,
    baselinePx: Math.round(y - boxY / 1000 * scale * dpr),
  };
}

export function typeset(request) {
  const { svg, widthPx, heightPx } = typesetSvg(request);
  const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
  if (png.byteLength > 2_000_000) throw new Error('Typeset formula exceeds the image limit.');
  return { data: Buffer.from(png).toString('base64'), widthPx, heightPx };
}

parentPort?.on('message', ({ id, request }) => {
  try {
    parentPort.postMessage({ id, result: request?.cells ? typesetCells({ ...request, ...request.cells }) : typeset(request) });
  } catch {
    // Never copy formula content into diagnostics, logs, or session entries.
    parentPort.postMessage({ id, error: 'Formula could not be typeset; using the native text fallback.' });
  }
});
