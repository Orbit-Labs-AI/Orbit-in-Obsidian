import { hash } from "../../shared/markdown/units.ts";
import { blockKinds, type Sheet, type WordPart } from "../../shared/search/types.ts";

export interface Piece { readonly digest: string; readonly from: number; readonly to: number }
const PROPERTIES = blockKinds.indexOf("properties"), HEADING = blockKinds.indexOf("heading");
const MOST_PIECES = 4_096;

/** Where links lead says nothing about the meaning, and an address may be long or private. */
const spoken = (text: string) => text.replace(/\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"\n]*")?\)/g, "]").replace(/<?\bhttps?:\/\/[^\s<>)\]]+>?/g, " ").trim();
const digestOf = (words: string) => hash(words, 10) + hash(words, 10, 1);

/** The end of a piece that begins at `from`: at the end of a line, a sentence or a word near the limit, otherwise at the limit. */
function endOf(text: string, from: number, to: number, most: number): number {
  if (to - from <= most) return to;
  const near = text.slice(from + Math.floor(most * 0.6), from + most);
  for (const mark of ["\n", "。", ". ", "；", "，", " "]) {
    const at = near.lastIndexOf(mark);
    if (at >= 0) return from + Math.floor(most * 0.6) + at + mark.length;
  }
  return from + most;
}

/**
 * A text in pieces of at most `most` characters for a model of vectors: neighbouring blocks below one heading together, a long block by itself in several.
 * Each has the title and the headings above it in front, because a paragraph alone often doesn't say what it is about.
 */
function* cutParts(title: string, text: string, parts: readonly WordPart[], most: number): Generator<Piece & { readonly words: string }> {
  const head = title.slice(0, Math.floor(most / 2)), room = most - head.length - 1;
  let count = 0;
  for (let index = 0; index < parts.length && count < MOST_PIECES; index++) {
    const start = parts[index]!.from;
    const end = index + 1 < parts.length ? Math.max(start, parts[index + 1]!.from) : text.length;
    for (let at = start; at < end && count < MOST_PIECES;) {
      const next = endOf(text, at, end, room), said = spoken(text.slice(at, next));
      if (/[\p{L}\p{N}]{2}/u.test(said)) {
        const words = `${head}\n${said}`;
        count++;
        yield { digest: digestOf(words), from: at, to: next, words };
      }
      at = next;
    }
  }
}

function titleOnly(title: string, most: number, at: number) {
  const words = title.slice(0, most);
  return { digest: digestOf(words), from: at, to: at, words };
}

export function* piecesOf(title: string, { text, blocks, parts }: Pick<Sheet, "text" | "blocks" | "parts">, most: number): Generator<Piece & { readonly words: string }> {
  if (parts?.length) {
    let count = 0;
    for (const piece of cutParts(title, text, parts, most)) { count++; yield piece; }
    if (!count && /[\p{L}\p{N}]{2}/u.test(title)) yield titleOnly(title, most, parts[0]!.from);
    return;
  }
  const above: { readonly level: number; readonly words: string }[] = [];
  let start = -1, end = -1, count = 0;
  function* close() {
    const from = start, to = end;
    start = -1;
    if (from < 0) return;
    const head = [title, ...above.map(({ words }) => words)].join(" › ").slice(0, Math.floor(most / 2)), room = most - head.length - 1;
    for (let at = from; at < to && count < MOST_PIECES;) {
      const next = endOf(text, at, to, room), said = spoken(text.slice(at, next));
      if (/[\p{L}\p{N}]{2}/u.test(said)) {
        const words = `${head}\n${said}`;
        count++;
        yield { digest: digestOf(words), from: at, to: next, words };
      }
      at = next;
    }
  }
  if (!blocks.from.length && text) { start = 0; end = text.length; }
  for (let i = 0; i < blocks.from.length; i++) {
    const kind = blocks.kind[i], from = blocks.from[i]!, to = blocks.to[i]!;
    if (kind === PROPERTIES) continue;
    if (kind === HEADING) {
      yield* close();
      const level = blocks.level[i]!;
      while (above.length && above.at(-1)!.level >= level) above.pop();
      above.push({ level, words: spoken(text.slice(from, to).replace(/^\s*#+\s*|\s*#*\s*$/g, "")).slice(0, 200) });
      continue;
    }
    if (start >= 0 && to - start > most / 2) yield* close();
    if (start < 0) start = from;
    end = Math.max(end, to);
  }
  yield* close();
  if (!count && /[\p{L}\p{N}]{2}/u.test(title)) yield titleOnly(title, most, 0);
}
