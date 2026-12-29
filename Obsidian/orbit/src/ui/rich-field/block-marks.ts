import type { NoteMark } from "../../contracts/editor.ts";
import { FORMULA, isLetter, letters, lettersIn, type Words } from "../../shared/markdown/shown.ts";
import { MarkBadgeWidget, markAttrs, SAFE_CLASS } from "./note-marks.ts";

const BOXES = "div, p, li, td, th, pre, h1, h2, h3, h4, h5, h6, blockquote, section";
/** Drawn in a block, but not from the words of its source. */
const OTHERS = "button, svg, .internal-embed, .footnote-ref, .footnote-backref, .collapse-indicator, .code-block-flair, .orbit, .math *";

/** A mark in one block, counted from the start of the block. */
export interface Placed { readonly owner: string; readonly mark: NoteMark; readonly endsHere: boolean }
/** The words of one drawn paragraph, heading, item, cell or code block, and the nodes that draw them. */
interface Line { readonly box: HTMLElement; text: string; readonly pieces: { readonly node: Text | HTMLElement; readonly from: number }[] }
export interface Drawing { readonly stands: readonly HTMLElement[]; readonly ends: readonly (() => void)[] }

export const NOTHING: Drawing = { stands: [], ends: [] };

/** The marks that stand on just this element, the innermost last. */
export const marksAt = (standing: ReadonlyMap<Element, readonly Placed[]>, el: Element): readonly Placed[] => standing.get(el) ?? [];

const byText = <T extends { readonly text: string }>(all: readonly T[]) => Map.groupBy(all, ({ text }) => text);

function linesOf(root: HTMLElement): readonly Line[] {
  const lines = new Map<HTMLElement, Line>(), take = (el: Element) => el.matches(OTHERS) ? 2 : el.matches(".math") ? 1 : 3;
  const walker = root.ownerDocument.createTreeWalker(root, 5, node => node.nodeType === 1 ? take(node as Element) : take(node.parentElement!) === 1 ? 2 : 1);
  for (let node = walker.nextNode() as Text | HTMLElement | null; node; node = walker.nextNode() as Text | HTMLElement | null) {
    const box = node.parentElement!.closest<HTMLElement>(BOXES)!, line = lines.get(box) ?? { box, text: "", pieces: [] };
    lines.set(box, line);
    line.pieces.push({ node, from: line.text.length });
    line.text += "data" in node ? letters(node.data) : FORMULA;
  }
  return [...lines.values()];
}

/** The nodes that draw these letters, cut so that they draw nothing else. */
function nodesOf({ pieces }: Line, first: number, end: number): readonly (Text | HTMLElement)[] {
  const cut = (letter: number, after: 0 | 1) => {
    const index = pieces.findLastIndex(({ from }) => from <= letter), { node, from } = pieces[index]!;
    if (!("data" in node)) return index;
    let at = 0;
    for (let left = letter - from; !isLetter(node.data, at) || left-- > 0; at++);
    at += after;
    if (!at || at === node.data.length) return index;
    pieces.splice(index + 1, 0, { node: node.splitText(at), from: letter + after });
    return index + 1 - after;
  };
  const start = cut(first, 0);
  return pieces.slice(start, cut(end - 1, 1) + 1).map(({ node }) => node);
}

function boxOf(lines: readonly Line[]): HTMLElement {
  let box = lines[0]!.box;
  while (!lines.every(line => box.contains(line.box))) box = box.parentElement!;
  return box.closest<HTMLElement>(BOXES)!;
}

/** Also takes out the marks in a piece of coloured code that Obsidian took over from an older block. */
export function clear(el: HTMLElement, { stands, ends } = NOTHING): void {
  for (const end of ends) end();
  const own = [...stands, ...el.querySelectorAll("code .orbit-note-mark, code .orbit-note-mark-badge")];
  for (const one of own) {
    if (one.matches(".orbit-note-mark")) one.replaceWith(...one.childNodes);
    else if (one.matches(".orbit-note-mark-badge")) one.remove();
  }
  if (own.length) el.normalize();
}

/**
 * Lays the drawn words of a block and those of its source beside each other, and draws all its marks.
 * Equal lines are told apart by their order, if as many are drawn as written. A mark whose words aren't certain stands on the whole block.
 */
export function draw(standing: WeakMap<Element, readonly Placed[]>, el: HTMLElement, source: string, marks: readonly Placed[], words: readonly Words[]): Drawing {
  const doc = el.ownerDocument, written = byText(words), drawn = byText(linesOf(el)), stands: HTMLElement[] = [], ends: (() => void)[] = [];
  const lineOf = (one: Words) => {
    const here = written.get(one.text)!, there = drawn.get(one.text);
    return there?.length === here.length ? there[here.indexOf(one)] : undefined;
  };
  const stand = (one: HTMLElement, placed: Placed) => {
    stands.push(one);
    standing.set(one, [...standing.get(one) ?? [], placed]);
    return one;
  };
  /** The shorter mark stands inside the longer one. */
  for (const placed of [...marks].sort(({ mark: a }, { mark: b }) => b.to - b.from - (a.to - a.from))) {
    const { owner, mark, endsHere } = placed, { from, to } = mark, attrs = markAttrs(owner, mark), here = source.slice(Math.max(0, from), to);
    const parts = words.flatMap(one => {
      if (one.to.at(-1)! <= from || one.from[0]! >= to) return [];
      const span = lettersIn(one, mark);
      return span.from < span.to ? [{ line: lineOf(one), ...span }] : [];
    });
    /** Only the sign of a list or a quote is left of a mark whose words stand in another block. */
    if (!parts.length && here.length < to - from && !/[\p{L}\p{N}]/u.test(here)) continue;
    const lines = parts.flatMap(({ line }) => line ?? []), certain = lines.length > 0 && lines.length === parts.length;
    let last: HTMLElement | undefined;
    if (certain && mark.kind !== "block" && mark.kind !== "line") {
      for (const node of parts.flatMap(({ line, from, to }) => nodesOf(line!, from, to))) {
        if (!last || node.previousSibling !== last) {
          last = stand(doc.createElement("span"), placed);
          last.className = "orbit-note-mark" + (mark.className && SAFE_CLASS.test(mark.className) ? " " + mark.className : "");
          for (const [name, value] of Object.entries(attrs)) last.setAttribute(name, value);
          node.before(last);
        }
        last.append(node);
      }
    } else {
      const box = stand(certain ? boxOf(lines) : el, placed);
      if (!certain && here.trim() !== source.trim()) attrs["data-orbit-tone"] = "muted";
      box.classList.add("orbit-note-mark-line");
      for (const [name, value] of Object.entries(attrs)) box.setAttribute(name, value);
      ends.push(() => {
        box.classList.remove("orbit-note-mark-line");
        for (const name of Object.keys(attrs)) box.removeAttribute(name);
        standing.delete(box);
      });
    }
    if (!mark.badge || !endsHere) continue;
    const badge = new MarkBadgeWidget(owner, mark.id, mark.badge).render(doc);
    if (last) last.after(badge);
    else {
      const box = stands.at(-1)!;
      (box.querySelector(":scope > p:only-child") ?? box).append(badge);
    }
    stand(badge, placed);
  }
  return { stands, ends };
}
