import { conflictSides } from "../../../shared/markdown/conflict.ts";

export interface Line { readonly text: string; readonly from: number; readonly to: number; readonly line: number }

export function linesOf(text: string): Line[] {
  const lines: Line[] = [];
  for (let from = 0; from < text.length;) {
    const at = text.indexOf("\n", from), to = at < 0 ? text.length : at + 1;
    let end = at < 0 ? to : at;
    if (text[end - 1] === "\r" && end > from) end--;
    lines.push({ text: text.slice(from === 0 && text.startsWith("\uFEFF") ? 1 : from, end), from, to, line: lines.length });
    from = to;
  }
  return lines;
}
export const wordsOf = (lines: readonly Line[]) => lines.map(one => one.text).join("\n");

const ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[^\]]\][ \t]+)?/, FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
interface Fence { readonly sign: string; readonly length: number; readonly inside: number }

export function fenceTracker() {
  let open: Fence | null = null, item = 0, above = "";
  const strip = (text: string, width: number) => { let at = 0; while (at < width && (text[at] === " " || text[at] === "\t")) at++; return text.slice(at); };
  const read = (text: string): boolean => {
    const indent = /^[ \t]*/.exec(text)![0].length, blank = indent === text.length;
    if (open && open.inside && !blank && indent === 0) open = null;
    if (open) {
      const close = FENCE.exec(strip(text, open.inside));
      if (close && close[1]![0] === open.sign && close[1]!.length >= open.length && !close[2]!.trim()) open = null;
      return true;
    }
    let rest = text, width = 0;
    if (item && !blank && indent === 0 && !ITEM.test(text) && (!above.trim() || FENCE.test(text) || /^#{1,6} /.test(text))) item = 0;
    if (item && indent >= Math.min(item, 4)) { rest = strip(text, item); width = item; }
    for (let mark = ITEM.exec(rest); mark; mark = ITEM.exec(rest)) {
      width = item = width + mark[0].replace(/\[[^\]]\][ \t]+$/, "").length;
      rest = rest.slice(mark[0].length);
    }
    const fence = FENCE.exec(rest);
    if (!fence || (fence[1]![0] === "`" && fence[2]!.includes("`"))) return false;
    open = { sign: fence[1]![0]!, length: fence[1]!.length, inside: width };
    return true;
  };
  return {
    line(text: string) { const code = read(text); above = text; return code; },
    get open() { return open !== null; },
    reset() { open = null; item = 0; above = ""; },
  };
}

export function versionsOf(text: string, lines: readonly Line[]): readonly (readonly Line[])[] {
  const sides = conflictSides(text, lines), of = (own: "ours" | "theirs") => lines.filter((_, at) => sides[at] === "both" || sides[at] === own);
  return sides.includes("mark") ? [of("ours"), of("theirs")] : [lines];
}
