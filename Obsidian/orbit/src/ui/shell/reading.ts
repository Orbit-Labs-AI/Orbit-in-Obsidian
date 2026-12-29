import type { MarkdownPostProcessorContext } from "obsidian";
import { parse } from "../../shared/markdown/parser.ts";
import { drawnFrom } from "../../shared/markdown/shown.ts";
import { FileText } from "../../shared/markdown/text.ts";
import type { MarkdownTree, Span } from "../../shared/markdown/tree.ts";

/** Words that Obsidian or a plugin adds to a drawn note, and those of an embedded one. */
const NOT_OF_THE_NOTE = "button, .internal-embed, .collapse-indicator, .code-block-flair, .orbit, mjx-container, mjx-assistive-mml, .mod-header, .mod-footer";
const WORDLESS = "img, video, audio, iframe, canvas, svg, .internal-embed, hr";

/** Obsidian tells which lines a drawn section shows only while it draws, so the way to ask again is kept with each. */
export class Sections {
  readonly #asked = new WeakMap<Element, MarkdownPostProcessorContext>();
  readonly hear = (element: HTMLElement, context: MarkdownPostProcessorContext) => { this.#asked.set(element, context); };

  #sectionsIn(range: Range): readonly HTMLElement[] {
    const at = (node: Node) => {
      let element = node.nodeType === 1 ? node as HTMLElement : node.parentElement;
      while (element && !this.#asked.has(element)) element = element.parentElement;
      return element;
    };
    const { startContainer, endContainer } = range, first = at(startContainer) ?? at(endContainer);
    return first?.parentElement ? [...first.parentElement.children].filter((one): one is HTMLElement => this.#asked.has(one) && range.intersectsNode(one)) : [];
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
    const nodes = [...this.#words(element)].filter(({ data }) => data.trim()), drawing = nodes.map(({ data }) => data).join(""), drawn = drawnFrom(parse(text), section, drawing);
    let at = 0;
    return nodes.filter(({ data }) => {
      const from = at, source = drawn.toSource(from, at += data.length);
      return source && source.from < Math.max(span.to, span.from + 1) && source.to > span.from;
    });
  }
  *#words(element: HTMLElement): Generator<Text> {
    const walker = element.ownerDocument.createTreeWalker(element, 4);
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) if (!node.parentElement!.closest(NOT_OF_THE_NOTE)) yield node;
  }

  #within(tree: MarkdownTree, section: Span, element: HTMLElement, range: Range): Span | null {
    let drawing = "", from = -1, to = -1;
    for (const node of this.#words(element)) {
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
