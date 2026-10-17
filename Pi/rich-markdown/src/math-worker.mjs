import { parentPort } from 'node:worker_threads';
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

export function typesetSvg({ source, foreground, emPx }) {
  if (typeof source !== 'string' || !source.trim() || source.length > 8192) {
    throw new Error('Formula exceeds the rendering limit.');
  }
  if (!/^#[\da-f]{6}$/i.test(foreground) || !Number.isFinite(emPx) || emPx < 8 || emPx > 64) {
    throw new Error('Invalid rendering parameters.');
  }
  // A fresh input jax prevents macros and equation counters leaking between messages.
  const input = new TeX({
    packages,
    maxBuffer: 16384,
    maxMacros: 1000,
    formatError(_jax, error) { throw error; },
  });
  const output = new SVG({ fontCache: 'none' });
  const document = mathjax.document('', { InputJax: input, OutputJax: output });
  const node = document.convert(source, { display: true, em: emPx, ex: emPx / 2 });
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
  // Render at 2x resolution. The adapter scales back to terminal-cell dimensions.
  const widthPx = Math.max(1, Math.ceil(exWidth * emPx));
  const heightPx = Math.max(1, Math.ceil(exHeight * emPx));
  if (!Number.isFinite(widthPx * heightPx) || widthPx > 8192 || heightPx > 4096 || widthPx * heightPx > 4_000_000) {
    throw new Error('Typeset formula exceeds the pixel limit.');
  }
  adaptor.setAttribute(svgNode, 'width', String(widthPx));
  adaptor.setAttribute(svgNode, 'height', String(heightPx));
  // Table separators, frames, and dashed lines depend on these rules. An SVG
  // fragment without its stylesheet can silently lose mathematical notation.
  const styles = output.styleSheet(document);
  if (styles) adaptor.append(svgNode, styles);
  const svg = adaptor.outerHTML(svgNode).replaceAll('currentColor', foreground);
  return { svg, widthPx, heightPx };
}

export function typeset(request) {
  const { svg, widthPx, heightPx } = typesetSvg(request);
  const png = new Resvg(svg, { font: { loadSystemFonts: false } }).render().asPng();
  if (png.byteLength > 2_000_000) throw new Error('Typeset formula exceeds the image limit.');
  return { data: Buffer.from(png).toString('base64'), widthPx, heightPx };
}

parentPort?.on('message', ({ id, request }) => {
  try {
    parentPort.postMessage({ id, result: typeset(request) });
  } catch {
    // Never copy formula content into diagnostics, logs, or session entries.
    parentPort.postMessage({ id, error: 'Formula could not be typeset; using the native text fallback.' });
  }
});
