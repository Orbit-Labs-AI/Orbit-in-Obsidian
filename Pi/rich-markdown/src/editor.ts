import type { CustomEditor } from '@earendil-works/pi-coding-agent';
import type { TuiMouseEvent, TuiMouseEventResult } from '@earendil-works/pi-tui';
import { MarkdownAssist, type EditPlan } from './editor-assist.ts';
import { hasMethods, hasWritableMethods } from './compatibility.ts';
import { editorBlocks, lineOffsets, sourcePosition, type EditorBlock } from './editor-document.ts';

type Tui = typeof import('@earendil-works/pi-tui');
type VisualLine = { logicalLine: number; startCol: number; length: number };
type LayoutLine = { text: string; hasCursor: boolean; cursorPos?: number };
// This is a shape/ownership-guarded compatibility surface, not a public API.
// No live source/state projection is ever swapped into the editor.
interface NativeEditor {
  state: { lines: string[]; cursorLine: number; cursorCol: number };
  pastes: Map<number, string>;
  lastWidth: number;
  scrollOffset: number;
  renderedVisibleLineCount: number;
  isInPaste: boolean;
  jumpMode: string | null;
  lastAction: string | null;
  preferredVisualCol: number | null;
  tui: { requestRender(): void };
  onChange?: (text: string) => void;
  getText(): string;
  getCursor(): { line: number; col: number };
  getPaddingX(): number;
  isShowingAutocomplete(): boolean;
  render(width: number): readonly string[];
  handleInput(data: string): void;
  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined;
  layoutText(width: number): LayoutLine[];
  buildVisualLineMap(width: number): VisualLine[];
  moveToVisualLine(lines: VisualLine[], current: number, target: number): void;
  segment(text: string, mode: 'grapheme'): Iterable<{ index: number; segment: string }>;
  setCursorCol(col: number): void;
  cancelAutocomplete(): void;
  pushUndoSnapshot(): void;
  exitHistoryBrowsing(): void;
  setText(text: string): void;
  insertTextAtCursor(text: string): void;
  invalidate(): void;
}
interface Row { layout: LayoutLine; visual: VisualLine; block?: EditorBlock }
interface Frame { key: string; source: string; rows: Row[] }
export interface RichInputOptions {
  enabled(): boolean;
  assist(): boolean;
  /** False for ANY existing custom editor factory, even one returning CustomEditor. */
  nativeEditor(): boolean;
  begin(signature: string): void;
  render(source: string, width: number): string[];
  clear(): void;
  invalidate(): void;
}

/** Keep the actual native editor, undo stack, paste registry and app shortcuts.
 * Only the default editor gets projected layout, hit-testing and local assists.
 * Edits are explicit native transactions; rendering never writes source. */
export function installRichInput(Editor: typeof CustomEditor, tui: Tui, _version: string, options: RichInputOptions) {
  const unavailable = { ready: false, invalidate() {}, dispose() {} };
  if (!Editor?.prototype || !tui.Editor?.prototype || !hasMethods(tui, ['visibleWidth', 'stripTerminalSequences',
    'sliceByColumn', 'truncateToWidth', 'getCellDimensions', 'getCapabilities', 'getTerminalColorMode',
    'getKeybindings', 'isKeyRelease', 'matchesKey', 'decodeKittyPrintable']) || !tui.TUI_KEYBINDINGS) return unavailable;
  // SAFETY: CustomEditor inherits from tui.Editor; every method on NativeEditor is verified via hasMethods/hasWritableMethods below before patching.
  const prototype = Editor.prototype as unknown as NativeEditor;
  // SAFETY: tui.Editor.prototype exposes the internal editor methods verified immediately below before wrapping.
  const native = tui.Editor.prototype as unknown as NativeEditor;
  const names = ['layoutText', 'buildVisualLineMap', 'moveToVisualLine', 'handleMouse', 'invalidate', 'setText', 'insertTextAtCursor'] as const;
  const original = Object.fromEntries(names.map(name => [name, prototype[name]])) as Pick<NativeEditor, typeof names[number]>;
  const input = native.handleInput;
  let disposed = false, epoch = 0, active = false;
  let records = new WeakMap<NativeEditor, { assist: MarkdownAssist; frame?: Frame }>();
  if (!Object.isExtensible(prototype) ||
      names.some(name => Object.hasOwn(prototype, name) || prototype[name] !== native[name] || typeof native[name] !== 'function') ||
      !hasWritableMethods(native, ['handleInput']) ||
      !hasMethods(native, ['render', 'getPaddingX', 'isShowingAutocomplete', 'getText', 'getCursor', 'segment',
        'setCursorCol', 'cancelAutocomplete', 'pushUndoSnapshot', 'exitHistoryBrowsing'])) return unavailable;

  function record(editor: NativeEditor) {
    let value = records.get(editor);
    if (!value) { value = { assist: new MarkdownAssist() }; records.set(editor, value); }
    return value;
  }
  function ownsEditor(editor: NativeEditor) {
    return Object.getPrototypeOf(editor) === prototype && editor.render === native.render &&
      Array.isArray(editor.state?.lines) && editor.pastes instanceof Map;
  }
  function ownsHooks() {
    return !disposed && native.handleInput === wrappedInput && names.every(name => prototype[name] === wrappers[name]);
  }
  function eligible(editor: NativeEditor) {
    return ownsHooks() && options.enabled() && options.nativeEditor() && ownsEditor(editor);
  }
  function clear() { if (active) { active = false; epoch++; options.clear(); } }
  function clean(row: string, width: number) {
    // In-field links are edited by clicking, not opened by terminal OSC 8 handling.
    const text = row.replace(/\x1b\]8;[^\x07\x1b]*(?:\x07|\x1b\\)/g, '');
    const columns = Math.min(width, tui.visibleWidth(tui.stripTerminalSequences(text).trimEnd()));
    return tui.sliceByColumn(text, 0, columns, true) + '\x1b[0m';
  }
  function frame(editor: NativeEditor, width: number): Frame | undefined {
    // A separate custom/overlay editor must not clear the main editor's pixels.
    if (!ownsEditor(editor)) return;
    if (!eligible(editor) || editor.isShowingAutocomplete()) { clear(); return; }
    const source = editor.getText(), cursor = editor.getCursor(), cells = tui.getCellDimensions();
    const signature = JSON.stringify([source, cursor.line, cursor.col, width,
      cells.widthPx, cells.heightPx, tui.getCapabilities().images, tui.getTerminalColorMode()]);
    const state = record(editor), key = `${epoch}:${signature}`;
    if (state.frame?.key === key) return state.frame;
    let blocks: EditorBlock[] | undefined;
    try { blocks = editorBlocks(source); } catch { /* Uncertain parsing stays native. */ }
    if (!blocks) { clear(); return; }
    active = true;
    options.begin(signature);
    const starts = lineOffsets(editor.state.lines), offset = starts[cursor.line] + cursor.col;
    // Pi 1.3.0/1.4.0 recursively wrap a single wide grapheme at width=1. Calculate
    // literal rows at >=2, then bound their display without altering source.
    const safeWidth = Math.max(2, width);
    const raw = original.layoutText.call(editor, safeWidth);
    const map = original.buildVisualLineMap.call(editor, safeWidth);
    if (raw.length !== map.length) { clear(); return; }
    const rows: Row[] = [];
    let nativeIndex = 0;
    for (const block of blocks) {
      const first = nativeIndex;
      while (nativeIndex < map.length && map[nativeIndex].logicalLine <= block.last) nativeIndex++;
      let rendered: string[] | undefined;
      const hasCursor = offset === block.end;
      if (width >= 2 && !block.literal && block.source.trim() && !/\[(?:paste|Image) #\d+(?: |\])/.test(block.source) &&
          !(offset >= block.start && offset < block.end)) {
        try {
          const available = Math.max(1, width - (hasCursor ? 1 : 0));
          const lines = options.render(block.renderSource ?? block.source, available);
          if (lines.length > 0 && lines.length <= 256 && lines.every(line => tui.visibleWidth(line) <= available &&
              !/\x1b_G|\x1b\]1337;/.test(line))) rendered = lines.map(line => clean(line, available));
        } catch { /* Source is always the lossless fallback. */ }
      }
      if (rendered) {
        for (const [index, text] of rendered.entries()) {
          const last = index === rendered.length - 1;
          const position = sourcePosition(editor.state.lines, last ? block.end : block.start);
          rows.push({ block, layout: { text, hasCursor: hasCursor && last,
            ...(hasCursor && last ? { cursorPos: text.length } : {}) },
          visual: { logicalLine: position.line, startCol: position.col, length: 0 } });
        }
      } else for (let index = first; index < nativeIndex; index++) {
        let layout = raw[index];
        if (width < 2) layout = layout.hasCursor ? { text: '', hasCursor: true, cursorPos: 0 } :
          { text: tui.truncateToWidth(layout.text, width, '…'), hasCursor: false };
        rows.push({ layout, visual: map[index] });
      }
    }
    if (!rows.length || rows.filter(row => row.layout.hasCursor).length !== 1) { clear(); return; }
    return state.frame = { key, source, rows };
  }
  function positionCursor(editor: NativeEditor, offset: number) {
    const next = sourcePosition(editor.state.lines, offset);
    const segments = [...editor.segment(editor.state.lines[next.line], 'grapheme')];
    const containing = segments.find(segment => segment.index < next.col && segment.index + segment.segment.length > next.col);
    editor.state.cursorLine = next.line;
    editor.setCursorCol(containing?.index ?? next.col);
    editor.lastAction = null;
  }
  function positionAndExitHistory(editor: NativeEditor, offset: number) {
    positionCursor(editor, offset);
    editor.exitHistoryBrowsing();
  }
  function boundary(editor: NativeEditor, source: string, offset: number) {
    if (!Number.isInteger(offset) || offset < 0 || offset > source.length) return false;
    const lines = source.split('\n'), point = sourcePosition(lines, offset);
    return ![...editor.segment(lines[point.line], 'grapheme')].some(segment =>
      segment.index < point.col && segment.index + segment.segment.length > point.col);
  }
  function apply(editor: NativeEditor, source: string, plan: EditPlan) {
    if (plan.start > plan.end || !boundary(editor, source, plan.start) || !boundary(editor, source, plan.end)) return false;
    const next = source.slice(0, plan.start) + plan.insert + source.slice(plan.end);
    if (next.length > 16_384 || !boundary(editor, next, plan.cursor)) return false;
    editor.cancelAutocomplete();
    if (next !== source) editor.pushUndoSnapshot();
    editor.lastAction = null;
    editor.exitHistoryBrowsing();
    if (next !== source) editor.state.lines = next.split('\n');
    positionCursor(editor, plan.cursor);
    if (next !== source) editor.onChange?.(editor.getText());
    editor.tui.requestRender();
    return true;
  }
  function wrappedInput(this: NativeEditor, data: string) {
    // This wrapper runs AFTER CustomEditor's extension/application shortcuts.
    // Never consume paste envelopes, key releases, composition batches, jump
    // targets, native completion choices or a terminal's submit workaround.
    if (!eligible(this)) { records.get(this)?.assist.reset(); return input.call(this, data); }
    const assistant = record(this).assist;
    const kb = tui.getKeybindings();
    let key: string | undefined;
    if (options.assist() && !this.isInPaste && !data.includes('\x1b[200~') && !tui.isKeyRelease(data) &&
        this.jumpMode === null && !this.isShowingAutocomplete()) {
      const matches = (actions: (keyof typeof tui.TUI_KEYBINDINGS)[]) => actions.some(action => kb.matches(data, action));
      // Follow native precedence when users assign the same key to actions.
      const beforeTab = matches(['tui.input.copy', 'tui.editor.undo']);
      const beforeDelete = matches(['tui.editor.deleteToLineEnd', 'tui.editor.deleteToLineStart',
        'tui.editor.deleteWordBackward', 'tui.editor.deleteWordForward']);
      const beforeNewline = matches(['tui.editor.deleteCharForward', 'tui.editor.yank', 'tui.editor.yankPop',
        'tui.editor.historyPrevious', 'tui.editor.historyNext', 'tui.editor.cursorLineStart',
        'tui.editor.cursorLineEnd', 'tui.editor.cursorWordLeft', 'tui.editor.cursorWordRight']);
      if (beforeTab) { /* Native copy/undo wins, even over an assisted key. */ }
      else if (kb.matches(data, 'tui.input.tab')) key = 'tab';
      else if (beforeDelete) { /* Native deletion/kill-ring action. */ }
      else if (kb.matches(data, 'tui.editor.deleteCharBackward') || tui.matchesKey(data, 'shift+backspace')) key = 'backspace';
      else if (beforeNewline) { /* Native navigation/action. */ }
      else if (kb.matches(data, 'tui.input.newLine') || data === '\n') {
        const line = this.state.lines[this.state.cursorLine];
        if (line[this.state.cursorCol - 1] !== '\\') key = 'newline';
      } else if (!matches(Object.keys(tui.TUI_KEYBINDINGS) as (keyof typeof tui.TUI_KEYBINDINGS)[])) {
        const printable = tui.decodeKittyPrintable(data) ?? data;
        if ([...printable].length === 1 && !/[\x00-\x1f\x7f]/.test(printable)) key = printable;
      }
    }
    if (key !== undefined) {
      const source = this.getText(), cursor = this.getCursor();
      const offset = lineOffsets(this.state.lines)[cursor.line] + cursor.col;
      let plan: EditPlan | undefined;
      try { plan = assistant.plan(source, offset, key); } catch { assistant.reset(); }
      if (plan) {
        if (apply(this, source, plan)) return;
        assistant.reset();
      }
    } else assistant.reset();
    input.call(this, data);
  }
  function wrappedLayout(this: NativeEditor, width: number): LayoutLine[] {
    return frame(this, width)?.rows.map(row => row.layout) ?? original.layoutText.call(this, width);
  }
  function wrappedVisual(this: NativeEditor, width: number): VisualLine[] {
    return frame(this, width)?.rows.map(row => row.visual) ?? original.buildVisualLineMap.call(this, width);
  }
  function wrappedMove(this: NativeEditor, lines: VisualLine[], current: number, target: number) {
    const view = frame(this, this.lastWidth), row = view?.rows[target], previous = view?.rows[current];
    if (!row || !previous || (!row.block && !previous.block)) return original.moveToVisualLine.call(this, lines, current, target);
    record(this).assist.reset();
    if (row.block) {
      positionCursor(this, target > current ? row.block.start : Math.max(row.block.start, row.block.end - 1));
      return;
    }
    // Leaving a rendered block uses terminal columns, never hidden delimiter
    // lengths. Within source-only rows native sticky/paste navigation wins.
    const columns = this.preferredVisualCol ?? tui.visibleWidth(previous.layout.text.slice(0, previous.layout.cursorPos));
    const line = this.state.lines[row.visual.logicalLine];
    const chunk = line.slice(row.visual.startCol, row.visual.startCol + row.visual.length);
    let cells = 0, col = row.visual.startCol;
    for (const segment of this.segment(chunk, 'grapheme')) {
      if (cells + tui.visibleWidth(segment.segment) > columns) break;
      cells += tui.visibleWidth(segment.segment); col += segment.segment.length;
    }
    const next = view?.rows[target + 1]?.visual;
    if (next?.logicalLine === row.visual.logicalLine && col >= next.startCol) {
      col = [...this.segment(line.slice(0, col), 'grapheme')].at(-1)?.index ?? col;
    }
    positionCursor(this, lineOffsets(this.state.lines)[row.visual.logicalLine] + col);
    if (cells < columns) this.preferredVisualCol = columns;
  }
  function wrappedMouse(this: NativeEditor, event: TuiMouseEvent): TuiMouseEventResult | undefined {
    const view = frame(this, this.lastWidth);
    if (event.type === 'click' && event.button === 'left' && event.y > 0 && event.y <= this.renderedVisibleLineCount && view) {
      const row = view.rows[this.scrollOffset + event.y - 1];
      record(this).assist.reset();
      if (row?.block) { positionAndExitHistory(this, row.block.start); return { handled: true, focus: true }; }
    }
    return original.handleMouse.call(this, event);
  }
  function wrappedInvalidate(this: NativeEditor) {
    if (!disposed && eligible(this)) { epoch++; options.invalidate(); }
    original.invalidate.call(this);
  }
  function wrappedSetText(this: NativeEditor, text: string) { records.get(this)?.assist.reset(); original.setText.call(this, text); }
  function wrappedInsert(this: NativeEditor, text: string) { records.get(this)?.assist.reset(); original.insertTextAtCursor.call(this, text); }
  const wrappers = { layoutText: wrappedLayout, buildVisualLineMap: wrappedVisual, moveToVisualLine: wrappedMove,
    handleMouse: wrappedMouse, invalidate: wrappedInvalidate, setText: wrappedSetText, insertTextAtCursor: wrappedInsert };
  for (const name of names) Object.defineProperty(prototype, name, { value: wrappers[name], writable: true, configurable: true });
  native.handleInput = wrappedInput;
  return {
    get ready() { return ownsHooks(); },
    invalidate() { epoch++; },
    dispose() {
      if (disposed) return;
      disposed = true;
      clear();
      records = new WeakMap();
      if (native.handleInput === wrappedInput) native.handleInput = input;
      for (const name of names) if (prototype[name] === wrappers[name]) Reflect.deleteProperty(prototype, name);
    },
  };
}
