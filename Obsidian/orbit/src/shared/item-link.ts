import type { LinkForm } from "../contracts/embed.ts";

export type ItemKey = `${string}:${string}`;
type Key = ItemKey;
import { nameOf } from "./markdown/place.ts";
import type { Block, MarkdownTree } from "./markdown/tree.ts";
import { isUnit } from "./markdown/units.ts";

const ITEM_KINDS = new Set(["task", "decision", "review", "project", "thread", "message", "comment"]);
const BLOCK_KINDS = new Set(["task", "decision", "review"]);
const LEGACY_HOSTS = new Set(["orbit-board", "orbit-decisions", "orbit-comments"]);

export interface ParsedItemLink {
  readonly item: Key;
  readonly kind: string;
  readonly at?: string;
  readonly legacy: boolean;
}

export interface FoundItemLink {
  readonly item: Key;
  readonly kind: string;
  readonly form: LinkForm;
  readonly label: string;
  readonly from: number;
  readonly to: number;
  readonly alone: boolean;
  readonly at: string;
  readonly lineText: string;
  readonly legacy: boolean;
}

function normalizeLegacyKey(kind: string, raw: string): Key | null {
  const clean = raw.trim();
  if (!clean) return null;
  if (clean.includes(":")) return clean as Key;
  return `${kind}:${clean}` as Key;
}

function decodePart(raw: string): string {
  try { return decodeURIComponent(raw.replaceAll("+", " ")); }
  catch { return raw; }
}

export function parseItemAddress(address: string): ParsedItemLink | null {
  const trimmed = address.trim();
  const match = /^obsidian:\/\/([a-z0-9-]+)\?(.+)$/i.exec(trimmed);
  if (!match) return null;
  const host = match[1]!.toLowerCase();
  const query = match[2]!;
  if (host !== "orbit" && !LEGACY_HOSTS.has(host)) return null;

  const params = new Map<string, string>();
  for (const part of query.split("&")) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    const k = decodePart(part.slice(0, eq)).toLowerCase();
    const v = decodePart(part.slice(eq + 1));
    if (k && v && !params.has(k)) params.set(k, v);
  }

  const at = params.get("at");
  if (host === "orbit") {
    const explicit = params.get("item");
    if (explicit && explicit.includes(":")) {
      const kind = explicit.slice(0, explicit.indexOf(":"));
      if (ITEM_KINDS.has(kind)) {
        return {
          item: explicit as Key,
          kind,
          ...(at && { at }),
          legacy: params.has("vault") || params.get("open") === "item",
        };
      }
    }
    for (const kind of ITEM_KINDS) {
      const id = params.get(kind);
      if (id) {
        const key = normalizeLegacyKey(kind, id);
        if (key) {
          return {
            item: key,
            kind,
            ...(at && { at }),
            legacy: params.has("vault"),
          };
        }
      }
    }
    return null;
  }

  for (const kind of ["task", "decision", "review", "project", "thread"]) {
    const id = params.get(kind);
    if (id) {
      const key = normalizeLegacyKey(kind, id);
      if (key) return { item: key, kind, ...(at && { at }), legacy: true };
    }
  }
  return null;
}

export function kindOfItem(item: Key): string {
  const colon = item.indexOf(":");
  return colon > 0 ? item.slice(0, colon) : "";
}

export function supportsLiveBlock(item: Key): boolean {
  return BLOCK_KINDS.has(kindOfItem(item));
}

export function writeItemAddress(item: Key): string {
  const colon = item.indexOf(":");
  if (colon <= 0) return `obsidian://orbit?item=${encodeURIComponent(item)}`;
  const kind = item.slice(0, colon);
  const id = item.slice(colon + 1);
  if (ITEM_KINDS.has(kind)) return `obsidian://orbit?${encodeURIComponent(kind)}=${encodeURIComponent(id)}`;
  return `obsidian://orbit?item=${encodeURIComponent(item)}`;
}

function escapeLabel(title: string): string {
  return title.replace(/[\[\]\r\n]/g, ch => (ch === "[" ? "\\[" : ch === "]" ? "\\]" : " ")).trim() || "Item";
}

export function writeItemMarkdown(item: Key, title: string, form: LinkForm = "link"): string {
  if (form === "block") {
    return `\`\`\`orbit\nitem: ${item}\n\`\`\``;
  }
  const label = escapeLabel(title);
  const url = writeItemAddress(item);
  if (form === "card") return `[${label}](${url} "card")`;
  return `[${label}](${url})`;
}

export function paperItemText(title: string, state: string | null, day: string, language: "zh" | "en" = "en"): string {
  const cleanTitle = title.trim() || "Item";
  const parts = [state?.trim(), day.trim()].filter(Boolean);
  if (!parts.length) return cleanTitle;
  return language === "zh" ? `${cleanTitle}（${parts.join("，")}）` : `${cleanTitle} (${parts.join(", ")})`;
}

function lineSpanText(text: string, from: number, to: number): string {
  const start = text.lastIndexOf("\n", Math.max(0, from - 1)) + 1;
  const end = text.indexOf("\n", to);
  return text.slice(start, end < 0 ? text.length : end).trim();
}

function enclosingUnit(tree: MarkdownTree, block: Block, from: number, to: number): Block {
  let found: Block = block;
  for (const b of tree.blocks(from, Math.max(from, to))) {
    if (isUnit(tree, b)) found = b;
  }
  return found;
}

export function findItemLinks(tree: MarkdownTree): FoundItemLink[] {
  const out: FoundItemLink[] = [];
  for (const block of tree.blocks()) {
    if (block.kind === "code") {
      if (block.info.trim().split(/\s+/, 1)[0]?.toLowerCase() !== "orbit") continue;
      const body = tree.source(block);
      const hit = /^\s*item:\s*([a-z][a-z0-9-]*:[^\s\r\n]+)/m.exec(body);
      if (!hit) continue;
      const item = hit[1]! as Key;
      const kind = kindOfItem(item);
      if (!ITEM_KINDS.has(kind)) continue;
      const loc = tree.locate(block);
      const unit = enclosingUnit(tree, block, loc.from, loc.to);
      out.push({
        item,
        kind,
        form: "block",
        label: item,
        from: loc.from,
        to: loc.to,
        alone: true,
        at: nameOf(tree, unit),
        lineText: lineSpanText(tree.text, loc.from, loc.to),
        legacy: false,
      });
      continue;
    }

    if (block.kind !== "paragraph" && block.kind !== "heading" && block.kind !== "cell" && block.kind !== "callout") continue;
    const raw = tree.source(block);
    if (!raw.includes("obsidian://")) continue;
    const loc = tree.locate(block);
    const unit = enclosingUnit(tree, block, loc.from, loc.to);
    const at = nameOf(tree, unit);

    for (const part of tree.inline(block)) {
      if (part.kind !== "link" || part.embed) continue;
      const parsed = parseItemAddress(part.address);
      if (!parsed) continue;
      const slice = tree.text.slice(part.from, part.to);
      const lineStart = tree.text.lastIndexOf("\n", Math.max(0, part.from - 1)) + 1;
      const lineEndIdx = tree.text.indexOf("\n", part.to);
      const lineEnd = lineEndIdx < 0 ? tree.text.length : lineEndIdx;
      const line = tree.text.slice(lineStart, lineEnd);
      const alone = block.kind === "paragraph" && line.trim() === slice.trim();
      const hasCardTitle = /["']card["']\s*\)$/.test(slice);
      const form: LinkForm = alone && hasCardTitle ? "card" : "link";
      out.push({
        item: parsed.item,
        kind: parsed.kind,
        form,
        label: part.label,
        from: part.from,
        to: part.to,
        alone,
        at,
        lineText: line.trim(),
        legacy: parsed.legacy,
      });
    }
  }
  return out.sort((a, b) => a.from - b.from);
}
