import { parse } from "./parser.ts";
import { end as lineEnd, Input, type Line } from "./source.ts";
import { placeFor } from "./place.ts";
import type { Block, Inline, MarkdownTree } from "./tree.ts";

export function standaloneBlockEmbed(tree: MarkdownTree, block: Block) {
  if (block.kind !== "paragraph" || !tree.roots.includes(block)) return null;
  const links = tree.inline(block), link = links[0];
  if (links.length !== 1 || link?.kind !== "wikilink" || !link.embed || !link.block
    || tree.source(block).trim() !== tree.text.slice(link.from, link.to)) return null;
  return { target: link.target, block: link.block };
}

export function blockEmbedAt(text: string, offset: number) {
  const tree = parse(text), block = tree.blockAt(offset);
  return block && standaloneBlockEmbed(tree, block) ? placeFor(tree, block) : null;
}

export const LINE_PREFIX = /^(\s*(?:>\s*)*(?:(?:[-*+]|\d{1,9}[.)])\s+(?:\[.\]\s+)?)?)/;
export const PLAIN_URL = /^https?:\/\/[^\s<>"]+$/i;
export const LITERAL_BLOCKS = new Set(["code", "formula", "comment", "properties", "html", "linkDefinition"]);

export interface ParsedLineLink {
  readonly to: string;
  readonly isNote: boolean;
  readonly start: number;
  readonly end: number;
  readonly bare: boolean;
  readonly label: string | null;
  readonly name: string | null;
  readonly width: number | null;
  readonly title: string | null;
}

export function splitWidth(label: string): { readonly name: string; readonly width: number | null } {
  const m = /\|(\d{2,4})$/.exec(label);
  if (!m) return { name: label, width: null };
  let slashes = 0;
  for (let i = m.index - 1; i >= 0 && label[i] === "\\"; i--) slashes++;
  if (slashes % 2) return { name: label, width: null };
  return { name: label.slice(0, m.index), width: Number(m[1]) };
}

export function mayBeLinkLine(text: string): boolean {
  if (typeof text !== "string" || text.length < 4) return false;
  if (text.includes("://")) return true;
  const open = text.indexOf("[[");
  return open >= 0 && text.indexOf("]]", open + 2) > open;
}

export function standaloneLineLink(lineText: string, part: Inline, lineFrom: number): ParsedLineLink | null {
  if (part.kind !== "link" && part.kind !== "address" && part.kind !== "wikilink") return null;
  if ((part.kind === "link" || part.kind === "wikilink") && part.embed) return null;
  if (part.kind !== "wikilink" && !PLAIN_URL.test(part.address)) return null;
  const rawStart = part.from - lineFrom;
  const rawEnd = part.to - lineFrom;
  if (rawStart < 0 || rawEnd > lineText.length) return null;
  const open = part.kind === "address" && rawStart > 0 && lineText[rawStart - 1] === "<";
  if (part.kind === "address" && open !== (lineText[rawEnd] === ">")) return null;
  const start = open ? rawStart - 1 : rawStart;
  const end = open ? rawEnd + 1 : rawEnd;
  const prefixLen = LINE_PREFIX.exec(lineText)?.[1]?.length ?? 0;
  if (start !== prefixLen || lineText.slice(end).trim()) return null;
  if (part.kind === "address") {
    return {
      to: part.address,
      isNote: false,
      start,
      end,
      bare: true,
      label: null,
      name: null,
      width: null,
      title: null,
    };
  }
  if (part.kind === "wikilink") {
    const suffix = part.block ? `#^${part.block}` : part.heading ? `#${part.heading}` : "";
    const to = `${part.target}${suffix}`;
    if (!to) return null;
    const label = part.alias;
    const split = label !== null ? splitWidth(label) : null;
    return {
      to,
      isNote: true,
      start,
      end,
      bare: label === null,
      label,
      name: split ? split.name : null,
      width: split ? split.width : null,
      title: null,
    };
  }
  const { name, width } = splitWidth(part.label);
  return {
    to: part.address,
    isNote: false,
    start,
    end,
    bare: false,
    label: part.label,
    name,
    width,
    title: part.title,
  };
}

export function parseLinkLine(text: string): ParsedLineLink | null {
  if (!mayBeLinkLine(text)) return null;
  const prefix = LINE_PREFIX.exec(text)?.[1] ?? "";
  const tail = text.slice(prefix.length);
  if (!mayBeLinkLine(tail)) return null;
  const tree = parse(tail);
  const block = tree.roots[0];
  const part = block?.kind === "paragraph"
    ? tree.inline(block).find(p => p.kind === "link" || p.kind === "address" || p.kind === "wikilink")
    : undefined;
  const link = part ? standaloneLineLink(tail, part, 0) : null;
  if (!link) return null;
  return { ...link, start: prefix.length + link.start, end: prefix.length + link.end };
}

export function readLines(text: string, count?: number): Line[] {
  const input = new Input(text, 0, 0, { blocks: 0, characters: 0, steps: 0 });
  const rows: Line[] = [];
  for (let row = input.at(0); row && (count === undefined || rows.length < count); row = input.at(rows.length)) {
    rows.push(row);
  }
  return rows;
}

export function protectedLines(textOrTree: string | MarkdownTree, count?: number, rows?: readonly Line[]): Uint8Array {
  const tree = typeof textOrTree === "string" ? parse(textOrTree) : textOrTree;
  const lines = rows ?? readLines(tree.text, count);
  const total = count !== undefined ? Math.min(count, lines.length) : lines.length;
  const blocked = new Uint8Array(total);
  for (const block of tree.blocks()) {
    const loc = tree.locate(block);
    if (loc.line >= total) continue;
    const end = Math.min(loc.endLine, total - 1);
    if (LITERAL_BLOCKS.has(block.kind)) {
      blocked.fill(1, loc.line, end + 1);
      continue;
    }
    const addrs = new Set(tree.inline(block).filter(p => p.kind === "address").map(p => `${p.from}:${p.to}`));
    const lits = tree.literals(block).filter(s => !addrs.has(`${s.from}:${s.to}`));
    for (let i = loc.line; lits.length && i <= end; i++) {
      const row = lines[i]!;
      if (!blocked[i] && row.text.length && lits.some(lit => lit.from <= row.from && lit.to >= lineEnd(row))) {
        blocked[i] = 1;
      }
    }
  }
  return blocked;
}

export const insideBlock = (textOrTree: string | MarkdownTree, line: number): boolean =>
  Boolean(protectedLines(textOrTree, line + 1)[line]);
