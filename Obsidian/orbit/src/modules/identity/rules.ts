import { readReceipt } from "../../contracts/git-backup.ts";
import { card as cardType, heardRoom, seenRoom } from "../../contracts/identity.ts";
import { oldAgentDisplayName, oldDisplayName, oldFromOf, oldName } from "./old-authors.ts";
import { ME } from "./legacy.ts";
export { oldDisplayName, oldName } from "./old-authors.ts";
export { personOfLogin } from "../../contracts/identity.ts";
import type {
  AgentId,
  AskCheck,
  By,
  Byline,
  Card,
  DeviceId,
  DeviceOwner,
  DeviceRow,
  ElsewhereEntry,
  FirstCard,
  FormerDevice,
  KeyText,
  LocalAgent,
  OldName,
  PersonId,
  Place,
  RecordProof,
  SeenActs,
  Signed,
  Source,
  Verdict,
  Wrote,
} from "../../contracts/identity.ts";
import { isOpaqueId, validAgentText } from "../../shared/author.ts";
import { Seen } from "../../kernel/index.ts";

export interface Me {
  readonly key: KeyText;
  readonly device: DeviceId;
  readonly person: PersonId;
}

export interface Row {
  readonly source: Source;
  readonly self: boolean;
  readonly autoName?: boolean | null;
  readonly broughtChecked?: boolean | null;
  readonly beforeJoin?: string | null;
  readonly answer: "yes" | "words" | "no" | null;
  readonly whose: PersonId | null;
  readonly gone: boolean;
  readonly until?: SeenActs | null;
  readonly card: Card | null;
  readonly agents: readonly LocalAgent[] | null;
  readonly heard: Readonly<Record<KeyText, readonly KeyText[]>>;
  readonly kept: readonly KeyText[];
  readonly conflict: boolean;
}

export type List = ReadonlyMap<Source, Row>;
export type Found = ReadonlyMap<KeyText, Proven>;
export type AdminCheck = PersonId | ((person: PersonId) => boolean) | null;

const rowKeys = {
  device: ({ card }: Row) => [card?.device],
  person: ({ card, whose }: Row) => [card?.person, whose],
  group: ({ card }: Row) => card?.brought ?? [],
  gone: ({ card }: Row) => card?.gone ?? [],
};
type Lookup = keyof typeof rowKeys;

// Only a display snapshot can reuse candidates. A transaction may change its map in place.
class DisplayList extends Map<Source, Row> {
  readonly #indexes = new Map<Lookup, Map<string, Row[]>>();

  matching(kind: Lookup, key: string): readonly Row[] {
    let index = this.#indexes.get(kind);
    if (!index) {
      index = new Map<string, Row[]>();
      for (const row of this.values()) for (const id of rowKeys[kind](row)) {
        if (id == null) continue;
        const bucket = index.get(id);
        if (!bucket) index.set(id, [row]);
        else if (bucket.at(-1) !== row) bucket.push(row);
      }
      this.#indexes.set(kind, index);
    }
    return index.get(key) ?? [];
  }
}

export function displayList(now: () => List): () => List {
  let cached: { source: List; rows: DisplayList } | undefined;
  return () => {
    const source = now();
    if (cached?.source !== source) cached = { source, rows: new DisplayList(source) };
    return cached.rows;
  };
}

const candidates = (list: List, kind: Lookup, key: string): Iterable<Row> =>
  list instanceof DisplayList ? list.matching(kind, key) : list.values();

const matchesAdmin = (admin: AdminCheck, person: PersonId | null): boolean =>
  admin !== null && person !== null && (typeof admin === "function" ? admin(person) : person === admin);

export const DEFAULT_AGENTS: readonly LocalAgent[] = [{ id: "alphaino", name: "AlphainO", answers: false }];

export const isOld = (source: Source): source is OldName => source.startsWith("old:");
export const isUnsigned = (source: Source): boolean => source.startsWith("unsigned:");
export const unsignedKey = (device: DeviceId): KeyText => `unsigned:${device}`;

const join = (a: readonly string[], b: readonly string[]): readonly string[] =>
  b.every(one => a.includes(one)) ? a : [...new Set([...a, ...b])].sort();

const base64 = (text: string) =>
  Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), letter => letter.charCodeAt(0));

export async function fits(purpose: string, { line, key, signature }: Signed): Promise<boolean> {
  if (!/^[\w-]{43}$/.test(key) || !/^[\w-]{86}$/.test(signature)) return false;
  try {
    const by = await crypto.subtle.importKey("raw", base64(key), "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", by, base64(signature), new TextEncoder().encode(`orbit/${purpose}/1\n${line}`));
  } catch {
    return false;
  }
}

const readJson = (line: string): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(line);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

export const isSame = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const enabled = (agents: readonly LocalAgent[], agent: AgentId): boolean => {
  const entries = agents.filter(one => one.id === agent);
  return entries.length === 1 && entries[0]!.answers;
};

const agreed = (agents: readonly LocalAgent[], versions: readonly Card[]): readonly LocalAgent[] =>
  agents.map(one => ({ ...one, answers: one.answers && versions.every(card => enabled(card.agents, one.id)) }));

const removalsIn = ({ gone, heard }: Card): readonly { readonly key: KeyText; readonly by: KeyText | null }[] =>
  gone.flatMap(key => (heard && Object.hasOwn(heard, key) ? heard[key]! : [null]).map(by => ({ key, by })));

/** A removal by an older Orbit doesn't say what it had seen. So it names nothing, and nothing of the device counts until its person confirms it here. */
const unnamed: SeenActs = { acts: "", sums: [] };

/** What every one of several removals had seen. */
function common(all: readonly SeenActs[]): SeenActs | null {
  const [first, ...rest] = all;
  if (!first || !rest.length) return first ?? null;
  const sums = rest.map(one => new Set(one.sums));
  return {
    acts: rest.reduce((held, one) => held.common(Seen.from(one.acts)), Seen.from(first.acts)).toString(),
    sums: first.sums.filter(sum => sums.every(one => one.has(sum))),
  };
}

function untilOf(cards: readonly Card[]): Pick<Card, "until"> {
  const all = new Map<KeyText, SeenActs[]>();
  for (const { until } of cards) for (const [key, seen] of Object.entries(until ?? {})) all.set(key, [...all.get(key) ?? [], seen]);
  return all.size ? { until: Object.fromEntries([...all].sort(([a], [b]) => a < b ? -1 : 1).map(([key, seen]) => [key, common(seen)!])) } : {};
}

const covers = (seen: SeenActs, act: string): boolean => Seen.from(seen.acts).has(act);

export class Proven {
  readonly card: Card;
  readonly signatures: readonly string[];
  readonly versions: readonly Card[];
  readonly listed: readonly [KeyText, PersonId][];

  private constructor(card: Card, signatures: readonly string[], versions: readonly Card[]) {
    this.card = card;
    this.signatures = signatures;
    this.versions = versions;
    const known = new Set(card.knows);
    for (const key of card.gone) known.delete(key);
    this.listed = Object.entries(card.listed ?? {}).filter(([key, id]) => known.has(key) && isListed(id) && id !== card.person);
  }

  static async read(signed: Signed): Promise<Proven | null> {
    const said = (await fits("identity", signed)) ? readJson(signed.line) : null;
    if (!said) return null;
    const checked = cardType.check(Object.fromEntries(Object.keys(cardType.fields).map(name => [name, said[name]])));
    if (!checked.ok || checked.value.key !== signed.key) return null;
    return Object.values(checked.value.until ?? {}).every(seen => Seen.valid(seen.acts))
      ? new Proven(checked.value, [signed.signature], [checked.value])
      : null;
  }

  static together(versions: readonly Proven[]): Proven | undefined {
    const [shown] = versions;
    if (!shown || versions.length === 1) return shown;
    const cards = versions.map(one => one.card), { until: _, knew: __, listed, ...first } = shown.card;
    const agreedNames = Object.entries(listed ?? {}).filter(([key, person]) => cards.every(card => card.listed?.[key] === person));
    return new Proven({
      ...first,
      n: Math.max(...cards.map(card => card.n)),
      agents: agreed(shown.card.agents, cards),
      knows: shown.card.knows.filter(key => cards.every(card => card.knows.includes(key) && !card.gone.includes(key))),
      ...agreedNames.length && { listed: Object.fromEntries(agreedNames) },
      gone: [...new Set(cards.flatMap(card => card.gone))].sort(),
      ...untilOf(cards),
      ...cards.some(card => card.knew) && { knew: cards[0]!.knew?.filter(key => cards.every(card => card.knew?.includes(key))) ?? [] },
    }, [...new Set(versions.flatMap(one => one.signatures))].sort(), cards);
  }

  is(card: Card): boolean {
    return this.signatures.length === 1 && isSame(this.card, card);
  }

  acknowledgedBy(card: Card): boolean {
    return this.is(card) || isSame(card.settles, this.signatures);
  }
}

export function codeOf(key: KeyText): string {
  const signs = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bits = [...base64(key).subarray(0, 8)].map(byte => byte.toString(2).padStart(8, "0")).join("");
  return Array.from({ length: 12 }, (_, at) => signs[parseInt(bits.slice(at * 5, at * 5 + 5), 2)]).join("").replace(/(.{4})(?=.)/g, "$1 ");
}

const heardOf = (list: List, me: Me, key: KeyText): readonly KeyText[] => {
  const heard = list.get(me.key)?.heard ?? {};
  return Object.hasOwn(heard, key) ? heard[key]! : [];
};

export function stops(list: List, me: Me, key: KeyText): readonly KeyText[] {
  const kept = list.get(key)?.kept ?? [];
  return heardOf(list, me, key).filter(by => !kept.includes(by));
}

const aliveRow = (list: List, me: Me, row: Row): boolean =>
  !row.self && !row.gone && row.answer === "yes" && !stops(list, me, row.source).length;

const directAdminCard = (row: Row, key: KeyText): boolean =>
  row.answer === "yes" && !!row.card && row.card.gone.includes(key) && !(row.card.heard && Object.hasOwn(row.card.heard, key));

const adminStopped = (list: List, me: Me, key: KeyText, admin: AdminCheck = null): boolean => {
  if (key === me.key || admin === null) return false;
  for (const speaker of candidates(list, "gone", key)) {
    if (speaker.gone || !matchesAdmin(admin, speaker.whose)) continue;
    if (aliveRow(list, me, speaker) && directAdminCard(speaker, key)) return true;
  }
  return false;
};

export const isGone = (list: List, me: Me, key: KeyText, admin: AdminCheck = null): boolean =>
  !!list.get(key)?.gone || heardOf(list, me, key).some(by => list.get(by)?.self) || adminStopped(list, me, key, admin);

/**
 * What each removal of a device that counts here had seen: those said by the devices of its person, unless a later yes overruled them, and the one made here.
 * About somebody else's device the word of her own devices comes first, so that everybody who trusts them reads the same.
 */
function removals(list: List, me: Me, key: KeyText, person: PersonId | null, admin: AdminCheck = null): readonly SeenActs[] {
  const row = list.get(key), found: SeenActs[] = [], kept = row?.kept ?? [];
  for (const candidate of candidates(list, "gone", key)) {
    const { source, answer, whose, card } = candidate;
    if (source === key || answer !== "yes" || !card || !card.gone.includes(key)) continue;
    const isOwner = card.person === person;
    const isAdminCard = !isOwner && matchesAdmin(admin, whose) && directAdminCard(candidate, key) && standing(list, me, source, admin) === "alive";
    if (!isOwner && !isAdminCard) continue;
    const by = card.heard && Object.hasOwn(card.heard, key) ? card.heard[key]! : [source];
    if (kept.includes(source) || by.every(one => kept.includes(one))) continue;
    const seen = card.until?.[key];
    if (!seen && by.every(one => one !== source && list.get(one)?.answer === "yes" && !!list.get(one)?.card?.until?.[key])) continue;
    found.push(seen ?? unnamed);
  }
  if (row?.gone && (person === me.person || matchesAdmin(admin, me.person) || !found.length)) found.push(row.until ?? unnamed);
  return found;
}

const seenOf = (list: List, me: Me, key: KeyText, person: PersonId | null = me.person, admin: AdminCheck = null): SeenActs | null =>
  common(removals(list, me, key, person, admin));

/**
 * What the removal that is about to be written names: signed acts that had counted as this device's, and those that had counted by its word.
 * Of a device about which nobody has answered here it says what had been seen and vouches for none of it (`knew`), so that who had confirmed it loses nothing. Of one that isn't hers it names nothing.
 */
export function arrived(list: List, me: Me, found: Found, key: KeyText, acts: Seen, signed: readonly { readonly key: KeyText | null; readonly device: DeviceId; readonly person: PersonId; readonly sum: string }[], late = false): SeenActs {
  const row = list.get(key), card = row?.card ?? found.get(key)?.card;
  if (!card || row?.answer === "no") return unnamed;
  const runs = acts.toString(), cut = late ? [] : removals(list, me, key, card.person), before = late && row ? new Map(list).set(key, { ...row, gone: false }) : list;
  return {
    acts: runs.length <= seenRoom.acts ? runs : runs.slice(0, Math.max(0, runs.lastIndexOf(",", seenRoom.acts), runs.lastIndexOf(";", seenRoom.acts))),
    sums: signed.filter(one => one.person === card.person && (one.key === key ? one.device === card.device && cut.every(seen => seen.sums.includes(one.sum))
      : one.key !== null && one.key !== me.key && list.get(one.key)?.answer !== "yes" && [list, before].some(at => signedFor(at, me, found, one.key!, one.device, one.person, one)))).map(one => one.sum).slice(0, seenRoom.sums),
    ...late && { late },
  };
}

export const hasLeft = (own: Row): boolean => own.gone || own.answer === "no";

export const agentsOf = (own: Row): readonly LocalAgent[] => own.agents ?? own.card?.agents ?? DEFAULT_AGENTS;

export function standing(list: List, me: Me, key: KeyText, admin: AdminCheck = null): "alive" | "waiting" | "stopped" | "gone" {
  const row = list.get(key);
  if (isGone(list, me, key, admin)) return "gone";
  if (row?.answer !== "yes" || row.self) return "waiting";
  return stops(list, me, key).length ? "stopped" : "alive";
}

const relayAllowed = (list: List, by: KeyText, row: Row, admin: AdminCheck): boolean => {
  if (row.self) return true;
  const byOwner = list.get(by)?.whose ?? null;
  return byOwner === null || row.whose === null || byOwner === row.whose || matchesAdmin(admin, row.whose);
};

/** What arrives can only stop, and it stays. Whose word counts is read from the list as it was before, so the order of arrival changes nothing. */
export function hear(
  list: List, me: Me, found: Found, speakers: Iterable<KeyText> = found.keys(), admin: AdminCheck = null,
  earlier?: ReadonlyMap<KeyText, readonly Proven[]>,
): Map<Source, Row> {
  const own = list.get(me.key)!, speakerList = [...speakers];
  // Only the removal loops hear older versions. Names, agents and acknowledgements use the standing cards.
  const reports = (speaker: KeyText) => {
    const current = found.get(speaker)?.versions, past = earlier?.get(speaker);
    return past?.length ? [...current ?? [], ...past.map(one => one.card)] : current;
  };
  const next = new Map(list), heard = new Map(Object.entries(own.heard));
  let { conflict } = own, agents = agentsOf(own);
  for (const speaker of speakerList) {
    const heads = found.get(speaker), row = list.get(speaker), versions = reports(speaker);
    if (!versions || !row) continue;
    if (heads && !row.self && row.answer === "words" && !row.card && !isGone(list, me, speaker, admin)) {
      next.set(speaker, { ...row, card: heads.card });
      continue;
    }
    if (!row.self && (row.answer !== "yes" || isGone(list, me, speaker, admin))) continue;
    if (speaker === me.key) {
      if (!heads || heads.acknowledgedBy(own.card!)) continue;
      const before = agents, others = heads.versions.filter(one => !isSame(one, own.card));
      agents = agreed(before, others);
      conflict ||= !isSame(agents, before)
        || others.some(one => one.n >= own.card!.n || one.gone.some(key => !isGone(list, me, key, admin) && !heardOf(list, me, key).length));
    } else if (heads && row.card?.device === heads.card.device && row.card.person === heads.card.person) {
      const isNewer = heads.card.n > row.card.n;
      next.set(speaker, { ...row, card: isNewer ? heads.card : { ...row.card, agents: agreed(row.card.agents, [heads.card]) } });
    }
    for (const { key, by } of versions.flatMap(removalsIn)) {
      const about = list.get(key), whose = key === me.key ? me.person : about?.whose ?? null, before = heard.get(key) ?? [];
      if (about?.gone || (!about && !found.has(key)) || (!row.self && whose !== null && whose !== row.whose)) continue;
      const isKnown = by !== null && (row.self || (relayAllowed(list, by, row, admin) && ((list.has(by) || found.has(by)) && !list.get(by)?.self)));
      if (by !== null && !isKnown && !row.self && matchesAdmin(admin, row.whose)) continue;
      const hasRoom = before.length ? before.length < heardRoom.by : heard.size < heardRoom.keys - (about ? 0 : list.size);
      if (hasRoom) heard.set(key, join(before, [isKnown ? by : speaker]));
    }
  }
  if (admin !== null) {
    const afterPass1 = new Map(next).set(me.key, { ...own, agents, conflict, heard: Object.fromEntries([...heard].sort(([a], [b]) => (a < b ? -1 : 1))) });
    for (const speaker of speakerList) {
      const versions = reports(speaker), row = afterPass1.get(speaker);
      if (!versions || !row || row.self || !matchesAdmin(admin, row.whose) || standing(afterPass1, me, speaker, admin) !== "alive") continue;
      const { until } = untilOf(versions);
      for (const { key, by } of versions.flatMap(removalsIn)) {
        if (by !== null) continue;
        const about = next.get(key);
        if (!about && !found.has(key)) continue;
        const targetPerson = about?.whose ?? about?.card?.person ?? found.get(key)?.card.person ?? null;
        if (targetPerson !== null && targetPerson === (row.whose ?? versions[0]!.person)) continue;
        const before = heard.get(key) ?? [];
        const hasRoom = before.length ? before.length < heardRoom.by : heard.size < heardRoom.keys - (about ? 0 : list.size);
        if (hasRoom) heard.set(key, join(before, [speaker]));
        if (key === me.key) continue;
        const adminUntil: SeenActs = versions.some(v => v.gone.includes(key) && !v.until?.[key])
          ? unnamed
          : until?.[key] ?? unnamed;
        if (!about) {
          next.set(key, { ...blank(key, found.get(key)?.card ?? null), until: adminUntil });
        } else {
          const nextUntil = about.until
            ? common([about.until, adminUntil])!
            : about.gone
              ? unnamed
              : adminUntil;
          next.set(key, { ...about, until: nextUntil });
        }
      }
    }
  }
  return next.set(me.key, { ...own, agents, conflict, heard: Object.fromEntries([...heard].sort(([a], [b]) => (a < b ? -1 : 1))) });
}

export type No = "unknown" | "gone" | "self" | "taken" | "look-again";

const deviceIdTaken = (list: List, me: Me, source: Source, card: Card, whose: PersonId): boolean => {
  if (card.device === me.device || (card.person === me.person && whose !== me.person)) return true;
  for (const other of list.values()) {
    if (other.source === source || !other.card || other.whose === null) continue;
    if (other.card.device === card.device || (other.card.person === card.person && other.whose !== whose)) return true;
  }
  return false;
};

export function trust(
  list: List,
  me: Me,
  key: KeyText,
  found: Proven | undefined,
  whose: PersonId,
  seen: readonly KeyText[],
  admin: AdminCheck = null,
): Row | No {
  if (key === me.key) return "self";
  if (isGone(list, me, key, admin)) return "gone";
  if (!found) return "unknown";
  if (deviceIdTaken(list, me, key, found.card, whose)) return "taken";
  const open = stops(list, me, key), row = list.get(key) ?? blank(key, null);
  if (open.some(one => !seen.includes(one))) return "look-again";
  return { ...row, answer: "yes", whose, card: found.card, kept: join(row.kept, open) };
}

/** What had arrived by the first removal stays what it had seen, until the person herself confirms what came late. */
export function remove(list: List, me: Me, key: KeyText, found?: Proven, seen?: SeenActs, late = false): Row | No {
  if (key === me.key) return "self";
  const row = list.get(key) ?? (found && blank(key, found.card));
  if (!row) return "unknown";
  return { ...row, gone: true, ...seen && (late || !row.gone) && { until: seen } };
}

export function confirmSelf(list: List, me: Me, seen: readonly KeyText[]): Row | No {
  const open = stops(list, me, me.key), own = list.get(me.key)!;
  if (open.some(one => !seen.includes(one))) return "look-again";
  return { ...own, kept: join(own.kept, open), conflict: false };
}

export const blank = (source: Source, card: Card | null): Row => ({
  source,
  self: false,
  autoName: false,
  answer: null,
  whose: null,
  gone: false,
  card,
  agents: null,
  heard: {},
  kept: [],
  conflict: false,
});

export function claim(list: List, me: Me, source: Source, found: Proven | undefined, mine: boolean): Row | No {
  if (source === me.key) return "self";
  const row = list.get(source);
  const old = isOld(source);
  if (!row && !old && !found) return "unknown";
  if (mine && row?.answer === "yes") return row;
  const card = old ? null : row?.card ?? found?.card ?? null;
  if (mine && !old && card && deviceIdTaken(list, me, source, card, me.person)) return "taken";
  return {
    ...(row ?? blank(source, card)),
    card,
    answer: mine ? "words" : "no",
    whose: mine ? me.person : null,
  };
}

/** The list of a key that has none yet. A hand that started anew as the same person carries everything over; otherwise only names stay, never a right. */
export function begin(
  me: Me,
  first: FirstCard,
  before: List = new Map(),
  previous?: KeyText,
  former?: readonly FormerDevice[],
  found?: Found,
  autoName = false,
): Map<Source, Row> {
  const rows = [...before.values()], was = rows.find(row => row.self && (!previous || row.source === previous));
  const whole = !!previous && !!was?.gone && was.answer === "yes" && !was.conflict;
  const card: Card = {
    n: 0, key: me.key, device: me.device, person: me.person, name: was?.card?.name ?? first.name, form: first.form,
    called: was?.card?.called ?? first.called, agents: [], knows: [], gone: [],
    ...(whole && was?.card?.brought?.length ? { brought: was.card.brought } : undefined),
  };
  const seeded = new Map<Source, Row>([
    ...rows.filter(row => whole || isOld(row.source)).map(row => [row.source, row] as const),
    [me.key, {
      ...blank(me.key, card), self: true, ...was?.beforeJoin != null && { beforeJoin: was.beforeJoin }, autoName: was ? Boolean(was.autoName) : autoName, heard: whole ? was!.heard : {}, conflict: !!previous && !whole,
      agents: (was ? agentsOf(was) : DEFAULT_AGENTS).map(one => ({ ...one, answers: false })),
    }],
  ]);
  if (former?.length) {
    for (const item of former) {
      if (!item.key || item.key === me.key || item.held === "copied" || seeded.has(item.key)) continue;
      seeded.set(item.key, {
        ...blank(item.key, found?.get(item.key)?.card ?? null),
        answer: "words",
        whose: me.person,
      });
    }
  }
  return seeded;
}

const isListed = (person: PersonId) => person.startsWith("gh-") || person.startsWith("name:");

export function ownCard(list: List, me: Me, heads?: Proven, now?: Card | null, admin: AdminCheck = null): Card {
  const own = list.get(me.key)!, { key, device, person, name, form, called } = own.card!;
  const others = [...new Set([...list.keys(), ...Object.keys(own.heard)])].filter(one => one !== me.key && !isOld(one) && !isUnsigned(one));
  const out = others.filter(one => isGone(list, me, one, admin) || stops(list, me, one).length > 0).slice(0, 500).sort();
  const heard = out.filter(one => !isGone(list, me, one, admin)).slice(0, 50).map(one => [one, stops(list, me, one).slice(0, 5)] as const);
  const until = out.flatMap(one => {
    const row = list.get(one);
    const isOwn = (row?.card?.person ?? person) === person;
    const seen = isOwn
      ? (row?.gone && row.until?.late ? row.until : seenOf(list, me, one, me.person, admin))
      : matchesAdmin(admin, me.person) && isGone(list, me, one, admin)
        ? seenOf(list, me, one, row?.card?.person ?? null, admin)
        : null;
    return seen ? [[one, seen] as const] : [];
  });
  const knew = until.map(([one]) => one).filter(one => list.get(one)?.answer === "yes");
  const brought = own.card?.brought?.length ? own.card.brought : undefined;
  const knows = others.filter(one => standing(list, me, one, admin) === "alive").slice(0, 500).sort();
  const listed = knows.flatMap(one => {
    const row = list.get(one);
    return row?.whose && row.card && row.whose !== row.card.person && isListed(row.whose) ? [[one, row.whose] as const] : [];
  });
  const says = {
    key, device, person, name, form, called,
    agents: agentsOf(own).map(one => ({ ...one, answers: answers(list, me, one.id, me.key, admin) })),
    knows,
    ...listed.length && { listed: Object.fromEntries(listed) },
    gone: out,
    ...(heard.length > 0 && { heard: Object.fromEntries(heard) }),
    ...(until.length > 0 && { until: Object.fromEntries(until) }),
    ...(knew.length > 0 && { knew }),
    ...(brought && { brought }),
  };
  if (now && (!heads || heads.acknowledgedBy(now))) {
    const { n: _, settles: __, ...said } = now;
    if (isSame(said, says)) return now;
  }
  return { n: Math.max(now?.n ?? 0, heads?.card.n ?? 0) + 1, ...says, ...(heads && { settles: heads.signatures }) };
}

export const renew = (own: Row, me: Me, before: "me" | "other", lost: boolean, targetPerson?: PersonId, seen?: SeenActs): Row =>
  before === "me"
    ? { ...own, gone: true, answer: "yes", whose: me.person, conflict: lost, ...seen && { until: seen } }
    : { ...own, answer: "no", whose: targetPerson ?? null, conflict: false };

const rowsOfDevice = (list: List, device: DeviceId | null): readonly Row[] =>
  device === null ? [] : [...candidates(list, "device", device)].filter(row => !isOld(row.source) && row.card?.device === device && row.whose !== null);

const firstWriter = (rows: readonly Row[]): Row | undefined => rows.find(row => row.answer === "yes") ?? rows[0];

const writerOf = (list: List, device: DeviceId | null): Row | undefined => firstWriter(rowsOfDevice(list, device));

/** Who wrote on that device: with the act, every removal must have seen it, unless it is private and so came from nobody else; without, the device must not have been removed. */
const writerAt = (list: List, me: Me, { device, act }: Omit<Wrote, "by">, isPrivate: boolean, admin: AdminCheck = null): Row | undefined =>
  firstWriter(rowsOfDevice(list, device).filter(row => act === undefined ? !isGone(list, me, row.source, admin)
    : isPrivate || removals(list, me, row.source, row.card!.person, admin).every(seen => covers(seen, act))));

export function listedFor(
  list: List, me: Me, found: Found, wrote: Wrote, admin: AdminCheck = null, current = true,
): ReadonlyMap<PersonId, PersonId> | undefined {
  const { key, by, device, act } = wrote;
  if (!current || !key || !device || !by || !act || wrote.old) return;
  const writer = found.get(key);
  if (!writer?.listed.length || writer.card.device !== device || writer.card.person !== by.person ||
      proves(list, me, found, key, device, by.person, act, admin, current) !== "yes") return;
  const result = new Map<PersonId, PersonId>();
  for (const [source, id] of writer.listed) {
    if (source === me.key) result.set(id, me.person);
    else {
      const row = list.get(source);
      if (row?.whose && row.card && standing(list, me, source, admin) === "alive") {
        if (result.get(id) !== me.person) result.set(id, row.whose);
        if (row.card.person !== row.whose) result.set(row.card.person, row.whose);
      }
    }
  }
  return result;
}

export function who(
  list: List,
  me: Me,
  id: PersonId,
  written: Wrote,
  isPrivate = false,
  admin: AdminCheck = null,
  found?: Found,
  current = true,
): PersonId | null {
  if (written.old) return null;
  if (!isPrivate && found && isListed(id)) {
    const listed = listedFor(list, me, found, written, admin, current)?.get(id);
    if (listed) return listed;
  }
  const writer = written.device === me.device ? null : writerAt(list, me, written, isPrivate, admin);
  if (written.device !== me.device && writer?.answer !== "yes") return null;
  if (id === ME) return written.device === me.device ? me.person : writer!.whose;
  if (id === me.person) return id;
  const named = [...candidates(list, "person", id)].filter(row => row.answer === "yes" && (row.card?.person === id || row.whose === id));
  return (named.find(row => !isGone(list, me, row.source, admin)) ?? (written.act === undefined ? undefined : named[0]))?.whose ?? null;
}

const broughtSet = (() => {
  const cache = new WeakMap<readonly string[], ReadonlySet<string>>();
  return (brought: readonly string[]): ReadonlySet<string> => {
    const held = cache.get(brought);
    if (held) return held;
    const made = new Set(brought);
    cache.set(brought, made);
    return made;
  };
})();

const broughtBy = (
  list: List,
  me: Me,
  group: string | undefined,
  byPerson: PersonId | undefined,
  admin: AdminCheck,
): { readonly person: PersonId; readonly key: KeyText; readonly deviceName: string | null } | null => {
  if (!group) return null;
  for (const row of candidates(list, "group", group)) {
    const card = row.card;
    if (!card?.brought || !broughtSet(card.brought).has(group)) continue;
    const isSelf = row.source === me.key;
    if (isSelf) {
      if (hasLeft(row) || isGone(list, me, me.key, admin) || stops(list, me, me.key).length > 0) continue;
    } else if (row.answer !== "yes" || row.whose === null || standing(list, me, row.source, admin) !== "alive") {
      continue;
    }
    const owner = isSelf ? me.person : row.whose!;
    if (admin !== null && !matchesAdmin(admin, owner)) continue;
    if (byPerson !== undefined && byPerson !== card.person && byPerson !== owner && byPerson !== ME) continue;
    return { person: owner, key: card.key, deviceName: card.name || null };
  }
  return null;
};

export function proof(
  list: List,
  me: Me,
  found: Found,
  wrote: Wrote,
  isPrivate = false,
  admin: AdminCheck = null,
  current = true,
  team = true,
): RecordProof {
  if (!team || isPrivate) {
    return {
      state: "proven",
      device: wrote.device ?? null,
      deviceName: null,
      signer: wrote.key ?? null,
      person: wrote.by?.person ?? null,
    };
  }
  if (wrote.old) {
    const oldBrought = typeof wrote.old === "object" && wrote.old !== null && "broughtBy" in wrote.old
      ? (wrote.old as { readonly broughtBy?: { readonly person?: string } }).broughtBy?.person
      : undefined;
    if (wrote.key) {
      const row = list.get(wrote.key);
      const card = row?.card ?? found.get(wrote.key)?.card;
      if (wrote.key === me.key && (!oldBrought || oldBrought === me.person || oldBrought === ME)) {
        return { state: "unproven", why: "old", device: null, deviceName: card?.name ?? null, signer: wrote.key, person: null };
      }
      if (card) {
        const importer = oldBrought ?? card.person;
        const verdict = proves(list, me, found, wrote.key, card.device, importer, wrote.act ?? "", admin, current);
        if (verdict === "yes") {
          return { state: "unproven", why: "old", device: null, deviceName: card.name || null, signer: wrote.key, person: null };
        }
        if (verdict === "wait" || verdict === "device") {
          return { state: "unknown", why: verdict === "wait" ? "loading" : "device", device: null, deviceName: card.name || null, signer: wrote.key, person: null };
        }
      }
      return { state: "unproven", why: "unsigned", device: null, deviceName: null, signer: wrote.key, person: null };
    }
    const pre = broughtBy(list, me, wrote.group, oldBrought, admin);
    if (pre) {
      return { state: "unproven", why: "old", device: null, deviceName: pre.deviceName, signer: pre.key, person: null };
    }
    if (isUnsigned(me.key) && (!oldBrought || oldBrought === me.person || oldBrought === ME)) {
      return { state: "unproven", why: "old", device: null, deviceName: null, signer: null, person: null };
    }
    return { state: "unproven", why: "unsigned", device: null, deviceName: null, signer: null, person: null };
  }
  if (!wrote.key) {
    const pre = broughtBy(list, me, wrote.group, wrote.by?.person, admin);
    if (pre) {
      return {
        state: "proven",
        why: "before-team",
        device: wrote.device ?? null,
        deviceName: pre.deviceName,
        signer: pre.key,
        person: pre.person,
      };
    }
    if (isUnsigned(me.key) && wrote.device === me.device && wrote.by && (wrote.by.person === me.person || wrote.by.person === ME)) {
      const ownName = list.get(me.key)?.card?.name ?? null;
      return { state: "proven", device: me.device, deviceName: ownName, signer: null, person: me.person };
    }
    return { state: "unproven", why: "unsigned", device: wrote.device ?? null, deviceName: null, signer: null, person: null };
  }
  if (!wrote.device || !wrote.by) {
    return { state: "unproven", why: "mismatch", device: wrote.device ?? null, deviceName: null, signer: wrote.key, person: null };
  }
  const verdict = proves(list, me, found, wrote.key, wrote.device, wrote.by.person, wrote.act ?? "", admin, current);
  const row = list.get(wrote.key);
  const card = row?.card ?? found.get(wrote.key)?.card;
  const deviceName = card?.name ?? null;
  if (verdict === "yes") {
    const person = wrote.key === me.key ? me.person : row?.whose ?? card?.person ?? null;
    return { state: "proven", device: wrote.device, deviceName, signer: wrote.key, person };
  }
  if (verdict === "wait") {
    return { state: "unknown", why: "loading", device: wrote.device, deviceName, signer: wrote.key, person: null };
  }
  if (verdict === "device") {
    return { state: "unknown", why: "device", device: wrote.device, deviceName, signer: wrote.key, person: null };
  }
  const removed = wrote.key !== me.key && (isGone(list, me, wrote.key, admin) || stops(list, me, wrote.key).length > 0);
  return { state: "unproven", why: removed ? "removed" : "mismatch", device: wrote.device, deviceName, signer: wrote.key, person: null };
}

export function author(
  list: List,
  me: Me,
  wrote: Wrote,
  isPrivate = false,
  admin: AdminCheck = null,
  found: Found = new Map(),
  current = true,
  team = false,
): PersonId | null {
  if (wrote.old || !wrote.by) return null;
  if (team && !isPrivate && wrote.act !== undefined) {
    const checked = proof(list, me, found, wrote, isPrivate, admin, current, team);
    return checked.state === "proven" ? checked.person : null;
  }
  if (wrote.device === me.device) return wrote.by.person === me.person || wrote.by.person === ME ? me.person : null;
  const row = writerAt(list, me, wrote, isPrivate, admin);
  return row?.answer === "yes" && (row.card?.person === wrote.by.person || wrote.by.person === ME) ? row.whose : null;
}

const agentDisplayName = (id: AgentId, agents: readonly LocalAgent[] = []): string => {
  const found = agents.find(one => one.id === id)?.name?.trim() ?? "";
  if (found && !isOpaqueId(found, [id])) return found;
  if (id.toLowerCase() === "alphaino") return "AlphainO";
  return "";
};

const agentCredit = (
  name: string,
  agent: NonNullable<NonNullable<Wrote["by"]>["agent"]>,
  mine: boolean,
): NonNullable<Byline["agent"]> => {
  const program = validAgentText(agent.program);
  const model = validAgentText(agent.model);
  return { name, ...(program ? { program } : {}), model, mine };
};

const knownPersonRow = (list: List, person: PersonId): Row | undefined => {
  let fallback: Row | undefined;
  for (const row of candidates(list, "person", person)) {
    if (row.self || isOld(row.source) || row.whose === null) continue;
    if (row.answer !== "yes" && row.answer !== "words") continue;
    if (row.whose !== person && row.card?.person !== person) continue;
    if (row.answer === "yes" && row.card?.called?.trim()) return row;
    if (!fallback || (row.answer === "yes" && fallback.answer !== "yes")) fallback = row;
  }
  return fallback;
};

export function byline(
  list: List,
  me: Me,
  first: FirstCard,
  wrote: Wrote,
  claimOf: (device: DeviceId, person: PersonId) => Card | undefined,
  language: "zh" | "en" = "en",
  former?: readonly FormerDevice[],
  found: Found = new Map(),
  admin: AdminCheck = null,
  current = true,
  team = false,
  isPrivate = false,
): Byline {
  const { by, device, old } = wrote;
  if (!by) return { you: false, name: "", person: null, agent: null, sure: old ? "as-written" : "open" };
  const selfCard = (list.get(me.key) ?? begin(me, first).get(me.key)!).card!;
  if (old) {
    const from = oldFromOf(old);
    const row = list.get(oldName(from, by.person));
    const person = row?.whose ?? null;
    const mine = person === me.person;
    const named = by.agent ? agentCredit(oldAgentDisplayName(by.agent.id), by.agent, mine) : null;
    const name = mine ? selfCard.called : oldDisplayName(from, by.person, language);
    return { you: mine && !named, name, person, agent: named, sure: person ? "named" : "as-written" };
  }
  if (team && !isPrivate && wrote.act !== undefined) {
    const checked = proof(list, me, found, wrote, isPrivate, admin, current, team);
    const removedKnown = checked.why === "removed" && wrote.key !== undefined && list.get(wrote.key)?.answer === "yes";
    if (checked.state !== "proven" && !removedKnown) {
      const claimed = device === null ? undefined : claimOf(device, by.person);
      const named = by.agent ? agentCredit(agentDisplayName(by.agent.id, claimed?.agents ?? []), by.agent, false) : null;
      return { you: false, name: "", person: null, agent: named, sure: "open" };
    }
    if (checked.why === "before-team" && checked.person !== null) {
      const mine = checked.person === me.person;
      const ownerRow = checked.signer ? list.get(checked.signer) : undefined;
      const named = by.agent ? agentCredit(agentDisplayName(by.agent.id, mine ? selfCard.agents : ownerRow?.card?.agents ?? []), by.agent, mine) : null;
      const name = mine ? selfCard.called : ownerRow?.card?.called || ownerRow?.card?.name || "";
      return { you: mine && !named, name, person: checked.person, agent: named, sure: "known" };
    }
  }
  if (device === me.device) {
    if (by.person !== me.person && by.person !== ME) {
      const named = by.agent ? agentCredit(agentDisplayName(by.agent.id), by.agent, false) : null;
      return { you: false, name: "", person: null, agent: named, sure: "open" };
    }
    const named = by.agent ? agentCredit(agentDisplayName(by.agent.id, selfCard.agents), by.agent, true) : null;
    return { you: !named, name: selfCard.called, person: me.person, agent: named, sure: "known" };
  }
  const row = device !== null ? writerOf(list, device) : knownPersonRow(list, by.person);
  if (row && (device === null || row.card?.person === by.person || by.person === ME)) {
    const person = row.whose;
    const mine = person === me.person;
    const named = by.agent ? agentCredit(agentDisplayName(by.agent.id, row.card?.agents ?? []), by.agent, mine) : null;
    const name = mine ? selfCard.called : row.card?.called || row.card?.name || "";
    return {
      you: mine && !named,
      name,
      person,
      agent: named,
      sure: row.answer === "yes" ? "known" : "named",
    };
  }
  const formerMatch = device !== null
    ? former?.find(item => {
        if (item.id !== device || (item.person && item.person !== by.person)) return false;
        const entry = list.get(item.key);
        return entry ? entry.answer === "words" && entry.whose === me.person : item.held !== "copied" && !list.has(me.key);
      })
    : undefined;
  if (formerMatch) {
    const named = by.agent
      ? { name: agentDisplayName(by.agent.id, selfCard.agents), model: by.agent.model ?? null, mine: true }
      : null;
    return { you: !named, name: selfCard.called, person: me.person, agent: named, sure: "named" };
  }
  const claimed = device === null ? undefined : claimOf(device, by.person);
  const named = by.agent ? agentCredit(agentDisplayName(by.agent.id, claimed?.agents ?? []), by.agent, false) : null;
  return { you: false, name: claimed?.name ?? "", person: null, agent: named, sure: "open" };
}

export function owner(list: List, me: Me, first: FirstCard, key: KeyText, admin: AdminCheck = null): DeviceOwner | null {
  if (key === me.key) {
    const own = list.get(me.key)?.card ?? first;
    return { key: me.key, device: me.device, person: me.person, mine: true, name: own.name, standing: "this" };
  }
  const row = list.get(key);
  if (!row?.card || row.answer !== "yes" || row.whose === null) return null;
  const st = standing(list, me, key, admin);
  if (st === "waiting") return null;
  return { key, device: row.card.device, person: row.whose, mine: row.whose === me.person, name: row.card.name, standing: st };
}

export async function verify(now: () => List, me: Me, purpose: string, signed: Signed, admin: AdminCheck = null): Promise<Verdict> {
  const said = (await fits(purpose, signed)) ? readJson(signed.line) : null;
  const by = said?.["by"] as Partial<By> | undefined;
  if (!said) return { ok: false, why: "broken" };
  const list = now();
  const is = standing(list, me, signed.key, admin);
  const row = list.get(signed.key);
  if (purpose === "git-backup") {
    if (!readReceipt(signed.line)) return { ok: false, why: "broken" };
    if (signed.key === me.key && row?.self && !hasLeft(row) && !row.conflict && !isGone(list, me, me.key) && !stops(list, me, me.key).length) {
      return { ok: true, key: me.key, device: me.device, person: me.person, mine: true, agent: null };
    }
  }
  if (is !== "alive" || !row?.card || row.whose === null) return { ok: false, why: is === "alive" ? "waiting" : is };
  if (purpose !== "git-backup" && (said["device"] !== row.card.device || by?.person !== row.card.person)) return { ok: false, why: "other-name" };
  return { ok: true, key: signed.key, device: row.card.device, person: row.whose, mine: row.whose === me.person, agent: by?.agent?.id ?? null };
}

export function answers(list: List, me: Me, agent: AgentId, key: KeyText = me.key, admin: AdminCheck = null): boolean {
  const row = list.get(key);
  if (!row || isUnsigned(me.key)) return false;
  if (key !== me.key) return standing(list, me, key, admin) === "alive" && enabled(row.card?.agents ?? [], agent);
  return !hasLeft(row) && !row.conflict && !stops(list, me, key).length && enabled(agentsOf(row), agent);
}

export async function mayAsk(
  now: () => List,
  me: Me,
  purpose: string,
  signed: Signed,
  to: { readonly device: DeviceId; readonly key: KeyText; readonly agent: AgentId },
  admin: AdminCheck = null,
): Promise<AskCheck> {
  const verdict = await verify(now, me, purpose, signed, admin);
  if (!verdict.ok) return verdict;
  if (isUnsigned(me.key) || to.key !== me.key || to.device !== me.device) return { ok: false, why: "elsewhere" };
  if (!answers(now(), me, to.agent, me.key, admin)) return { ok: false, why: "off" };
  return { ok: true, key: verdict.key, device: verdict.device, person: verdict.person, mine: verdict.mine, agent: to.agent };
}

export const places = (list: List, me: Me, admin: AdminCheck = null): readonly Place[] => {
  if (isUnsigned(me.key)) return [];
  return [...list.values()].flatMap(({ source, card, whose }) =>
    !card || whose === null || source === me.key
      ? []
      : card.agents
          .filter(one => answers(list, me, one.id, source, admin))
          .map(({ id, name }) => ({ agent: id, name, person: whose, device: card.device, key: card.key, on: card.name, mine: whose === me.person })),
  );
};

export const mine = (list: List, me: Me): readonly PersonId[] => [
  ...new Set([
    me.person,
    ...[...list.values()]
      .filter(row => row.whose === me.person && standing(list, me, row.source) === "alive" && row.card)
      .map(row => row.card!.person),
  ]),
];

/** Whether a truly signed act counts as its author's: her confirmed device wrote it before any removal that had not seen it. */
export function proves(
  list: List, me: Me, found: Found, key: KeyText, device: DeviceId, person: PersonId, act: string, admin: AdminCheck = null, current = true,
): "yes" | "no" | "device" | "wait" {
  if (!current) return "wait";
  if (key === me.key) return device === me.device && (person === me.person || person === ME) ? "yes" : "no";
  if (device === me.device) return "no";
  for (const other of candidates(list, "device", device)) {
    if (other.source === key || other.answer !== "yes" || !other.card || isGone(list, me, other.source, admin)) continue;
    if (other.card.device === device && other.card.key !== key) return "no";
  }
  const row = list.get(key), claimed = row?.card ?? found.get(key)?.card;
  if (!claimed) return "device";
  if (claimed.device !== device || (claimed.person !== person && person !== ME)) return "no";
  if (row?.answer === "no") return "no";
  const ended = isGone(list, me, key, admin) || stops(list, me, key).length > 0;
  if (row?.answer !== "yes") return ended ? "no" : "device";
  if (!ended) return "yes";
  const cut = removals(list, me, key, person, admin);
  return cut.length > 0 && cut.every(seen => covers(seen, act)) ? "yes" : "no";
}

export function vouches(list: List, me: Me, key: KeyText, device: DeviceId, person: PersonId, admin: AdminCheck = null): boolean {
  const row = list.get(key);
  return row?.card?.device === device && row.card.person === person
    && (key === me.key ? !hasLeft(row) : standing(list, me, key, admin) === "alive");
}

/**
 * Whether a signed team act counts as written by this person: her device signed it before anybody who may had removed that device.
 * A device is hers by a yes given here, or by the word of another device of hers that counts; what a removal names stays named by it.
 */
export function signedFor(list: List, me: Me, found: Found, key: KeyText, device: DeviceId, person: PersonId, act: { readonly sum: string }, admin: AdminCheck = null): boolean {
  if (removals(list, me, key, person, admin).some(seen => !seen.sums.includes(act.sum))) return false;
  if (key === me.key) return device === me.device && person === me.person;
  const row = list.get(key), is = (card: Card | null | undefined) => card?.key === key && card.device === device && card.person === person;
  if (row?.answer === "yes" && is(row.card)) return true;
  const claims = is(row?.card ?? found.get(key)?.card);
  return [...list.values()].some(one => {
    if (one.answer !== "yes" || one.source === key || one.card?.person !== person) return false;
    if (one.gone) return one.until?.sums.includes(act.sum) === true;
    if (standing(list, me, one.source, admin) !== "alive") return false;
    return claims && one.card.knows.includes(key) || (one.card.knew ?? []).some(gone => one.card!.until?.[gone]?.sums.includes(act.sum));
  });
}

export const devicesOf = (list: List, me: Me, found: Found, person: PersonId): readonly DeviceId[] => {
  const hers = [...list.values()].filter(row => row.answer === "yes" && row.card?.person === person), endorsed = new Set(hers.flatMap(row => [...row.card!.knows, ...row.card!.gone]));
  return [...new Set([...person === me.person ? [me.device] : [], ...hers.map(row => row.card!.device), ...[...found.values()].flatMap(({ card }) => card.person === person && endorsed.has(card.key) ? [card.device] : [])])];
};

export function wasVouched(list: List, me: Me, key: KeyText, device: DeviceId, person: PersonId): boolean {
  const row = list.get(key);
  return row?.card?.device === device && row.card.person === person
    && (key === me.key || row.answer === "yes");
}

export function waitingCount(list: List, me: Me, claimKeys: Iterable<KeyText>, admin: AdminCheck = null): number {
  const all = new Set<KeyText>();
  for (const key of claimKeys) if (!isOld(key) && !isUnsigned(key)) all.add(key);
  for (const row of list.values()) if (!isOld(row.source) && !isUnsigned(row.source)) all.add(row.source);
  let count = 0;
  for (const key of all) {
    if (key === me.key || isGone(list, me, key, admin)) continue;
    if ((list.get(key)?.answer ?? null) === null) count += 1;
  }
  return Math.min(1000, count);
}

const elsewhereFor = (
  list: List,
  me: Me,
  source: KeyText,
  cards: ReadonlyMap<KeyText, Card>,
  admin: AdminCheck = null,
): readonly ElsewhereEntry[] => {
  const peers = new Set<KeyText>();
  for (const row of list.values()) {
    if (row.source !== me.key && !isOld(row.source) && !isUnsigned(row.source) && row.source !== source && !isGone(list, me, row.source, admin)) {
      peers.add(row.source);
    }
  }
  for (const key of cards.keys()) {
    if (key !== me.key && key !== source && !isOld(key) && !isUnsigned(key) && !isGone(list, me, key, admin)) peers.add(key);
  }
  const entries: { readonly trusted: boolean; readonly entry: ElsewhereEntry }[] = [];
  for (const peerKey of peers) {
    const peerRow = list.get(peerKey);
    const peerCard = peerRow?.card ?? cards.get(peerKey);
    if (!peerCard) continue;
    const peerStanding = standing(list, me, peerKey, admin);
    const trusted = !!peerRow && (peerStanding === "alive" || peerStanding === "stopped") && peerRow.whose === me.person;
    const knowsMe = trusted && peerCard.knows.includes(me.key);
    let state: ElsewhereEntry["state"];
    if (trusted) {
      if (peerCard.knows.includes(source)) state = "lets";
      else if (peerCard.gone.includes(source) || knowsMe) state = "stopped";
      else state = "unknown";
    } else {
      state = "unknown";
    }
    entries.push({ trusted, entry: { source: peerKey, device: peerCard.name, state, knowsMe } });
  }
  entries.sort((a, b) =>
    a.trusted !== b.trusted
      ? (a.trusted ? -1 : 1)
      : a.entry.device < b.entry.device
        ? -1
        : a.entry.device > b.entry.device
          ? 1
          : a.entry.source < b.entry.source
            ? -1
            : 1,
  );
  return entries.slice(0, 100).map(one => one.entry);
};

/** This device had the key itself, for the person who still uses it: his yes alone brings back what the key had signed. Whoever still uses it is a copy, so it starts no agent here. */
export const isHeldHere = (former: readonly FormerDevice[] | undefined, source: Source): boolean =>
  former?.some(one => one.key === source && one.held !== undefined) ?? false;

export function rows(
  list: List,
  me: Me,
  first: FirstCard,
  found: Iterable<Proven>,
  seenAt?: (key: KeyText) => string | null,
  former?: readonly FormerDevice[],
  admin: AdminCheck = null,
  team = false,
): readonly DeviceRow[] {
  const cards = new Map<KeyText, Card>();
  for (const one of found) cards.set(one.card.key, one.card);
  const formerByKey = new Map<KeyText, FormerDevice>();
  for (const one of former ?? []) formerByKey.set(one.key, one);
  const knownSources: Source[] = [];
  if (!list.has(me.key)) knownSources.push(me.key);
  for (const row of list.values()) {
    if (!isOld(row.source)) knownSources.push(row.source);
  }
  const seen = new Set<Source>(knownSources);
  const unanswered: KeyText[] = [];
  for (const key of cards.keys()) {
    if (!seen.has(key) && !isOld(key)) {
      seen.add(key);
      unanswered.push(key);
    }
  }
  unanswered.sort();
  const ordered: Source[] = [...knownSources, ...unanswered].slice(0, 1000);
  return ordered.map(source => {
    const isSelf = source === me.key;
    const row = list.get(source);
    const card = isSelf ? (row ?? begin(me, first).get(me.key)!).card! : row?.card ?? cards.get(source);
    const is = standing(list, me, source, admin);
    const status: DeviceRow["is"] = isSelf
      ? "this"
      : is === "gone" || is === "stopped"
        ? is
        : is === "alive"
          ? row!.whose === me.person
            ? "mine"
            : "other"
          : row?.answer === "words"
            ? "was-mine"
            : row?.answer === "no"
              ? "not-mine"
              : "waiting";
    const stoppedBy = [...stops(list, me, source)];
    const code = !isUnsigned(source) && card ? codeOf(source) : null;
    const isRemoved = [...cards.values()].some(one => one.key !== me.key && one.person === me.person && one.gone.includes(source));
    return {
      source,
      name: card?.name ?? (isOld(source) ? source.slice(source.indexOf(":", 4) + 1) : ""),
      form: card?.form ?? null,
      code,
      is: status,
      whose: row?.whose ?? null,
      stoppedBy,
      knowsMe: !isSelf && !!card?.knows.includes(me.key),
      removedMe: !isSelf && heardOf(list, me, me.key).includes(source),
      removedBefore: status === "waiting" && isRemoved,
      remembered: team && isHeldHere(former, source) && cards.get(source)?.person === me.person && !stoppedBy.length && !isRemoved
        && (status === "waiting" || status === "was-mine" || status === "not-mine" || status === "mine"),
      former: !isSelf && (card?.person === me.person || Boolean(formerByKey.has(source) && (formerByKey.get(source)!.retired || !card))),
      person: card?.person ?? null,
      elsewhere: isSelf ? [] : elsewhereFor(list, me, source, cards, admin),
      lastSeen: seenAt?.(source) ?? null,
    };
  });
}

export { agentOfHarness, harnessOf, loginFromEmail, ME, readOldAuthors, sameReceiver, UNKNOWN, type OldAuthors } from "./legacy.ts";
