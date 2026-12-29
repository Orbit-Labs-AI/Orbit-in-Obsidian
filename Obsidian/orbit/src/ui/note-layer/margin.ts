import { BlockType, ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import type { End, Life } from "../life.ts";
import type { Places } from "../parts/margin/layout.ts";
import type { MarginLines } from "../parts/margin/margin.ts";

class EditorLines implements MarginLines {
  readonly places: Places;
  readonly #view: EditorView;
  readonly #width: (root: Element) => number | null;
  readonly #moved = new Set<() => void>();
  constructor(view: EditorView, places: Places, width: (root: Element) => number | null) {
    this.#view = view; this.places = places; this.#width = width;
  }
  get scroller() { return this.#view.scrollDOM; }
  get text() { return this.#view.contentDOM; }
  width() { return this.#width(this.#view.dom.closest(".markdown-source-view") ?? this.#view.dom); }
  topOf(at: number) {
    const view = this.#view, { doc } = view.state, pos = Math.min(at, doc.length), whole = view.lineBlockAt(pos);
    const block = Array.isArray(whole.type) ? whole.type.find(({ from, to }) => from <= pos && pos <= to) ?? whole : whole;
    if (block.type === BlockType.Text && doc.lineAt(pos).from > block.from) return null;
    const { scrollTop } = view.scrollDOM, box = view.scrollDOM.getBoundingClientRect().top;
    const row = pos >= view.viewport.from && pos <= view.viewport.to ? view.coordsAtPos(pos, 1) : null;
    return (row ? row.top : view.documentTop + block.top) - box + scrollTop;
  }
  soon(read: () => () => void) { this.#view.requestMeasure({ key: this, read, write: write => write() }); }
  onMoved(run: () => void): End { this.#moved.add(run); return () => { this.#moved.delete(run); }; }
  hear({ changes, docChanged, heightChanged, viewportChanged, geometryChanged, state: { doc } }: ViewUpdate) {
    let beside = false;
    if (docChanged) {
      this.places.move(at => changes.mapPos(at, 1));
      changes.iterChangedRanges((_, __, from, to) => { beside ||= this.places.within(doc.lineAt(from).from, doc.lineAt(to).to); });
    }
    if (heightChanged || viewportChanged || beside || geometryChanged && !docChanged) for (const run of this.#moved) run();
  }
}

export function editorMargins(textWidth: (root: Element) => number | null) {
  const editors = new Map<EditorView, EditorLines>();
  const extension = ViewPlugin.define(view => ({ update: update => editors.get(view)?.hear(update) }));
  const attach = (editor: unknown, places: Places, life: Life): MarginLines | null => {
    const view = editor as EditorView | undefined;
    if (!view?.scrollDOM) return null;
    const next = new EditorLines(view, places, textWidth);
    editors.set(view, next);
    life.own(() => { editors.delete(view); });
    return next;
  };
  return { extension, attach };
}
