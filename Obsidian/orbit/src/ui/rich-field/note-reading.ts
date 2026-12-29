import type { ContributedNoteMarks, NoteMark, NoteSpan } from "../../contracts/editor.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { end, Input } from "../../shared/markdown/source.ts";
import type { Life } from "../life.ts";
import type { EditorCalls } from "./editor-calls.ts";
import { setAccessibleLabel } from "./frame.ts";
import { MarkdownRenderChild, type MarkdownPostProcessor, type MarkdownPostProcessorContext } from "./internals.ts";
import { findMarkElement, markAttrs, MarkBadgeWidget, MarkWatchers, overWords, SAFE_CLASS, textNodesOf } from "./note-marks.ts";
import { fieldLife } from "./ports.ts";

type SectionInfo = NonNullable<ReturnType<MarkdownPostProcessorContext["getSectionInfo"]>>;

interface ReadingSection {
  readonly el: HTMLElement;
  readonly read: () => SectionInfo | null;
  span: NoteSpan;
  life?: Life;
}

const handledClicks = new WeakSet<Event>();
let nextReadingPane = 0;

function unwrapElement(span: HTMLElement): void {
  const parent = span.parentNode;
  if (!parent) return;
  while (span.firstChild) {
    parent.insertBefore(span.firstChild, span);
  }
  parent.removeChild(span);
}

function plain(source: string): string {
  const tree = parse(source);
  return tree.roots.map(block => tree.plainText(block)).join("\n");
}

function occurrences(text: string, word: string): number[] {
  const offsets: number[] = [];
  for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) offsets.push(at);
  return offsets;
}

function renderedSpan(source: string, from: number, to: number, visible: string): NoteSpan | null {
  const start = "\uE000", end = "\uE001";
  if (source === visible) return { from, to: Math.min(to, visible.length) };
  if (source.includes(start) || source.includes(end)) return null;
  const marked = plain(source.slice(0, from) + start + source.slice(from, to) + end + source.slice(to));
  const left = marked.indexOf(start), right = marked.indexOf(end);
  if (left < 0 || right <= left) return null;
  const text = marked.replace(start, "").replace(end, "");
  if (text !== plain(source)) return null;
  const excerpt = marked.slice(left + 1, right);
  const word = excerpt.trim();
  if (!word) return null;
  const inSource = occurrences(text, word);
  const inView = occurrences(visible, word);
  const index = inSource.indexOf(left + excerpt.indexOf(word));
  const at = inView[index];
  if (at === undefined || inView.length !== inSource.length) return null;
  return { from: at, to: at + word.length };
}

function wrapMatchRanges(
  root: HTMLElement, source: string, from: number, to: number, makeWrapper: () => HTMLElement,
): HTMLElement[] {
  const nodes = textNodesOf(root);
  const match = renderedSpan(source, from, to, nodes.map(node => node.data).join(""));
  if (!match) return [];
  const doc = root.ownerDocument;
  const wrappers: HTMLElement[] = [];
  let pos = 0;
  for (const node of nodes) {
    const localStart = Math.max(0, match.from - pos);
    const localEnd = Math.min(node.data.length, match.to - pos);
    pos += node.data.length;
    if (localStart >= localEnd) continue;
    const parent = node.parentNode;
    if (!parent) continue;
    const before = node.data.slice(0, localStart);
    const mid = node.data.slice(localStart, localEnd);
    const after = node.data.slice(localEnd);
    const wrapper = makeWrapper();
    wrapper.textContent = mid;
    if (before) parent.insertBefore(doc.createTextNode(before), node);
    parent.insertBefore(wrapper, node);
    if (after) parent.insertBefore(doc.createTextNode(after), node);
    parent.removeChild(node);
    wrappers.push(wrapper);
  }
  return wrappers;
}

export interface NoteReadingHost {
  readonly processor: MarkdownPostProcessor;
  sync(): void;
  dispose(): void;
}

class ReadingPane {
  readonly #id = "reading-pane-" + String(++nextReadingPane);
  readonly #note: string;
  readonly #calls: EditorCalls;
  readonly #watchers: MarkWatchers;
  readonly #sections = new Map<HTMLElement, ReadingSection>();
  readonly #marks = new Map<string, { contributor: ContributedNoteMarks; marks: readonly NoteMark[] }>();
  #text = "";
  #lines!: Input;
  #checkQueued = false;

  constructor(note: string, calls: EditorCalls) {
    this.#note = note;
    this.#calls = calls;
    this.#watchers = new MarkWatchers(calls, id => {
      if (this.#marks.delete(id)) this.#redraw();
    });
  }

  #draw(section: ReadingSection): void {
    section.life?.end();
    const { el, span: { from, to } } = section;
    const doc = el.ownerDocument;
    let life: Life | undefined;
    let block: Record<string, string> | undefined;
    let doubtful = false;
    for (const { contributor, marks } of this.#marks.values()) {
      const { id, code } = contributor;
      for (const mark of marks) {
        if (mark.to <= from || mark.from >= to) continue;
        const binding = life ??= fieldLife(el);
        const attrs = markAttrs(id, mark);
        const attach = (target: HTMLElement) => {
          const payload = (event: Event) => ({
            mark, note: this.#note, pane: this.#id, mode: "reading" as const, event,
            target, rect: target.getBoundingClientRect(),
          });
          if (code.onClick) {
            binding.on(target, "click", event => {
              if (handledClicks.has(event) || (event.target as Element | null)?.closest?.("a")) return;
              if (doc.getSelection?.()?.isCollapsed === false || (event.detail && !overWords(target, event))) return;
              handledClicks.add(event);
              this.#calls.run(id, "onClick", () => code.onClick?.(payload(event)));
            });
          }
          if (code.onHover) {
            binding.on(target, "mouseenter", event => this.#calls.run(id, "onHover", () => code.onHover?.(payload(event))));
            binding.on(target, "mouseleave", () => this.#calls.run(id, "onHover", () => code.onHover?.(null)));
          }
        };
        let last: HTMLElement = el;
        if (mark.kind === "block" || mark.kind === "line") {
          block = attrs;
          attach(el);
        } else {
          const spans = wrapMatchRanges(el, this.#text.slice(from, to), Math.max(mark.from - from, 0), mark.to - from, () => {
            const span = doc.createElement("span");
            span.className = "orbit-note-mark" + (mark.className && SAFE_CLASS.test(mark.className) ? " " + mark.className : "");
            for (const [name, value] of Object.entries(attrs)) span.setAttribute(name, value);
            binding.own(() => unwrapElement(span));
            attach(span);
            return span;
          });
          if (!spans.length) {
            doubtful = true;
            block ??= attrs;
            attach(el);
            continue;
          }
          if (mark.label) setAccessibleLabel(spans[0]!, mark.label, spans[0]!);
          last = spans[spans.length - 1]!;
        }
        if (mark.badge) {
          const badge = new MarkBadgeWidget(id, mark.id, mark.badge).render(doc);
          attach(badge);
          if (last === el) el.appendChild(badge);
          else last.parentNode!.insertBefore(badge, last.nextSibling);
          binding.own(() => badge.remove());
        }
      }
    }
    if (!life) return;
    section.life = life;
    if (block || doubtful) {
      el.classList.add("orbit-note-mark-line");
      life.own(() => el.classList.remove("orbit-note-mark-line"));
      const attrs = block ?? {};
      if (doubtful) attrs["data-orbit-tone"] = "warn";
      for (const [key, value] of Object.entries(attrs)) {
        const old = el.getAttribute(key);
        el.setAttribute(key, value);
        life.own(() => old === null ? el.removeAttribute(key) : el.setAttribute(key, old));
      }
    }
  }

  #redraw(): void {
    for (const section of this.#sections.values()) this.#draw(section);
  }

  sync(items: readonly ContributedNoteMarks[]): void {
    const pane = this;
    this.#watchers.sync(items, contributor => ({
      note: this.#note,
      pane: this.#id,
      mode: "reading",
      get length() { return pane.#text.length; },
      set: marks => {
        this.#marks.set(contributor.id, { contributor, marks });
        this.#redraw();
      },
      slice: (from, to) => this.#text.slice(Math.max(0, from), Math.max(0, to)),
      visible: () => [...this.#sections.values()].map(({ span }) => span),
      rectOf: id => {
        for (const el of this.#sections.keys()) {
          if (el.getAttribute("data-orbit-mark-owner") === contributor.id && el.getAttribute("data-orbit-mark-id") === id) {
            return el.getBoundingClientRect();
          }
          const match = findMarkElement(el, contributor.id, id);
          if (match) return match.getBoundingClientRect();
        }
        return null;
      },
      scrollTo: from => {
        for (const { span, el } of this.#sections.values()) {
          if (from >= span.from && from <= span.to) {
            el.scrollIntoView({ block: "center" });
            break;
          }
        }
      },
    }), () => this.#checkSource());
  }

  #span(info: SectionInfo): NoteSpan {
    const first = this.#lines.at(info.lineStart);
    const last = this.#lines.at(info.lineEnd);
    return { from: first?.from ?? this.#text.length, to: last ? end(last) : this.#text.length };
  }

  #replace(text: string): void {
    this.#marks.clear();
    this.#text = text;
    this.#lines = new Input(text, 0, 0, { blocks: 0, characters: 0, steps: 0 });
    for (const [el, section] of this.#sections) {
      section.life?.end();
      const info = section.read();
      if (info?.text === text) section.span = this.#span(info);
      else this.#sections.delete(el);
    }
  }

  #checkSource(): boolean {
    for (const [el, section] of this.#sections) {
      const info = section.read();
      if (!info) {
        section.life?.end();
        this.#sections.delete(el);
        continue;
      }
      if (info.text !== this.#text) {
        this.#replace(info.text);
        this.#watchers.changed([{ from: 0, to: this.#text.length }]);
      }
      return true;
    }
    return false;
  }

  add(
    el: HTMLElement, ctx: MarkdownPostProcessorContext, info: SectionInfo,
    items: readonly ContributedNoteMarks[], empty: () => void,
  ): void {
    const first = !this.#watchers.size;
    const changed = info.text !== this.#text;
    this.#sections.get(el)?.life?.end();
    this.#sections.delete(el);
    if (!this.#lines || changed) this.#replace(info.text);
    const section: ReadingSection = { el, read: () => ctx.getSectionInfo(el), span: this.#span(info) };
    this.#sections.set(el, section);
    const guard = new MarkdownRenderChild(el);
    guard.register(() => {
      section.life?.end();
      if (this.#sections.get(el) === section) this.#sections.delete(el);
      if (!this.#sections.size) {
        this.#watchers.clear();
        empty();
      } else if (!this.#checkQueued) {
        this.#checkQueued = true;
        void Promise.resolve().then(() => {
          this.#checkQueued = false;
          this.#checkSource();
        });
      }
    });
    ctx.addChild(guard);
    if (first) this.sync(items);
    else if (changed) this.#watchers.changed([{ from: 0, to: this.#text.length }]);
    else this.#draw(section);
  }

  dispose(): void {
    for (const section of this.#sections.values()) section.life?.end();
    this.#sections.clear();
    this.#watchers.clear();
  }
}

export function createNoteReadingHost(
  isActive: () => boolean,
  getContributors: () => readonly ContributedNoteMarks[],
  calls: EditorCalls,
): NoteReadingHost {
  const panes = new Map<string, ReadingPane>();
  const contributors = () => getContributors().filter(item => !item.data.modes || item.data.modes.includes("reading"));
  return {
    processor(el, ctx) {
      if (!isActive() || !ctx.sourcePath) return;
      const items = contributors();
      if (!items.length) return;
      const info = ctx.getSectionInfo(el);
      if (!info) return;
      const key = ctx.docId + ":" + ctx.sourcePath;
      let pane = panes.get(key);
      if (!pane) {
        pane = new ReadingPane(ctx.sourcePath, calls);
        panes.set(key, pane);
      }
      pane.add(el, ctx, info, items, () => {
        if (panes.get(key) === pane) panes.delete(key);
      });
    },
    sync() {
      const items = contributors();
      for (const pane of panes.values()) pane.sync(items);
    },
    dispose() {
      for (const pane of panes.values()) pane.dispose();
      panes.clear();
    },
  };
}
