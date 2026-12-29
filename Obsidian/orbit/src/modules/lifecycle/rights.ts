import { recordAccess, type MayChange } from "../../contracts/access.ts";
import { madeBy } from "../../shared/held.ts";
import { moves, type outcomes } from "../../contracts/lifecycle.ts";

export const mayChangeMove: MayChange<typeof moves> = (change, by) =>
  recordAccess(change.is === "create" || change.is !== "change" && madeBy(change.before.$.made, by));

export const mayChangeOutcome: MayChange<typeof outcomes, typeof moves> = (change, by) => {
  const move = change.other(moves, change.key, "deleted");
  if (!move || move === "new" || !madeBy(move.before.$.made, by)) return recordAccess(false);
  if (change.is === "create") return recordAccess(move.before.$.made.device === by.device);
  const { made } = change.before.$;
  return recordAccess(madeBy(made, by) && made.device === move.before.$.made.device && (made.device === by.device
    || !by.restores && change.is === "change" && change.field === "state" && change.new === "retrying"));
};
