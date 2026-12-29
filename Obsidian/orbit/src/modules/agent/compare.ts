import { diffHunks } from "../../shared/hunks.ts";

export interface Piece { readonly text: string; readonly differs: boolean }
export interface Compared { readonly goes: readonly Piece[]; readonly comes: readonly Piece[]; readonly alike: "same" | "partly" | "hardly" }
type Side = "a" | "b";
interface Range { readonly a: readonly [from: number, to: number]; readonly b: readonly [from: number, to: number] }

/** Scripts without spaces are compared sign by sign, all others word by word. */
const SIGN = "[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}]";
const PIECES = new RegExp(`${SIGN}|(?:(?!${SIGN})[\\p{L}\\p{N}\\p{M}])+|\\s+|[^]`, "gu");
const INNER = new RegExp(`(?!${SIGN})[\\p{L}\\p{N}\\p{M}\\u200d\\ufe0f\\ud800-\\udfff]`, "u");
const MOST = 4_000_000, TOO_SHORT = 3;
const isInner = (sign: string | undefined): boolean => sign !== undefined && INNER.test(sign);

/** The same words in both texts. Marks end at whole words, and a scrap that is the same between two changes counts to them. */
export function compare(before: string, after: string): Compared {
  const texts = { a: before, b: after }, ranges: Range[] = [];
  let shift = 0;
  for (const { from, to, insert } of diffHunks(before, after, { words: PIECES, most: MOST })) {
    let start = from, end = to;
    const inB = (at: number): number => at + shift, endB = from + shift + insert.length - to;
    const begins = isInner(before.slice(from, to)[0]) || isInner(insert[0]), ends = isInner(before.slice(from, to).at(-1)) || isInner(insert.at(-1));
    if (begins) while (isInner(before[start - 1])) start--;
    if (ends) while (isInner(before[end])) end++;
    const range: Range = { a: [start, end], b: [inB(start), end + endB] }, last = ranges.at(-1), between = last && before.slice(last.a[1], start);
    if (last && (start <= last.a[1] || (!between!.includes("\n") && between!.trim().length < TOO_SHORT))) ranges[ranges.length - 1] = { a: [last.a[0], end], b: [last.b[0], range.b[1]] };
    else ranges.push(range);
    shift += insert.length - (to - from);
  }
  const shared = before.length - ranges.reduce((sum, { a: [from, to] }) => sum + to - from, 0);
  const cut = (side: Side): Piece[] => {
    let at = 0;
    const pieces = ranges.flatMap(({ [side]: [from, to] }) => {
      const both = [{ text: texts[side].slice(at, from), differs: false }, { text: texts[side].slice(from, to), differs: true }];
      at = to;
      return both;
    });
    return [...pieces, { text: texts[side].slice(at), differs: false }].filter(({ text }) => text);
  };
  if (!ranges.length) return { goes: cut("a"), comes: cut("b"), alike: "same" };
  if (shared * 2 >= Math.min(before.length, after.length)) return { goes: cut("a"), comes: cut("b"), alike: "partly" };
  return { goes: [{ text: before, differs: false }], comes: [{ text: after, differs: false }], alike: "hardly" };
}

/** The text as it stands in the file, sign by sign. */
export const drawPieces = (pieces: readonly Piece[], tag: "del" | "ins") => (element: HTMLElement): void => {
  const { ownerDocument } = element, box = ownerDocument.createElement("div");
  box.className = "orbit orbit-agent-text";
  box.dir = "auto";
  for (const { text, differs } of pieces) {
    const piece = ownerDocument.createElement(differs ? tag : "span");
    piece.className = "orbit";
    piece.textContent = text;
    box.append(piece);
  }
  element.append(box);
};
