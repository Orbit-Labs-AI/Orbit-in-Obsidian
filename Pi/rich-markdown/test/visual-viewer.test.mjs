import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { stripVTControlCharacters as strip } from 'node:util';
import { tui, sdk, sdkFile } from './host.mjs';
import { renderedCells } from './terminal.mjs';
import { KittyTransport } from '../src/kitty.ts';
import { createVisualPainter } from '../src/visual-painter.ts';
import { createVisualViewer, showVisualViewer } from '../src/visual-viewer.ts';
import { cameraGeometry } from '../src/visual-geometry.mjs';

const { KeybindingsManager } = await import(sdkFile('core/keybindings.js').href);
const themes = await import(sdkFile('modes/interactive/theme/theme.js').href);
const dark = themes.getThemeByName('dark'), light = themes.getThemeByName('light');
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const placeholder = '\u{10eeee}';
const settle = () => new Promise(resolve => setImmediate(resolve));
const text = lines => lines.map(strip).join('\n');
const key = request => JSON.stringify(request);
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} != ${expected}`);
const arrows = { up: '\x1b[A', down: '\x1b[B', left: '\x1b[D', right: '\x1b[C' };
const source = Object.freeze({ kind: 'mermaid', source: 'graph TD; SYNTHETIC_SOURCE_NEVER_DISPLAY-->B' });

class Terminal {
  columns = 80; rows = 24; kittyProtocolActive = false; writes = [];
  start(input, resize) { this.input = input; this.resize = resize; }
  stop() {} async drainInput() {} write(value) { this.writes.push(value); }
  moveBy() {} hideCursor() {} showCursor() {} clearLine() {} clearFromCursor() {} clearScreen() {}
  setTitle() {} setProgress() {} setProgramStatus() {}
}

function capabilities(t, protocol = 'kitty', env = {}) {
  const caps = tui.getCapabilities(), cells = tui.getCellDimensions();
  const names = ['TERM_PROGRAM', 'TERM', 'TMUX', 'KITTY_WINDOW_ID', 'GHOSTTY_RESOURCES_DIR'];
  const saved = Object.fromEntries(names.map(name => [name, process.env[name]]));
  for (const name of names) delete process.env[name];
  Object.assign(process.env, { TERM_PROGRAM: 'Ghostty', TERM: 'xterm-ghostty' }, env);
  tui.setCapabilities({ images: protocol, trueColor: true, hyperlinks: false });
  tui.setCellDimensions({ widthPx: 8, heightPx: 16 });
  t.after(() => {
    tui.setCapabilities(caps); tui.setCellDimensions(cells);
    for (const name of names) { if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]; }
  });
}

function thumbnail(width = 4, height = 4) {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.set([80, 140, 220, 255], i);
  return { widthPx: width, heightPx: height, columns: width, rows: Math.ceil(height / 2), pixels };
}

// Synthetic cache frames exercise UI/camera routing, not backend raster quality.
function frame(request, naturalWidth = 1600, naturalHeight = 1000) {
  return { data: PNG, widthPx: request.widthPx, heightPx: request.heightPx,
    view: cameraGeometry(naturalWidth, naturalHeight, request.widthPx, request.heightPx, request.zoom, request.centerX, request.centerY),
    thumbnail: thumbnail() };
}
function ready(request) { return { state: 'ready', key: key(request), frame: frame(request) }; }
function recordingPainter(path = 'kitty') {
  return { path, paintings: [], clears: 0, disposals: 0, attachments: [],
    mode() { return this.path; },
    paint(frame, key, columns, rows) { this.paintings.push({ frame, key, columns, rows }); return Array.from({ length: rows }, () => '·'.repeat(columns)); },
    clear() { this.clears++; }, attach(terminal) { this.attachments.push(terminal); }, dispose() { this.disposals++; },
  };
}
function fixture(t, { host, painter = recordingPainter(), backend = ready, bindings = {}, mode = 'fullscreen', images = true, signal } = {}) {
  let repaints = 0, closes = 0, currentTheme = dark, showImages = images, respond = backend;
  const callbacks = new Set(), requests = [];
  host ??= { terminal: new Terminal(), mode, requestRender() { repaints++; } };
  const viewer = createVisualViewer(tui, { host, theme: () => currentTheme, keybindings: new KeybindingsManager(bindings),
    title: 'Synthetic visual', source, images: () => showImages, painter, signal,
    request(request) { requests.push({ ...request }); return respond(request); },
    subscribe(callback) { callbacks.add(callback); return () => callbacks.delete(callback); }, done() { closes++; },
  });
  t.after(() => viewer.dispose());
  return { host, viewer, painter, requests, callbacks,
    render: () => viewer.render(host.terminal.columns),
    emit() { for (const callback of callbacks) callback(); },
    get last() { return requests.at(-1); }, get closes() { return closes; }, get repaints() { return repaints; },
    set backend(value) { respond = value; }, set theme(value) { currentTheme = value; viewer.invalidate(); },
    set images(value) { showImages = value; viewer.invalidate(); },
  };
}
function mouse(overrides = {}) {
  return { type: 'wheel', button: 'none', x: 30, y: 10, screenX: 30, screenY: 10, width: 80, height: 24,
    shift: false, ctrl: false, alt: false, wheelDelta: 1, ...overrides };
}
const uploads = writes => [...writes.join('').matchAll(/\x1b_Ga=T,[^\x1b]*?i=(\d+),/g)].map(match => Number(match[1]));
const deletions = writes => [...writes.join('').matchAll(/\x1b_Ga=d,d=I,i=(\d+),/g)].map(match => Number(match[1]));

for (const [name, protocol, env, fullscreen, expected] of [
  ['direct Ghostty', 'kitty', {}, true, 'kitty'], ['direct Kitty', 'kitty', { TERM: 'xterm-kitty', TERM_PROGRAM: 'kitty' }, false, 'kitty'],
  ['direct Rex', 'kitty', { TERM: 'xterm-rex', TERM_PROGRAM: 'rex' }, true, 'kitty'],
  ['other Kitty protocol', 'kitty', { TERM: 'xterm-256color', TERM_PROGRAM: 'WezTerm' }, true, 'ansi'],
  ['iTerm2 regular', 'iterm2', { TERM: 'xterm-256color', TERM_PROGRAM: 'iTerm.app' }, false, 'ansi'],
  ['iTerm2 fullscreen', 'iterm2', { TERM: 'xterm-256color', TERM_PROGRAM: 'iTerm.app' }, true, 'ansi'],
  ['forced Apple Terminal', 'kitty', { TERM: 'xterm-256color', TERM_PROGRAM: 'Apple_Terminal' }, false, 'ansi'],
  ['tmux', 'kitty', { TMUX: 'synthetic' }, true, 'ansi'], ['no protocol', null, {}, false, 'ansi'],
]) test(`painter capability: ${name} uses ${expected}, never opaque native image rows`, async t => {
  capabilities(t, protocol, env);
  const writes = [];
  const painter = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => fullscreen, sequence: value => writes.push(value) });
  t.after(() => painter.dispose());
  assert.equal(painter.mode(), expected);
  const result = painter.paint(frame({ widthPx: 80, heightPx: 40 }), 'synthetic', 10, 4);
  assert.ok(result.length <= 4 && result.every(line => tui.visibleWidth(line) <= 10));
  assert.doesNotMatch(result.join(''), /\x1b_G|\x1b\]1337;File=/);
  assert.equal(result.join('').includes(placeholder), expected === 'kitty');
  await settle();
  assert.equal(uploads(writes).length, expected === 'kitty' ? 1 : 0);
});

test('disabled images/enabled flag cancel queued uploads and delete only owned pixels', async t => {
  capabilities(t);
  let images = false, enabled = true;
  const writes = [], painter = createVisualPainter(tui, { enabled: () => enabled, images: () => images, fullscreen: () => true, sequence: text => writes.push(text) });
  t.after(() => painter.dispose());
  const value = frame({ widthPx: 1, heightPx: 1 });
  assert.equal(painter.mode(), 'off'); assert.equal(painter.paint(value, 'off', 1, 1), undefined);
  await settle(); assert.deepEqual(writes, []);
  images = true; painter.paint(value, 'queued', 1, 1); images = false;
  assert.equal(painter.mode(), 'off'); await settle(); assert.equal(uploads(writes).length, 0);
  images = true; painter.paint(value, 'on', 1, 1); await settle();
  const id = uploads(writes)[0]; enabled = false;
  assert.equal(painter.mode(), 'off'); assert.ok(deletions(writes).includes(id));
  assert.doesNotMatch(writes.join(''), /a=d,d=A/);
});

test('ANSI painter fits all thumbnail edges, never enlarges pixels, and bounds invalid input', t => {
  capabilities(t, null);
  const painter = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true });
  t.after(() => painter.dispose());
  const value = { ...frame({ widthPx: 640, heightPx: 400 }), thumbnail: thumbnail(64, 40) };
  let lines = painter.paint(value, 'a', 240, 100);
  assert.equal(lines.length, 20); assert.ok(lines.every(line => tui.visibleWidth(line) === 64));
  lines = painter.paint(value, 'b', 8, 2);
  assert.equal(lines.length, 2); assert.ok(lines.every(line => tui.visibleWidth(line) <= 8));
  value.thumbnail = thumbnail(1, 1);
  lines = painter.paint(value, 'c', 240, 100);
  assert.equal(lines.length, 1); assert.equal(tui.visibleWidth(lines[0]), 1);
  value.thumbnail = thumbnail(65, 41);
  assert.equal(painter.paint(value, 'bad', 10, 5), undefined);
  for (const [columns, rows] of [[0, 1], [1, 0], [NaN, 1], [1, Infinity], [1.1, 1]]) assert.equal(painter.paint(value, 'bad-cells', columns, rows), undefined);
});

test('inline retention refuses new IDs without eviction; transient churn retains one frame and independent owners survive', async t => {
  capabilities(t);
  const inlineWrites = [], viewerWrites = [], otherWrites = [];
  const inline = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true, sequence: value => inlineWrites.push(value) });
  const viewer = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true, transient: true, sequence: value => viewerWrites.push(value) });
  const math = new KittyTransport({ enabled: () => true, write: value => otherWrites.push(value) });
  t.after(() => { inline.dispose(); viewer.dispose(); math.dispose(); });
  const value = frame({ widthPx: 1, heightPx: 1 });
  math.transmit(math.id('independent-math-or-input'), PNG, 1, 1);
  const first = inline.paint(value, 'inline-0', 1, 1);
  for (let i = 1; i < 128; i++) inline.paint(value, `inline-${i}`, 1, 1);
  assert.deepEqual(inline.paint(value, 'inline-0', 1, 1), first, 'offscreen cells retain their IDs');
  assert.equal(deletions(inlineWrites).length, 0);
  await settle(); assert.equal(uploads(inlineWrites).length, 128);
  const rejected = inline.paint(value, 'over-budget', 1, 1);
  assert.equal(inline.mode(), 'ansi'); assert.ok(!rejected.join('').includes(placeholder));
  for (let i = 0; i < 160; i++) { viewer.paint(value, `camera-${i}`, 1, 1); await settle(); }
  assert.equal(new Set(uploads(viewerWrites)).size, 160, 'transient replacement does not exhaust the retained-image budget');
  assert.equal(deletions(viewerWrites).length, 159);
  const current = viewer.paint(value, 'camera-159', 1, 1); await settle();
  assert.equal(uploads(viewerWrites).length, 160); assert.ok(current[0].includes(placeholder));
  assert.equal(deletions(inlineWrites).length, 0); assert.equal(math.status().images, 1);
  const all = [...uploads(inlineWrites), ...uploads(viewerWrites), ...uploads(otherWrites)];
  assert.equal(new Set(all).size, all.length, 'ownership namespaces do not alias');
  viewer.clear(); assert.equal(deletions(viewerWrites).length, 160);
  assert.equal(math.status().images, 1); assert.equal(deletions(inlineWrites).length, 0);
  inline.clear(); assert.equal(deletions(inlineWrites).length, 128);
});

test('pending transient replacement/reset cannot upload stale camera bytes', async t => {
  capabilities(t);
  const writes = [], painter = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true,
    transient: true, sequence: value => writes.push(value) });
  t.after(() => painter.dispose());
  const value = frame({ widthPx: 1, heightPx: 1 });
  painter.paint(value, 'old', 1, 1); painter.paint(value, 'new', 1, 1);
  await settle(); assert.equal(uploads(writes).length, 1);
  const first = uploads(writes)[0];
  painter.paint(value, 'new', 2, 1); await settle();
  assert.equal(uploads(writes).length, 2); assert.ok(deletions(writes).includes(first));
  painter.paint(value, 'never-upload', 1, 1); painter.dispose();
  await settle(); assert.equal(uploads(writes).length, 2);
});

test('viewer renders fixed chrome and bounded canvas, sanitizes title, never displays source/errors', t => {
  capabilities(t);
  const painter = recordingPainter();
  const f = fixture(t, { painter });
  const lines = f.render();
  assert.equal(lines.length, 24); assert.ok(lines.every(line => tui.visibleWidth(line) === 80));
  assert.match(text(lines), /\[-\] \[\+\] \[Fit\] \[1:1\] \[Close\]/);
  assert.equal(f.last.columns, 80); assert.equal(f.last.rows, 21);
  assert.equal(f.last.widthPx, 640); assert.equal(f.last.heightPx, 336);
  assert.equal(f.last.zoom, 1); assert.equal(f.last.centerX, 0.5); assert.equal(f.last.centerY, 0.5);
  assert.doesNotMatch(text(lines), /SYNTHETIC_SOURCE_NEVER_DISPLAY/);
  f.backend = request => ({ state: 'error', key: key(request), message: source.source + '\x1b[2J' });
  f.viewer.invalidate(); const error = f.render();
  assert.match(text(error), /Visual unavailable/); assert.doesNotMatch(error.join(''), /SYNTHETIC_SOURCE_NEVER_DISPLAY|\x1b\[2J/);
  assert.ok(painter.clears > 0);
  const hostile = createVisualViewer(tui, { host: f.host, theme: () => dark, keybindings: new KeybindingsManager(),
    title: 'Synthetic 界 e\u0301 👩‍💻\x1b[2J\x1b]0;bad\x07\n\t', source, images: () => false, request: () => assert.fail(), done() {}, painter: recordingPainter() });
  t.after(() => hostile.dispose());
  const rendered = hostile.render(80);
  assert.match(text(rendered), /Synthetic 界 é 👩‍💻/);
  assert.ok(rendered.every(line => !line.includes('\n') && !line.includes('\t')));
  assert.doesNotMatch(rendered.join(''), /\x1b\[2J|\x1b\]0;/);
});

test('keyboard zoom/pan/fit/1:1 respects natural geometry, zoom bounds and configured cancel', async t => {
  capabilities(t);
  const f = fixture(t, { bindings: { 'tui.select.cancel': 'ctrl+x' } });
  f.render();
  f.viewer.handleInput(arrows.right); f.render(); assert.equal(f.last.centerX, 0.5, 'fit cannot pan content out of the canvas');
  f.viewer.handleInput('='); f.render(); assert.equal(f.last.zoom, 1.25);
  f.viewer.handleInput(arrows.right); f.render(); assert.ok(f.last.centerX > 0.5);
  f.viewer.handleInput('1'); f.render(); near(frame(f.last).view.scale, 1);
  for (let i = 0; i < 100; i++) f.viewer.handleInput('+');
  f.render(); assert.equal(f.last.zoom, 4096);
  for (let i = 0; i < 120; i++) f.viewer.handleInput('-');
  f.render(); assert.equal(f.last.zoom, 0.25);
  f.viewer.handleInput('0'); f.render(); assert.equal(f.last.zoom, 1); assert.equal(f.last.centerX, 0.5);
  for (const value of [NaN, Infinity, -Infinity, 1e100, -1e100]) f.viewer.handleMouse(mouse({ wheelDelta: value, ctrl: true }));
  f.render(); assert.ok(Object.values(f.last).filter(value => typeof value === 'number').every(Number.isFinite));
  f.viewer.handleInput('\x18'); f.viewer.handleInput('q');
  assert.equal(f.closes, 1); assert.equal(f.painter.disposals, 1); assert.equal(f.callbacks.size, 0);
  const requests = f.requests.length; f.emit(); f.viewer.invalidate(); f.render(); await settle(); assert.equal(f.requests.length, requests);
  for (const close of ['q', '\x1b', '\x1b[113u']) {
    const fresh = fixture(t, { bindings: { 'tui.select.cancel': 'ctrl+x' } }); fresh.viewer.handleInput(close); assert.equal(fresh.closes, 1);
  }
});

test('Ctrl+wheel zoom anchors to pointer, ordinary/Shift wheel pans, every wheel is consumed at bounds', t => {
  capabilities(t);
  const f = fixture(t); f.render();
  f.viewer.handleInput('1'); f.render();
  const before = frame(f.last).view;
  const pointer = { x: 30, y: 10 }, px = (pointer.x + 0.5) / 80 * before.widthPx, py = (pointer.y - 2 + 0.5) / 21 * before.heightPx;
  const sx = (px - before.x) / before.scale, sy = (py - before.y) / before.scale;
  assert.equal(f.viewer.handleMouse(mouse({ ...pointer, ctrl: true, wheelDelta: -1 })).handled, true);
  f.render(); const after = frame(f.last).view;
  near((px - after.x) / after.scale, sx); near((py - after.y) / after.scale, sy);
  const x = f.last.centerX, y = f.last.centerY;
  f.viewer.handleMouse(mouse({ wheelDelta: 2 })); f.render(); assert.ok(f.last.centerY > y); near(f.last.centerX, x);
  f.viewer.handleMouse(mouse({ shift: true, wheelDelta: 2 })); f.render(); assert.ok(f.last.centerX > x);
  f.viewer.handleInput('f'); f.render();
  for (const y of [0, 1, 2, 23]) assert.deepEqual(f.viewer.handleMouse(mouse({ y, wheelDelta: 1e100 })), { handled: true, render: false });
  f.render(); assert.equal(f.last.centerX, 0.5); assert.equal(f.last.centerY, 0.5);
});

test('mouse buttons activate only on click; captured drag uses screen differences and resets on resize', t => {
  capabilities(t);
  const f = fixture(t); const initial = f.render();
  const plus = strip(initial[1]).indexOf('[+]') + 1;
  const event = mouse({ x: plus, y: 1, button: 'left' });
  f.viewer.handleMouse({ ...event, type: 'press' }); f.viewer.handleMouse({ ...event, type: 'release' });
  f.render(); assert.equal(f.last.zoom, 1);
  f.viewer.handleMouse({ ...event, type: 'click' }); f.render(); assert.equal(f.last.zoom, 1.25);
  f.viewer.handleInput('1'); f.render();
  const before = f.last.centerX;
  const press = f.viewer.handleMouse(mouse({ type: 'press', button: 'left', x: 40, y: 10, screenX: 40, screenY: 10 }));
  assert.equal(press.capture, true);
  f.viewer.handleMouse(mouse({ type: 'drag', button: 'left', x: 999, y: -999, screenX: 42, screenY: 10 }));
  f.render(); assert.ok(f.last.centerX < before, 'local drag coordinates are deliberately ignored');
  const moved = f.last.centerX;
  f.host.terminal.columns = 50;
  f.viewer.handleMouse(mouse({ type: 'drag', button: 'left', screenX: 1e100, screenY: 1e100 }));
  f.render(); near(f.last.centerX, moved);
  f.viewer.handleMouse(mouse({ type: 'drag', button: 'left', screenX: -1e100, screenY: -1e100 }));
  f.render(); near(f.last.centerX, moved, 'a new press is required after resize');
});

test('wheel/drag bursts and backend invalidations coalesce requests; loading and stale completions never retain old pixels', async t => {
  capabilities(t);
  const f = fixture(t); f.render();
  for (let i = 0; i < 1000; i++) f.viewer.handleMouse(mouse({ ctrl: true, wheelDelta: -1e100 }));
  assert.equal(f.requests.length, 1, 'input never directly submits a raster job');
  await settle(); assert.equal(f.repaints, 1);
  f.render(); assert.equal(f.requests.length, 2); assert.equal(f.last.zoom, 4096);
  const old = ready(f.last), oldPaints = f.painter.paintings.length;
  f.backend = request => ({ state: 'loading', key: key(request) });
  f.viewer.handleInput('f'); assert.match(text(f.render()), /Loading visual/);
  const expected = f.last;
  f.backend = () => old;
  for (let i = 0; i < 1000; i++) f.emit();
  await settle(); assert.equal(f.repaints, 2);
  const stale = f.render(); assert.match(text(stale), /Loading visual/); assert.equal(f.painter.paintings.length, oldPaints);
  // Even lying about the key cannot make an old camera's raster current.
  f.backend = () => ({ ...old, key: key(expected) }); f.emit();
  f.render(); assert.equal(f.painter.paintings.length, oldPaints);
  f.backend = ready; f.emit(); f.render(); assert.equal(f.painter.paintings.length, oldPaints + 1);
  const current = f.requests.length;
  f.render(); assert.equal(f.requests.length, current, 'ordinary redraws reuse the same cache lookup');
  f.viewer.dispose(); f.emit(); await settle(); assert.equal(f.painter.disposals, 1);
});

test('original-size requested before natural geometry arrives is applied to the next camera request', t => {
  capabilities(t);
  const f = fixture(t, { backend: request => ({ state: 'loading', key: key(request) }) });
  f.render(); f.viewer.handleInput('1'); f.backend = ready; f.emit(); f.render();
  assert.equal(f.painter.paintings.length, 0, 'do not flash fit while original size is pending');
  f.render(); near(frame(f.last).view.scale, 1); assert.equal(f.painter.paintings.length, 1);
});

test('ANSI viewer requests only its small canvas; disabled images never request or paint', t => {
  capabilities(t, null);
  let images = true;
  const painter = createVisualPainter(tui, { enabled: () => true, images: () => images, fullscreen: () => true });
  const f = fixture(t, { painter }); f.host.terminal.columns = 200; f.host.terminal.rows = 80;
  const rows = f.render(); assert.match(text(rows), /ANSI preview/);
  assert.equal(f.last.columns, 64); assert.equal(f.last.rows, 20); assert.equal(f.last.widthPx, 64); assert.equal(f.last.heightPx, 40);
  assert.equal(rows.filter(row => /[▀▄]/.test(row)).length, 2, 'the 4x4 thumbnail is not enlarged to fill the canvas');
  const previous = f.requests.length;
  images = false; f.images = false;
  const disabled = f.render(); assert.match(text(disabled), /Images off/);
  assert.equal(f.requests.length, previous); assert.doesNotMatch(disabled.join(''), /[▀▄]|\x1b_G|\u{10eeee}/u);
  images = true; f.images = true; f.render(); assert.equal(f.requests.length, previous + 1);
});

test('display-path changes can reuse equivalent backend keys, while stale theme results are rejected', t => {
  capabilities(t);
  tui.setCellDimensions({ widthPx: 1, heightPx: 2 });
  const f = fixture(t); f.host.terminal.columns = 32; f.host.terminal.rows = 10;
  f.render(); const old = ready(f.last), paints = f.painter.paintings.length;
  f.painter.path = 'ansi'; f.render();
  assert.equal(f.painter.paintings.length, paints + 1, 'the same request is valid in another paint mode');
  assert.equal(key(f.last), old.key);
  f.theme = light; f.backend = () => old;
  assert.match(text(f.render()), /Loading visual/);
  assert.equal(f.painter.paintings.length, paints + 1, 'same geometry is insufficient for an old theme key');
  f.backend = ready; f.emit(); f.render(); assert.equal(f.painter.paintings.length, paints + 2);
});

test('a refused pixel upload settles into honestly labeled bounded ANSI without retry loops', t => {
  capabilities(t);
  const painter = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true, transient: true });
  const f = fixture(t, { painter, backend: request => ({ state: 'ready', key: key(request), frame: { ...frame(request), data: 'invalid-png' } }) });
  f.render(); assert.equal(painter.mode(), 'ansi');
  const rows = f.render(); assert.match(text(rows), /ANSI preview/);
  assert.ok(f.last.columns <= 64 && f.last.rows <= 20);
  assert.doesNotMatch(rows.join(''), /\x1b_G|\u{10eeee}/u);
  const requests = f.requests.length; f.render(); assert.equal(f.requests.length, requests);
});

test('huge captured drag bursts stay finite, clamp to source edges and schedule one repaint', async t => {
  capabilities(t);
  const f = fixture(t); f.render(); f.viewer.handleInput('1'); f.render();
  f.viewer.handleMouse(mouse({ type: 'press', button: 'left', screenX: 30, screenY: 10 }));
  for (let i = 0; i < 1000; i++) f.viewer.handleMouse(mouse({ type: 'drag', button: 'left', screenX: (i + 1) * 1e100, screenY: (i + 1) * 1e100 }));
  await settle(); assert.equal(f.repaints, 1); assert.equal(f.requests.length, 2);
  f.render(); const view = frame(f.last).view;
  assert.equal(view.x, 0); assert.equal(view.y, 0); assert.ok(Object.values(view).every(Number.isFinite));
  f.viewer.handleMouse(mouse({ type: 'release', button: 'left' }));
  const requests = f.requests.length;
  f.viewer.handleMouse(mouse({ type: 'drag', button: 'left', screenX: -1e100, screenY: -1e100 }));
  f.render(); assert.equal(f.requests.length, requests);
});

test('theme changes, zero/tiny/huge terminals and cell resize keep every row and request bounded', async t => {
  capabilities(t);
  const f = fixture(t);
  const first = f.render(), firstCells = await renderedCells(first, 80);
  f.theme = light; const second = f.render(), secondCells = await renderedCells(second, 80);
  assert.equal(text(first), text(second)); assert.notDeepEqual(first, second);
  assert.notEqual(firstCells[0][0].bg, secondCells[0][0].bg);
  assert.ok(secondCells.every(row => row.every(cell => cell.bg === secondCells[0][0].bg && !cell.bgDefault)));
  assert.equal(f.last.theme, 'light');
  for (const mode of ['kitty', 'ansi']) {
    f.painter.path = mode;
    for (const width of [0, 1, 2, 8, 20, 32, 64, 80, 400]) for (const height of [0, 1, 2, 3, 4, 8, 24, 140]) {
      f.host.terminal.columns = width; f.host.terminal.rows = height;
      const rows = f.render();
      assert.ok(rows.length <= height); assert.ok(rows.every(row => tui.visibleWidth(row) <= width));
      if (width && height) {
        assert.ok(f.last.columns <= (mode === 'ansi' ? 64 : 240) && f.last.rows <= (mode === 'ansi' ? 20 : 100));
        assert.ok(f.last.widthPx * f.last.heightPx <= 4_000_000);
      }
    }
  }
  f.painter.path = 'kitty'; f.host.terminal.columns = 400; f.host.terminal.rows = 140;
  tui.setCellDimensions({ widthPx: 256, heightPx: 256 }); f.render();
  assert.equal(f.last.columns, 240); assert.equal(f.last.rows, 100);
  assert.ok(f.last.widthPx <= 4096 && f.last.heightPx <= 4096 && f.last.widthPx * f.last.heightPx <= 4_000_000);
});

test('regular mode retains keyboard controls but does not claim pointer/pinch support', t => {
  capabilities(t);
  const f = fixture(t, { mode: 'regular' }); f.render();
  assert.equal(f.viewer.handleMouse(mouse({ ctrl: true })), undefined);
  f.viewer.handleInput('+'); const rows = f.render(); assert.equal(f.last.zoom, 1.25);
  assert.doesNotMatch(text(rows), /pinch|Ctrl\+wheel|drag pan/);
});

const editorTheme = { borderColor: text => text, selectList: Object.fromEntries(
  ['selectedPrefix', 'selectedText', 'description', 'scrollInfo', 'noMatch'].map(key => [key, text => text])) };

for (const mode of ['regular', 'fullscreen']) test(`actual ${mode} host isolates viewer input, graphics and native editor identity/focus`, async t => {
  capabilities(t);
  sdk.initTheme('dark', false);
  const terminal = new Terminal(), originalWrite = terminal.write;
  const host = mode === 'regular' ? new tui.TuiMainScreen(terminal, false, tmpdir()) : new tui.TuiAltScreen(terminal, false, tmpdir());
  const editor = new sdk.CustomEditor(host, editorTheme, new KeybindingsManager());
  const draft = 'Synthetic native draft 界'; editor.setText(draft);
  const editorInput = editor.handleInput, editorRender = editor.render, editorCursor = editor.getCursor();
  const transcript = new tui.Text(Array.from({ length: 100 }, (_, index) => `Synthetic transcript ${index}`).join('\n'), 0, 0);
  const viewport = new tui.ScrollView(transcript, { primary: true, follow: 'none', scrollbar: 'hidden' });
  if (mode === 'fullscreen') host.setLayoutRoot(new tui.VStack([viewport, editor], { flex: [1, 0] }));
  else { host.addChild(transcript); host.addChild(editor); }
  host.setFocus(editor); host.start(); host.renderNow(true);
  if (mode === 'fullscreen') { viewport.scrollTo(30); host.renderNow(); }
  const scroll = viewport.scrollTop;
  const inline = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => mode === 'fullscreen' });
  inline.attach(terminal); const inlineWriter = terminal.write;
  inline.paint(frame({ widthPx: 1, heightPx: 1 }), 'independent-inline', 1, 1); await settle();
  const inlineId = uploads(terminal.writes).at(-1);
  let handle, closes = 0;
  const requests = [];
  const viewer = createVisualViewer(tui, { host, theme: () => dark, keybindings: new KeybindingsManager(), title: 'Synthetic overlay', source,
    images: () => true, request(request) { requests.push({ ...request }); return ready(request); },
    done() { closes++; handle.hide(); viewer.dispose(); } });
  // Direct TUI test owns this handle; the ui.custom wrapper below never hides it.
  handle = host.showOverlay(viewer, { overlay: true, width: '100%', maxHeight: '100%', anchor: 'center' });
  t.after(() => { viewer.dispose(); inline.dispose(); host.stop(); assert.equal(terminal.write, originalWrite); });
  host.renderNow(true); await settle();
  assert.equal(handle.isFocused(), true); assert.equal(host.getFocusedComponent(), viewer);
  assert.ok(terminal.writes.join('').includes(placeholder));
  const count = uploads(terminal.writes).length; host.renderNow(); await settle(); assert.equal(uploads(terminal.writes).length, count);
  const start = terminal.writes.length;
  host.renderNow(true); await settle();
  const redraw = terminal.writes.slice(start);
  assert.ok(uploads(redraw).length >= 1);
  assert.ok(redraw.findIndex(write => write.includes('a=T')) > redraw.findIndex(write => write.includes('\x1b[2J')),
    'same-size clears reupload only after the existing host frame');
  terminal.input('+'); host.renderNow(); await settle(); assert.equal(requests.at(-1).zoom, 1.25);
  if (mode === 'fullscreen') {
    const wheel = code => terminal.input(`\x1b[<${code};31;11M`);
    terminal.input('f'); host.renderNow();
    wheel(65); wheel(69); host.renderNow(); assert.equal(viewport.scrollTop, scroll, 'fit-bound wheels never reach underlying scroll');
    wheel(80); host.renderNow(); assert.ok(requests.at(-1).zoom > 1, 'real Ctrl+wheel routing reaches the overlay');
    const toolbar = strip(viewer.render(terminal.columns)[1]);
    const plusX = toolbar.indexOf('[+]') + 2, before = requests.at(-1).zoom;
    terminal.input(`\x1b[<0;${plusX};2M`); host.renderNow(); assert.equal(requests.at(-1).zoom, before);
    terminal.input(`\x1b[<0;${plusX};2m`); host.renderNow(); near(requests.at(-1).zoom, before * 1.25);
    terminal.input('1'); host.renderNow(); const x = requests.at(-1).centerX;
    terminal.input('\x1b[<0;40;10M'); terminal.input('\x1b[<32;44;10M'); terminal.input('\x1b[<0;44;10m');
    host.renderNow(); assert.ok(requests.at(-1).centerX < x);
    assert.equal(viewport.scrollTop, scroll);
  }
  // Pi 1.3.0's unchanged native editor recurses on a wide grapheme in a
  // one-cell content width. Exercise those sizes separately without an editor.
  for (const [columns, rows] of [[32, 8], [8, 2], [8, 1], [100, 40]]) {
    terminal.columns = columns; terminal.rows = rows; terminal.resize(); host.invalidate(); host.renderNow(true); await settle();
    const bounds = handle.getBounds(); assert.ok(bounds.width <= columns && bounds.height <= rows); assert.equal(handle.isFocused(), true);
  }
  assert.equal(editor.handleInput, editorInput); assert.equal(editor.render, editorRender);
  assert.equal(editor.getText(), draft); assert.deepEqual(editor.getCursor(), editorCursor);
  assert.ok(!deletions(terminal.writes).includes(inlineId), 'viewer never deletes inline ownership');
  terminal.input('\x1b'); host.renderNow(); await settle();
  assert.equal(closes, 1); assert.equal(host.hasOverlay(), false); assert.equal(host.getFocusedComponent(), editor); assert.equal(editor.focused, true);
  assert.equal(terminal.write, inlineWriter); assert.ok(!deletions(terminal.writes).includes(inlineId));
  terminal.input('!'); assert.equal(editor.getText(), draft + '!');
  assert.ok(deletions(terminal.writes).length > 0, 'obsolete viewer placements are deleted');
});

for (const mode of ['regular', 'fullscreen']) test(`actual ${mode} overlay also fits one-cell screens without relying on host clipping`, t => {
  capabilities(t, null);
  const terminal = new Terminal();
  const host = mode === 'regular' ? new tui.TuiMainScreen(terminal, false, tmpdir()) : new tui.TuiAltScreen(terminal, false, tmpdir());
  const underlying = { render: () => ['x'], invalidate() {}, handleInput() {} };
  host.addChild(underlying); host.setFocus(underlying); host.start();
  let handle;
  const viewer = createVisualViewer(tui, { host, theme: () => dark, keybindings: new KeybindingsManager(), title: 'Tiny', source,
    images: () => true, request: ready, done() { handle.hide(); viewer.dispose(); } });
  handle = host.showOverlay(viewer, { width: '100%', maxHeight: '100%', anchor: 'center' });
  t.after(() => { viewer.dispose(); host.stop(); });
  for (const [columns, rows] of [[2, 2], [1, 1], [1, 3], [3, 1]]) {
    terminal.columns = columns; terminal.rows = rows; terminal.resize(); host.invalidate(); host.renderNow(true);
    const bounds = handle.getBounds(), lines = viewer.render(columns);
    assert.ok(bounds.width <= columns && bounds.height <= rows);
    assert.equal(lines.length, rows); assert.ok(lines.every(line => tui.visibleWidth(line) <= columns));
  }
  terminal.input('q'); assert.equal(host.getFocusedComponent(), underlying);
});

test('loading/error/resize/close clear real painter placements and block queued stale uploads', async t => {
  capabilities(t);
  const terminal = new Terminal(), host = { terminal, mode: 'fullscreen', requestRender() {} };
  const painter = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true, transient: true });
  const f = fixture(t, { host, painter });
  terminal.write(f.render().join('\r\n')); await settle();
  const first = uploads(terminal.writes).at(-1); assert.ok(first);
  f.backend = request => ({ state: 'loading', key: key(request) }); f.emit();
  assert.match(text(f.render()), /Loading visual/); assert.ok(deletions(terminal.writes).includes(first));
  f.backend = ready; f.emit(); f.render(); await settle();
  const second = uploads(terminal.writes).at(-1);
  f.backend = request => ({ state: 'error', key: key(request), message: source.source }); f.emit();
  assert.match(text(f.render()), /Visual unavailable/); assert.ok(deletions(terminal.writes).includes(second));
  f.backend = ready; f.emit(); f.render(); await settle();
  const third = uploads(terminal.writes).at(-1);
  terminal.columns = 32; terminal.rows = 8; f.render();
  assert.ok(deletions(terminal.writes).includes(third));
  const count = uploads(terminal.writes).length;
  f.viewer.handleInput('q'); await settle();
  assert.equal(uploads(terminal.writes).length, count, 'close cancels the queued resized raster');
  assert.doesNotMatch(terminal.writes.join(''), /a=d,d=A/);
});

test('reload abort closes the viewer before underlying graphics owners and restores the writer', async t => {
  capabilities(t);
  const terminal = new Terminal(), original = terminal.write;
  const lower = new KittyTransport({ enabled: () => true }); lower.attach(terminal);
  const underlying = terminal.write;
  const controller = new AbortController();
  const painter = createVisualPainter(tui, { enabled: () => true, images: () => true, fullscreen: () => true, transient: true });
  const f = fixture(t, { host: { terminal, mode: 'fullscreen', requestRender() {} }, painter, signal: controller.signal });
  f.render(); await settle();
  assert.equal(uploads(terminal.writes).length, 1);
  controller.abort();
  assert.equal(f.closes, 1);
  assert.equal(f.callbacks.size, 0);
  assert.equal(terminal.write, underlying);
  assert.ok(deletions(terminal.writes).length >= 1);
  assert.deepEqual(f.render(), []);
  lower.dispose(); assert.equal(terminal.write, original);
});

test('showVisualViewer uses ui.custom overlay completion and leaves all editor/session APIs untouched', async t => {
  capabilities(t, null);
  const host = { terminal: new Terminal(), mode: 'regular', requestRender() {} };
  const painter = recordingPainter('ansi');
  let component, customOptions, completed = 0;
  const ui = new Proxy({ theme: dark, async custom(factory, options) {
    customOptions = options;
    component = factory(host, dark, new KeybindingsManager(), () => { completed++; });
    options.onHandle({});
    component.render(80); component.handleInput('q'); component.dispose();
  } }, { get(target, property) { assert.ok(property in target, `unexpected UI access: ${String(property)}`); return target[property]; } });
  await showVisualViewer(tui, ui, { title: 'Synthetic', source, request: ready, images: () => true, painter });
  assert.equal(typeof customOptions.onHandle, 'function');
  assert.deepEqual({ ...customOptions, onHandle: undefined }, { overlay: true, overlayOptions: { width: '100%', maxHeight: '100%', anchor: 'center' }, onHandle: undefined });
  assert.equal(completed, 1); assert.equal(painter.disposals, 1); assert.equal(component.render(80).length, 0);
});
