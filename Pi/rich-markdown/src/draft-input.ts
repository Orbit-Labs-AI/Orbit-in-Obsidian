import type { CustomEditor } from '@earendil-works/pi-coding-agent';
import { draftImageLines, imageName } from './draft.ts';

type Tui = typeof import('@earendil-works/pi-tui');
type VisualLine = { logicalLine: number; startCol: number; length: number };
type LayoutLine = { text: string; hasCursor: boolean; cursorPos?: number };
// Private, read-only layout surface, guarded to the exact Pi 1.3.0 default editor.
// Source state, input handlers, paste storage and undo snapshots are never changed.
interface NativeEditor extends Pick<CustomEditor, 'getText' | 'getLines' | 'getCursor' | 'isShowingAutocomplete' | 'render'> {
  state: { lines: string[]; cursorLine: number; cursorCol: number };
  layoutText(width: number): LayoutLine[];
  buildVisualLineMap(width: number): VisualLine[];
}

export function installDraftInput(Editor: typeof CustomEditor, tui: Tui, version: string,
  enabled: () => boolean, color: (text: string) => string) {
  const prototype = Editor.prototype as unknown as NativeEditor;
  const native = tui.Editor.prototype as unknown as NativeEditor;
  const layout = prototype.layoutText, visual = prototype.buildVisualLineMap;
  let disposed = false;
  const cache = new WeakMap<NativeEditor, { source: string; images: Map<number, string[]> }>();
  // A competing editor/layout override wins. Never wrap its private methods.
  if (version !== '1.3.0' || !Object.isExtensible(prototype) ||
      Object.hasOwn(prototype, 'layoutText') || Object.hasOwn(prototype, 'buildVisualLineMap') ||
      layout !== native.layoutText || visual !== native.buildVisualLineMap ||
      typeof layout !== 'function' || typeof visual !== 'function') return { dispose() {} };

  function project(editor: NativeEditor, width: number) {
    if (disposed || !enabled() || Object.getPrototypeOf(editor) !== prototype ||
        editor.render !== native.render || editor.isShowingAutocomplete() ||
        !Array.isArray(editor.state?.lines)) return;
    const source = editor.getText();
    let entry = cache.get(editor);
    if (entry?.source !== source) {
      try { entry = { source, images: draftImageLines(source) }; }
      catch { entry = { source, images: new Map() }; }
      cache.set(editor, entry);
    }
    if (!entry.images.size) return;
    const lines = editor.getLines(), cursor = editor.getCursor(), compact = new Set<number>();
    let cursorCol = cursor.col;
    const labels = lines.map((line, index) => {
      const paths = entry.images.get(index);
      // Moving into a path (Left/Home or a click) exposes its exact editable source.
      if (!paths || (cursor.line === index && cursor.col < line.length)) return line;
      const active = cursor.line === index;
      const label = tui.truncateToWidth(`[Image · ${paths.map(imageName).join(', ')}]`,
        Math.max(0, width - (active ? 1 : 0)), '…');
      const text = color(label);
      if (active) cursorCol = text.length;
      compact.add(index);
      return text;
    });
    if (!compact.size) return;
    // Native helpers only read this detached projection. Never swap the live
    // editor's state, even transiently; native input always sees original text.
    const view = Object.create(editor) as NativeEditor;
    view.state = { lines: labels, cursorLine: cursor.line, cursorCol };
    return { view, compact, lines };
  }
  function wrappedLayout(this: NativeEditor, width: number): LayoutLine[] {
    return layout.call(project(this, width)?.view ?? this, width);
  }
  function wrappedVisual(this: NativeEditor, width: number): VisualLine[] {
    const projection = project(this, width);
    if (!projection) return visual.call(this, width);
    return visual.call(projection.view, width).map(row => projection.compact.has(row.logicalLine)
      // Navigation still addresses original source. Moving/clicking inside a
      // compact row reveals the source on the next native redraw.
      ? { logicalLine: row.logicalLine, startCol: 0, length: projection.lines[row.logicalLine].length }
      : row);
  }
  Object.defineProperties(prototype, {
    layoutText: { value: wrappedLayout, writable: true, configurable: true },
    buildVisualLineMap: { value: wrappedVisual, writable: true, configurable: true },
  });
  return {
    dispose() {
      disposed = true;
      // Do not remove an override installed by someone else after ours.
      if (prototype.layoutText === wrappedLayout) Reflect.deleteProperty(prototype, 'layoutText');
      if (prototype.buildVisualLineMap === wrappedVisual) Reflect.deleteProperty(prototype, 'buildVisualLineMap');
    },
  };
}
