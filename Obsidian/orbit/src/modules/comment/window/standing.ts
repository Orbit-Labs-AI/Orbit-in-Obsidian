import { saysOf as saidOf, type Shown } from "../../../contracts/anchor.ts";
import { drawnQuote } from "../../../shared/passage/index.ts";
import type { ThreadPassage, Words } from "../../../ui/index.ts";
import { words } from "./words.ts";

export { drawnQuote };

export function saysOf({ standing, now }: Pick<Shown, "standing" | "now">): { readonly says?: Words; readonly lost?: true } {
  if (standing.is === "looking") return { says: words.looking };
  const said = saidOf(now);
  return { ...said && { says: [said.zh, said.en] as const }, ...now.is !== "here" && { lost: true as const } };
}

export const passageView = (key: string, quote: string, shown: Shown | undefined, acts: Pick<ThreadPassage, "onJump" | "onChoose" | "onRemove">): ThreadPassage => {
  return { key, text: drawnQuote(quote), ...shown ? saysOf(shown) : {}, ...acts };
};
