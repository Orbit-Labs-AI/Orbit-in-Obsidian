import { bare, inQuotes, splits, unquote } from "./values.ts";

/** One line of a block, `name: value`. Lines count from 1, columns from 0. */
export interface Pair {
  readonly line: number;
  readonly name: string;
  readonly nameAt: number;
  readonly raw: string;
  readonly at: number;
  readonly indent: number;
  /** Understood for certain, though its colon is written in another way. */
  readonly loose: boolean;
  /** Its value stood below it, one entry a line. */
  readonly stacked: boolean;
}
export interface Cut {
  readonly pairs: readonly Pair[];
  /** Lines that say nothing in this way. */
  readonly strange: readonly number[];
  /** The last line that is finished. */
  readonly complete: number;
}

const NAME = "\"[^\"]{1,60}\"|'[^']{1,60}'|[^\\s:：\"'#][^:：]{0,59}?";
const PAIR = new RegExp(`^(\\s*)([-*]\\s+)?(${NAME})\\s*(:(?=\\s|$)|：)\\s*(.*)$`, "u");
const TIGHT = /^(\s*)([-*]\s+)?(\p{L}[\p{L}\p{N}_-]{0,59})\s*([:=])\s*(\S.*)$/u;
const REMARK = /^\s*(?:#(?:\s|$)|%%|\/\/)/;
const ENTRY = /^\s*[-*]\s+(.*)$/;

function pairIn(raw: string, line: number): Pair | null {
  const pair = PAIR.exec(raw), hit = pair ?? TIGHT.exec(raw);
  if (!hit) return null;
  const [, indent = "", bullet = "", name = "", colon, value = ""] = hit;
  return {
    line, name: unquote(name.trim()).trim(), nameAt: indent.length + bullet.length, raw: value.trim(), at: raw.length - value.length,
    indent: indent.replaceAll("\t", "  ").length, loose: !pair || colon === "：", stacked: false,
  };
}
const asEntry = (entry: string): string => /^".*"$|^\[\[.*\]\]$/u.test(entry) || !splits(entry) ? entry : inQuotes(entry);

export function cutLines(lines: readonly string[], unfinished: boolean, isKind: (name: string) => boolean): Cut {
  const pairs: Pair[] = [], stacks = new Map<Pair, string[]>(), strange: number[] = [];
  let complete = 0;
  for (const [index, raw] of lines.entries()) {
    const line = index + 1, above = pairs.at(-1), entry = ENTRY.exec(raw)?.[1];
    if (unfinished && line === lines.length) break;
    if (!raw.trim() || REMARK.test(raw)) continue;
    complete = line;
    if (entry && above && !above.raw && !(above === pairs[0] && isKind(above.name))) {
      stacks.set(above, [...stacks.get(above) ?? [], asEntry(bare(entry))]);
      continue;
    }
    const pair = pairIn(raw, line);
    if (pair) pairs.push(pair);
    else if (!pairs.length && isKind(raw)) pairs.push({ line, name: raw.trim(), nameAt: raw.search(/\S/), raw: "", at: raw.length, indent: 0, loose: false, stacked: false });
    else strange.push(line);
  }
  return { pairs: pairs.map(pair => stacks.has(pair) ? { ...pair, raw: `[${stacks.get(pair)!.join(", ")}]`, stacked: true } : pair), strange, complete };
}
