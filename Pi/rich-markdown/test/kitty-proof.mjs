// Optional visual proof for the Kitty placeholder path. It does not talk to a
// terminal: it composites the exact rasters our transport transmits into a
// cell-grid SVG, so the placement, centering and wrapping can be inspected on
// machines without Ghostty or Kitty. Synthetic content only.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { tui, piVersion, plainTheme } from './host.mjs';
import { installAdapter } from '../src/adapter.ts';
import { typesetCells } from '../src/math-worker.mjs';

const CELL_W = 9;
const CELL_H = 18;
const FONT = 14;
const WIDTH = 88;
const writes = [];

tui.setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: true });
tui.setCellDimensions({ widthPx: CELL_W, heightPx: CELL_H });
process.env.TERM_PROGRAM = 'Ghostty';

const adapter = installAdapter(tui, piVersion, {
  enabled: () => true,
  images: () => true,
  foreground: () => '#d7d7d7',
  placeholders: () => true,
  sequence: text => writes.push(text),
  math: request => {
    try { return typesetCells({ ...request, ...request.cells }); } catch { return undefined; }
  },
  warn: () => { throw new Error('Unexpected text fallback'); },
});

const SOURCE = [
  '# LaTeX in the Pi TUI',
  '',
  'I will show three classical results. Inline math like $e^{i\\pi}+1=0$ and $\\nabla^2\\phi=0$',
  'stays on the text baseline while the paragraph keeps wrapping normally across lines.',
  '',
  '**1. The Gaussian integral:**',
  '',
  '$$',
  '\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}',
  '$$',
  '',
  'The area under the bell curve from minus to positive infinity is the square root of pi.',
  '',
  '**2. The Basel problem:**',
  '',
  '$$',
  '\\sum_{n=1}^{\\infty}\\frac{1}{n^2}=\\frac{\\pi^2}{6}',
  '$$',
  '',
  'Euler showed that the reciprocals of the squares of the natural numbers converge to $\\pi^2/6$.',
  '',
  '**3. Small-angle approximation:**',
  '',
  '$$',
  '\\sin(\\theta)\\approx\\theta,\\qquad \\cos(\\theta)\\approx 1-\\frac{\\theta^2}{2}',
  '$$',
  '',
  'An aligned derivation:',
  '',
  '$$',
  '\\begin{aligned}',
  '\\nabla_\\theta J(\\theta) &= \\mathbb{E}_{\\tau\\sim\\pi_\\theta}\\left[\\sum_t \\nabla_\\theta\\log\\pi_\\theta(a_t\\mid s_t)\\,R(\\tau)\\right] \\\\',
  '&= \\sum_t \\frac{\\partial}{\\partial\\theta}\\log\\pi_\\theta(a_t\\mid s_t)',
  '\\end{aligned}',
  '$$',
].join('\n');

const md = new tui.Markdown(SOURCE, 0, 0, plainTheme, undefined, {
  transform: value => adapter.transform(value, { messageType: 'assistant', isStreaming: false, availableWidth: WIDTH }),
});
const lines = md.render(WIDTH);
await new Promise(resolve => setImmediate(resolve));

function imagesFrom(writes) {
  const map = new Map();
  for (const text of writes) {
    let index = 0;
    while (index < text.length) {
      const start = text.indexOf('\x1b_G', index);
      if (start < 0) break;
      const semicolon = text.indexOf(';', start);
      let command = text.slice(start + 3, semicolon);
      let end = text.indexOf('\x1b\\', start);
      let payload = text.slice(semicolon + 1, end);
      while (/(?:^|,)m=1(?:,|$)/.test(command)) {
        const nextStart = end + 2;
        const nextSemicolon = text.indexOf(';', nextStart);
        command = text.slice(nextStart + 3, nextSemicolon);
        end = text.indexOf('\x1b\\', nextSemicolon);
        payload += text.slice(nextSemicolon + 1, end);
      }
      const header = text.slice(start, end);
      const id = Number(/,i=(\d+)/.exec(header)?.[1]);
      const columns = Number(/,c=(\d+)/.exec(header)?.[1]);
      const rows = Number(/,r=(\d+)/.exec(header)?.[1]);
      if (id && columns && rows) map.set(id, { data: payload, columns, rows });
      index = end + 2;
    }
  }
  return map;
}

const images = imagesFrom(writes);
const escape = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[char]));
const strip = line => line.replace(/\x1b\[[0-9;]*m/g, '');
const FG = /\x1b\[38;2;(\d+);(\d+);(\d+)m/g;

const parts = [];
const anchors = new Map();
for (const [row, raw] of lines.entries()) {
  const plain = strip(raw);
  // Recover anchors by pairing each explicit image color with the placeholder
  // run that follows it. A row's first placeholder after that color starts the
  // block; subsequent rows of the same image are covered by rows/columns.
  for (const match of raw.matchAll(FG)) {
    const low = (Number(match[1]) << 16) | (Number(match[2]) << 8) | Number(match[3]);
    const matches = [...images.keys()].filter(id => (id & 0xffffff) === low);
    if (matches.length > 1) throw new Error('Proof needs a full high-byte decoder for this collision.');
    const id = matches[0];
    if (id === undefined || anchors.has(id)) continue;
    const placeholderIndex = raw.indexOf('\u{10eeee}', match.index + match[0].length);
    if (placeholderIndex < 0) continue;
    anchors.set(id, { row, column: tui.visibleWidth(strip(raw.slice(0, placeholderIndex))) });
  }
  // Draw every non-space cell at its exact column so the mock stays aligned
  // with the placeholder grid even if the proof font is not perfectly 9px wide.
  let column = 0;
  const chars = [...plain];
  for (let i = 0; i < chars.length; i++) {
    const char = chars[i];
    if (char === '\u{10eeee}') {
      column += 1;
      // Skip the row/column diacritics attached to this placeholder.
      while (i + 1 < chars.length && /\p{M}/u.test(chars[i + 1])) i++;
      continue;
    }
    if (/\p{M}/u.test(char)) continue;
    if (char !== ' ') {
      parts.push(`<text x="${column * CELL_W}" y="${row * CELL_H + CELL_H * 0.78}" font-family="Menlo" font-size="${FONT}" fill="#d7d7d7">${escape(char)}</text>`);
    }
    column += 1;
  }
}

for (const [id, anchor] of anchors) {
  const image = images.get(id);
  parts.push(`<image x="${anchor.column * CELL_W}" y="${anchor.row * CELL_H}" width="${image.columns * CELL_W}" height="${image.rows * CELL_H}" href="data:image/png;base64,${image.data}" />`);
}

const height = lines.length * CELL_H;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH * CELL_W}" height="${height}" viewBox="0 0 ${WIDTH * CELL_W} ${height}">` +
  `<rect width="100%" height="100%" fill="#1a1a20"/>${parts.join('')}</svg>`;
const png = new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'Menlo' } }).render().asPng();
const directory = await mkdtemp(join(tmpdir(), 'pi-rich-kitty-proof-'));
await writeFile(join(directory, 'kitty-math.png'), png);
console.log(`lines=${lines.length} images=${images.size} anchors=${anchors.size}`);
console.log(directory);
adapter.dispose();
