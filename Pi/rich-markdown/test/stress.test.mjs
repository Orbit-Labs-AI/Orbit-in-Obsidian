import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tui, piVersion, plainTheme } from './host.mjs';
import { installAdapter } from '../src/adapter.ts';
import { MathCache } from '../src/math-cache.ts';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

test('a static transcript exceeding the image cache settles without repaint/eviction loops', async t => {
  const oldCaps = tui.getCapabilities();
  tui.setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: false });
  let paints = 0;
  let resolveDone, rejectDone;
  const done = new Promise((resolve, reject) => { resolveDone = resolve; rejectDone = reject; });
  const timer = setTimeout(() => rejectDone(new Error('Rendering did not settle')), 15_000);
  const cache = new MathCache(() => {
    if (++paints > 220) { rejectDone(new Error('Unbounded repaint cycle')); return; }
    paint();
    if (cache.status().pending === 0) resolveDone();
  });
  const adapter = installAdapter(tui, piVersion, {
    enabled: () => true, images: () => true, foreground: () => '#ffffff',
    math: request => cache.get(request), warn: () => rejectDone(new Error('Unexpected native fallback')),
  });
  t.after(() => { clearTimeout(timer); cache.dispose(); adapter.dispose(); tui.setCapabilities(oldCaps); });
  const components = Array.from({ length: 100 }, (_, i) => new tui.Markdown(`$$x_{${i}}^2$$`, 0, 0, plainTheme, undefined, {
    transform: (source, availableWidth) => adapter.transform(source, { messageType: 'assistant', isStreaming: false, availableWidth }),
  }));
  function paint() {
    adapter.invalidate();
    for (const component of components) { component.invalidate(); component.render(80); }
  }
  paint();
  await done;
  assert.equal(cache.status().completed, 100);
  assert.equal(cache.status().cached, 96);
  const settled = { ...cache.status(), paints };
  for (let i = 0; i < 5; i++) paint();
  await pause(150);
  assert.deepEqual({ ...cache.status(), paints }, settled);
});

test('timed-out jobs terminate, settle, and are not retried by repeated rendering', async t => {
  let wake;
  const done = new Promise(resolve => { wake = resolve; });
  const keepAlive = setTimeout(() => wake(), 2000);
  const cache = new MathCache(wake, 1);
  t.after(() => { clearTimeout(keepAlive); cache.dispose(); });
  const request = { source: 'x^2', foreground: '#ffffff', emPx: 16 };
  cache.get(request);
  await done;
  assert.equal(cache.status().failures, 1);
  assert.equal(cache.status().pending, 0);
  for (let i = 0; i < 5; i++) assert.equal(cache.get(request), undefined);
  assert.equal(cache.status().pending, 0);
});
