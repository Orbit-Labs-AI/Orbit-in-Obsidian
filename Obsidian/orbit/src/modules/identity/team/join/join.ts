import { groups, join, memberRefusals, people, teamLimits } from "../../../../contracts/identity.ts";
import { Refusal, type Of, type Tx } from "../../../../kernel/index.ts";
import { hueFor } from "../../card/hue.ts";
import { isGone, standing, type List, type Me } from "../../rules.ts";
import { namedMembers } from "../members/list.ts";
import { claims } from "../members/names.ts";

const folded = (value: string) => value.normalize("NFKC").toLowerCase();
const shape = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} _.-]*$/u;
function refuse(reason: keyof typeof memberRefusals): never {
  throw new Refusal(reason, memberRefusals[reason]);
}

export function checkedName(label: string, login = "") {
  const name = label.normalize("NFC"), key = folded(name);
  if (!shape.test(name) || !shape.test(key) || /[. ]$/.test(name) || [...name].length > teamLimits.name
    || new TextEncoder().encode(`${name} (@${login})`).length > 240) refuse("shape");
  if (["all", "everyone", "所有人"].includes(key) && key !== folded(login)) refuse("everyone");
  return name;
}

export function joinTeam(tx: Tx, input: Of<typeof join.input>, list: List, me: Me) {
  if (tx.by.agent || tx.by.person !== me.person) refuse("joined-elsewhere");
  const all = namedMembers(tx, list, me).rows;
  const current = all.find(row => row.me);
  const person = input.as ?? current?.key ?? me.person;
  const before = tx.get(people, person);
  if (input.as && !before) refuse("not-there");
  if (current && current.key !== person) refuse("joined-elsewhere");
  if (before && !current) {
    const joined = claims(before, (key, id) => tx.wrote(people, key, "ids", id));
    const mine = [...list.values()].some(row => row.whose === me.person && row.card && !isGone(list, me, row.source)
      && (row.answer === "words" || standing(list, me, row.source) === "alive")
      && joined.some(({ id, device }) => id === row.card!.person && device === row.card!.device));
    const unclaimed = !joined.length && (person === me.person || person.startsWith("gh-") || person.startsWith("name:"));
    if (!mine && !unclaimed) refuse("joined-elsewhere");
  }
  const name = checkedName(input.name, person.startsWith("gh-") ? person.slice(3) : "");
  const same = (other: string) => folded(name) === folded(other);
  if (all.some(row => row.key !== person && (same(row.name) || row.also.some(same)))
    || [...tx.all(groups)].some(group => same(group.name))) refuse("taken");
  if (!before) {
    const hues = new Set(all.map(entry => entry.hue));
    tx.create(people, { name, ids: [me.person], was: [], left: null, hue: hueFor(person, hues) }, { key: person });
  } else {
    const rename = before.name !== name;
    if (rename || !current || before.left) tx.change(people, person, {
      name, left: null, ...!current && { ids: { add: [me.person] } },
      ...rename && { was: { add: [before.name], remove: [name] } },
    });
  }
  return { person };
}
