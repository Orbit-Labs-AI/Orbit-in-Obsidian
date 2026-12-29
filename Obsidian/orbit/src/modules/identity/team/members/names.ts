import type { Member, people, PersonId } from "../../../../contracts/identity.ts";
import type { Rec, Stamp } from "../../../../kernel/index.ts";
import { hueFor } from "../../card/hue.ts";
import { standing, type List, type Me } from "../../rules.ts";

type Entry = Omit<Rec<typeof people>, "$">;
export type Wrote = (key: PersonId, id: PersonId) => Stamp | null;

export function claims(row: Entry, wrote: Wrote) {
  return row.ids.flatMap(id => {
    const stamp = wrote(row.person, id);
    return stamp?.device && !stamp.old && stamp.by?.person === id && !stamp.by.agent ? [{ id, device: stamp.device }] : [];
  });
}

export function names(entries: Iterable<Entry>, wrote: Wrote, list: List, me: Me) {
  const confirmed = new Map<PersonId, Set<PersonId>>();
  for (const row of list.values()) {
    if (!row.whose || !row.card || standing(list, me, row.source) !== "alive") continue;
    const ids = confirmed.get(row.whose) ?? new Set();
    ids.add(row.card.person);
    confirmed.set(row.whose, ids);
  }
  const rows: Member[] = [], byKey = new Map<PersonId, Member>(), byClaim = new Map<PersonId, Member>();
  for (const entry of entries) {
    const key = entry.person, written = claims(entry, wrote), trusted = confirmed.get(key);
    const mine = written.some(one => one.id === me.person && one.device === me.device);
    const ids = new Set([key, ...trusted ?? []]);
    for (const { id } of written) if (!trusted || trusted.has(id) || (mine && id === me.person)) ids.add(id);
    const name = entry.name || (key.startsWith("gh-") ? key.slice(3) : key.startsWith("name:") ? key.slice(5) : "");
    const member: Member = {
      key, name, ids: [...ids], left: !!entry.left, me: mine,
      hue: entry.hue ?? hueFor(key, new Set()),
      also: [...new Set([...entry.was, ...key.startsWith("gh-") ? [key.slice(3)] : []])].filter(one => one !== name),
      stands: mine || trusted ? "confirmed" : written.length ? "says-so" : "nobody",
    };
    rows.push(member);
    byKey.set(key, member);
    for (const { id } of written) {
      const other = byClaim.get(id);
      byClaim.set(id, !ids.has(id) || other ? { ...member, stands: "disputed", me: false, ids: [id] } : member);
    }
  }
  rows.sort((a, b) => Number(a.left) - Number(b.left) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const byDevice = new Map<PersonId, Member>();
  for (const [key, ids] of confirmed) {
    const member = byKey.get(key);
    if (member) for (const id of ids) byDevice.set(id, member);
  }
  return { rows, of: (id: PersonId) => byDevice.get(id) ?? byClaim.get(id) ?? byKey.get(id) ?? null };
}
