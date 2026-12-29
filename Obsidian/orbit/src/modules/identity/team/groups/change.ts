import { groups, type createGroup, type deleteGroup, type PersonId, type updateGroup } from "../../../../contracts/identity.ts";
import { digest, type Of, type Tx } from "../../../../kernel/index.ts";
import type { List, Me } from "../../rules.ts";
import { namedMembers } from "../members/list.ts";
import { folded, namesTaken, refuse } from "../members/naming.ts";

/** From the name, so that two devices which make the same group while apart make one. A key that another group has or had is passed over. */
function keyFor(tx: Tx, name: string) {
  for (let n = 1; ; n += 1) {
    const key = `group:${digest(`${folded(name)}~${n}`)}` as const;
    if (tx.fate(groups, key) === "unknown") return key;
  }
}

function around(tx: Tx, list: List, me: Me) {
  const { rows, of } = namedMembers(tx, list, me);
  /** One person stands in a group once, under the key of his entry. A claim that is disputed is nobody's but the claimant's. */
  const whose = (id: PersonId) => { const one = of(id); return one && one.stands !== "disputed" ? one.key : id; };
  return { taken: namesTaken(tx, rows), keysOf: (ids: readonly PersonId[] | null | undefined) => [...new Set(ids?.map(whose))], whose };
}

export function makeGroup(tx: Tx, { name, members }: Of<typeof createGroup.input>, list: List, me: Me) {
  const { taken, keysOf } = around(tx, list, me), checked = taken.checked(name, "");
  return { group: tx.create(groups, { name: checked, members: keysOf(members) }, { key: keyFor(tx, checked) }) };
}

export function changeGroup(tx: Tx, { group, name, add, remove }: Of<typeof updateGroup.input>, list: List, me: Me) {
  const row = tx.get(groups, group) ?? refuse("no-group"), { taken, keysOf, whose } = around(tx, list, me);
  const has = new Set(keysOf(row.members)), gone = new Set(keysOf(remove)), comes = keysOf(add).filter(one => !has.has(one)), goes = row.members.filter(one => gone.has(whose(one)));
  const checked = name === undefined || name === null ? row.name : taken.checked(name, group);
  tx.change(groups, group, { ...checked !== row.name && { name: checked }, ...(comes.length || goes.length) && { members: { add: comes, remove: goes } } });
}

export function dropGroup(tx: Tx, { group }: Of<typeof deleteGroup.input>) {
  if (!tx.get(groups, group)) refuse("no-group");
  tx.delete(groups, group);
}
