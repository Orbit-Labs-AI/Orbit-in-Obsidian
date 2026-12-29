import { short } from "../../contracts/links.ts";
import { placeLink } from "../../contracts/mention.ts";
import { linkTo } from "../../shared/markdown/link.ts";
import { parse } from "../../shared/markdown/parser.ts";
import type { Place } from "../../shared/markdown/place.ts";
import type { Span } from "../../shared/markdown/tree.ts";

export interface CitationSource {
  readonly n: number;
  readonly title: string;
  readonly address?: string;
  readonly link?: string;
}

const mark = /[ \t]*⟦(\d+)⟧/g;
const wide = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFF60]$/;
const literalBlock = new Set(["code", "formula", "html", "comment", "properties"]);

const label = (title: string): string => title.replace(/\s+/g, " ").trim().replace(/[\[\]\\]/g, "\\$&");
const encodeId = (id: string): string => encodeURIComponent(id).replace(/[()]/g, sign => "%" + sign.charCodeAt(0).toString(16));

export function linkFor(address: string): string {
  if (/^(?:obsidian|https?):/i.test(address)) return address;
  if (address.startsWith("file:")) return linkTo(address as Place) + "&open=" + short(placeLink.id);
  const colon = address.indexOf(":");
  if (colon > 0) return `obsidian://orbit?${address.slice(0, colon)}=${encodeId(address)}`;
  return `obsidian://orbit?item=${encodeId(address)}`;
}

function mergeSpans(spans: readonly Span[]): readonly Span[] {
  if (spans.length <= 1) return spans;
  const sorted = [...spans].sort((a, b) => a.from - b.from || a.to - b.to);
  const merged: { from: number; to: number }[] = [{ from: sorted[0]!.from, to: sorted[0]!.to }];
  for (let i = 1; i < sorted.length; i++) {
    const next = sorted[i]!, last = merged[merged.length - 1]!;
    if (next.from <= last.to) last.to = Math.max(last.to, next.to);
    else merged.push({ from: next.from, to: next.to });
  }
  return merged;
}

function isEscaped(words: string, position: number): boolean {
  let slashes = 0;
  for (let i = position - 1; i >= 0 && words[i] === "\\"; i--) slashes++;
  return slashes % 2 === 1;
}

export const unmarked = (words: string): string => words.replace(/[ \t]*(⟦\d*)?$/, "").replace(mark, "");

export function cite(
  words: string,
  sources: readonly CitationSource[],
): { readonly words: string; readonly cited: readonly number[] } {
  const known = new Map(sources.map(one => [one.n, one]));
  const cited = new Set<number>();
  const tree = parse(words);
  const literal = mergeSpans(
    [...tree.blocks()].flatMap(block =>
      literalBlock.has(block.kind) ? [tree.locate(block)] : [...tree.literals(block)],
    ),
  );
  let out = "";
  let at = 0;
  let next = 0;
  for (const found of words.matchAll(mark)) {
    const from = found.index;
    const to = from + found[0].length;
    const signAt = to - found[0].trimStart().length;
    while (next < literal.length && literal[next]!.to <= from) next++;
    if ((literal[next]?.from ?? Infinity) < to || isEscaped(words, signAt)) continue;
    out += words.slice(at, from);
    at = to;
    const source = known.get(Number(found[1]));
    if (!source) continue;
    const target = source.link ?? (source.address ? linkFor(source.address) : "");
    if (!target) continue;
    cited.add(source.n);
    const link = `[${label(source.title)}](${target})`;
    out += out.length === 0 || /\s$/.test(out) ? `(${link})` : wide.test(out) ? `（${link}）` : ` (${link})`;
  }
  return { words: out + words.slice(at), cited: [...cited] };
}
