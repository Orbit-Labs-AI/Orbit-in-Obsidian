import { usernameOf } from "./naming.ts";
import { earlierNames, groups, identityChanged, memberFolders, people, type MemberGroup, type Members } from "../../../../contracts/identity.ts";
import type { Context, Look } from "../../../../kernel/index.ts";
import type { List, Me } from "../../rules.ts";
import { compare, names, type Noted } from "./names.ts";
import { fromNote, type FromNote } from "./note.ts";

export const namedMembers = (look: Look, list: List, me: Me, noted?: readonly Noted[]) =>
  names(look.all(people), (key, id) => id === undefined ? look.wrote(people, key, "name") : look.wrote(people, key, "ids", id), list, me, noted);

/** The list for everybody, and for the pages here what became of the note with the names. */
export interface Directory extends Members { note(): FromNote | null }

export function directory(context: Context, now: () => List, me: Me): Directory {
  const team = context.workspace.kind === "team", note = team ? fromNote(context, caller => context.emit(identityChanged, null, caller)) : () => null;
  let cached: { act: string | undefined; list: List; noted: readonly Noted[] | undefined; names: ReturnType<typeof names> } | undefined;
  let grouped: { act: string | undefined; names: ReturnType<typeof names>; all: readonly MemberGroup[] } | undefined;
  const current = () => {
    const act = context.newest(people)?.act, list = now(), noted = note()?.people;
    if (!cached || cached.act !== act || cached.list !== list || cached.noted !== noted) cached = { act, list, noted, names: namedMembers(context, list, me, noted) };
    return cached.names;
  };
  /** Whom an @ would reach now: each person once, and nobody who has left. */
  const groupsNow = () => {
    const act = context.newest(groups)?.act, names = current();
    if (grouped?.act !== act || grouped?.names !== names) grouped = { act, names, all: [...context.all(groups)].map(({ group, name, members }) => ({
      key: group, name, members: [...new Set(members.flatMap(id => { const one = names.of(id); return one?.left ? [] : [one && one.stands !== "disputed" ? one.key : id]; }))],
    })).sort((a, b) => compare(a.name, b.name) || (a.key < b.key ? -1 : 1)) };
    return grouped!.all;
  };
  if (team) for (const collection of [people, groups, memberFolders, earlierNames] as const)
    context.defer(context.live(collection, {}, (_, __, caller) => context.emit(identityChanged, null, caller)));
  return {
    note,
    list: () => team ? current().rows : [],
    of: id => team ? current().of(id) : null,
    groups: () => team ? groupsNow() : [],
    folder: (id, which) => {
      if (!team) return null;
      const person = current().of(id), live = context.get(memberFolders, person?.key ?? id);
      if (live) return live[which];
      if (!person || person.left || person.stands === "disputed") return null;
      const login = usernameOf(person.key);
      return login ? context.get(earlierNames, login)?.[which] ?? null : null;
    },
  };
}
