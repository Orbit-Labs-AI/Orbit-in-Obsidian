import { BUILT_IN, cannot, isActive, isWhole, standsAs, type RequestRow, type Terms } from "../../contracts/agent.ts";
import type { NewRequest } from "../../contracts/mention.ts";
import { Refusal, type Key } from "../../kernel/index.ts";

export interface Ground {
  readonly me: string;
  readonly now: number;
  readonly session: string;
  readonly had: RequestRow | undefined;
  readonly rows: Iterable<RequestRow>;
}

export function admit(request: NewRequest, { me, now, session, had, rows }: Ground): void {
  const { ask, until } = request;
  if (!isWhole(ask)) throw new Refusal("invalid", { zh: "请求与它的摘要不符", en: "The request doesn’t match its digest" });
  if (ask.asker !== me || ask.to.person !== me) throw cannot("not-trusted");
  if (ask.to.agent !== BUILT_IN) throw cannot("no-home");
  if (had) throw cannot(standsAs(had, request) === "over" ? "over" : "reused");
  if (Date.parse(until) <= now) throw cannot("over");
  for (const row of rows) if (row.session === session && isActive(row.state)) throw cannot("limit");
}

export function keepsWish({ ask: { wish } }: NewRequest, terms: Terms): void {
  if ((wish.model !== null && wish.model !== terms.model) || (wish.thinking !== null && wish.thinking !== terms.thinking)) throw cannot("unavailable");
}

export const itemsOf = ({ ask }: NewRequest): readonly Key[] =>
  [...new Set(ask.about.flatMap(({ on }): Key[] => on.to === "item" ? [on.item] : on.to === "file" ? [on.file] : []))];
