import { groups, identityChanged, memberFolders, people, type Members } from "../../../../contracts/identity.ts";
import type { Context, Look } from "../../../../kernel/index.ts";
import type { List, Me } from "../../rules.ts";
import { names } from "./names.ts";

export const namedMembers = (look: Look, list: List, me: Me) =>
  names(look.all(people), (key, id) => id === undefined ? look.wrote(people, key, "name") : look.wrote(people, key, "ids", id), list, me);

export function directory(context: Context, now: () => List, me: Me): Members {
  let cached: { act: string | undefined; list: List; names: ReturnType<typeof names> } | undefined;
  const current = () => {
    const act = context.newest(people)?.act, list = now();
    if (!cached || cached.act !== act || cached.list !== list) cached = { act, list, names: namedMembers(context, list, me) };
    return cached.names;
  };
  const team = context.workspace.kind === "team";
  if (team) for (const collection of [people, groups, memberFolders] as const)
    context.live(collection, {}, (_, __, caller) => context.emit(identityChanged, null, caller));
  return {
    list: () => team ? current().rows : [],
    of: id => team ? current().of(id) : null,
    groups: () => team ? [...context.all(groups)].map(row => ({ key: row.group, name: row.name, members: row.members })) : [],
    folder: (id, which) => team ? context.get(memberFolders, current().of(id)?.key ?? id)?.[which] ?? null : null,
  };
}
