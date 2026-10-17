import assert from 'node:assert/strict';
import { test } from 'node:test';
import { typeset, typesetSvg } from '../src/math-worker.mjs';
import { Resvg } from '@resvg/resvg-js';
import { MathCache } from '../src/math-cache.ts';

const request = source => ({ source, foreground: '#dddddd', emPx: 16 });
const formulas = [
  String.raw`x=\frac{-b\pm\sqrt{b^2-4ac}}{2a}`,
  String.raw`\int_0^\infty e^{-x^2}\,dx = \frac{\sqrt\pi}{2}`,
  String.raw`\begin{aligned}a&=b+c\\d&=e+f\end{aligned}`,
  String.raw`A=\begin{pmatrix}1&2\\3&4\end{pmatrix}`,
  String.raw`f(x)=\begin{cases}x^2&x\ge0\\-x&x<0\end{cases}`,
  String.raw`\underbrace{a+\cdots+a}_{n\text{ terms}}=na`,
  String.raw`\cancel{x}+\mathbb{R}+\boldsymbol{\alpha}`,
];
for (const [index, source] of formulas.entries()) {
  test(`MathJax typesets formula ${index + 1} into a valid, bounded PNG`, () => {
    const result = typeset(request(source));
    const png = Buffer.from(result.data, 'base64');
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), result.widthPx);
    assert.equal(png.readUInt32BE(20), result.heightPx);
    assert.ok(result.widthPx * result.heightPx < 4_000_000);
  });
}

test('invalid input, unsupported/network commands, and runaway macros fail safely', () => {
  for (const source of [
    '', 'x'.repeat(8193), String.raw`\frac{1}{`, String.raw`\unknowncommand{x}`,
    String.raw`\href{https://example.com}{x}`, String.raw`\require{html}`,
    String.raw`\includegraphics{file:///etc/passwd}`, String.raw`\def\loop{\loop}\loop`,
  ]) assert.throws(() => typeset(request(source)));
  assert.throws(() => typeset({ ...request('x'), foreground: 'url(https://example.com)' }));
});

test('table rules match an explicitly styled reference raster', () => {
  const { svg } = typesetSvg(request(String.raw`\begin{array}{c|c}1&2\\\hline3&4\end{array}`));
  const unstyled = svg.replace(/<style\b[^>]*>[\s\S]*?<\/style>/g, '');
  const reference = unstyled.replace(/<line /g, '<line stroke-width="70" fill="none" ');
  const pixels = value => new Resvg(value, { font: { loadSystemFonts: false } }).render().pixels;
  assert.deepEqual(pixels(svg), pixels(reference));
  assert.notDeepEqual(pixels(svg), pixels(unstyled), 'omitting styles must visibly lose rules');
});

test('font-dependent glyphs and percentage layouts fall back instead of silently losing content', () => {
  for (const source of [String.raw`p=\text{概率}`, String.raw`\unicode[Arial]{x4E2D}`, String.raw`x=1\tag{1}`]) {
    assert.throws(() => typeset(request(source)));
  }
});

test('macros cannot leak between independent formula renderings', () => {
  typeset(request(String.raw`\newcommand{\privatefoo}{x}\privatefoo`));
  assert.throws(() => typeset(request(String.raw`\privatefoo`)));
});

test('theme foreground changes the raster and is not silently reused', () => {
  const dark = typeset(request('x^2'));
  const light = typeset({ ...request('x^2'), foreground: '#222222' });
  assert.notEqual(dark.data, light.data);
});

test('worker deduplicates requests, caches failures, and closes cleanly', async t => {
  let changed;
  const event = new Promise(resolve => { changed = resolve; });
  const cache = new MathCache(() => { if (cache.status().pending === 0) changed(); });
  t.after(() => cache.dispose());
  const good = request(String.raw`\frac{1}{2}`);
  const bad = request(String.raw`\invalidcommand{x}`);
  assert.equal(cache.get(good), undefined);
  assert.equal(cache.get(good), undefined);
  assert.equal(cache.get(bad), undefined);
  assert.equal(cache.status().pending, 2);
  await Promise.race([event, new Promise((_, reject) => {
    const timeout = setTimeout(() => reject(new Error('Worker did not complete')), 10_000);
    t.after(() => clearTimeout(timeout));
  })]);
  assert.ok(cache.get(good)?.data);
  assert.equal(cache.get(bad), undefined);
  assert.equal(cache.status().pending, 0);
  assert.equal(cache.status().completed, 1);
  assert.equal(cache.status().failures, 1);
  cache.dispose();
  assert.equal(cache.get(good), undefined);
});
