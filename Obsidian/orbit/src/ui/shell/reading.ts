import type { Life } from "../life.ts";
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

  #selection: (() => void) | undefined;
  select(root: HTMLElement, path: string, text: string, span: Span, owner: Life) {
    this.#selection?.();
    const life = owner.child();
    this.#selection = () => life.end();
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
        const nodes: Text[] = [];
        const inside = page.createTreeWalker(section, 4);
        for (let at = inside.nextNode() as Text | null; at; at = inside.nextNode() as Text | null) {
          if (!at.parentElement?.closest(NOT_OF_THE_NOTE)) nodes.push(at);
        }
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

  #within(tree: MarkdownTree, section: Span, element: HTMLElement, range: Range): Span | null {
    const walker = element.ownerDocument.createTreeWalker(element, 4);
    let drawing = "", from = -1, to = -1;
    for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
      if (node.parentElement!.closest(NOT_OF_THE_NOTE)) continue;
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
