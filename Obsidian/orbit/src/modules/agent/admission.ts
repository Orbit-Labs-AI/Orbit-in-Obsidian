import { BUILT_IN, cannot, isActive, standsAs, type RequestRow, type Terms } from "../../contracts/agent.ts";
import { isWhole, type NewRequest } from "../../contracts/mention.ts";
import { Refusal, type By, type Key } from "../../kernel/index.ts";

const FARTHEST = 30 * 86_400_000;
const SHOWN = 500;

export interface Ground {
  readonly me: string;
  readonly by: By;
  readonly now: number;
  readonly session: string;
  readonly had: RequestRow | undefined;
  readonly rows: Iterable<RequestRow>;
}

export function admit(request: NewRequest, { me, by, now, session, had, rows }: Ground): void {
  const { ask, until } = request;
  if (by.person !== me || ask.asker !== me || ask.to.person !== me) throw cannot("not-trusted");
  if (!isWhole(ask)) throw new Refusal("invalid", { zh: "请求与它的摘要不符", en: "The request doesn’t match its digest" });
  if (ask.to.agent !== BUILT_IN) throw cannot("no-home");
  if (had) throw cannot(standsAs(had, request) === "over" ? "over" : "reused");
  if (isPast(until, now)) throw cannot("over");
  if (!isPast(until, now + FARTHEST)) throw new Refusal("invalid", { zh: "请求最多等待 30 天", en: "A request may wait 30 days at most" });
  for (const row of rows) if (row.session === session && isActive(row.state)) throw cannot("limit");
}

export const isPast = (until: string, now: number): boolean => Date.parse(until) <= now;
export const farthest = (now: string): string => new Date(Date.parse(now) + FARTHEST).toISOString();

export const outdated = (rows: Iterable<RequestRow>, now: number): readonly RequestRow[] =>
  [...rows].toSorted((a, b) => b.$.made.n - a.$.made.n).slice(SHOWN).filter(({ state, until, terms }) => !isActive(state) && (!!terms || isPast(until, now)));

export function keepsWish({ ask: { wish } }: NewRequest, terms: Terms): void {
  if ((wish.model !== null && wish.model !== terms.model) || (wish.thinking !== null && wish.thinking !== terms.thinking)) throw cannot("unavailable");
}

export const itemsOf = ({ ask }: NewRequest): readonly Key[] =>
  [...new Set(ask.about.flatMap(({ on }): Key[] => on.to === "item" ? [on.item] : on.to === "file" ? [on.file] : []))];
