import type { AskedPassage, AskedPassages } from "../../contracts/alphaino.ts";
import type { NoteMark, NoteMarkHost, NoteMarksCode } from "../../contracts/editor.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { find, spanOf, type Place } from "../../shared/markdown/place.ts";
import { drawnFrom } from "../../shared/markdown/shown.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { MarkdownTree, Span } from "../../shared/markdown/tree.ts";
import { h, Native, type Life, type Live, type Screens } from "../../ui/index.ts";

export const HIGHLIGHT_NAME = "orbit-asked-passage";
export const MARK_CLASS = "orbit-asked-passage";

const NOT_OF_THE_NOTE = "button, .internal-embed, .collapse-indicator, .code-block-flair, .orbit, mjx-container, mjx-assistive-mml, .mod-header, .mod-footer";
const SPACE = /\s/;

interface HighlightRegistryLike {
  get?(name: string): unknown;
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
}

interface HighlightCtorLike {
  new (...ranges: AbstractRange[]): unknown;
}

interface StaticRangeCtorLike {
  new (init: {
    readonly startContainer: Node;
    readonly startOffset: number;
    readonly endContainer: Node;
    readonly endOffset: number;
  }): AbstractRange;
}

interface HighlightWindow {
  readonly CSS?: { readonly highlights?: HighlightRegistryLike };
  readonly Highlight?: HighlightCtorLike;
  readonly StaticRange?: StaticRangeCtorLike;
}

const isHighlightWindow = (view: unknown): view is HighlightWindow =>
  typeof view === "object" && view !== null;

function viewOf(doc: Document): HighlightWindow | null {
  const view: unknown = doc.defaultView;
  return isHighlightWindow(view) ? view : null;
}

export function highlightRegistry(doc: Document): HighlightRegistryLike | null {
  return viewOf(doc)?.CSS?.highlights ?? null;
}

export function highlightCtor(doc: Document): HighlightCtorLike | null {
  return viewOf(doc)?.Highlight ?? null;
}

export function toStaticRange(doc: Document, range: Range): AbstractRange {
  const Ctor = viewOf(doc)?.StaticRange ?? null;
  if (Ctor) {
    try {
      return new Ctor({
        startContainer: range.startContainer,
        startOffset: range.startOffset,
        endContainer: range.endContainer,
        endOffset: range.endOffset,
      });
    } catch {
      return range.cloneRange();
    }
  }
  return range.cloneRange();
}

export function syncDocumentHighlights(doc: Document, ranges: readonly AbstractRange[]): void {
  const target = highlightRegistry(doc);
  if (!target) return;
  if (!ranges.length) {
    target.delete(HIGHLIGHT_NAME);
    return;
  }
  const Ctor = highlightCtor(doc);
  if (!Ctor) return;
  target.set(HIGHLIGHT_NAME, new Ctor(...ranges));
}

interface ResolvedSpan {
  readonly from: number;
  readonly to: number;
}

function resolveSpans(tree: MarkdownTree, passages: readonly AskedPassage[]): readonly ResolvedSpan[] {
  const length = tree.text.length;
  const seen = new Set<string>();
  const out: ResolvedSpan[] = [];
  for (const passage of passages) {
    const key = `${passage.path}\0${passage.place}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const found = find(tree, passage.place as Place);
    if (found.state !== "same" && found.state !== "changed") continue;
    const span = spanOf(tree, found.at);
    const from = Math.max(0, Math.min(length, span.from));
    const to = Math.max(from, Math.min(length, span.to));
    if (from < to) out.push({ from, to });
  }
  return out;
}

export function resolveMarks(text: string, passages: readonly AskedPassage[]): readonly NoteMark[] {
  if (!passages.length || !text.length) return [];
  const tree = parse(text);
  return resolveSpans(tree, passages).map((span, index) => ({
    id: `asked:${index}`,
    from: span.from,
    to: span.to,
    kind: "inline",
    tone: "accent",
    className: MARK_CLASS,
  }));
}

interface TextSegment {
  readonly node: Text;
  readonly start: number;
  readonly end: number;
}

function solidOf(text: string): { readonly chars: string; readonly positions: readonly number[] } {
  let chars = "";
  const positions: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (!SPACE.test(ch)) {
      chars += ch;
      positions.push(i);
    }
  }
  return { chars, positions };
}

function expectedSolid(tree: MarkdownTree, span: Span): string {
  let out = "";
  for (const block of tree.blocks(span.from, span.to)) {
    for (const shown of tree.shown(block)) {
      const from = Math.max(shown.from, span.from);
      const to = Math.min(shown.to, span.to);
      for (let i = from; i < to; i += 1) {
        const ch = tree.text[i]!;
        if (!SPACE.test(ch)) out += ch;
      }
    }
  }
  return out;
}

function locateSegment(segments: readonly TextSegment[], offset: number, endSide: boolean): { readonly node: Text; readonly offset: number } | null {
  for (const seg of segments) {
    if (endSide ? (offset > seg.start && offset <= seg.end) : (offset >= seg.start && offset < seg.end)) {
      return { node: seg.node, offset: offset - seg.start };
    }
  }
  return null;
}

export function findReadingRanges(root: HTMLElement, noteText: string, passages: readonly AskedPassage[]): readonly AbstractRange[] {
  if (!passages.length || !noteText.length) return [];
  const normalized = new FileText(noteText).text;
  const tree = parse(normalized);
  const spans = resolveSpans(tree, passages);
  if (!spans.length) return [];

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4);
  const segments: TextSegment[] = [];
  let drawing = "";
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (node.parentElement?.closest(NOT_OF_THE_NOTE)) continue;
    const value = node.data;
    if (!value) continue;
    segments.push({ node, start: drawing.length, end: drawing.length + value.length });
    drawing += value;
  }
  if (!drawing) return [];

  const mapped = drawnFrom(tree, { from: 0, to: tree.text.length }, drawing);
  const drawnSolid = solidOf(drawing);
  const ranges: AbstractRange[] = [];

  for (const span of spans) {
    const want = expectedSolid(tree, span);
    if (!want) continue;
    let drawnSpan = mapped.toDrawn(span.from, span.to);
    if (drawnSpan) {
      const got = solidOf(drawing.slice(drawnSpan.from, drawnSpan.to)).chars;
      if (got !== want) drawnSpan = null;
    }
    if (!drawnSpan) {
      const first = drawnSolid.chars.indexOf(want);
      if (first >= 0 && drawnSolid.chars.indexOf(want, first + 1) < 0) {
        drawnSpan = {
          from: drawnSolid.positions[first]!,
          to: drawnSolid.positions[first + want.length - 1]! + 1,
        };
      }
    }
    if (!drawnSpan || drawnSpan.from >= drawnSpan.to) continue;
    const start = locateSegment(segments, drawnSpan.from, false);
    const end = locateSegment(segments, drawnSpan.to, true);
    if (!start || !end) continue;
    const range = doc.createRange();
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    ranges.push(toStaticRange(doc, range));
  }
  return ranges;
}

interface EditorPane {
  readonly host: NoteMarkHost;
  hasMarks: boolean;
}

interface ReadingPane {
  readonly doc: Document;
  readonly path: Live<string>;
  readonly preview: () => HTMLElement | null;
  readonly readText: (path: string) => Promise<string | null>;
  ranges: readonly AbstractRange[];
  seq: number;
  ended: boolean;
}

export interface KeptPassageController {
  readonly passages: AskedPassages;
  readonly marks: NoteMarksCode;
  dispose(): void;
}

function previewRootOf(contentEl: HTMLElement | null): HTMLElement | null {
  if (!contentEl) return null;
  const reading = contentEl.querySelector<HTMLElement>(".markdown-reading-view");
  if (!reading || reading.style.display === "none") return null;
  if (reading.getClientRects().length === 0) return null;
  return reading.querySelector<HTMLElement>(".markdown-preview-sizer") ?? reading;
}

export function createKeptPassage(getScreens?: () => Screens | null): KeptPassageController {
  const tokens = new Map<symbol, readonly AskedPassage[]>();
  const editorPanes = new Set<EditorPane>();
  const readingPanes = new Set<ReadingPane>();
  let stopNoteTop: (() => void) | null = null;
  let disposed = false;

  const passagesFor = (path: string): readonly AskedPassage[] => {
    const out: AskedPassage[] = [];
    for (const list of tokens.values()) {
      for (const one of list) if (one.path === path) out.push(one);
    }
    return out;
  };

  const syncEditorPane = (entry: EditorPane): void => {
    const list = passagesFor(entry.host.note);
    if (!list.length) {
      if (entry.hasMarks) {
        entry.host.set([], entry.host.version);
        entry.hasMarks = false;
      }
      return;
    }
    const text = entry.host.slice(0, entry.host.length);
    const marks = resolveMarks(text, list);
    if (marks.length || entry.hasMarks) {
      entry.host.set(marks, entry.host.version);
      entry.hasMarks = marks.length > 0;
    }
  };

  const flushDocHighlights = (doc: Document): void => {
    const all: AbstractRange[] = [];
    for (const pane of readingPanes) {
      if (pane.doc === doc && pane.ranges.length) all.push(...pane.ranges);
    }
    syncDocumentHighlights(doc, all);
  };

  const syncReadingPane = async (pane: ReadingPane): Promise<void> => {
    if (disposed || pane.ended) return;
    const currentPath = pane.path.peek();
    const list = passagesFor(currentPath);
    const preview = pane.preview();
    if (!list.length || !preview) {
      pane.seq += 1;
      if (pane.ranges.length) {
        pane.ranges = [];
        flushDocHighlights(pane.doc);
      }
      return;
    }
    const seq = ++pane.seq;
    let text: string | null;
    try {
      text = await pane.readText(currentPath);
    } catch {
      return;
    }
    if (disposed || pane.ended || seq !== pane.seq) return;
    const freshPath = pane.path.peek();
    const freshList = passagesFor(freshPath);
    const freshPreview = pane.preview();
    const next = text !== null && freshPath === currentPath && freshPreview && freshList.length
      ? findReadingRanges(freshPreview, text, freshList)
      : [];
    pane.ranges = next;
    flushDocHighlights(pane.doc);
  };

  const detachReading = (): void => {
    if (stopNoteTop) {
      const stop = stopNoteTop;
      stopNoteTop = null;
      stop();
    }
    const docs = new Set<Document>();
    for (const pane of readingPanes) {
      pane.ended = true;
      pane.ranges = [];
      docs.add(pane.doc);
    }
    readingPanes.clear();
    for (const doc of docs) syncDocumentHighlights(doc, []);
  };

  const ensureReading = (): void => {
    if (disposed || stopNoteTop) return;
    const ui = getScreens?.();
    if (!ui?.noteTop) return;
    stopNoteTop = ui.noteTop((path: Live<string>, _ground, viewLife: Life) => () =>
      h(Native, {
        key: "kept-passage-watch",
        mount(el: HTMLElement, own: Life) {
          el.classList.add("orbit-kept-passage-watch");
          const top = el.closest(".orbit-note-top");
          const contentEl = (top?.nextElementSibling as HTMLElement | null) ?? null;
          const pane: ReadingPane = {
            doc: el.ownerDocument,
            path,
            preview: () => previewRootOf(contentEl),
            readText: p => ui.notes.text(p),
            ranges: [],
            seq: 0,
            ended: false,
          };
          readingPanes.add(pane);
          let scheduled = false;
          const schedule = () => {
            if (scheduled || pane.ended || disposed) return;
            scheduled = true;
            own.frame(() => {
              scheduled = false;
              void syncReadingPane(pane);
            });
          };
          own.effect(() => {
            void path.value;
            void syncReadingPane(pane);
          });
          if (contentEl) {
            const changes = own.changes(schedule);
            changes.watch([contentEl]);
            const scroller = contentEl.querySelector<HTMLElement>(".markdown-preview-view");
            if (scroller) own.on(scroller, "scroll", schedule, { passive: true });
          }
          const cleanup = () => {
            if (pane.ended) return;
            pane.ended = true;
            readingPanes.delete(pane);
            pane.ranges = [];
            flushDocHighlights(pane.doc);
          };
          own.own(cleanup);
          viewLife.own(cleanup);
        },
      }),
    );
  };

  const syncAll = (): void => {
    for (const entry of editorPanes) syncEditorPane(entry);
    if (tokens.size > 0) {
      ensureReading();
      for (const pane of readingPanes) void syncReadingPane(pane);
    } else {
      detachReading();
    }
  };

  const passages: AskedPassages = {
    mark(list) {
      if (disposed || !list.length) return () => {};
      const token = Symbol("asked-passage");
      tokens.set(token, list.map(one => ({ path: one.path, place: one.place, words: one.words })));
      syncAll();
      return () => {
        if (!tokens.delete(token)) return;
        syncAll();
      };
    },
  };

  const marks: NoteMarksCode = {
    watch(host) {
      const entry: EditorPane = { host, hasMarks: false };
      editorPanes.add(entry);
      const unsub = host.onChange(() => {
        if (!disposed) syncEditorPane(entry);
      });
      if (!disposed) syncEditorPane(entry);
      return () => {
        unsub();
        editorPanes.delete(entry);
      };
    },
  };

  return {
    passages,
    marks,
    dispose() {
      if (disposed) return;
      disposed = true;
      tokens.clear();
      for (const entry of editorPanes) {
        if (entry.hasMarks) {
          entry.host.set([], entry.host.version);
          entry.hasMarks = false;
        }
      }
      detachReading();
    },
  };
}
