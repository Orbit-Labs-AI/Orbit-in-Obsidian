import { diffKeys } from "../diff.ts";
import { countWords, readsAs, unitsOf, withoutComments, wordsOf } from "./words.ts";

const properties = /^\uFEFF?---\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;
/** The lines of a note that can hold words: no properties, no comments, no empty lines. */
export const linesOf = (text: string): readonly string[] =>
  withoutComments(text.replace(properties, "").split(/\r\n|\n|\r/)).map(line => line.trim()).filter(Boolean);
export const wordsIn = (lines: readonly string[]): number => lines.reduce((sum, line) => sum + countWords(wordsOf(line)), 0);

export interface Change {
  readonly plus: number;
  readonly minus: number;
  /** The words that came, for keywords and names. */
  readonly text: string;
  /** Something that a reader sees is different, even if no word is. */
  readonly touched: boolean;
}

/** Where a name in braces was begun or ended within the new words, it goes along as a whole. */
function around(line: string, from: number, to: number): string {
  const brace = line.lastIndexOf("@{", from);
  if (brace >= 0 && !line.slice(brace, from).includes("}")) {
    const close = line.indexOf("}", to);
    return line.slice(brace, close < 0 ? to : close + 1);
  }
  return line.slice(from > 0 && line[from - 1] === "@" ? from - 1 : from, to);
}

function rewritten(before: string, after: string) {
  if (readsAs(before) === readsAs(after)) return { plus: 0, minus: 0, text: "" };
  const old = unitsOf(wordsOf(before)), words = wordsOf(after), now = unitsOf(words), came: string[] = [];
  let plus = 0, minus = 0;
  for (const { a0, a1, b0, b1 } of diffKeys(old.map(one => one.text), now.map(one => one.text))) {
    minus += a1 - a0;
    plus += b1 - b0;
    if (b1 > b0) came.push(around(words, now[b0]!.from, now[b1 - 1]!.to));
  }
  return { plus, minus, text: came.join(" ") };
}

function alike(a: string, b: string): number {
  const most = Math.min(a.length, b.length);
  let start = 0, end = 0;
  while (start < most && a[start] === b[start]) start++;
  while (end < most - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start + end;
}

/** So many changed lines are compared with each other; beyond that each stands for itself. */
const COMPARED = 256;
/**
 * The words that came and went between two states of a note. A line that only moved counts neither way.
 * Whoever counts, a device while somebody writes or a computer from Git, asks this one function, so both say the same of the same change.
 */
export function changeOf(before: readonly string[], after: readonly string[]): Change {
  const left = new Map<string, number>();
  for (const line of before) left.set(line, (left.get(line) ?? 0) + 1);
  const came = after.filter(line => { const n = left.get(line) ?? 0; if (n) left.set(line, n - 1); return !n; });
  const went = before.filter(line => { const n = left.get(line) ?? 0; if (n) left.set(line, n - 1); return n > 0; });
  const free = new Set(came.keys()), close = came.length <= COMPARED && went.length <= COMPARED, text: string[] = [];
  let plus = 0, minus = 0, touched = false;
  for (const line of went) {
    let best = -1, most = 0;
    if (close) for (const at of free) { const same = alike(line, came[at]!); if (same > most) { most = same; best = at; } }
    if (best < 0) { minus += countWords(wordsOf(line)); touched = true; continue; }
    free.delete(best);
    const one = rewritten(line, came[best]!);
    plus += one.plus;
    minus += one.minus;
    touched ||= readsAs(line) !== readsAs(came[best]!);
    if (one.text) text.push(one.text);
  }
  for (const at of free) { plus += countWords(wordsOf(came[at]!)); touched = true; text.push(came[at]!); }
  return { plus, minus, text: text.join("\n"), touched };
}
