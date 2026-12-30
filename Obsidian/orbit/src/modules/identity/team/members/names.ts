import type { Byline, Card, DeviceId, Member, people, PersonId, Wrote as Written } from "../../../../contracts/identity.ts";
import type { Open, Rec, Stamp } from "../../../../kernel/index.ts";
import { hueOf } from "../../card/hue.ts";
import { isGone, standing, type List, type Me, type Row } from "../../rules.ts";
import { baseOf, folded, usernameOf, wordsOf } from "./naming.ts";

type Entry = Omit<Rec<typeof people>, "$"> & { readonly $?: { readonly open: readonly Open[] } };
export type Wrote = (key: PersonId, id?: PersonId) => Stamp | null;
/** Somebody whom only the note with the names has. */
export interface Noted { readonly key: PersonId; readonly name: string }

export const { compare } = new Intl.Collator();

const writerOf = (stamp: Stamp | null, person: PersonId) =>
  stamp?.by?.person === person && !stamp.by.agent && !stamp.old ? stamp.device : null;

const byOrder = (a: Member, b: Member) =>
  Number(a.left) - Number(b.left) || compare(a.name, b.name) || (a.key < b.key ? -1 : 1);
const beforeRough = (a: Member, b: Member) =>
  a.left !== b.left ? !a.left : a.name < b.name || (a.name === b.name && a.key < b.key);
function sortRough(rows: Member[]) {
  const size = rows.length;
  if (size < 2) return;
  let from = rows, to: Member[] = new Array(size);
  for (let width = 1; width < size; width <<= 1) {
    const twice = width << 1;
    for (let start = 0; start < size; start += twice) {
      const middle = start + width < size ? start + width : size, end = start + twice < size ? start + twice : size;
      let left = start, right = middle, out = start;
      if (middle >= size) { while (left < end) to[out++] = from[left++]!; continue; }
      while (left < middle && right < end) {
        const a = from[left]!, b = from[right]!;
        if (beforeRough(a, b)) { to[out++] = a; left++; } else { to[out++] = b; right++; }
      }
      while (left < middle) to[out++] = from[left++]!;
      while (right < end) to[out++] = from[right++]!;
    }
    const swap = from; from = to; to = swap;
  }
  if (from !== rows) for (let index = 0; index < size; index++) rows[index] = from[index]!;
}

export const myWriting = (row: Row, list: List, me: Me) =>
  row.whose === me.person && (row.answer === "words" ? !isGone(list, me, row.source) : standing(list, me, row.source) === "alive");

/** Whether one of my devices has joined under these claims: this one, or another that is mine here. */
export const joinedByMe = (joined: readonly { readonly id: PersonId; readonly device: DeviceId }[], list: List, me: Me) =>
  joined.some(({ id, device }) => id === me.person && device === me.device
    || [...list.values()].some(row => row.card?.person === id && row.card.device === device && myWriting(row, list, me)));

function signedName(cards: readonly Card[], owner: PersonId, writer: Stamp | null) {
  const author = cards.find(card => writerOf(writer, card.person) === card.device);
  const primary = cards.find(card => card.person === owner);
  return author?.called || primary?.called || cards.find(card => card.called)?.called || primary?.name || cards[0]!.name;
}

export function claims(row: Entry, wrote: Wrote) {
  const found: { readonly id: PersonId; readonly device: DeviceId }[] = [];
  for (const id of row.ids) {
    const device = writerOf(wrote(row.person, id), id);
    if (device) found.push({ id, device });
  }
  return found;
}

export function names(entries: Iterable<Entry>, wrote: Wrote, list: List, me: Me, noted: readonly Noted[] = []) {
  const confirmed = new Map<PersonId, Card[]>(), earlier = new Map<DeviceId, Card>();
  for (const row of list.values()) {
    if (!row.whose || !row.card) continue;
    const alive = standing(list, me, row.source) === "alive";
    if (row.whose === me.person && (row.answer === "words" ? !isGone(list, me, row.source) : alive)) earlier.set(row.card.device, row.card);
    if (!alive) continue;
    const cards = confirmed.get(row.whose) ?? [];
    cards.push(row.card);
    confirmed.set(row.whose, cards);
  }
  const rows: Member[] = [], byKey = new Map<PersonId, Member>(), byClaim = new Map<PersonId, Member>();
  const mePerson = me.person, meDevice = me.device;
  let unique = true;
  for (const entry of entries) {
    const key = entry.person, trusted = confirmed.get(key), keyIds = entry.ids;
    const written: (PersonId | DeviceId)[] = [];
    let mine = false;
    for (let index = 0; index < keyIds.length; index++) {
      const id = keyIds[index]!;
      const device = writerOf(wrote(key, id), id);
      if (!device) continue;
      written.push(id, device);
      if (id === mePerson && device === meDevice) mine = true;
    }
    const ids: PersonId[] = [key];
    if (trusted) for (const card of trusted) if (!ids.includes(card.person)) ids.push(card.person);
    if (mine && !ids.includes(mePerson)) ids.push(mePerson);
    if (!trusted && !mine) for (let index = 0; index < written.length; index += 2) {
      const id = written[index] as PersonId;
      if (!ids.includes(id)) ids.push(id);
    }
    const base = baseOf(key), username = key.startsWith("gh-") ? base.slice(3) : "";
    const claimed = entry.name || username || (key.startsWith("name:") ? base.slice(5) : "");
    let name = claimed;
    if (mine) {
      let chosen = writerOf(wrote(key), mePerson) === meDevice;
      if (!chosen && earlier.size) for (let index = 0; index < written.length && !chosen; index += 2) {
        const id = written[index] as PersonId, card = earlier.get(written[index + 1] as DeviceId);
        if (card?.person === id && card.called === entry.name) chosen = true;
      }
      if (!chosen) name = list.get(me.key)?.card?.called ?? "";
    } else if (trusted) {
      name = signedName(trusted, key, wrote(key));
    }
    const also: string[] = [], open = entry.$?.open;
    if (open) for (const one of open) {
      if (one.is === "other-value" && one.field === "name" && typeof one.value === "string" && one.value !== name && !also.includes(one.value)) also.push(one.value);
    }
    for (const one of entry.was) if (one !== name && !also.includes(one)) also.push(one);
    if (username && username !== name && !also.includes(username)) also.push(username);
    const member: Member = {
      key, name, ids, left: !!entry.left, me: mine,
      hue: entry.hue ?? hueOf(key),
      also,
      stands: mine || trusted ? "confirmed" : written.length ? "says-so" : "nobody",
    };
    rows.push(member);
    const size = byKey.size;
    byKey.set(key, member);
    if (byKey.size === size) unique = false;
    for (let index = 0; index < written.length; index += 2) {
      const id = written[index] as PersonId, other = byClaim.get(id);
      byClaim.set(id, !ids.includes(id) || other ? { ...member, name: claimed, stands: "disputed", me: false, ids: [id] } : member);
    }
  }
  for (const row of rows) {
    if (!row.key.includes("~")) continue;
    const base = baseOf(row.key);
    if (base !== row.key && !byKey.has(base) && wordsOf(base)) byKey.set(base, row);
  }
  if (noted.length) {
    const listed = new Set(rows.flatMap(row => [row.name, ...row.also].map(folded)));
    for (const { key, name } of noted) {
      if (byKey.has(key) || listed.has(folded(name))) continue;
      const username = usernameOf(key), member: Member = { key, name, also: username && username !== name ? [username] : [], ids: [key], hue: hueOf(key), me: false, left: false, stands: "in-a-note" };
      rows.push(member);
      byKey.set(key, member);
    }
  }
  if (unique) {
    sortRough(rows);
    let sorted = true;
    for (let index = 1; index < rows.length; index++) {
      const a = rows[index - 1]!, b = rows[index]!;
      if (a.left !== b.left) { if (a.left) { sorted = false; break; } continue; }
      const order = compare(a.name, b.name);
      if (order > 0 || (order === 0 && !(a.key < b.key))) { sorted = false; break; }
    }
    if (!sorted) rows.sort(byOrder);
  } else rows.sort(byOrder);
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

/**
 * What a view calls whoever wrote this, in this order: a device confirmed here, his own word, the words in his ID. A name that is
 * proven here isn't lent to another device that claims it. This only names him: `person` stays what this device has confirmed.
 */
export function inTeam(line: Byline, { act, by, device, old }: Written, me: Me, of: (id: PersonId) => Member | null, claiming: (name: string) => string): Byline {
  if (!by || line.you || line.agent?.mine) return line;
  const member = of(line.person ?? by.person), sure = line.sure === "open" ? "named" : line.sure;
  if (!member) {
    const words = line.sure === "open" ? wordsOf(by.person) : "";
    return words ? { ...line, name: words, sure } : line;
  }
  const { name, hue } = member, stranger = line.person === null && !old && (device !== null || act !== undefined);
  if (member.stands === "disputed" || stranger && member.stands === "confirmed") return { ...line, name: claiming(name), sure };
  if (member.me) return { ...line, you: !line.agent, name, person: me.person, agent: line.agent && { ...line.agent, mine: true }, sure };
  return { ...line, name: name || line.name, hue, sure };
}
