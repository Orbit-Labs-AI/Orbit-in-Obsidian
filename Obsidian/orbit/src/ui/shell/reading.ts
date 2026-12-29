import type { MarkdownPostProcessorContext } from "obsidian";
import type { Life } from "../life.ts";
import { parse } from "../../shared/markdown/parser.ts";
import { drawnFrom, type Drawn } from "../../shared/markdown/shown.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { MarkdownTree, Span } from "../../shared/markdown/tree.ts";

/** Words that Obsidian or a plugin adds to a drawn note, and those of an embedded one. */
const NOT_OF_THE_NOTE = "button, .internal-embed, .collapse-indicator, .code-block-flair, .orbit, mjx-container, mjx-assistive-mml, .mod-header, .mod-footer";
const WORDLESS = "img, video, audio, iframe, canvas, svg, .internal-embed, hr";

export function guardBlock<A extends unknown[]>(draw: (...args: A) => void | Promise<void>, report: (error: unknown) => void) {
  return (...args: A) => {
    try {
      const work = draw(...args);
      if (work) return work.catch(report);
    } catch (error) { report(error); }
  };
}

/** A part of a drawn note, with the lines that it shows. */
export interface DrawnSection { readonly element: HTMLElement; readonly line: number; readonly endLine: number }
function* noteText(element: HTMLElement) {
  const walker = element.ownerDocument.createTreeWalker(element, 4);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    if (!node.parentElement?.closest(NOT_OF_THE_NOTE)) yield node;
  }
}

/** Obsidian tells which lines a drawn section shows only while it draws, so the way to ask again is kept with each. */
export class Sections {
  readonly #asked = new WeakMap<Element, MarkdownPostProcessorContext>();
  readonly hear = (element: HTMLElement, context: MarkdownPostProcessorContext) => { this.#asked.set(element, context); };

  /** The note that was read last, with its tree and where its lines begin. */
  #read: { readonly raw: string; readonly text: string; readonly tree: MarkdownTree; readonly lines: readonly number[] } | null = null;
  readonly #known = new WeakMap<Element, { readonly tree: MarkdownTree; readonly drawing: string; readonly drawn: Drawn }>();

  #reading(raw: string) {
    if (this.#read?.raw === raw) return this.#read;
    const { text } = new FileText(raw);
    return this.#read = { raw, text, tree: parse(text), lines: [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)] };
  }

  lineOf(at: number, now: string): number {
    const { lines } = this.#reading(now);
    let low = 0, high = lines.length - 1;
    while (low < high) { const middle = low + high + 1 >> 1; if (lines[middle]! <= at) low = middle; else high = middle - 1; }
    return low;
  }

  /** Where in the window the row stands that shows this character, in a section that is drawn. */
  rowOf(at: number, element: Element, now: string): number {
    const { raw, text, tree, lines } = this.#reading(now), box = element.getBoundingClientRect(), info = this.#asked.get(element)?.getSectionInfo(element as HTMLElement);
    if (!info || info.text !== raw) return box.top;
    const section = { from: lines[info.lineStart]!, to: (lines[info.lineEnd + 1] ?? text.length + 1) - 1 };
    const nodes: Text[] = [], walker = element.ownerDocument.createTreeWalker(element, 4);
    let drawing = "";
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) if (!node.parentElement!.closest(NOT_OF_THE_NOTE)) { nodes.push(node); drawing += node.data; }
    let known = this.#known.get(element);
    if (known?.tree !== tree || known.drawing !== drawing) this.#known.set(element, known = { tree, drawing, drawn: drawnFrom(tree, section, drawing) });
    let left = known.drawn.toDrawn(at, Math.min(at + 1, section.to))?.from;
    if (left === undefined) return box.top;
    for (const node of nodes) {
      if (left < node.data.length) {
        const range = element.ownerDocument.createRange();
        range.setStart(node, left);
        range.setEnd(node, left + 1);
        const row = range.getBoundingClientRect();
        return row.height ? row.top : box.top;
      }
      left -= node.data.length;
    }
    return box.top;
  }

  #selection: (() => void) | undefined;
  select(root: HTMLElement, path: string, text: string, span: Span, owner: Life) {
    this.#selection?.();
    const life = owner.child();
    this.#selection = () => life.end();
    life.own(() => { this.#selection = undefined; });
    const lines = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)];
    const select = () => {
      const page = root.ownerDocument;
      const walker = page.createTreeWalker(root, 1);
      for (let section = walker.nextNode() as HTMLElement | null; section; section = walker.nextNode() as HTMLElement | null) {
        const context = this.#asked.get(section);
        if (context?.sourcePath !== path) continue;
        const info = context.getSectionInfo(section);
        if (!info) continue;
        const from = lines[info.lineStart]!, to = lines[info.lineEnd + 1] ?? text.length;
        if (from > span.from || to < span.to || new FileText(info.text).text !== text) continue;
        const nodes = [...noteText(section)];
        const drawing = nodes.map(part => part.data).join("");
        const hit = drawnFrom(parse(text), { from, to }, drawing).toDrawn(span.from, span.to);
        if (!hit) continue;
        const range = page.createRange();
        let offset = 0;
        for (const part of nodes) {
          const end = offset + part.length;
          if (hit.from >= offset && hit.from < end) range.setStart(part, hit.from - offset);
          if (hit.to > offset && hit.to <= end) {
            range.setEnd(part, hit.to - offset);
            const selection = page.getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            part.parentElement?.scrollIntoView({ block: "center" });
            life.end();
            return;
          }
          offset = end;
        }
      }
    };
    life.after(2_000, () => life.end());
    life.frame(select);
    life.observe(root, { childList: true, subtree: true }, select);
  }
  #sectionsIn(range: Range): readonly HTMLElement[] {
    const at = (node: Node) => {
      let element = node.nodeType === 1 ? node as HTMLElement : node.parentElement;
      while (element && !this.#asked.has(element)) element = element.parentElement;
      return element;
    };
    const { startContainer, endContainer } = range, first = at(startContainer) ?? at(endContainer);
    return first?.parentElement ? [...first.parentElement.children].filter((one): one is HTMLElement => this.#asked.has(one) && range.intersectsNode(one)) : [];
  }

  /** What of the note is drawn in this column now, in the order of the text; nothing that is drawn from another text. */
  drawnIn(column: HTMLElement, path: string, text: string): readonly DrawnSection[] {
    return [...column.children].flatMap(element => {
      const context = this.#asked.get(element), info = context?.sourcePath === path ? context.getSectionInfo(element as HTMLElement) : null;
      return info && new FileText(info.text).text === text ? [{ element: element as HTMLElement, line: info.lineStart, endLine: info.lineEnd }] : [];
    });
  }

  /** The characters of the note that this selection covers; null where that is not certain, because the note is drawn from another text or by somebody else. */
  spanOf(range: Range, path: string, now: string): Span | null {
    const { text } = new FileText(now), ends: Span[] = [];
    let tree: MarkdownTree | null = null, lines: readonly number[] = [];
    for (const element of this.#sectionsIn(range)) {
      if ([...element.querySelectorAll("mjx-container")].some(formula => range.intersectsNode(formula))) return null;
      const context = this.#asked.get(element)!, info = context.getSectionInfo(element);
      if (!info || context.sourcePath !== path || new FileText(info.text).text !== text) return null;
      if (!tree) {
        tree = parse(text);
        lines = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)];
      }
      const section = { from: lines[info.lineStart]!, to: (lines[info.lineEnd + 1] ?? text.length + 1) - 1 };
      const found = this.#within(tree, section, element, range);
      if (found) ends.push(found);
    }
    return ends.length ? { from: ends[0]!.from, to: ends.at(-1)!.to } : null;
  }

  #drawn(root: Element) { return [...root.querySelectorAll<HTMLElement>(".markdown-preview-section > *")].flatMap(element => { const info = this.#asked.get(element)?.getSectionInfo(element); return info ? [{ element, info }] : []; }); }
  /** The drawn section that shows this line, and the ones before it, nearest first. */
  at(root: Element, line: number): HTMLElement | null { return this.#drawn(root).find(({ info }) => info.lineStart <= line && line <= info.lineEnd)?.element ?? null; }
  above(root: Element, line: number): readonly HTMLElement[] { return this.#drawn(root).filter(({ info }) => info.lineEnd < line).map(({ element }) => element).reverse(); }

  /** The drawn words of a section that show this span of the note, also where they are folded away. */
  nodesOf(element: HTMLElement, text: string, span: Span): readonly Text[] {
    const info = this.#asked.get(element)?.getSectionInfo(element);
    if (!info) return [];
    const lines = [0, ...[...text.matchAll(/\n/g)].map(({ index }) => index + 1)], section = { from: lines[info.lineStart] ?? 0, to: (lines[info.lineEnd + 1] ?? text.length + 1) - 1 };
    const nodes = [...noteText(element)].filter(({ data }) => data.trim()), drawing = nodes.map(({ data }) => data).join(""), drawn = drawnFrom(parse(text), section, drawing);
    let at = 0;
    return nodes.filter(({ data }) => {
      const from = at, source = drawn.toSource(from, at += data.length);
      return source && source.from < Math.max(span.to, span.from + 1) && source.to > span.from;
    });
  }

  #within(tree: MarkdownTree, section: Span, element: HTMLElement, range: Range): Span | null {
    let drawing = "", from = -1, to = -1;
    for (const node of noteText(element)) {
      if (range.intersectsNode(node)) {
        const start = node === range.startContainer ? range.startOffset : 0, end = node === range.endContainer ? range.endOffset : node.data.length;
        if (end > start) { if (from < 0) from = drawing.length + start; to = drawing.length + end; }
      }
      drawing += node.data;
    }
    const words = from >= 0 && drawing.slice(from, to).trim() ? drawnFrom(tree, section, drawing).toSource(from, to) : null;
    if (words) return words;
    const shown = [...element.querySelectorAll(WORDLESS)].some(one => range.intersectsNode(one));
    return shown ? section : null;
  }
}
