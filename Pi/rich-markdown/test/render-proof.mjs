// Optional macOS visual proof from actual rendered ANSI cells, not a browser or
// a live terminal screenshot. Synthetic content only; files live in a private
// temporary directory whose path is printed at the end.
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';
import { tui, sdk, piVersion } from './host.mjs';
import { renderedCells } from './terminal.mjs';
import { installAdapter } from '../src/adapter.ts';
import { ThumbnailCache } from '../src/thumbnail-cache.ts';
import { MATH_DEMO, INLINE_DEMO } from '../src/demo.ts';

const colors = [[80, 32, 75], [24, 58, 96], [30, 70, 49]];
const mathOnly = process.argv.includes('--math');
const inlineOnly = !mathOnly && process.argv.includes('--inline');
const kind = mathOnly ? 'math' : inlineOnly ? 'inline' : 'terminal';
const mathSections = MATH_DEMO.split(/^## /m).slice(1);
const sources = mathOnly ? mathSections.slice(0, 3).map((section, index) =>
  `## ${['Pink', 'Blue', 'Green'][index]} · ${section}`) : inlineOnly ? ['Pink', 'Blue', 'Green'].map(name =>
    `## ${name} · Inline syntax\n\n\`\`\`text\n**literal code** ~~not parsed~~\n\`\`\`\n\n${INLINE_DEMO}`) : [
  ['## Pink · Markdown card', '', '**Bold**, *italic*, ~~strike~~ and `inline code` keep the background.',
    '中文文本 and a [link](https://pi.dev) wrap without black gaps at the right edge.', '',
    '- Parent', '  7. Numbered child', '  8. Continued', '- [x] Complete', '',
    '| Name | Value |', '| :--- | ---: |', '| 中文 | **42** |', '| Code | `literal` |'].join('\n'),
  ['## Blue · Code and mathematics', '', '```ts', 'function square(x: number) {',
    '  return x * x;  // literal $x^2$', '}', '```', '',
    '$$', 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}', '$$', '',
    '> A quoted note has the same full-width blue background.'].join('\n'),
  ['## Green · Diagrams and images', '', '```mermaid', 'flowchart LR',
    ' A[Input] --> B[Render] --> C[Output]', '```', '',
    '![Bundled illustration](assets/demo.png)', '', 'No remote image request is made.'].join('\n'),
];
const oldCaps = tui.getCapabilities();
tui.setCapabilities({ images: null, hyperlinks: true, trueColor: true });
tui.setCellDimensions({ widthPx: 10, heightPx: 20 });
sdk.initTheme('dark', false);
let adapter;
const cache = new ThumbnailCache({ cwd: fileURLToPath(new URL('../', import.meta.url)),
  dimensions: (data, mime) => tui.getImageDimensions(data, mime) ?? undefined,
  onChange: () => adapter.invalidate() });
adapter = installAdapter(tui, piVersion, {
  enabled: () => true, images: () => false, foreground: () => '#eeeeee', math: () => undefined,
  thumbnail: (...args) => cache.get(...args), warn: () => { throw new Error('Unexpected native fallback'); },
});
const root = new tui.Container();
if (mathOnly) {
  root.addChild(new tui.Markdown('## Uncolored · ' + mathSections[3].split('\n\nInline')[0], 0, 0, sdk.getMarkdownTheme()));
  root.addChild(new tui.Spacer(1));
}
for (const [index, source] of sources.entries()) {
  const box = new tui.Box(1, 1, value => `\x1b[48;2;${colors[index].join(';')}m${value}\x1b[49m`);
  box.addChild(new tui.Markdown(source, 0, 0, sdk.getMarkdownTheme()));
  root.addChild(box);
  root.addChild(new tui.Spacer(1));
}
if (inlineOnly) root.addChild(new tui.Markdown('## After the colored cards\n\n' + INLINE_DEMO, 0, 0, sdk.getMarkdownTheme()));
const escape = text => text.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
const hex = number => '#' + number.toString(16).padStart(6, '0');
const palette = [0x000000, 0xcd0000, 0x00cd00, 0xcdcd00, 0x0000ee, 0xcd00cd, 0x00cdcd, 0xe5e5e5,
  0x7f7f7f, 0xff0000, 0x00ff00, 0xffff00, 0x5c5cff, 0xff00ff, 0x00ffff, 0xffffff];
function color(value, rgb, fallback, isDefault) {
  if (isDefault) return fallback;
  if (rgb) return hex(value);
  if (value < 16) return hex(palette[value]);
  if (value >= 232) { const n = 8 + (value - 232) * 10; return hex((n << 16) | (n << 8) | n); }
  const n = value - 16, levels = [0, 95, 135, 175, 215, 255];
  return hex((levels[Math.floor(n / 36)] << 16) | (levels[Math.floor(n / 6) % 6] << 8) | levels[n % 6]);
}
try {
  const directory = await mkdtemp(join(tmpdir(), `pi-rich-${kind === 'terminal' ? 'surface' : kind}-proof-`));
  for (const columns of [80, 40]) {
    root.render(columns);
    for (let i = 0; i < 150 && cache.status().pending; i++) await new Promise(resolve => setTimeout(resolve, 20));
    const lines = root.render(columns);
    const cells = await renderedCells(lines, columns);
    let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${columns * 10}" height="${lines.length * 20}" font-family="Menlo, Heiti SC, Apple Symbols" font-size="16">`;
    let backgrounds = '', glyphs = '';
    for (const [y, row] of cells.entries()) for (const [x, cell] of row.entries()) {
      const bg = color(cell.bg, cell.bgRGB, '#111319', cell.bgDefault);
      const fg = color(cell.fg, cell.fgRGB, '#eeeeee', cell.fgDefault);
      backgrounds += `<rect x="${x * 10}" y="${y * 20}" width="10" height="20" fill="${bg}"/>`;
      if (!cell.width || !cell.text || cell.text === ' ') continue;
      if (cell.text === '▀' || cell.text === '▄') {
        glyphs += `<rect x="${x * 10}" y="${y * 20 + (cell.text === '▄' ? 10 : 0)}" width="10" height="10" fill="${fg}"/>`;
      } else {
        glyphs += `<text x="${x * 10}" y="${y * 20 + 16}" fill="${fg}" font-weight="${cell.bold ? 'bold' : 'normal'}" font-style="${cell.italic ? 'italic' : 'normal'}" text-decoration="${[cell.underline ? 'underline' : '', cell.strikethrough ? 'line-through' : ''].filter(Boolean).join(' ') || 'none'}" textLength="${cell.width * 10}" lengthAdjust="spacingAndGlyphs">${escape(cell.text)}</text>`;
      }
    }
    svg += backgrounds + glyphs + '</svg>';
    const png = new Resvg(svg, { font: { loadSystemFonts: false,
      fontFiles: ['/System/Library/Fonts/Menlo.ttc', '/System/Library/Fonts/STHeiti Medium.ttc', '/System/Library/Fonts/Apple Symbols.ttf'] } }).render().asPng();
    await writeFile(join(directory, `${kind}-${columns}.png`), png, { mode: 0o600, flag: 'wx' });
  }
  console.log(directory);
} finally { cache.dispose(); adapter.dispose(); tui.setCapabilities(oldCaps); }
