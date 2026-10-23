import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { KittyTransport } from '../src/kitty.ts';
import { installAdapter } from '../src/adapter.ts';
import { typesetCells } from '../src/math-worker.mjs';
import { tui, piVersion, plainTheme } from './host.mjs';
import { terminal as emulator, writeTerminal } from './terminal.mjs';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const settle = () => new Promise(resolve => setImmediate(resolve));

class Terminal {
  columns = 50;
  rows = 8;
  kittyProtocolActive = false;
  writes = [];
  start(input, resize) { this.input = input; this.resize = resize; }
  stop() {}
  async drainInput() {}
  write(text) { this.writes.push(text); }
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

test('reset before a queued flush cannot strand the replacement', async () => {
  const writes = [];
  const transport = new KittyTransport({ enabled: () => true, write: text => writes.push(text) });
  transport.transmit(1, PNG, 1, 1);
  transport.reset();
  transport.transmit(2, PNG, 1, 1);
  await settle();
  assert.ok(writes.some(text => text.includes('a=T') && text.includes('i=2,')));
  assert.ok(!writes.some(text => text.includes('a=T') && text.includes('i=1,')));
  transport.dispose();
});

test('pending image memory is bounded before flush and cached placements are never evicted', async () => {
  const writes = [];
  const transport = new KittyTransport({ enabled: () => true, write: text => writes.push(text) });
  let accepted = 0;
  for (let id = 1; id < 1000; id++) if (transport.transmit(id, PNG, 1, 1)) accepted++;
  assert.equal(accepted, 128);
  assert.equal(transport.status().images, 128);
  await settle();
  assert.ok(!writes.some(text => text.includes('a=d')));
  assert.ok(transport.transmit(1, PNG, 1, 1));
  transport.dispose();
});

test('SGR image IDs survive real ANSI wrapping and do not inject hidden/dim/inverse styling', async () => {
  const transport = new KittyTransport({ enabled: () => true, write() {} });
  const run = transport.placeholders(0x02080808, 4, 1)[0];
  const lines = tui.wrapTextWithAnsi(`prefix ${run} tail more words wrapping now`, 12);
  const term = emulator(12, lines.length + 1);
  try {
    await writeTerminal(term, lines.join('\r\n'));
    for (let row = 0; row < lines.length; row++) for (let column = 0; column < 12; column++) {
      const cell = term.buffer.active.getLine(row).getCell(column);
      assert.equal(Boolean(cell.isDim()), false);
      assert.equal(Boolean(cell.isInvisible()), false);
      assert.equal(Boolean(cell.isInverse()), false);
      assert.ok(cell.isBgDefault());
    }
    const sliced = tui.sliceByColumn(run, 1, 2);
    assert.match(sliced, /\x1b\[38;2;8;8;8m/);
    assert.doesNotMatch(sliced, /\x1b\[58;/);
  } finally { term.dispose(); transport.dispose(); }
});

for (const fullscreen of [false, true]) test(`real ${fullscreen ? 'fullscreen' : 'regular'} host preserves uploads through redraw, resume, scroll and resize`, async t => {
  const oldCaps = tui.getCapabilities();
  const oldCells = tui.getCellDimensions();
  tui.setCapabilities({ images: 'kitty', trueColor: true, hyperlinks: false });
  tui.setCellDimensions({ widthPx: 9, heightPx: 18 });
  const terminal = new Terminal();
  const originalWrite = terminal.write;
  const host = fullscreen ? new tui.TuiAltScreen(terminal, false, tmpdir()) : new tui.TuiMainScreen(terminal, false, tmpdir());
  const adapter = installAdapter(tui, piVersion, {
    enabled: () => true, images: () => true, placeholders: () => true,
    foreground: () => '#eeeeee', surface: () => host.mode,
    math: request => typesetCells({ ...request, ...request.cells }),
    warn: () => assert.fail('Unexpected renderer fallback'),
  });
  adapter.attachTerminal(terminal);
  const component = new tui.Markdown('Before $x_i$ after.\n\n$$\\frac{1}{2}$$\n\nTail', 0, 0, plainTheme);
  const content = new tui.Container();
  content.addChild(component);
  content.addChild(new tui.Text('End\nMore\nDone', 0, 0));
  const viewport = fullscreen ? new tui.ScrollView(content, { primary: true, follow: 'none', scrollbar: 'hidden' }) : undefined;
  if (viewport) host.setLayoutRoot(viewport); else host.addChild(content);
  t.after(() => {
    host.stop(); adapter.dispose(); tui.setCapabilities(oldCaps); tui.setCellDimensions(oldCells);
    assert.equal(terminal.write, originalWrite);
  });
  host.start();
  host.renderNow(true);
  await settle();
  const uploads = () => terminal.writes.filter(text => text.includes('a=T')).length;
  assert.ok(uploads() >= 2);
  const first = uploads();
  host.renderNow();
  await settle();
  assert.equal(uploads(), first, 'unchanged frames do not reupload');
  terminal.writes.length = 0;
  host.renderNow(true);
  await settle();
  assert.ok(uploads() >= 2, 'same-size forced redraw reuploads after host clear');
  const clear = terminal.writes.findIndex(text => text.includes('\x1b[2J'));
  const upload = terminal.writes.findIndex(text => text.includes('a=T'));
  assert.ok(clear >= 0 && upload > clear);
  host.stop();
  await settle();
  terminal.writes.length = 0;
  host.start(); host.renderNow(true);
  await settle();
  assert.ok(uploads() >= 2, 'external-editor/suspend stop/start recovers cached formulas');
  if (viewport) { viewport.scrollTo(2); host.renderNow(); await settle(); }
  terminal.columns = 30;
  terminal.rows = 6;
  host.invalidate(); host.renderNow(true);
  await settle();
  assert.ok(host.render(30).every(line => tui.visibleWidth(line) <= 30));
  const overlay = host.showOverlay(new tui.Text('Overlay', 0, 0), { width: 12 });
  host.renderNow(); overlay.hide(); host.renderNow();
  await settle();
  adapter.dispose();
  assert.equal(terminal.write, originalWrite);
  assert.ok(!component.render(30).join('').includes('\u{10eeee}'));
});
