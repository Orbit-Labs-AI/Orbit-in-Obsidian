import { BUILT_IN, cannot, isActive, requests, standsAs, type Terms } from "../../contracts/agent.ts";
import { isWhole, type NewRequest } from "../../contracts/mention.ts";
import { Refusal, type Key, type Look, type Tx } from "../../kernel/index.ts";
import { read, type Place } from "../../shared/markdown/place.ts";

const SHOWN = 500;

export const isPast = (until: string, now: number): boolean => Date.parse(until) <= now;

export function admit(request: NewRequest, me: string, session: string, now: number, look: Pick<Look, "by" | "get" | "all">): void {
  const { ask, until } = request, had = look.get(requests, ask.request);
  if (look.by.person !== me || ask.asker !== me || ask.to.person !== me) throw cannot("not-trusted");
  if (!isWhole(ask)) throw new Refusal("invalid", { zh: "请求与它的摘要不符", en: "The request doesn’t match its digest" });
  if (ask.to.agent !== BUILT_IN) throw cannot("no-home");
  if (had) throw cannot(standsAs(had, request) === "over" ? "over" : "reused");
  if (isPast(until, now)) throw cannot("over");
  for (const row of look.all(requests)) if (row.session === session && isActive(row.state)) throw cannot("limit");
}

export function trim(tx: Tx): void {
  for (const { request, state, on, terms, answer } of [...tx.all(requests)].toSorted((a, b) => (b.$?.made.n ?? Infinity) - (a.$?.made.n ?? Infinity)).slice(SHOWN)) {
    if (!isActive(state) && (on.length || terms || answer)) tx.change(requests, request, { on: [], terms: null, answer: null });
  }
}

export function keepsWish({ ask: { wish } }: NewRequest, terms: Terms): void {
  if ((wish.model !== null && wish.model !== terms.model) || (wish.thinking !== null && wish.thinking !== terms.thinking)) throw cannot("unavailable");
}

const noteOf = (place: string): readonly Key[] => {
  const file = read(place as Place)?.file;
  return file?.startsWith("file:") ? [file as Key] : [];
};
export const itemsOf = ({ ask }: NewRequest): readonly Key[] =>
  [...new Set(ask.about.flatMap(({ on }): readonly Key[] => on.to === "item" ? [on.item] : on.to === "file" ? [on.file] : on.to === "place" ? noteOf(on.place) : []))];
