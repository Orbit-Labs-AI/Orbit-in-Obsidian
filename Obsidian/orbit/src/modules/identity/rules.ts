import { card as cardType } from "../../contracts/identity.ts";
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
  KeyText,
  LocalAgent,
  OldName,
  PersonId,
  Place,
  Signed,
  Source,
  Verdict,
  Wrote,
} from "../../contracts/identity.ts";
import { isOpaqueId } from "../../shared/author.ts";

export interface Me {
  readonly key: KeyText;
  readonly device: DeviceId;
  readonly person: PersonId;
}

export interface Row {
  readonly source: Source;
  readonly self: boolean;
  readonly answer: "yes" | "words" | "no" | null;
  readonly whose: PersonId | null;
  readonly gone: boolean;
  readonly card: Card | null;
  readonly said: readonly KeyText[];
  readonly kept: readonly KeyText[];
  readonly conflict: boolean;
}

export type List = ReadonlyMap<Source, Row>;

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

export class Proven {
  readonly #card: Card;
  private constructor(card: Card) {
    this.#card = card;
  }
  get card(): Card {
    return this.#card;
  }
  static async read(signed: Signed): Promise<Proven | null> {
    const said = (await fits("identity", signed)) ? readJson(signed.line) : null;
    if (!said) return null;
    const checked = cardType.check(Object.fromEntries(Object.keys(cardType.fields).map(name => [name, said[name]])));
    return checked.ok && checked.value.key === signed.key ? new Proven(checked.value) : null;
  }
}

export function codeOf(key: KeyText): string {
  const signs = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  const bits = [...base64(key).subarray(0, 8)].map(byte => byte.toString(2).padStart(8, "0")).join("");
  return Array.from({ length: 12 }, (_, at) => signs[parseInt(bits.slice(at * 5, at * 5 + 5), 2)]).join("").replace(/(.{4})(?=.)/g, "$1 ");
}

export const isGone = (list: List, me: Me, key: KeyText): boolean =>
  !!list.get(key)?.gone || (key !== me.key && !!list.get(me.key)?.said.includes(key));

export function stops(
  list: List,
  me: Me,
  key: KeyText,
  whose: PersonId | null = key === me.key ? me.person : list.get(key)?.whose ?? null,
): readonly KeyText[] {
  if (whose === null) return [];
  const kept = list.get(key)?.kept ?? [];
  return [...list.values()]
    .filter(
      one =>
        !isGone(list, me, one.source)
        && (one.self || one.answer === "yes")
        && (one.self ? me.person : one.whose) === whose
        && one.said.includes(key)
        && !kept.includes(one.source),
    )
    .map(one => one.source);
}

export function standing(list: List, me: Me, key: KeyText): "alive" | "waiting" | "stopped" | "gone" {
  const row = list.get(key);
  if (isGone(list, me, key)) return "gone";
  if (row?.answer !== "yes" || row.self) return "waiting";
  return stops(list, me, key).length ? "stopped" : "alive";
}

export function hear(list: List, me: Me, { card }: Proven): Row | null {
  const row = list.get(card.key);
  if (card.key === me.key) {
    const base = row ?? { ...blank(me.key, null), self: true };
    const said = join(base.said, card.gone);
    const unexpectedGone = card.gone.some(key => key !== me.key && !isGone(list, me, key));
    const forked = base.card !== null && card.n === base.card.n && JSON.stringify(card) !== JSON.stringify(base.card);
    const conflict = base.conflict || unexpectedGone || forked || (base.card !== null ? card.n > base.card.n : card.n >= 1);
    return said === base.said && conflict === base.conflict && row !== undefined ? null : { ...base, said, conflict };
  }
  if (!row?.card || row.gone || row.answer !== "yes" || row.card.device !== card.device || row.card.person !== card.person) return null;
  const said = join(row.said, card.gone);
  const next = card.n > row.card.n ? card : row.card;
  return said === row.said && next === row.card ? null : { ...row, card: next, said };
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
): Row | No {
  if (key === me.key) return "self";
  if (isGone(list, me, key)) return "gone";
  const row = list.get(key);
  if (found?.card.key !== key) return "unknown";
  const { card } = found;
  if (deviceIdTaken(list, me, key, card, whose)) return "taken";
  const open = stops(list, me, key, whose);
  if (open.some(one => !seen.includes(one))) return "look-again";
  return {
    source: key,
    self: false,
    answer: "yes",
    whose,
    gone: false,
    card,
    said: join(row?.said ?? [], card.gone),
    kept: join(row?.kept ?? [], open),
    conflict: false,
  };
}

export function remove(list: List, me: Me, key: KeyText, found?: Proven): Row | No {
  if (key === me.key) return "self";
  const row = list.get(key);
  if (!row) {
    if (found?.card.key !== key) return "unknown";
    return { ...blank(key, found.card), gone: true, said: [] };
  }
  return { ...row, gone: true, said: [] };
}

export function confirmSelf(list: List, me: Me, seen: readonly KeyText[]): Row | No {
  const open = stops(list, me, me.key, me.person);
  if (open.some(one => !seen.includes(one))) return "look-again";
  const row = list.get(me.key) ?? { ...blank(me.key, null), self: true };
  return { ...row, kept: join(row.kept, open), conflict: false };
}

export const blank = (source: Source, card: Card | null): Row => ({
  source,
  self: false,
  answer: null,
  whose: null,
  gone: false,
  card,
  said: [],
  kept: [],
  conflict: false,
});

export function claim(list: List, me: Me, source: Source, found: Proven | undefined, mine: boolean): Row | No {
  if (source === me.key) return "self";
  const row = list.get(source);
  const old = isOld(source);
  if (!row && !old && found?.card.key !== source) return "unknown";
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

export const defaultCard = (me: Me, first: FirstCard): Card => ({
  ...first,
  key: me.key,
  device: me.device,
  person: me.person,
  agents: [...DEFAULT_AGENTS],
  knows: [],
  gone: [],
  n: 0,
});

export function ownCard(list: List, me: Me, first: FirstCard, published?: Card, draft?: Card): Card {
  const now = list.get(me.key)?.card ?? null;
  const selfRow = list.get(me.key);
  const base = draft ?? now ?? defaultCard(me, first);
  const keys = [...list.values()].filter(row => !row.self && !isOld(row.source) && row.card).map(row => row.source).sort();
  const minePublished = published && published.key === me.key ? published : undefined;
  const newer = minePublished && minePublished.n > (now?.n ?? 0) ? minePublished : undefined;
  const forked = minePublished && now !== null && minePublished.n === now.n && JSON.stringify(minePublished) !== JSON.stringify(now) ? minePublished : undefined;
  const reconcile = newer ?? forked;
  const agents = reconcile
    ? base.agents.map(one => ({ ...one, answers: one.answers && !!reconcile.agents.find(its => its.id === one.id)?.answers }))
    : base.agents;
  const knows = keys.filter(key => standing(list, me, key) === "alive").slice(0, 500);
  const goneSet = new Set<string>(
    [...list.values()]
      .filter(row => !row.self && !isOld(row.source) && !isUnsigned(row.source) && row.gone)
      .map(row => row.source),
  );
  for (const key of selfRow?.said ?? []) if (key !== me.key) goneSet.add(key);
  for (const key of minePublished?.gone ?? []) if (key !== me.key) goneSet.add(key);
  const gone = [...goneSet].sort().slice(0, 500);
  const nextBase = { ...base, agents, knows, gone };
  if (now && !reconcile && JSON.stringify({ ...nextBase, n: now.n }) === JSON.stringify(now)) return now;
  if (newer && JSON.stringify({ ...nextBase, n: newer.n }) === JSON.stringify(newer)) return { ...nextBase, n: newer.n };
  const n = Math.max(now?.n ?? 0, minePublished?.n ?? 0);
  return { ...nextBase, n: n + 1 };
}

export const former = (list: List, me: Me): readonly Row[] =>
  [...list.values()].filter(row => row.self && row.source !== me.key).map(row => ({ ...row, self: false }));

export function renew(list: List, me: Me, before: "me" | "other"): readonly Row[] {
  const selfRow = list.get(me.key) ?? { ...blank(me.key, null), self: true };
  const updatedSelf: Row = {
    ...selfRow,
    gone: before === "me",
    answer: before === "me" ? "yes" : "no",
    whose: before === "me" ? me.person : null,
    said: before === "me" ? selfRow.said : [],
    kept: before === "me" ? selfRow.kept : [],
    conflict: false,
  };
  if (before === "me") {
    const carried: Row[] = [updatedSelf];
    for (const key of selfRow.said) {
      if (key === me.key) continue;
      const row = list.get(key);
      if (!row) {
        carried.push({ ...blank(key, null), gone: true });
      } else if (!row.gone) {
        carried.push({ ...row, gone: true, said: [] });
      }
    }
    return carried;
  }
  const cleared: Row[] = [updatedSelf];
  for (const row of list.values()) {
    if (row.source === me.key) continue;
    cleared.push({ ...row, answer: null, whose: null, gone: false, said: [], kept: [], conflict: false });
  }
  return cleared;
}

export const writerOf = (list: List, device: DeviceId | null): Row | undefined => {
  if (device === null) return undefined;
  let fallback: Row | undefined;
  for (const row of list.values()) {
    if (row.self || isOld(row.source) || row.card?.device !== device || row.whose === null) continue;
    if (row.answer === "yes") return row;
    if (!fallback) fallback = row;
  }
  return fallback;
};

export function who(
  list: List,
  me: Me,
  id: PersonId,
  written: { readonly device: DeviceId | null; readonly old?: unknown },
): PersonId | null {
  if (written.old) return null;
  if (written.device !== me.device && writerOf(list, written.device)?.answer !== "yes") return null;
  if (id === me.person) return id;
  return (
    [...list.values()].find(row => row.answer === "yes" && (row.card?.person === id || row.whose === id))?.whose ?? null
  );
}

export function author(list: List, me: Me, wrote: Wrote): PersonId | null {
  if (wrote.old || !wrote.by) return null;
  if (wrote.device === me.device) return wrote.by.person === me.person ? me.person : null;
  const row = writerOf(list, wrote.device);
  return row?.answer === "yes" && row.card?.person === wrote.by.person ? row.whose : null;
}

const oldFromOf = (old: unknown): string => {
  if (typeof old === "object" && old !== null && "from" in old && typeof (old as { from?: unknown }).from === "string") {
    return (old as { from: string }).from;
  }
  return "old";
};

export const oldName = (from: string, name: string): OldName => `old:${from.split("/")[0]}:${name}`;

const agentDisplayName = (id: AgentId, agents: readonly LocalAgent[] = []): string => {
  const found = agents.find(one => one.id === id)?.name?.trim() ?? "";
  if (found && !isOpaqueId(found, [id])) return found;
  if (id.toLowerCase() === "alphaino") return "AlphainO";
  return "";
};

const oldAgentDisplayName = (id: AgentId): string => {
  if (id.startsWith("old:")) {
    const raw = id.slice(4).trim();
    return raw && !isOpaqueId(raw) ? raw : "";
  }
  if (id.toLowerCase() === "alphaino") return "AlphainO";
  return "";
};

const knownPersonRow = (list: List, person: PersonId): Row | undefined => {
  let fallback: Row | undefined;
  for (const row of list.values()) {
    if (row.self || isOld(row.source) || row.whose === null) continue;
    if (row.answer !== "yes" && row.answer !== "words") continue;
    if (row.whose !== person && row.card?.person !== person) continue;
    if (row.answer === "yes" && row.card?.called?.trim()) return row;
    if (!fallback || (row.answer === "yes" && fallback.answer !== "yes")) fallback = row;
  }
  return fallback;
};

export function oldDisplayName(from: string, rawPerson: string, language: "zh" | "en" = "en"): string {
  if (rawPerson === ME && from.split("/")[0] === "personal") {
    return language === "zh" ? "早先的 Personal 版" : "Earlier Personal version";
  }
  if (rawPerson.startsWith("gh-")) {
    const stripped = rawPerson.slice(3);
    return isOpaqueId(stripped) ? "" : stripped;
  }
  if (rawPerson.startsWith("old:")) {
    const stripped = rawPerson.slice(4);
    return isOpaqueId(stripped) ? "" : stripped;
  }
  if (rawPerson === UNKNOWN || isOpaqueId(rawPerson)) return "";
  return rawPerson;
}

export function byline(
  list: List,
  me: Me,
  first: FirstCard,
  wrote: Wrote,
  claimOf: (device: DeviceId, person: PersonId) => Card | undefined,
  language: "zh" | "en" = "en",
): Byline {
  const { by, device, old } = wrote;
  if (!by) return { you: false, name: "", person: null, agent: null, sure: old ? "as-written" : "open" };
  const selfCard = list.get(me.key)?.card ?? defaultCard(me, first);
  if (old) {
    const from = oldFromOf(old);
    const row = list.get(oldName(from, by.person));
    const person = row?.whose ?? null;
    const mine = person === me.person;
    const named = by.agent
      ? { name: oldAgentDisplayName(by.agent.id), model: by.agent.model ?? null, mine }
      : null;
    const name = mine ? selfCard.called : oldDisplayName(from, by.person, language);
    return { you: mine && !named, name, person, agent: named, sure: person ? "named" : "as-written" };
  }
  if (device === me.device) {
    if (by.person !== me.person) {
      const named = by.agent ? { name: agentDisplayName(by.agent.id), model: by.agent.model ?? null, mine: false } : null;
      return { you: false, name: "", person: null, agent: named, sure: "open" };
    }
    const named = by.agent
      ? {
          name: agentDisplayName(by.agent.id, selfCard.agents),
          model: by.agent.model ?? null,
          mine: true,
        }
      : null;
    return { you: !named, name: selfCard.called, person: me.person, agent: named, sure: "known" };
  }
  const row = device !== null ? writerOf(list, device) : knownPersonRow(list, by.person);
  if (row && (device === null || row.card?.person === by.person)) {
    const person = row.whose;
    const mine = person === me.person;
    const named = by.agent
      ? {
          name: agentDisplayName(by.agent.id, row.card?.agents ?? []),
          model: by.agent.model ?? null,
          mine,
        }
      : null;
    const name = mine ? selfCard.called : row.card?.called || row.card?.name || "";
    return {
      you: mine && !named,
      name,
      person,
      agent: named,
      sure: row.answer === "yes" ? "known" : "named",
    };
  }
  const claimed = device === null ? undefined : claimOf(device, by.person);
  const named = by.agent
    ? {
        name: agentDisplayName(by.agent.id, claimed?.agents ?? []),
        model: by.agent.model ?? null,
        mine: false,
      }
    : null;
  return { you: false, name: claimed?.name ?? "", person: null, agent: named, sure: "open" };
}

export function owner(list: List, me: Me, first: FirstCard, key: KeyText): DeviceOwner | null {
  if (key === me.key) {
    const own = list.get(me.key)?.card ?? defaultCard(me, first);
    return { key: me.key, device: me.device, person: me.person, mine: true, name: own.name, standing: "this" };
  }
  const row = list.get(key);
  if (!row?.card || row.answer !== "yes" || row.whose === null) return null;
  const st = standing(list, me, key);
  if (st === "waiting") return null;
  return { key, device: row.card.device, person: row.whose, mine: row.whose === me.person, name: row.card.name, standing: st };
}

export async function verify(now: () => List, me: Me, purpose: string, signed: Signed): Promise<Verdict> {
  const said = (await fits(purpose, signed)) ? readJson(signed.line) : null;
  const by = said?.["by"] as Partial<By> | undefined;
  if (!said) return { ok: false, why: "broken" };
  const list = now();
  const is = standing(list, me, signed.key);
  const row = list.get(signed.key);
  if (is !== "alive" || !row?.card || row.whose === null) return { ok: false, why: is === "alive" ? "waiting" : is };
  if (said["device"] !== row.card.device || by?.person !== row.card.person) return { ok: false, why: "other-name" };
  return { ok: true, key: signed.key, device: row.card.device, person: row.whose, mine: row.whose === me.person, agent: by.agent?.id ?? null };
}

export function answers(list: List, me: Me, agent: AgentId): boolean {
  if (isUnsigned(me.key)) return false;
  const row = list.get(me.key);
  return (
    !!row?.self
    && !row.gone
    && !row.conflict
    && !stops(list, me, me.key, me.person).length
    && !!row.card?.agents.some(one => one.id === agent && one.answers)
  );
}

export async function mayAsk(
  now: () => List,
  me: Me,
  purpose: string,
  signed: Signed,
  to: { readonly device: DeviceId; readonly key: KeyText; readonly agent: AgentId },
): Promise<AskCheck> {
  const verdict = await verify(now, me, purpose, signed);
  if (!verdict.ok) return verdict;
  if (isUnsigned(me.key) || to.key !== me.key || to.device !== me.device) return { ok: false, why: "elsewhere" };
  if (!answers(now(), me, to.agent)) return { ok: false, why: "off" };
  return { ok: true, key: verdict.key, device: verdict.device, person: verdict.person, mine: verdict.mine, agent: to.agent };
}

export const places = (list: List, me: Me): readonly Place[] => {
  if (isUnsigned(me.key)) return [];
  return [...list.values()].flatMap(({ source, card, whose }) =>
    !card || whose === null || standing(list, me, source) !== "alive"
      ? []
      : card.agents
          .filter(one => one.answers)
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

export const vouches = (list: List, key: KeyText, device: DeviceId, person: PersonId): boolean =>
  [...list.values()].some(
    row => row.source === key && (row.self || row.answer === "yes") && row.card?.device === device && row.card.person === person,
  );

export function waitingCount(list: List, me: Me, claimKeys: Iterable<KeyText>): number {
  const all = new Set<KeyText>();
  for (const key of claimKeys) if (!isOld(key) && !isUnsigned(key)) all.add(key);
  for (const row of list.values()) if (!isOld(row.source) && !isUnsigned(row.source)) all.add(row.source);
  let count = 0;
  for (const key of all) {
    if (key === me.key || isGone(list, me, key)) continue;
    const row = list.get(key);
    if (!row || (!row.self && row.answer === null)) count += 1;
  }
  return Math.min(1000, count);
}

const elsewhereFor = (
  list: List,
  me: Me,
  source: KeyText,
  cards: ReadonlyMap<KeyText, Card>,
): readonly ElsewhereEntry[] => {
  const peers = new Set<KeyText>();
  for (const row of list.values()) {
    if (!row.self && !isOld(row.source) && !isUnsigned(row.source) && row.source !== source && !isGone(list, me, row.source)) {
      peers.add(row.source);
    }
  }
  for (const key of cards.keys()) {
    if (key !== me.key && key !== source && !isOld(key) && !isUnsigned(key) && !isGone(list, me, key)) peers.add(key);
  }
  const entries: { readonly trusted: boolean; readonly entry: ElsewhereEntry }[] = [];
  for (const peerKey of peers) {
    const peerRow = list.get(peerKey);
    const peerCard = peerRow?.card ?? cards.get(peerKey);
    if (!peerCard) continue;
    const peerStanding = standing(list, me, peerKey);
    const trusted = !!peerRow && (peerStanding === "alive" || peerStanding === "stopped") && peerRow.whose === me.person;
    const knowsMe = trusted && peerCard.knows.includes(me.key);
    let state: ElsewhereEntry["state"];
    if (trusted) {
      if (peerCard.knows.includes(source)) state = "lets";
      else if (peerCard.gone.includes(source) || peerRow.said.includes(source) || knowsMe) state = "stopped";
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

export function rows(
  list: List,
  me: Me,
  first: FirstCard,
  found: Iterable<Proven>,
  seenAt?: (key: KeyText) => string | null,
): readonly DeviceRow[] {
  const cards = new Map<KeyText, Card>();
  for (const one of found) cards.set(one.card.key, one.card);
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
    const card = isSelf ? (row?.card ?? defaultCard(me, first)) : (row?.card ?? cards.get(source));
    const is = standing(list, me, source);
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
    const kept = row?.kept ?? [];
    const stoppedBy = isSelf
      ? [...stops(list, me, source, me.person)]
      : row?.whose
        ? [...stops(list, me, source, row.whose)]
        : [...list.values()]
            .filter(
              one =>
                !isGone(list, me, one.source)
                && (one.self || one.answer === "yes")
                && one.said.includes(source)
                && !kept.includes(one.source),
            )
            .map(one => one.source);
    const code = !isUnsigned(source) && card ? codeOf(source) : null;
    return {
      source,
      name: card?.name ?? (isOld(source) ? source.slice(source.indexOf(":", 4) + 1) : ""),
      form: card?.form ?? null,
      code,
      is: status,
      whose: row?.whose ?? null,
      stoppedBy,
      knowsMe: !isSelf && !!card?.knows.includes(me.key),
      elsewhere: isSelf ? [] : elsewhereFor(list, me, source, cards),
      lastSeen: seenAt?.(source) ?? null,
    };
  });
}

export const ME: PersonId = "me";
export const UNKNOWN: PersonId = "unknown";
export const personOfLogin = (login: string): PersonId => `gh-${login.trim().replace(/^@/, "").toLowerCase()}`;
export const agentOfHarness = (harness: string): AgentId => `old:${harness}`;
export const harnessOf = (agent: AgentId) => (agent.startsWith("old:") ? agent.slice(4) : null);
export const sameReceiver = (a: AgentId, b: AgentId) =>
  a === b || (harnessOf(a) !== null && harnessOf(a)?.toLowerCase() === harnessOf(b)?.toLowerCase());

const GITHUB_LOGIN = /^[a-z0-9](?:[a-z0-9]|-(?=[a-z0-9])){0,38}$/;

export function loginFromEmail(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const trimmed = email.trim();
  const match = /^(?:\d+\+)?([^@\s<>]+)@users\.noreply\.github\.com$/i.exec(trimmed);
  if (!match) return null;
  const login = match[1]!.toLowerCase();
  return GITHUB_LOGIN.test(login) ? login : null;
}

export interface OldAuthors {
  readonly edition: "team" | "personal";
  readonly authors: readonly string[];
  readonly agent?: { readonly harness: string; readonly model: string } | null;
}

export function readOldAuthors({ edition, authors, agent: label }: OldAuthors): readonly By[] {
  const names = authors.filter(one => one !== "agent");
  const people = new Set(
    names.map(one => (edition === "team" ? personOfLogin(one) : one === "me" || one === "local" ? ME : `old:${one}`)),
  );
  const agent = label
    ? { id: agentOfHarness(label.harness), model: label.model }
    : authors.includes("agent")
      ? { id: UNKNOWN }
      : undefined;
  if (agent && !people.size) people.add(UNKNOWN);
  return [...people].map(person => (agent ? { person, agent } : { person }));
}
