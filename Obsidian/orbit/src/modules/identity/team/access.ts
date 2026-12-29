import type { Actor, MayChange } from "../../../contracts/access.ts";
import { known, memberFolders, memberRefusals, people, takeFolder, type PersonId } from "../../../contracts/identity.ts";
import type { Context, May } from "../../../kernel/index.ts";
import type { List, Me } from "../rules.ts";
import type { ObservedMove } from "./folders/keep.ts";
import { KINDS, overlap } from "./folders/place.ts";
import type { Maintains } from "./members/change.ts";
import { claims, joinedByMe } from "./members/names.ts";

const yes: May = { yes: true };
const noMember = (code: keyof typeof memberRefusals): May => ({ yes: false, code, says: memberRefusals[code] });
const theirs: May = { yes: false, code: "theirs", says: takeFolder.refuses.theirs };

export function teamRules(
  context: Context,
  now: () => List,
  me: Me,
  maintains: Maintains,
  observed?: ObservedMove,
): {
  readonly [people.id]: MayChange<typeof people, typeof known>;
  readonly [memberFolders.id]: MayChange<typeof memberFolders, typeof memberFolders | typeof people | typeof known>;
} {
  const isMine = (ids: readonly { readonly id: PersonId; readonly device: string }[], by: Actor) =>
    (by.person === me.person && joinedByMe(ids, now(), me)) || ids.some(one => one.id === by.person && one.device === by.device);

  const mayPeople: MayChange<typeof people, typeof known> = (change, by) => {
    if (context.workspace.kind !== "team") return yes;
    if (change.is === "create") {
      if (change.set.ids?.length && (by.agent || !change.set.ids.every(id => id === by.person))) return noMember("his-own");
      return yes;
    }
    const ids = claims(change.before, (_key, id) => change.wrote("ids", id));
    if (change.is === "delete") return ids.length ? noMember("joined") : yes;
    const mine = isMine(ids, by);
    if (change.is !== "change") return ids.length && (!mine || by.agent) ? noMember("his-own") : yes;
    if (change.field === "name" || change.field === "was") return ids.length && (!mine || by.agent) ? noMember("his-own") : yes;
    if (change.field === "left") return ids.length && !mine && maintains(by.person) !== true ? noMember("maintainer") : yes;
    if (change.field === "ids") {
      if (by.agent) return noMember("his-own");
      const before = new Set(change.old), after = new Set(change.new);
      for (const id of after) if (!before.has(id)) {
        if (ids.length && !mine) return noMember("joined-elsewhere");
        if (id !== by.person && !mine) return noMember("his-own");
      }
      for (const id of before) if (!after.has(id)) {
        if (id !== by.person && !mine) return noMember("his-own");
      }
    }
    return yes;
  };

  const mayFolders: MayChange<typeof memberFolders, typeof memberFolders | typeof people | typeof known> = (change, by) => {
    if (context.workspace.kind !== "team") return yes;
    const entry = change.other(people, change.key);
    if (entry && entry !== "new") {
      const ids = claims(entry.before, (_key, id) => entry.wrote("ids", id));
      if (ids.length && !isMine(ids, by) && !(
        !by.restores && !by.agent && by.person === me.person && change.is === "change"
        && observed?.(change.key, change.field, change.old, change.new)
      )) return theirs;
    }
    const written = change.is === "create" ? [change.set.own, change.set.weekly]
      : change.is === "restore" ? [change.before.own, change.before.weekly]
      : change.is === "change" && (change.field === "own" || change.field === "weekly") ? [change.new]
      : [];
    const paths = written.filter((path): path is string => typeof path === "string" && path.length > 0);
    if (paths.length) {
      for (const row of context.all(memberFolders)) {
        if (row.person === change.key) continue;
        for (const which of KINDS) {
          const his = row[which];
          if (his && paths.some(path => overlap(his, path))) return theirs;
        }
      }
    }
    return yes;
  };

  return { [people.id]: mayPeople, [memberFolders.id]: mayFolders };
}
