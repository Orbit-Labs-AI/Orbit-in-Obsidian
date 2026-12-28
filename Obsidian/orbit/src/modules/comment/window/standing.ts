import type { Evidence, PassageWas, Shown } from "../../../contracts/anchor.ts";
import type { ThreadPassage } from "../../../ui/index.ts";
import { fill, type Words } from "../../../ui/index.ts";
import { words } from "./words.ts";

export const quoteOf = ({ end, ...one }: Pick<Evidence, "words" | "end"> | Pick<PassageWas, "text" | "end">): string => {
  const start = "words" in one ? one.words : one.text;
  return end ? `${start} … ${end}` : start;
};

/** What a person hears of a passage: nothing while it stands as it was read, and never more than is certain. */
export function saysOf({ standing, now }: Pick<Shown, "standing" | "now">): { readonly says?: Words; readonly lost?: true } {
  if (standing.is === "looking") return { says: words.looking };
  switch (now.is) {
    case "here": return now.words === "changed" ? { says: words.changed } : now.around === "changed" ? { says: words.aroundChanged } : {};
    case "rewritten": return { says: words.rewritten, lost: true };
    case "unsure": return { says: now.why === "alike" ? fill(words.alike, { n: now.among.length }) : words.twoChoices, lost: true };
    case "gone": return { says: words.lost, lost: true };
    case "deleted": return { says: words.noteDeleted, lost: true };
    case "on-its-way": return { says: words.noteComing, lost: true };
    case "unknown": return { says: words.noteUnknown, lost: true };
  }
}

export const passageView = (key: string, quote: string, shown: Shown | undefined, acts: Pick<ThreadPassage, "onJump" | "onChoose" | "onRemove">): ThreadPassage => {
  const said = shown ? saysOf(shown) : {}, { onJump, onChoose, onRemove } = acts;
  return { key, text: quote, ...said, onJump, onRemove, ...said.says && !["looking"].includes(shown!.standing.is) ? { onChoose } : {} };
};
