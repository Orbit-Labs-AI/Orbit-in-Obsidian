import { BlockType, ViewPlugin, type EditorView, type ViewUpdate } from "@codemirror/view";
import { createElement } from "preact";
import { Refusal } from "../../kernel/index.ts";
import { MarkdownView, type App } from "obsidian";
import { state, type Ground, type Live } from "../component.ts";
import type { Host, MarginOwner, NoteMargin } from "../host.ts";
import type { End, Life, Win } from "../life.ts";
import { mount } from "../mount.ts";
import { Places, type Room } from "../parts/margin/layout.ts";
import { Margin, type MarginLines } from "../parts/margin/margin.ts";
import { inNotes } from "./note.ts";
import type { Sections } from "./reading.ts";

/** The width that the text of this note has, as the setting, the note or a style sheet gives it; null where it fills the pane. */
function textWidth(root: Element): number | null {
  if (!root.classList.contains("is-readable-line-width")) return null;
  const width = root.ownerDocument.defaultView!.getComputedStyle(root).getPropertyValue("--file-line-width").trim();
  return /^[\d.]+px$/.test(width) ? parseFloat(width) : null;
}

class EditorLines implements MarginLines {
  readonly places: Places;
  readonly #view: EditorView;
  readonly #moved = new Set<() => void>();
  constructor(view: EditorView, places: Places) { this.#view = view; this.places = places; }
  get scroller() { return this.#view.scrollDOM; }
  get text() { return this.#view.contentDOM; }
  width() { return textWidth(this.#view.dom.closest(".markdown-source-view") ?? this.#view.dom); }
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

interface Drawn { readonly el: HTMLElement; readonly height: number; readonly shown: boolean; readonly start: { readonly line: number }; readonly end: { readonly line: number } }
interface Row { readonly el: HTMLElement; readonly shown: boolean; readonly top: number; readonly from: number; readonly to: number }

class ReadingLines implements MarginLines {
  readonly places: Places;
  readonly #view: MarkdownView;
  readonly #sections: Sections;
  readonly #life: Life;
  readonly scroller: HTMLElement;
  readonly text: HTMLElement;
  #waits: (() => () => void) | null = null;
  #rows: readonly Row[] | null = null;
  constructor(view: MarkdownView, scroller: HTMLElement, places: Places, sections: Sections, life: Life) {
    this.#view = view; this.places = places; this.scroller = scroller; this.#sections = sections; this.#life = life;
    this.text = scroller.querySelector<HTMLElement>(".markdown-preview-sizer") ?? scroller;
  }
  width() { return textWidth(this.scroller); }
  /** Obsidian draws only the sections near the window and keeps the height of all others. */
  #table(): readonly Row[] {
    let top = this.text.offsetTop + parseFloat(this.text.ownerDocument.defaultView!.getComputedStyle(this.text).paddingTop);
    return (this.#view.previewMode as unknown as { readonly renderer: { readonly sections: readonly Drawn[] } }).renderer.sections.flatMap(({ el, height, shown, start, end }) => {
      const row = { el, shown, top, from: start.line, to: end.line };
      if (shown) top += height;
      return el.matches(".mod-header, .mod-footer") ? [] : [row];
    });
  }
  topOf(at: number) {
    const text = this.#view.getViewData(), line = this.#sections.lineOf(at, text), found = (this.#rows ??= this.#table()).find(({ from, to }) => from <= line && line <= to);
    if (!found?.shown) return null;
    return found.el.isConnected ? this.#sections.rowOf(at, found.el, text) - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop : found.top;
  }
  soon(read: () => () => void) {
    const waits = this.#waits;
    this.#waits = read;
    if (!waits) this.#life.frame(() => { const now = this.#waits; this.#waits = null; this.#rows = null; now?.()(); });
  }
  /** A section that grows is not seen at the text around it, whose height Obsidian holds. */
  onMoved(run: () => void): End {
    const own = this.#life.child(), sizes = own.sizes(run);
    let watched: ReadonlySet<Element> = new Set();
    const look = () => {
      const now = new Set(this.text.children);
      for (const one of watched) if (!now.has(one)) sizes.delete(one);
      for (const one of now) sizes.add(one);
      watched = now;
    };
    look();
    own.observe(this.text, { childList: true }, () => { look(); run(); });
    return () => own.end();
  }
}

/** The strip beside the text of every open note, and what tells it that lines have moved. */
export class Margins {
  readonly #app: App;
  readonly #host: Host;
  readonly #sections: Sections;
  readonly #editors = new Map<EditorView, EditorLines>();
  #taken = false;
  /** For every editor; one without a strip pays a look into an empty map. */
  readonly extension = ViewPlugin.define(view => ({ update: update => this.#editors.get(view)?.hear(update) }));
  constructor(app: App, host: Host, sections: Sections) { this.#app = app; this.#host = host; this.#sections = sections; }

  keep(setup: (margin: NoteMargin) => MarginOwner): End {
    if (this.#taken) throw new Refusal("off", { zh: "正文旁边已经有别的内容。", en: "Something else already stands beside the text." });
    this.#taken = true;
    const all = this.#host.life.child();
    all.own(() => { this.#taken = false; });
    inNotes(this.#app, all, (view, path, own, win) => this.#open(view, path, own, win, setup));
    return () => all.end();
  }

  #open(view: MarkdownView, path: Live<string>, own: Life, win: Live<Win>, setup: (margin: NoteMargin) => MarginOwner) {
    const box = view.contentEl.ownerDocument.createElement("div"), room = state<Room>("none"), inUse = state(false), lines = state<MarginLines | null>(null), places = new Places(), ground: Ground = { ...this.#host.home, win, view: own };
    box.className = "orbit orbit-margin-box";
    let life: Life | null = null;
    const look = () => {
      const editor = (view.editor as unknown as { readonly cm?: EditorView }).cm, writes = view.getMode() === "source";
      const scroller = writes ? editor?.scrollDOM : view.contentEl.querySelector<HTMLElement>(".markdown-reading-view > .markdown-preview-view");
      if (!scroller || scroller === lines.peek()?.scroller && box.parentElement === scroller) return;
      life?.end();
      life = own.child();
      const next = writes ? new EditorLines(editor!, places) : new ReadingLines(view, scroller, places, this.#sections, life);
      if (next instanceof EditorLines) { this.#editors.set(editor!, next); life.own(() => { this.#editors.delete(editor!); }); }
      scroller.append(box);
      lines.value = next;
    };
    const owner = setup({ path, room, ground, life: own, inUse, scrollTo: card => {
      const now = lines.peek(), at = now?.places.at(card);
      if (!now || at === undefined) return;
      const top = at === null ? 0 : now.topOf(at);
      if (top !== null) now.scroller.scrollTo({ top: top - now.scroller.clientHeight / 3 });
    } });
    look();
    const mounted = mount(this.#host, box, () => createElement(Margin, { content: owner.content, lines, room, inUse, onOpen: (card, from) => owner.onOpen(card, from), onWidth: width => owner.onWidth(width) }));
    own.own(() => { mounted.end(); box.remove(); });
    return { look };
  }
}
