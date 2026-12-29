import { saysOf as saidOf, type Shown } from "../../../contracts/anchor.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import type { ThreadPassage, Words } from "../../../ui/index.ts";
import { words } from "./words.ts";

export const FOLDED_QUOTE_CHARS = 180;
export const FOLDED_QUOTE_LINES = 3;
export const FOLDED_BODY_CHARS = 420;
export const FOLDED_BODY_LINES = 8;

export const drawnQuote = (quote: string): string => {
  const tree = parse(quote), plain = tree.roots.map(block => tree.plainText(block)).filter(Boolean).join("\n").replace(/\*\*|~~/g, "");
  return plain.trim() || quote;
};

export function foldQuote(quote: string, maxChars = FOLDED_QUOTE_CHARS, maxLines = FOLDED_QUOTE_LINES): { readonly text: string; readonly full?: string } {
  const full = drawnQuote(quote);
  const lines = full.split("\n");
  const chars = Array.from(full);
  if (lines.length <= maxLines && chars.length <= maxChars) return { text: full };
  let cut = lines.slice(0, maxLines).join("\n");
  const cutChars = Array.from(cut);
  if (cutChars.length > maxChars) cut = cutChars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd();
  return { text: cut.trimEnd() + "…", full };
}

export function foldCommentText(raw: string, maxChars = FOLDED_BODY_CHARS, maxLines = FOLDED_BODY_LINES): string | null {
  const text = raw.replace(/\r\n?/g, "\n").trim();
  const lines = text.split("\n");
  const chars = Array.from(text);
  if (lines.length <= maxLines && chars.length <= maxChars) return null;
  let cut = lines.slice(0, maxLines).join("\n");
  const cutChars = Array.from(cut);
  if (cutChars.length > maxChars) cut = cutChars.slice(0, Math.max(1, maxChars - 1)).join("").trimEnd();
  return cut.trimEnd() + "…";
}

export function saysOf({ standing, now }: Pick<Shown, "standing" | "now">): { readonly says?: Words; readonly lost?: true } {
  if (standing.is === "looking") return { says: words.looking };
  const said = saidOf(now);
  return { ...said && { says: [said.zh, said.en] as const }, ...now.is !== "here" && { lost: true as const } };
}

export const passageView = (key: string, quote: string, shown: Shown | undefined, { says, ...acts }: Pick<ThreadPassage, "says" | "unfold" | "onJump" | "onChoose" | "onRemove">): ThreadPassage => {
  /** Who chose it anew is said only where nothing is wrong with the place. */
  return { key, ...foldQuote(quote), ...says && { says }, ...shown ? saysOf(shown) : {}, ...acts };
};
