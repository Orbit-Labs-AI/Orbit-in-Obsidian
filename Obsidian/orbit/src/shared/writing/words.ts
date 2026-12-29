import { noteTitle } from "../path.ts";
/** Han, kana and hangul count by character, everything else by word. */
export const CJK = "\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}";
const LETTER = `(?:(?![${CJK}])[\\p{L}\\p{N}\\p{M}])`;
const isCjk = new RegExp(`[${CJK}]`, "u"), isPart = new RegExp(`^${LETTER}$`, "u"), isLetter = /^\p{L}$/u, isNumber = /^\p{N}$/u;
export const addresses = /\b(?:https?|ftp|file|obsidian):\/\/[^\s<>()[\]"'`]+|\bwww\.[^\s<>()[\]"'`]+/giu;
const marker = /^[ \t]*(?:>[ \t]?)*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]\n]\](?:[ \t]+|$))?/gmu;
export const mayHaveAddress = (text: string): boolean => text.includes("://") || /www\./i.test(text);

/** What a character is, as bits: 1 counts by itself, 2 is part of a word, 4 joins two parts, 8 is a letter, 16 a digit. */
export const Kind = { single: 1, part: 2, joins: 4, letter: 8, digit: 16 } as const;
const ascii = Uint8Array.from({ length: 128 }, (_, code) =>
  code >= 48 && code <= 57 ? Kind.part | Kind.digit : (code >= 65 && code <= 90) || (code >= 97 && code <= 122) ? Kind.part | Kind.letter : code === 39 || code === 45 || code === 95 ? Kind.joins : 0);
const known = new Map<number, number>([[0x2019, Kind.joins]]);

export function kindOf(code: number): number {
  if (code < 128) return ascii[code]!;
  if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0xac00 && code <= 0xd7a3)) return Kind.single | Kind.letter;
  const found = known.get(code);
  if (found !== undefined) return found;
  const text = String.fromCodePoint(code), sort = isLetter.test(text) ? Kind.letter : isNumber.test(text) ? Kind.digit : 0;
  const kind = isCjk.test(text) ? Kind.single | sort : isPart.test(text) ? Kind.part | sort : 0;
  if (known.size >= 4_096) known.clear();
  known.set(code, kind);
  return kind;
}

/** An address counts as one word; the marks of a list, and its box, don't count. */
export function countWords(text: string): number {
  let count = 0, inWord = false, rest = text;
  if (mayHaveAddress(rest)) rest = rest.replace(addresses, () => { count++; return " "; });
  rest = rest.replace(marker, " ");
  for (let at = 0; at < rest.length;) {
    const code = rest.codePointAt(at)!, step = code > 0xffff ? 2 : 1, kind = kindOf(code);
    if (kind & Kind.single) { count++; inWord = false; }
    else if (kind & Kind.part) { if (!inWord) count++; inWord = true; }
    else if (!(inWord && kind & Kind.joins && at + step < rest.length && kindOf(rest.codePointAt(at + step)!) & Kind.part)) inWord = false;
    at += step;
  }
  return count;
}

const comments = /<!--[\s\S]*?(?:-->|$)|%%[\s\S]*?(?:%%|$)/g, embeds = /!\[\[[^\]\n]*\]\]/g, wikilinks = /\[\[([^\]|\n]*)(?:\|([^\]\n]*))?\]\]/g;
const links = /!?\[([^\]\n]*)\]\((?:<[^>\n]*>|(?:[^()\s]|\([^()\s]*\))*)(?:\s+"[^"\n]*")?\)/g, tags = /<\/?[A-Za-z][^<>\n]*>/g, blockId = /(^|\s)\^[A-Za-z0-9-]+\s*$/;
const leaf = (target: string) => noteTitle(target.split("#")[0]!) || target.replace(/^#+/, "");
/** What a reader sees of a line: the name of a link and not its address, no comment, no tag, no block ID. */
export const visible = (line: string): string => !/[<%![\]^]/.test(line) ? line
  : line.replace(comments, " ").replace(embeds, " ").replace(wikilinks, (_, target: string, alias?: string) => alias ?? leaf(target)).replace(links, "$1").replace(tags, " ").replace(blockId, "$1");
export const hides = { comments, embeds, wikilinks, links, tags, leaf } as const;

/** Takes comments out that reach over several lines, line by line. */
export function withoutComments(lines: readonly string[]): string[] {
  let open: "%%" | "-->" | "" = "";
  return lines.map(line => {
    let rest = line, kept = "";
    while (rest) {
      if (open) {
        const at = rest.indexOf(open);
        if (at < 0) break;
        rest = rest.slice(at + open.length);
        open = "";
        continue;
      }
      const percent = rest.indexOf("%%"), angle = rest.indexOf("<!--");
      if (percent < 0 && angle < 0) { kept += rest; break; }
      const isPercent = percent >= 0 && (angle < 0 || percent < angle), at = isPercent ? percent : angle;
      kept += rest.slice(0, at) + " ";
      rest = rest.slice(at + (isPercent ? 2 : 4));
      open = isPercent ? "%%" : "-->";
    }
    return kept;
  });
}

/** Two lines with the same key read the same. A link that only got another address keeps its key. */
export const readsAs = (line: string): string => visible(line.replace(/\[\[[^\]|\n]*\]\]/g, "\x01")).replace(/\s+/g, "");
const unit = new RegExp(`${addresses.source}|[${CJK}]|${LETTER}+(?:['’_\\-]${LETTER}+)*`, "giu");
export interface Unit { readonly text: string; readonly from: number; readonly to: number }
export const wordsOf = (line: string): string => visible(line).replace(marker, "");
export const unitsOf = (words: string): readonly Unit[] => Array.from(words.matchAll(unit), ({ 0: text, index }) => ({ text, from: index, to: index + text.length }));
