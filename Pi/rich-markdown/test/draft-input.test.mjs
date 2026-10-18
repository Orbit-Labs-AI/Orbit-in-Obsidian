import assert from 'node:assert/strict';
import { test } from 'node:test';
import { tmpdir } from 'node:os';
import { stripVTControlCharacters as strip } from 'node:util';
import { installDraftInput } from '../src/draft-input.ts';
import { draftImageLines } from '../src/draft.ts';
import { tui, sdk, sdkFile } from './host.mjs';

const { KeybindingsManager } = await import(sdkFile('core/keybindings.js').href);
const theme = { borderColor: text => text, selectList: Object.fromEntries(
  ['selectedPrefix', 'selectedText', 'description', 'scrollInfo', 'noMatch'].map(key => [key, text => text])) };
const longPath = '/synthetic/' + 'long-directory/'.repeat(14) + '截图.png';
const plain = editor => editor.render(40).map(line => strip(line).replace(/\x1b_[^\x07]*\x07/g, '')).join('\n');
class Terminal {
  columns = 40; rows = 24; writes = []; kittyProtocolActive = false;
  start(input, resize) { this.input = input; this.resize = resize; }
  stop() {} async drainInput() {} write(value) { this.writes.push(value); }
  moveBy() {} hideCursor() {} showCursor() {} clearLine() {} clearFromCursor() {} clearScreen() {}
  setTitle() {} setProgress() {} setProgramStatus() {}
}
function fixture(t, host = { terminal: new Terminal(), requestRender() {} }) {
  let enabled = true;
  const original = sdk.CustomEditor.prototype.layoutText;
  const adapter = installDraftInput(sdk.CustomEditor, tui, '1.3.0', () => enabled,
    text => `\x1b[2m${text}\x1b[22m`);
  const editor = new sdk.CustomEditor(host, theme, new KeybindingsManager());
  editor.focused = true;
  t.after(() => { adapter.dispose(); assert.equal(sdk.CustomEditor.prototype.layoutText, original); });
  return { editor, adapter, set enabled(value) { enabled = value; } };
}

test('standalone image line mapping preserves source positions, code, math, commands and the four-image bound', () => {
  const source = '[id]: ./ref.png\n\n# Heading\n\n./one.png\n\n```sh\n./literal.png\n```\n\n./two.png\n\n`before\n./literal.png\nafter`';
  assert.deepEqual([...draftImageLines(source)], [[4, ['./one.png']], [10, ['./two.png']]]);
  assert.equal(draftImageLines('$$\n./math.png\n$$').size, 0);
  assert.equal(draftImageLines('!echo\n./shell.png').size, 0);
  assert.equal(draftImageLines('/command\n./command.png').size, 0);
  assert.equal(draftImageLines('![plot](./plot.png)').size, 0, 'Markdown image syntax remains editable source');
  assert.equal(draftImageLines('x'.repeat(16_385)).size, 0);
  assert.deepEqual([...draftImageLines('a.png\nb.png\nc.png\nd.png\ne.png').keys()], [0, 1, 2, 3]);
});

test('a wrapped path becomes one compact native-editor row without changing source or the IME marker', t => {
  const { editor } = fixture(t);
  editor.setText(longPath);
  const before = { text: editor.getText(), lines: editor.getLines(), cursor: editor.getCursor() };
  const rows = editor.render(40);
  assert.equal(rows.length, 3, 'native borders surround one image label');
  assert.match(rows.map(strip).join('\n'), /\[Image · 截图.png\]/u);
  assert.doesNotMatch(rows.map(strip).join('\n'), /long-directory|synthetic|more/);
  assert.equal(rows.join('').split(tui.CURSOR_MARKER).length - 1, 1);
  assert.deepEqual({ text: editor.getText(), lines: editor.getLines(), cursor: editor.getCursor() }, before);
  assert.equal(editor.getExpandedText(), longPath);
  assert.ok(rows.every(row => tui.visibleWidth(row) <= 40));
});

test('Left/Home and a mouse click reveal the exact path; End compacts it again', t => {
  const { editor } = fixture(t);
  editor.setText(longPath); editor.render(40);
  editor.handleInput('\x1b[D');
  assert.doesNotMatch(plain(editor), /\[Image ·/u);
  assert.equal(editor.getCursor().col, longPath.length - 1);
  editor.handleInput('\x05');
  assert.match(plain(editor), /\[Image ·/u);
  editor.handleInput('\x01');
  assert.match(plain(editor), /\/synthetic\//);
  assert.equal(editor.getCursor().col, 0);
  editor.handleInput('\x05'); editor.render(40);
  editor.handleMouse({ type: 'click', button: 'left', x: 2, y: 1, width: 40, height: 3 });
  assert.equal(editor.getCursor().col, 2);
  assert.doesNotMatch(plain(editor), /\[Image ·/u);
  assert.equal(editor.getText(), longPath);
});

test('native mouse and vertical navigation keep ordinary rows aligned with compact paths', t => {
  const { editor } = fixture(t);
  editor.setText(`Before\n${longPath}\nAfter`);
  assert.equal(editor.render(40).length, 5);
  editor.handleMouse({ type: 'click', button: 'left', x: 3, y: 3, width: 40, height: 5 });
  assert.deepEqual(editor.getCursor(), { line: 2, col: 3 });
  editor.handleInput('\x1b[A'); editor.render(40);
  assert.equal(editor.getCursor().line, 1);
  assert.doesNotMatch(plain(editor), /\[Image ·/u, 'moving into the path reveals source');
  editor.handleInput('\x05'); editor.render(40);
  editor.handleInput('\x1b[B');
  assert.equal(editor.getCursor().line, 2);
  assert.equal(editor.getText(), `Before\n${longPath}\nAfter`);
});

test('input, atomic insertion undo, paste expansion, submit and history remain native', t => {
  const { editor } = fixture(t);
  editor.insertTextAtCursor(longPath);
  assert.match(plain(editor), /\[Image ·/u);
  editor.handleInput('\x1f'); // Native Ctrl+- undo.
  assert.equal(editor.getText(), '');
  editor.insertTextAtCursor(longPath);
  let submitted;
  editor.onSubmit = text => { submitted = text; };
  editor.handleInput('\r');
  assert.equal(submitted, longPath);
  assert.equal(editor.getText(), '');
  editor.addToHistory(longPath); editor.handleInput('\x1b[A');
  assert.equal(editor.getText(), longPath);
  assert.equal(editor.getCursor().col, 0, 'native history places the cursor at the start');
  assert.doesNotMatch(plain(editor), /\[Image ·/u);
  editor.handleInput('\x05');
  assert.match(plain(editor), /\[Image ·/u);
  editor.setText('');
  editor.handleInput('\x1b[200~' + 'synthetic paste\n'.repeat(30) + '\x1b[201~');
  const pasteText = editor.getExpandedText();
  editor.render(40);
  assert.equal(editor.getExpandedText(), pasteText);
  assert.match(editor.getText(), /\[paste #/);
  editor.handleInput('\r');
  assert.equal(submitted, pasteText.trim());
});

test('Unicode, multiple images, padding, focus and tiny widths stay within the native viewport', t => {
  const { editor } = fixture(t);
  for (const source of [longPath, `"${longPath}" ./another.png`, './' + '😀'.repeat(150) + '.png']) {
    editor.setText(source);
    for (const padding of [0, 1, 3]) for (const width of [1, 2, 3, 8, 20, 80]) {
      editor.setPaddingX(padding);
      const rows = editor.render(width);
      assert.ok(rows.every(row => tui.visibleWidth(row) <= width), `width=${width}, padding=${padding}`);
      assert.equal(rows.join('').split(tui.CURSOR_MARKER).length - 1, 1);
      assert.equal(editor.getText(), source);
    }
  }
  editor.focused = false;
  assert.ok(!editor.render(40).join('').includes(tui.CURSOR_MARKER));
});

test('off, code literals, custom editors and autocomplete retain native rendering', t => {
  const f = fixture(t);
  f.editor.setText(longPath);
  assert.match(plain(f.editor), /\[Image ·/u);
  f.enabled = false;
  assert.doesNotMatch(plain(f.editor), /\[Image ·/u);
  f.enabled = true;
  f.editor.setText(`\`\`\`\n${longPath}\n\`\`\``);
  assert.doesNotMatch(plain(f.editor), /\[Image ·/u);
  f.editor.setText(longPath);
  f.editor.isShowingAutocomplete = () => true;
  assert.doesNotMatch(plain(f.editor), /\[Image ·/u);
  class ExistingEditor extends sdk.CustomEditor {}
  const custom = new ExistingEditor({ terminal: new Terminal() }, theme, new KeybindingsManager());
  custom.setText(longPath);
  assert.doesNotMatch(plain(custom), /\[Image ·/u);
  assert.equal(custom.getText(), longPath);
});

test('version and competing overrides fail closed, and disposal preserves later owners', t => {
  const prototype = sdk.CustomEditor.prototype;
  const originalLayout = prototype.layoutText, originalVisual = prototype.buildVisualLineMap;
  const mismatch = installDraftInput(sdk.CustomEditor, tui, '1.3.1', () => true, text => text);
  assert.equal(prototype.layoutText, originalLayout); mismatch.dispose();
  const first = installDraftInput(sdk.CustomEditor, tui, '1.3.0', () => true, text => text);
  t.after(() => { first.dispose(); Reflect.deleteProperty(prototype, 'layoutText'); });
  const wrapper = prototype.layoutText;
  const second = installDraftInput(sdk.CustomEditor, tui, '1.3.0', () => true, text => text);
  assert.equal(prototype.layoutText, wrapper); second.dispose();
  assert.equal(prototype.layoutText, wrapper);
  const later = function (width) { return wrapper.call(this, width); };
  prototype.layoutText = later;
  first.dispose(); first.dispose();
  assert.equal(prototype.layoutText, later);
  assert.equal(prototype.buildVisualLineMap, originalVisual);
  const editor = new sdk.CustomEditor({ terminal: new Terminal() }, theme, new KeybindingsManager());
  editor.setText(longPath);
  assert.doesNotMatch(plain(editor), /\[Image ·/u, 'a disposed wrapper is inert even if another owner retains it');
});

for (const fullscreen of [false, true]) test(`compact image rows redraw through the real ${fullscreen ? 'fullscreen' : 'regular'} TUI`, async t => {
  const terminal = new Terminal();
  const host = fullscreen ? new tui.TuiAltScreen(terminal, false, tmpdir()) : new tui.TuiMainScreen(terminal, false, tmpdir());
  const { editor } = fixture(t, host);
  if (fullscreen) host.setLayoutRoot(editor); else host.addChild(editor);
  host.setFocus(editor);
  t.after(() => host.stop());
  host.start();
  terminal.input(longPath);
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.match(strip(terminal.writes.join('')), /\[Image · 截图.png\]/u);
  assert.equal(editor.getText(), longPath);
  for (const width of [8, 20, 80]) {
    terminal.columns = width; terminal.resize(); host.renderNow(true);
    assert.ok(editor.render(width).every(row => tui.visibleWidth(row) <= width));
    assert.equal(editor.getText(), longPath);
  }
});
