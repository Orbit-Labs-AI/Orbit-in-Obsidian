import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import { mentionLinkKey, type mentionLinks } from "../../contracts/mention.ts";

export const mayChangeLink: MayChange<typeof mentionLinks> = (change, by) => {
  const row = change.is === "create" ? change.set : change.before;
  return recordAccess(row.person === by.person && !!row.source && change.key === mentionLinkKey(row.source, by.person)
    && (change.is === "create" || madeBy(change.before.$.made, by))
    && (change.is !== "change" || change.field === "words" || change.field === "task" || change.field === "anchor"));
};
