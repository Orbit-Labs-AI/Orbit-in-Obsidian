import type { MayChange } from "../../../contracts/access.ts";
import { madeBy } from "../../../shared/held.ts";
import { convertMention, mentionLinkKey, type mentionLinks } from "../../../contracts/mention.ts";

export const mayChangeLink: MayChange<typeof mentionLinks> = (change, by) => {
  const row = change.is === "create" ? change.set : change.before;
  if (!by.solo && row.person === by.person && row.source && change.key === mentionLinkKey(row.source, by.person)
    && (change.is === "create" || madeBy(change.before.$.made, by))
    && (change.is !== "change" || !["person", "source", "file"].includes(change.field))) return { yes: true };
  return { yes: false, code: "other-person", says: convertMention.refuses["other-person"] };
};
