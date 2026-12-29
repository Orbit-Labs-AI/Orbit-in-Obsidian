import { people, type join } from "../../../../contracts/identity.ts";
import type { Of, Tx } from "../../../../kernel/index.ts";
import { hueFor } from "../../card/hue.ts";
import type { List, Me } from "../../rules.ts";
import { namedMembers } from "../members/list.ts";
import { claims, joinedByMe } from "../members/names.ts";
import { keyFor, namesTaken, refuse, usernameOf } from "../members/naming.ts";

export function joinTeam(tx: Tx, input: Of<typeof join.input>, list: List, me: Me) {
  if (tx.by.agent || tx.by.person !== me.person) refuse("joined-elsewhere");
  const all = namedMembers(tx, list, me).rows;
  const current = all.find(row => row.me);
  const person = input.as ?? current?.key ?? keyFor(tx, me.person);
  const before = tx.get(people, person);
  if (input.as && !before) refuse("not-there");
  if (current && current.key !== person) refuse("joined-elsewhere");
  if (before && !current) {
    const joined = claims(before, (key, id) => tx.wrote(people, key, "ids", id));
    const unclaimed = !joined.length && (person === me.person || person.startsWith("gh-") || person.startsWith("name:"));
    if (!joinedByMe(joined, list, me) && !unclaimed) refuse("joined-elsewhere");
  }
  const name = namesTaken(tx, all).checked(input.name, person, usernameOf(person));
  if (!before) {
    const hues = new Set(all.map(entry => entry.hue));
    tx.create(people, { name, ids: [me.person], was: [], left: null, hue: tx.deleted(people, me.person)?.hue ?? hueFor(person, hues) }, { key: person });
  } else {
    const rename = before.name !== name;
    if (rename || !current || before.left) tx.change(people, person, {
      name, left: null, ...!current && { ids: { add: [me.person] } },
      ...rename && { was: { add: [before.name], remove: [name] } },
    });
    /** Who joins says the name himself, also where a colleague had written the same one before. */
    if (!current) tx.restore(people, person, "name", name);
  }
  return { person };
}
