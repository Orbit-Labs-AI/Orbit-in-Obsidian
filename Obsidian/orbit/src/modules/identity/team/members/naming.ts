import { groups, memberRefusals, people, teamLimits, type GroupId, type Member, type PersonId } from "../../../../contracts/identity.ts";
import { Refusal, type Look } from "../../../../kernel/index.ts";

export const folded = (value: string) => value.normalize("NFKC").toLowerCase();
const shape = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u;
const everyone = ["all", "everyone", "所有人"];

export function refuse(reason: keyof typeof memberRefusals): never {
  throw new Refusal(reason, memberRefusals[reason]);
}

function fault(name: string, login: string): "shape" | "everyone" | null {
  const key = folded(name);
  if (!shape.test(name) || !shape.test(key) || /[. ]$/.test(name) || [...name].length > teamLimits.name
    || new TextEncoder().encode(`${name} (@${login})`).length > 240) return "shape";
  return everyone.includes(key) && key !== folded(login) ? "everyone" : null;
}
export const fits = (label: string) => fault(label.normalize("NFC"), "") === null;

export function checkedName(label: string, login = "") {
  const name = label.normalize("NFC"), wrong = fault(name, login);
  return wrong ? refuse(wrong) : name;
}

/** A deleted or undone record can't be made again, so whoever comes back gets the next number behind the same key. */
export const baseOf = (key: PersonId): PersonId => key.includes("~") ? key.replace(/~\d+$/, "") : key;
export function keyFor(look: Pick<Look, "fate">, base: PersonId): PersonId {
  let key = base;
  for (let n = 2; look.fate(people, key) === "deleted"; n += 1) key = `${base}~${n}`;
  return key;
}
export const usernameOf = (key: PersonId) => key.startsWith("gh-") ? baseOf(key).slice(3) : "";
/** The words that an ID carries itself, for whoever has no entry. */
export const wordsOf = (key: PersonId) => usernameOf(key) || (key.startsWith("name:") ? baseOf(key).slice(5) : "");

/** Every name that a member or a group has, and that a member had before: one @ must never mean two. */
export function namesTaken(look: Pick<Look, "all">, rows: readonly Member[]) {
  const owners = new Map<string, Set<PersonId | GroupId>>();
  const add = (name: string, owner: PersonId | GroupId) => {
    const key = folded(name), all = owners.get(key);
    if (all) all.add(owner); else owners.set(key, new Set([owner]));
  };
  for (const { key, name, also } of rows) for (const one of [name, ...also]) add(one, key);
  for (const { group, name } of look.all(groups)) add(name, group);
  return {
    add,
    checked(label: string, owner: PersonId | GroupId, login = "") {
      const name = checkedName(label, login), others = owners.get(folded(name));
      if (others && (others.size > 1 || !others.has(owner))) refuse("taken");
      return name;
    },
  };
}
