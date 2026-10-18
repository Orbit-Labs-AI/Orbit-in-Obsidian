import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { stripVTControlCharacters as strip } from 'node:util';
import { tui, sdkFile } from './host.mjs';
import { renderedCells } from './terminal.mjs';
import { MathCache } from '../src/math-cache.ts';
import { terminalReport } from '../src/terminal.ts';
import { createStatusScreen } from '../src/status.ts';

const { KeybindingsManager } = await import(sdkFile('core/keybindings.js').href);
const themes = await import(sdkFile('modes/interactive/theme/theme.js').href);
const dark = themes.getThemeByName('dark');
const light = themes.getThemeByName('light');
const plain = lines => lines.map(strip).join('\n');
const keys = { up: '\x1b[A', down: '\x1b[B', pageDown: '\x1b[6~', pageUp: '\x1b[5~', home: '\x1b[H', end: '\x1b[F' };

function report(overrides = {}) {
  return terminalReport({ env: { TERM_PROGRAM: 'Ghostty' }, protocol: 'kitty', placeholders: true,
    cell: { widthPx: 9, heightPx: 18 }, showImages: true, fullscreen: false, ...overrides });
}

function state(overrides = {}) {
  // Constructing a lazy cache does not start a worker. Use its actual public
  // status shape so absent latency and real zero counters are not fabricated.
  const math = new MathCache(() => {}).status();
  return { version: '0.0.5', piVersion: '1.3.0', enabled: true, adapterReady: true,
    mathPreference: 'auto', showImages: true, prompt: true, mode: 'regular', terminal: report(), math,
    images: { images: 0, bytes: 0 }, thumbnails: { completed: 0, pending: 0, failures: 0, cached: 0 }, ...overrides };
}

function fixture(initial = state(), bindings = {}) {
  let current = initial;
  let theme = dark;
  let closes = 0;
  let repaints = 0;
  let reads = 0;
  const host = { terminal: { columns: 86, rows: 40 }, requestRender() { repaints++; } };
  const screen = createStatusScreen(tui, { host, keybindings: new KeybindingsManager(bindings),
    theme: () => theme, read: () => { reads++; return current; }, done() { closes++; } });
  return { host, screen, setState(value) { current = value; }, setTheme(value) { theme = value; },
    get closes() { return closes; }, get repaints() { return repaints; }, get reads() { return reads; } };
}

function allText(screen, width = 86) {
  screen.handleInput(keys.home);
  const pages = [];
  for (let i = 0; i < 100; i++) {
    const text = plain(screen.render(width));
    if (text === pages.at(-1)) break;
    pages.push(text);
    screen.handleInput(keys.pageDown);
  }
  screen.handleInput(keys.home);
  return pages.join('\n');
}

test('compact summary groups real rendering, terminal capability, preferences and useful commands', () => {
  const f = fixture();
  f.host.terminal.rows = 24;
  const lines = f.screen.render(80);
  const text = plain(lines);
  assert.ok(lines.length <= 24, 'the normal summary fits a standard 80x24 terminal');
  for (const heading of ['Overview', 'Terminal & capability', 'Preferences', 'Commands · after closing']) assert.ok(text.includes(heading));
  assert.match(text, /Renderer\s+On · rich Markdown/);
  assert.match(text, /Math now\s+Images when ready · inline \+ display/);
  assert.match(text, /Pending or unsupported formulas retain text/);
  assert.match(text, /Ghostty · regular TUI/);
  assert.match(text, /Pi images\s+On · terminal.showImages/);
  assert.match(text, /\/rich-markdown setup/);
  assert.match(text, /\/rich-markdown demo math/);
  assert.match(text, /d diagnostics/);
  assert.doesNotMatch(text, /MathJax|Last job|Completed|Failed jobs/);
  assert.equal(f.reads, 1);
});

test('effective math never advertises images while off, unavailable, text-selected or image-disabled', () => {
  for (const [overrides, renderer, reason] of [
    [{ enabled: false }, /Off · native Pi/, /Rich Markdown is off/],
    [{ adapterReady: false, startupError: 'Unsupported Pi API.' }, /Unavailable · on requested/, /Unsupported Pi API/],
    [{ mathPreference: 'unicode' }, /On · rich Markdown/, /Text math was explicitly selected/],
    [{ showImages: false }, /On · rich Markdown/, /Pi images are off/],
    [{ showImages: undefined }, /On · rich Markdown/, /Pi image preference is unavailable/],
    [{ math: undefined }, /On · rich Markdown/, /math worker is unavailable/],
  ]) {
    const f = fixture(state(overrides));
    const text = allText(f.screen);
    assert.match(text, renderer);
    assert.match(text, reason);
    assert.doesNotMatch(text, /Math now\s+Images/);
    assert.match(text, /Capability\s+Inline \+ display images/, 'potential capability remains separately labeled');
  }
  // The existing guideline is gated by settings/context/enabled, not adapter
  // installation. The status must not claim to change that behavior.
  const failed = allText(fixture(state({ adapterReady: false })).screen);
  assert.match(failed, /LaTeX prompt\s+On · guideline for future TUI turns/);
  const off = allText(fixture(state({ enabled: false })).screen);
  assert.match(off, /LaTeX prompt\s+On · not applied while off\/uninitialized/);
});

test('terminal fallbacks explain Apple Terminal, tmux, unknown detection and fullscreen iTerm2', () => {
  for (const [input, reason] of [
    [{ env: { TERM_PROGRAM: 'Apple_Terminal' }, protocol: null }, /Apple Terminal has no image protocol/],
    [{ env: { TERM_PROGRAM: 'Ghostty', TMUX: 'fixture' } }, /under tmux\/screen/],
    [{ env: { TERM_PROGRAM: 'Unknown' }, protocol: null }, /did not detect/],
    [{ env: { TERM_PROGRAM: 'iTerm.app' }, protocol: 'iterm2', fullscreen: true }, /fullscreen/],
  ]) {
    const text = allText(fixture(state({ terminal: report(input) })).screen);
    assert.match(text, /Math now\s+Text only/);
    assert.match(text, reason);
    assert.match(text, /Capability\s+Text only on this terminal path/);
  }
  for (const protocol of ['kitty', 'iterm2']) {
    const text = allText(fixture(state({ terminal: report({ protocol, placeholders: false }) })).screen);
    assert.match(text, /Math now\s+Images when ready · display blocks only/);
    assert.match(text, /inline\/nested math uses text/);
  }
});

test('diagnostics distinguish zero, missing measurements and unavailable services', () => {
  const f = fixture();
  f.screen.handleInput('d');
  const text = allText(f.screen);
  assert.match(text, /Rich Markdown 0.0.5 · Pi 1.3.0/);
  assert.match(text, /9 × 18 px \(Pi value; may be a default\)/);
  assert.match(text, /Not started \(lazy\)/);
  assert.match(text, /Completed\s+0/);
  assert.match(text, /Pending\s+0 · queued \+ active/);
  assert.match(text, /Failed jobs\s+0/);
  assert.match(text, /Last job\s+Not measured/);
  assert.doesNotMatch(text, /Not measured ms/);
  assert.match(text, /Images\s+0/);
  assert.match(text, /Encoded size\s+0 KiB/);
  assert.match(text, /not end-to-end display latency/);
  assert.match(text, /\/rich-markdown images on\|off \(reloads Pi\)/);
  f.setState(state({ math: { ...state().math, lastJobMs: 0 }, images: { images: 1, bytes: 10 } }));
  assert.match(allText(f.screen), /Last job\s+0 ms/);
  assert.match(allText(f.screen), /Encoded size\s+<1 KiB/);
  f.setState(state({ math: undefined, thumbnails: undefined, images: undefined,
    terminal: { ...report(), cell: { widthPx: 0, heightPx: NaN } } }));
  const missing = allText(f.screen);
  assert.match(missing, /Cell size\s+Unavailable/);
  assert.match(missing, /Completed\s+Unavailable/);
  assert.match(missing, /Images\s+Unavailable/);
  assert.match(missing, /Last job\s+Not measured/);
  assert.doesNotMatch(missing, /(?:Completed|Images|Pending)\s+0/);
});

test('worker failure stays visible in the summary without denying retained cached images', () => {
  const f = fixture(state({ math: { ...state().math, disabled: true }, images: { images: 2, bytes: 2048 } }));
  assert.match(allText(f.screen), /Text fallback; cached images may remain/);
  assert.match(allText(f.screen), /Math worker stopped after failures. \/reload retries/);
  f.screen.handleInput('d');
  assert.match(allText(f.screen), /Images\s+2/);
  assert.match(allText(f.screen), /not proof of current rendering/);
});

test('Unicode widths, unbroken values, control data, resize and very short terminals stay bounded', () => {
  const f = fixture(state({ adapterReady: false,
    startupError: 'Synthetic 中文 e\u0301 👩‍💻 ' + '界'.repeat(120) + '\x1b[2J\x1b]0;do-not-set-title\x07\nnext',
    terminal: { ...report(), program: '终端 🧪 e\u0301\t\x1b[31mSynthetic\x1b[0m' } }));
  for (const details of [false, true]) {
    if (details) f.screen.handleInput('d');
    for (const width of [0, 1, 2, 8, 17, 20, 32, 50, 80, 120]) {
      for (const height of [1, 2, 3, 6, 7, 12, 24, 50]) {
        f.host.terminal.rows = height;
        f.screen.handleInput(keys.end);
        f.screen.invalidate();
        const lines = f.screen.render(width);
        assert.ok(lines.length <= height, `height ${height}, width ${width}`);
        assert.ok(lines.every(line => tui.visibleWidth(line) <= width), `width ${width}`);
        assert.ok(lines.every(line => !line.includes('\n') && !line.includes('\t')));
        assert.doesNotMatch(lines.join(''), /\x1b\[2J|\x1b\]0;|\x1b_G|\u{10eeee}/u);
      }
    }
  }
  f.host.terminal.rows = 40;
  assert.match(allText(f.screen), /Synthetic 中文 é 👩‍💻/);
});

test('navigation, detail reset, custom keybindings and close/disposal use the host callbacks', () => {
  const f = fixture(state(), { 'tui.select.cancel': 'ctrl+x', 'tui.select.up': 'k', 'tui.select.down': 'j' });
  f.host.terminal.rows = 10;
  const top = plain(f.screen.render(80));
  assert.match(top, /ctrl\+x close/);
  assert.match(top, /k\/j scroll/);
  f.screen.handleInput('j');
  assert.notEqual(plain(f.screen.render(80)), top);
  f.screen.handleInput('k');
  assert.equal(plain(f.screen.render(80)), top);
  f.screen.handleInput(keys.pageDown);
  assert.notEqual(plain(f.screen.render(80)), top);
  f.screen.handleInput(keys.pageUp);
  assert.equal(plain(f.screen.render(80)), top);
  f.screen.handleInput(keys.end);
  assert.match(plain(f.screen.render(80)), /demo math/);
  f.screen.handleInput('d');
  assert.match(plain(f.screen.render(80)), /Runtime/);
  f.screen.handleInput('d');
  assert.equal(plain(f.screen.render(80)), top);
  f.screen.handleInput('ignored');
  assert.equal(f.closes, 0);
  assert.ok(f.repaints > 0);
  f.screen.handleInput('\x18');
  f.screen.handleInput('q');
  assert.equal(f.closes, 1, 'completion is idempotent');
  const before = f.repaints;
  f.screen.dispose();
  f.screen.handleInput('d');
  assert.equal(f.repaints, before);
  for (const key of ['\x1b', '\x03', '\r', 'q', '\x1b[113u']) {
    const fresh = fixture();
    fresh.screen.handleInput(key);
    assert.equal(fresh.closes, 1, JSON.stringify(key));
  }
});

test('theme changes repaint real SDK colors and full-width backgrounds without stale ANSI', async () => {
  const f = fixture();
  const first = f.screen.render(80);
  const cells = await renderedCells(first, 80);
  const background = cells[0][0].bg;
  assert.ok(cells.every(row => row.every(cell => !cell.bgDefault && cell.bg === background)));
  assert.notEqual(cells[1][2].fg, cells[2][2].fg, 'section headings and secondary labels use distinct theme roles');
  f.setTheme(light);
  f.screen.invalidate();
  const next = f.screen.render(80);
  assert.equal(plain(first), plain(next));
  assert.notDeepEqual(first, next);
  const lightCells = await renderedCells(next, 80);
  assert.notEqual(lightCells[0][0].bg, background);
  assert.ok(lightCells.every(row => row.every(cell => cell.bg === lightCells[0][0].bg)));
});

class Terminal {
  columns = 80;
  rows = 24;
  kittyProtocolActive = false;
  writes = [];
  start(input, resize) { this.input = input; this.resize = resize; }
  stop() {}
  async drainInput() {}
  write(value) { this.writes.push(value); }
  moveBy() {}
  hideCursor() {}
  showCursor() {}
  clearLine() {}
  clearFromCursor() {}
  clearScreen() {}
  setTitle() {}
  setProgress() {}
  setProgramStatus() {}
}

for (const mode of ['regular', 'fullscreen']) {
  test(`actual Pi ${mode} overlay survives resize, owns input, and restores focus after close`, t => {
    const oldCaps = tui.getCapabilities();
    tui.setCapabilities({ images: null, trueColor: true, hyperlinks: false });
    const terminal = new Terminal();
    const host = mode === 'regular' ? new tui.TuiMainScreen(terminal, false, tmpdir()) : new tui.TuiAltScreen(terminal, false, tmpdir());
    let underlyingInputs = 0;
    const underlying = { render: () => ['Underlying transcript'], invalidate() {}, handleInput() { underlyingInputs++; } };
    host.addChild(underlying);
    host.setFocus(underlying);
    host.start();
    let handle;
    let closes = 0;
    const screen = createStatusScreen(tui, { host, theme: () => dark, keybindings: new KeybindingsManager(),
      read: () => state({ mode }), done() { closes++; handle.hide(); screen.dispose(); } });
    // This handle is owned by the direct TUI test, not by ctx.ui.custom().
    handle = host.showOverlay(screen, { anchor: 'center', width: 86, maxHeight: '100%' });
    t.after(() => { host.stop(); tui.setCapabilities(oldCaps); });
    host.renderNow(true);
    assert.equal(handle.isFocused(), true);
    assert.match(terminal.writes.join(''), /Rich Markdown/);
    terminal.input('d');
    host.renderNow();
    assert.equal(underlyingInputs, 0);
    assert.match(terminal.writes.join(''), /Diagnostics/);
    for (const [columns, rows] of [[32, 8], [20, 3], [100, 40], [50, 15]]) {
      terminal.columns = columns;
      terminal.rows = rows;
      terminal.resize();
      host.invalidate();
      host.renderNow(true);
      const bounds = handle.getBounds();
      assert.ok(bounds.width <= columns && bounds.height <= rows);
      terminal.input(keys.pageDown);
      host.renderNow();
      assert.equal(handle.isFocused(), true);
    }
    terminal.input('\x1b');
    host.renderNow();
    assert.equal(closes, 1);
    assert.equal(host.hasOverlay(), false);
    terminal.input('x');
    assert.equal(underlyingInputs, 1);
  });
}
