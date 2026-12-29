import { recordAccess, type MayChange } from "../../contracts/access.ts";
import type { moves } from "../../contracts/lifecycle.ts";
import { madeBy } from "../../shared/held.ts";

export const mayChangeMove: MayChange<typeof moves> = (change, by) => {
  if (!by.restores) return recordAccess(change.is === "create" || change.is === "delete");
  return recordAccess((change.is === "delete" || change.is === "restore") && madeBy(change.before.$.made, by));
};
