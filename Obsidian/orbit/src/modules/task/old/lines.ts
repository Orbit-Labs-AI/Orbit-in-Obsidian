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

const OURS = /^<{7}(?:[ \t]|$)/, BASE = /^\|{7}(?:[ \t]|$)/, THEIRS = /^={7}[ \t]*$/, END = /^>{7}(?:[ \t]|$)/;
export const isConflictLine = (text: string) => OURS.test(text) || BASE.test(text) || THEIRS.test(text) || END.test(text);
export function versionsOf(lines: readonly Line[]): readonly (readonly Line[])[] {
  if (!lines.some(one => OURS.test(one.text)) || !lines.some(one => END.test(one.text))) return [lines];
  const ours: Line[] = [], theirs: Line[] = [];
  let side = "both", split = false;
  for (const [at, one] of lines.entries()) {
    if (side === "both" && OURS.test(one.text) && closes(lines, at)) { side = "ours"; split = true; }
    else if (side === "ours" && BASE.test(one.text)) side = "base";
    else if ((side === "ours" || side === "base") && THEIRS.test(one.text)) side = "theirs";
    else if (side === "theirs" && END.test(one.text)) side = "both";
    else {
      if (side === "both" || side === "ours") ours.push(one);
      if (side === "both" || side === "theirs") theirs.push(one);
    }
  }
  return split ? [ours, theirs] : [lines];
}
function closes(lines: readonly Line[], from: number) {
  let middle = false;
  for (let i = from + 1; i < lines.length; i++) {
    const { text } = lines[i]!;
    if (OURS.test(text)) return false;
    if (THEIRS.test(text)) middle = true;
    else if (middle && END.test(text)) return true;
  }
  return false;
}
