import { MarkdownView, type App, type WorkspaceLeaf } from "obsidian";
import { parse } from "../../shared/markdown/parser.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { MarkdownTree, Span } from "../../shared/markdown/tree.ts";
import { state, type Ground } from "../component.ts";
import type { Host, NotePointing } from "../host.ts";
import type { End, Life, Win } from "../life.ts";
import type { DrawnSection, Sections } from "./reading.ts";

/** What of Obsidian's editor is asked here. */
interface Editing {
  readonly scrollDOM: HTMLElement;
  readonly contentDOM: HTMLElement;
  readonly documentTop: number;
  lineBlockAt(at: number): { readonly top: number; readonly bottom: number };
  posAtCoords(at: { readonly x: number; readonly y: number }, precise: false): number | null;
}
/** Heights within what scrolls. */
interface Extent { readonly top: number; readonly bottom: number }
interface Pane {
  readonly scroller: HTMLElement;
  /** As wide as a line of the text. */
  readonly column: HTMLElement;
  text(): string;
  begin(text: string): number;
  extent(text: string, span: Span): Extent | null;
  at(text: string, event: MouseEvent): number | null;
  scrollTo(text: string, span: Span): void;
}

const BESIDE_PX = 8, EDGE_PX = 2;
/** Obsidian's status bar or the home bar of a phone lies over the last lines. */
const COVERED_PX = 48;
const lineOf = (text: string, at: number) => { let line = 0; for (let next = text.indexOf("\n"); next >= 0 && next < at; next = text.indexOf("\n", next + 1)) line += 1; return line; };
const startOf = (text: string, line: number) => { let at = 0; for (let left = line; left > 0; left -= 1) at = text.indexOf("\n", at) + 1; return at; };

function editorPane(view: MarkdownView): Pane | null {
  const { editor } = view, cm = (editor as unknown as { readonly cm?: Editing }).cm;
  if (!cm) return null;
  /** The editor counts the byte order mark, which the text of a note is told without. */
  const mark = () => editor.getValue().startsWith("\uFEFF") ? 1 : 0;
  return {
    scroller: cm.scrollDOM, column: cm.contentDOM,
    text: () => new FileText(editor.getValue()).text,
    begin: () => Math.max(0, editor.posToOffset(editor.getCursor("from")) - mark()),
    extent(_, { from, to }) {
      const above = cm.documentTop - cm.scrollDOM.getBoundingClientRect().top + cm.scrollDOM.scrollTop, more = mark();
      return { top: cm.lineBlockAt(from + more).top + above, bottom: cm.lineBlockAt(to + more).bottom + above };
    },
    at(_, { clientX: x, clientY: y }) {
      const { top, bottom } = cm.contentDOM.getBoundingClientRect(), found = y < top || y > bottom ? null : cm.posAtCoords({ x, y }, false);
      return found === null ? null : Math.max(0, found - mark());
    },
    scrollTo(_, { from }) { const at = editor.offsetToPos(from + mark()); editor.scrollIntoView({ from: at, to: at }, true); },
  };
}

function readingPane(view: MarkdownView, path: string, sections: Sections): Pane {
  const scroller = view.previewMode.containerEl, column = scroller.querySelector<HTMLElement>(".markdown-preview-sizer") ?? scroller;
  let read: MarkdownTree | null = null;
  const treeOf = (text: string) => read?.text === text ? read : read = parse(text);
  const drawn = (text: string) => sections.drawnIn(column, path, text);
  /** The items of a list as they are drawn and as they are written stand in the same order. */
  const itemsOf = (text: string, { element, line, endLine }: DrawnSection) => {
    const rows = [...element.querySelectorAll("li")].filter(one => { const other = one.closest(".internal-embed, .callout"); return !other || !element.contains(other); });
    const tree = treeOf(text), from = startOf(text, line), items = [...tree.blocks(from, startOf(text, endLine + 1) || text.length)].filter(({ kind }) => kind === "item").map(block => tree.locate(block));
    return rows.length === items.length ? items.map((item, at) => ({ row: rows[at]!, item })) : [];
  };
  return {
    scroller, column,
    text: () => new FileText(view.getViewData()).text,
    begin(text) {
      const { top } = scroller.getBoundingClientRect(), first = drawn(text).find(({ element }) => element.getBoundingClientRect().bottom > top + BESIDE_PX);
      return first ? startOf(text, first.line) : 0;
    },
    extent(text, span) {
      const line = lineOf(text, span.from), endLine = lineOf(text, span.to), found: DOMRect[] = [];
      for (const section of drawn(text)) {
        if (section.endLine < line || section.line > endLine) continue;
        const whole = section.line >= line && section.endLine <= endLine;
        const items = whole ? [] : itemsOf(text, section).filter(({ item }) => item.from >= span.from && item.to <= span.to);
        found.push(...items.length ? items.map(({ row }) => row.getBoundingClientRect()) : [section.element.getBoundingClientRect()]);
      }
      if (!found.length) return null;
      const above = scroller.scrollTop - scroller.getBoundingClientRect().top;
      return { top: Math.min(...found.map(({ top }) => top)) + above, bottom: Math.max(...found.map(({ bottom }) => bottom)) + above };
    },
    at(text, { target }) {
      const section = drawn(text).find(({ element }) => element.contains(target as Node));
      if (!section) return null;
      const row = (target as Element).closest("li"), item = row && itemsOf(text, section).find(one => one.row === row)?.item;
      return item ? item.from : startOf(text, section.line);
    },
    scrollTo(text, { from }) { view.previewMode.applyScroll(lineOf(text, from)); },
  };
}

/** Lets somebody point at a place of the note in this pane. It ends with its owner, and when the note, the pane or its mode goes. */
export function pointIn(app: App, host: Host, leaf: WorkspaceLeaf, sections: Sections, owner: Life): NotePointing | null {
  const { view } = leaf;
  if (!(view instanceof MarkdownView) || !view.file) return null;
  const { path } = view.file, mode = view.getMode(), pane = mode === "source" ? editorPane(view) : readingPane(view, path, sections);
  if (!pane) return null;
  const { scroller, column } = pane, life = owner.child(), page = scroller.ownerDocument, win = page.defaultView as Win;
  const text = state(pane.text()), frame = page.createElement("div"), strip = page.createElement("div");
  frame.className = "orbit orbit-note-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.hidden = true;
  strip.className = "orbit orbit-note-strip";
  strip.tabIndex = -1;
  const held = win.getComputedStyle(scroller).position === "static" ? scroller.style.position : null;
  if (held !== null) scroller.style.position = "relative";
  scroller.append(frame);
  view.contentEl.before(strip);
  /** A cursor that stays in the text would still take what is dictated or comes from the keyboard of a phone. The editor sets its own again. */
  const marked = page.getSelection(), kept = mode === "preview" && marked?.rangeCount ? marked.getRangeAt(0).cloneRange() : null;
  strip.focus({ preventScroll: true });
  marked?.removeAllRanges();
  life.own(() => {
    if (strip.contains(page.activeElement)) {
      if (mode === "source") view.editor.focus(); else scroller.focus({ preventScroll: true });
      if (kept?.startContainer.isConnected) marked!.addRange(kept);
    }
    frame.remove();
    strip.remove();
    if (held !== null) scroller.style.position = held;
  });

  /** On a phone the head of the view floats over it, and the text keeps room for that. The strip stands below the head and takes that room. */
  const head = view.containerEl.querySelector<HTMLElement>(":scope > .view-header");
  let lid = 0, framed: Span | null = null;
  const settle = () => {
    lid = Math.max(0, Math.round((head?.getBoundingClientRect().bottom ?? 0) - strip.getBoundingClientRect().top));
    strip.style.paddingBlockStart = lid ? lid + "px" : "";
    strip.style.marginBlockEnd = lid ? -lid + "px" : "";
  };
  settle();
  const lay = () => {
    const extent = framed && pane.extent(text.peek(), framed);
    frame.hidden = !extent;
    if (!extent) return null;
    const box = scroller.getBoundingClientRect(), { left, right } = column.getBoundingClientRect(), aside = scroller.scrollLeft - box.left;
    const from = Math.max(EDGE_PX + scroller.scrollLeft, left + aside - BESIDE_PX), to = Math.min(scroller.scrollLeft + scroller.clientWidth - EDGE_PX, right + aside + BESIDE_PX);
    Object.assign(frame.style, { transform: `translate(${Math.round(from)}px, ${Math.round(extent.top)}px)`, inlineSize: `${Math.round(to - from)}px`, blockSize: `${Math.round(extent.bottom - extent.top)}px` });
    return extent;
  };
  let waits: End | null = null;
  const look = () => {
    waits = null;
    if (view.file?.path !== path || view.getMode() !== mode || !scroller.isConnected) { life.end(); return; }
    text.value = pane.text();
    settle();
    lay();
  };
  const soon = () => { waits ??= life.frame(look); };
  life.observe(column, { childList: true, subtree: true, characterData: true }, soon);
  life.size(scroller, soon);
  life.size(column, soon);
  for (const heard of [app.workspace.on("layout-change", soon), app.workspace.on("file-open", soon)]) life.own(() => { app.workspace.offref(heard); });

  return {
    ground: { ...host.home, win: state(win), view: life } satisfies Ground, life, text, strip, place: scroller, begin: pane.begin(text.peek()),
    frame(span, reveal) {
      framed = span;
      const extent = lay();
      if (!span || !reveal) return;
      const { scrollTop: top, clientHeight: high } = scroller, low = extent && Math.min(extent.bottom, extent.top + high / 2);
      const by = low === null ? Infinity : extent!.top < top + lid + BESIDE_PX ? extent!.top - top - lid - COVERED_PX : Math.max(0, low - top - high + COVERED_PX);
      if (Math.abs(by) < high) scroller.scrollTop += by; else pane.scrollTo(text.peek(), span);
      soon();
    },
    at: event => pane.at(text.peek(), event),
  };
}
