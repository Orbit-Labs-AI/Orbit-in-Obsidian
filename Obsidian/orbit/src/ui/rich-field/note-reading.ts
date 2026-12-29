import type { ContributedNoteMarks, NoteMark, NoteSpan } from "../../contracts/editor.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { end, Input } from "../../shared/markdown/source.ts";
import type { Life } from "../life.ts";
import type { EditorCalls } from "./editor-calls.ts";
import { setAccessibleLabel } from "./frame.ts";
import { MarkdownRenderChild, type MarkdownPostProcessor, type MarkdownPostProcessorContext } from "./internals.ts";
import { findMarkElement, markAttrs, MarkBadgeWidget, MarkWatchers, overWords, SAFE_CLASS } from "./note-marks.ts";
import { fieldLife } from "./ports.ts";

interface ReadingSection extends NoteSpan {
  readonly el: HTMLElement;
  life?: Life;
}

let nextReadingPane = 0;

function unwrapElement(span: HTMLElement): void {
  const parent = span.parentNode;
  if (!parent) return;
  while (span.firstChild) {
    parent.insertBefore(span.firstChild, span);
  }
  parent.removeChild(span);
}

function textNodesOf(root: HTMLElement): Text[] {
  const out: Text[] = [];
  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      out.push(node as Text);
      return;
    }
    if (node.nodeType === 1) {
      const el = node as HTMLElement;
      if (el.classList?.contains("orbit-note-mark-badge")) return;
      for (let child = el.firstChild; child; child = child.nextSibling) {
        walk(child);
      }
    }
  };
  walk(root);
  return out;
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

function wrapMatchRanges(
  root: HTMLElement, source: string, from: number, to: number, makeWrapper: () => HTMLElement,
): HTMLElement[] {
  const excerpt = source.slice(from, to);
  const raw = excerpt.trim();
  if (!raw) return [];
  const nodes = textNodesOf(root);
  const combined = nodes.map(node => node.data).join("");
  const word = combined.includes(raw) ? raw : plain(raw);
  if (!word) return [];
  const visible = occurrences(combined, word);
  const inSource = occurrences(source, raw);
  const index = inSource.indexOf(from + excerpt.indexOf(raw));
  const matchAt = visible[index];
  if (matchAt === undefined || visible.length !== inSource.length) return [];
  const matchEnd = matchAt + word.length;
  const doc = root.ownerDocument;
  const wrappers: HTMLElement[] = [];
  let pos = 0;
  for (const node of nodes) {
    const localStart = Math.max(0, matchAt - pos);
    const localEnd = Math.min(node.data.length, matchEnd - pos);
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
  readonly #sections = new Set<ReadingSection>();
  readonly #marks = new Map<string, { contributor: ContributedNoteMarks; marks: readonly NoteMark[] }>();
  #text = "";
  #lines!: Input;

  constructor(note: string, calls: EditorCalls) {
    this.#note = note;
    this.#calls = calls;
    this.#watchers = new MarkWatchers(calls, id => {
      if (this.#marks.delete(id)) this.#redraw();
    });
  }

  #draw(section: ReadingSection): void {
    section.life?.end();
    const { el, from, to } = section;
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
          if (code.onClick) binding.on(target, "click", event => {
            if (doc.getSelection?.()?.isCollapsed === false || (event.detail && !overWords(target, event))) return;
            event.stopPropagation();
            this.#calls.run(id, "onClick", () => code.onClick?.(payload(event)));
          });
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
    for (const section of this.#sections) this.#draw(section);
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
      visible: () => [...this.#sections].map(({ from, to }) => ({ from, to })),
      rectOf: id => {
        for (const { el } of this.#sections) {
          if (el.getAttribute("data-orbit-mark-owner") === contributor.id && el.getAttribute("data-orbit-mark-id") === id) {
            return el.getBoundingClientRect();
          }
          const match = findMarkElement(el, contributor.id, id);
          if (match) return match.getBoundingClientRect();
        }
        return null;
      },
      scrollTo: from => {
        for (const section of this.#sections) {
          if (from >= section.from && from <= section.to) {
            section.el.scrollIntoView({ block: "center" });
            break;
          }
        }
      },
    }));
  }

  add(el: HTMLElement, ctx: MarkdownPostProcessorContext, info: NonNullable<ReturnType<MarkdownPostProcessorContext["getSectionInfo"]>>,
      items: readonly ContributedNoteMarks[], empty: () => void): void {
    const first = !this.#sections.size;
    const changed = info.text !== this.#text;
    if (first || changed) {
      this.#marks.clear();
      for (const section of this.#sections) section.life?.end();
      this.#sections.clear();
      this.#text = info.text;
      this.#lines = new Input(info.text, 0, 0, { blocks: 0, characters: 0, steps: 0 });
    }
    const start = this.#lines.at(info.lineStart);
    const last = this.#lines.at(info.lineEnd);
    const section: ReadingSection = { el, from: start?.from ?? this.#text.length, to: last ? end(last) : this.#text.length };
    this.#sections.add(section);
    const guard = new MarkdownRenderChild(el);
    guard.register(() => {
      section.life?.end();
      if (this.#sections.delete(section) && !this.#sections.size) {
        this.#watchers.clear();
        empty();
      }
    });
    ctx.addChild(guard);
    if (first) this.sync(items);
    else if (changed) this.#watchers.changed([{ from: 0, to: this.#text.length }]);
    else this.#draw(section);
  }

  dispose(): void {
    for (const section of this.#sections) section.life?.end();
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
      pane.add(el, ctx, info, items, () => panes.delete(key));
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
