import { saysOf as saidOf, type Shown } from "../../../contracts/anchor.ts";
import { parse } from "../../../shared/markdown/parser.ts";
import type { ThreadPassage, Words } from "../../../ui/index.ts";
import { words } from "./words.ts";

/** The words of an excerpt as they are drawn. It may begin or end inside bold or struck words, whose sign then has no partner. */
export const drawnQuote = (quote: string): string => {
  const tree = parse(quote), words = tree.roots.map(block => tree.plainText(block)).filter(Boolean).join("\n").replace(/\*\*|~~/g, "");
  return words.trim() || quote;
};

/** What a person hears of a passage beside its words, and whether there is a place to go to. */
export function saysOf({ standing, now }: Pick<Shown, "standing" | "now">): { readonly says?: Words; readonly lost?: true } {
  if (standing.is === "looking") return { says: words.looking };
  const said = saidOf(now);
  return { ...said && { says: [said.zh, said.en] as const }, ...now.is !== "here" && { lost: true as const } };
}

export const passageView = (key: string, quote: string, shown: Shown | undefined, acts: Pick<ThreadPassage, "onJump" | "onChoose" | "onRemove">): ThreadPassage => {
  return { key, text: drawnQuote(quote), ...shown ? saysOf(shown) : {}, ...acts };
};
