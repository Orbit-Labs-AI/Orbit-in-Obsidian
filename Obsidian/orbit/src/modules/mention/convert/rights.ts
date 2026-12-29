import type { MayChange } from "../../../contracts/access.ts";
import { convertMention, type mentionLinks } from "../../../contracts/mention.ts";

export const mayChangeLink: MayChange<typeof mentionLinks> = (change, by) => {
  const owner = change.is === "create" ? change.set.person : change.before.person;
  if (!by.solo && owner === by.person && (change.is !== "change" || !["person", "source", "file"].includes(change.field))) return { yes: true };
  return { yes: false, code: "other-person", says: convertMention.refuses["other-person"] };
};
