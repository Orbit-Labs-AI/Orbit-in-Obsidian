import type { Span } from "./tree.ts";

type Grammar = "links" | "marks";

export const htmlSpace = (ch: string | undefined, grammar: Grammar = "links") =>
  ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || (grammar === "links" && ch === "\f");

const letter = (ch: string | undefined) =>
  ch !== undefined && ((ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z"));

export class HtmlTags {
  readonly text: string;
  readonly #grammar: Grammar;
  readonly #nameChar: RegExp;
  #lower?: string;

  constructor(text: string, grammar: Grammar) {
    this.text = text;
    this.#grammar = grammar;
    this.#nameChar = grammar === "links" ? /[A-Za-z0-9:-]/ : /[A-Za-z0-9-]/;
  }

  next(start: number) {
    const { text } = this;
    while (start < text.length) {
      const from = text.indexOf("<", start);
      if (from < 0) return;
      start = from + 1;
      if (text.startsWith("<!--", from)) {
        const end = text.indexOf("-->", from + 4);
        if (end < 0) return;
        start = end + 3;
        continue;
      }
      if (!letter(text[from + 1])) continue;
      let end = from + 2;
      while (end < text.length && this.#nameChar.test(text[end]!)) end++;
      return { from, tag: text.slice(from + 1, end).toLowerCase(), end };
    }
  }

  close(tag: string, start: number): number {
    const { text } = this, needle = "</" + tag;
    const lower = this.#lower ??= text.toLowerCase();
    for (let at = lower.indexOf(needle, start); at >= 0; at = lower.indexOf(needle, at + 2)) {
      let end = at + needle.length;
      while (htmlSpace(text[end], this.#grammar)) end++;
      if (text[end] === ">") return end + 1;
    }
    return text.length;
  }

  codeSpans(offset: number): Span[] {
    const { text } = this, spans: Span[] = [];
    let cursor = 0;
    while (cursor < text.length) {
      const head = this.next(cursor);
      if (!head) break;
      cursor = head.end;
      while (cursor < text.length && text[cursor] !== ">") {
        const ch = text[cursor++];
        if (ch === '"' || ch === "'") {
          const end = text.indexOf(ch, cursor);
          if (end < 0) return spans;
          cursor = end + 1;
        }
      }
      if (cursor === text.length) break;
      const selfClosing = text[cursor - 1] === "/";
      cursor++;
      if (!selfClosing && (head.tag === "code" || head.tag === "pre")) {
        cursor = this.close(head.tag, cursor);
        spans.push({ from: offset + head.from, to: offset + cursor });
      }
    }
    return spans;
  }
}

export function insideHtmlCode({ from, to }: Span, spans: readonly Span[]): boolean {
  // Skipping to each closing tag leaves ordered, disjoint spans.
  let low = 0, high = spans.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (spans[mid]!.from <= from) low = mid + 1;
    else high = mid;
  }
  return low > 0 && to <= spans[low - 1]!.to;
}
