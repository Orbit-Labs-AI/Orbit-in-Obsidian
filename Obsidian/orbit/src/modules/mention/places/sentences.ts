import { short } from "../../../contracts/links.ts";
import { placeLink, type Span } from "../../../contracts/mention.ts";
import { linkTo } from "../../../shared/markdown/link.ts";
import { placeOf, spotOf, type FileKey, type Place } from "../../../shared/markdown/place.ts";
import type { Block, MarkdownTree } from "../../../shared/markdown/tree.ts";

export function sentences(text: string, whole: readonly Span[], language = "zh"): Span[] {
  const cuts: Span[] = [];
  let from = 0;
  for (const { index, segment } of new Intl.Segmenter(language, { granularity: "sentence" }).segment(text)) {
    const to = index + segment.length;
    if (to < text.length && whole.some(span => span.from < to && to < span.to)) continue;
    const part = text.slice(from, to), first = part.search(/\S/);
    if (first >= 0) cuts.push({ from: from + first, to: from + part.trimEnd().length });
    from = to;
  }
  return cuts;
}

export interface Passage {
  readonly is: "paragraph" | "sentence";
  readonly title: string;
  readonly place: Place;
  readonly parts: readonly Passage[];
}

function sliceSafe(text: string, max: number): string {
  if (text.length <= max || max <= 0) return text.slice(0, max);
  const high = text.charCodeAt(max - 1), low = text.charCodeAt(max);
  return text.slice(0, high >= 0xd800 && high <= 0xdbff && low >= 0xdc00 && low <= 0xdfff ? max - 1 : max);
}

const title = (words: string) => sliceSafe(words.trim().replace(/\s+/g, " "), 90);

export function paragraph(tree: MarkdownTree, file: FileKey, block: Block, language: string): Passage {
  const { from, to } = tree.locate(block).own, text = tree.text.slice(from, to);
  const whole = [...tree.inline(block), ...tree.literals(block)].map(span => ({ from: span.from - from, to: span.to - from }));
  const parts = sentences(text, whole, language).map(span => ({
    is: "sentence" as const, title: title(text.slice(span.from, span.to)), parts: [],
    place: placeOf(tree, file, spotOf([block], false, { from: from + span.from, to: from + span.to })),
  }));
  return { is: "paragraph", title: title(tree.plainText(block)), place: placeOf(tree, file, spotOf([block])), parts };
}

export function reference(row: Passage, vault?: string): string {
  const label = sliceSafe(row.title, 48).replace(/[\\[\]`$*_~<>|]/g, "\\$&");
  const suffix = "&open=" + short(placeLink.id) + (vault ? "&vault=" + encodeURIComponent(vault) : "");
  return "[" + label + "](" + linkTo(row.place) + suffix + ")";
}
