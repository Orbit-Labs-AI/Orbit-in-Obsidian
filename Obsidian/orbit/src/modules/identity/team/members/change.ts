import {
  GITHUB_LOGIN, idOfName, idOfUsername, people, type createMember, type deleteMember, type PersonId, type updateMember,
} from "../../../../contracts/identity.ts";
import type { Of, Rec, Tx } from "../../../../kernel/index.ts";
import { hueFor } from "../../card/hue.ts";
import type { List, Me } from "../../rules.ts";
import { namedMembers } from "./list.ts";
import { claims, joinedByMe } from "./names.ts";
import { folded, keyFor, namesTaken, refuse, usernameOf } from "./naming.ts";

/** Whether this person looks after the team; null while nobody can say, and that is never a yes. */
export type Maintains = (person: PersonId) => boolean | null;

const joined = (tx: Tx, entry: Rec<typeof people>) => claims(entry, (key, id) => tx.wrote(people, key, "ids", id));

export function addMembers(tx: Tx, { members }: Of<typeof createMember.input>, list: List, me: Me) {
  const { rows } = namedMembers(tx, list, me), taken = namesTaken(tx, rows), added: PersonId[] = [];
  const hues = new Set(rows.map(row => row.hue)), shown = new Set(rows.map(row => folded(row.name)));
  for (const { name: label, username, was } of members) {
    const login = username?.trim().replace(/^@/, "") ?? "";
    if (login && !GITHUB_LOGIN.test(login.toLowerCase())) refuse("username");
    const base = login ? idOfUsername(login) : idOfName(label), person = keyFor(tx, base);
    if (tx.get(people, person) || !login && shown.has(folded(label))) continue;
    const name = taken.checked(label, person, login), hue = tx.deleted(people, base)?.hue ?? hueFor(person, hues);
    tx.create(people, { name, was: [...new Set(was?.map(one => one.trim().normalize("NFC")).filter(one => one && one !== name))], ids: [], left: null, hue }, { key: person });
    for (const one of [name, login].filter(Boolean)) taken.add(one, person);
    hues.add(hue);
    shown.add(folded(name));
    added.push(person);
  }
  return { added };
}

export function changeMember(tx: Tx, { person, name: label, left }: Of<typeof updateMember.input>, list: List, me: Me, maintains: Maintains) {
  const entry = tx.get(people, person) ?? refuse("not-there"), ids = joined(tx, entry), mine = joinedByMe(ids, list, me);
  if (label !== undefined && label !== null) {
    if (ids.length && (!mine || tx.by.agent)) refuse("his-own");
    const name = namesTaken(tx, namedMembers(tx, list, me).rows).checked(label, person, usernameOf(person));
    if (name !== entry.name) tx.change(people, person, { name, was: { add: [entry.name], remove: [name] } });
  }
  if (left !== undefined && left !== null && left !== (entry.left !== null)) {
    if (ids.length && !mine && maintains(me.person) !== true) refuse("maintainer");
    tx.change(people, person, { left: left ? tx.now : null });
  }
}

export function dropMember(tx: Tx, { person }: Of<typeof deleteMember.input>) {
  const entry = tx.get(people, person) ?? refuse("not-there");
  if (joined(tx, entry).length) refuse("joined");
  tx.delete(people, person);
}
