import type { Card, DeviceId, Member, people, PersonId } from "../../../../contracts/identity.ts";
import type { Rec, Stamp } from "../../../../kernel/index.ts";
import { hueFor } from "../../card/hue.ts";
import { isGone, standing, type List, type Me, type Row } from "../../rules.ts";

type Entry = Omit<Rec<typeof people>, "$">;
export type Wrote = (key: PersonId, id?: PersonId) => Stamp | null;

const writerOf = (stamp: Stamp | null, person: PersonId) =>
  stamp?.by?.person === person && !stamp.by.agent && !stamp.old ? stamp.device : null;

export const myWriting = (row: Row, list: List, me: Me) =>
  row.whose === me.person && (row.answer === "words" ? !isGone(list, me, row.source) : standing(list, me, row.source) === "alive");

function signedName(cards: readonly Card[], owner: PersonId, writer: Stamp | null) {
  const author = cards.find(card => writerOf(writer, card.person) === card.device);
  const primary = cards.find(card => card.person === owner);
  return author?.called || primary?.called || cards.find(card => card.called)?.called || primary?.name || cards[0]!.name;
}

export function claims(row: Entry, wrote: Wrote) {
  return row.ids.flatMap(id => {
    const device = writerOf(wrote(row.person, id), id);
    return device ? [{ id, device }] : [];
  });
}

export function names(entries: Iterable<Entry>, wrote: Wrote, list: List, me: Me) {
  const confirmed = new Map<PersonId, Card[]>(), earlier = new Map<DeviceId, Card>();
  for (const row of list.values()) {
    if (!row.whose || !row.card) continue;
    if (myWriting(row, list, me)) earlier.set(row.card.device, row.card);
    if (standing(list, me, row.source) !== "alive") continue;
    const cards = confirmed.get(row.whose) ?? [];
    cards.push(row.card);
    confirmed.set(row.whose, cards);
  }
  const rows: Member[] = [], byKey = new Map<PersonId, Member>(), byClaim = new Map<PersonId, Member>();
  for (const entry of entries) {
    const key = entry.person, written = claims(entry, wrote), trusted = confirmed.get(key);
    const mine = written.some(one => one.id === me.person && one.device === me.device);
    const ids = new Set([key, ...trusted?.map(card => card.person) ?? []]);
    if (mine) ids.add(me.person);
    if (!trusted && !mine) for (const { id } of written) ids.add(id);
    const claimed = entry.name || (key.startsWith("gh-") ? key.slice(3) : key.startsWith("name:") ? key.slice(5) : "");
    let name = claimed;
    if (mine) {
      const chosen = writerOf(wrote(key), me.person) === me.device || written.some(({ id, device }) => {
        const card = earlier.get(device);
        return card?.person === id && card.called === entry.name;
      });
      if (!chosen) name = list.get(me.key)?.card?.called ?? "";
    } else if (trusted) {
      name = signedName(trusted, key, wrote(key));
    }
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
      byClaim.set(id, !ids.has(id) || other ? { ...member, name: claimed, stands: "disputed", me: false, ids: [id] } : member);
    }
  }
  rows.sort((a, b) => Number(a.left) - Number(b.left) || a.name.localeCompare(b.name) || a.key.localeCompare(b.key));
  const byDevice = new Map<PersonId, Member>();
  for (const [key, cards] of confirmed) {
    const member = byKey.get(key);
    if (member) {
      byDevice.set(key, member);
      for (const card of cards) byDevice.set(card.person, member);
    }
  }
  return { rows, of: (id: PersonId) => byDevice.get(id) ?? byClaim.get(id) ?? byKey.get(id) ?? null };
}
