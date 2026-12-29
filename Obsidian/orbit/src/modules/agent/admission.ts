import { BUILT_IN, cannot, isActive, requests, standsAs, type Terms } from "../../contracts/agent.ts";
import { limits } from "../../contracts/alphaino.ts";
import { comments } from "../../contracts/comment.ts";
import { isWhole, type Ask, type Handle, type NewRequest, type RequestKey } from "../../contracts/mention.ts";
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
  let active = 0;
  for (const row of look.all(requests)) if (row.session === session && isActive(row.state) && ++active > limits.waiting) throw cannot("limit");
}

/** Which requests have lost their details by this. */
export function trim(tx: Tx): readonly RequestKey[] {
  const old = [...tx.all(requests)].toSorted((a, b) => (b.$?.made.n ?? Infinity) - (a.$?.made.n ?? Infinity)).slice(SHOWN)
    .filter(({ state, on, terms, answer }) => !isActive(state) && (on.length || terms || answer)).map(({ request }) => request);
  for (const request of old) tx.change(requests, request, { on: [], terms: null, answer: null });
  return old;
}

export function keepsWish({ ask: { wish } }: NewRequest, terms: Terms): void {
  if ((wish.model !== null && wish.model !== terms.model) || (wish.thinking !== null && wish.thinking !== terms.thinking)) throw cannot("unavailable");
}

function itemOf({ on }: Handle): Key | undefined {
  if (on.to === "item") return on.item;
  const file = on.to === "file" ? on.file : on.to === "place" ? read(on.place as Place)?.file : undefined;
  return file?.startsWith("file:") ? file as Key : undefined;
}
export const itemsOf = ({ ask }: NewRequest): readonly Key[] => [...new Set(ask.about.flatMap(handle => itemOf(handle) ?? []))];
/** Where the answer will stand: only at a private place may the run see what is private. A comment that isn't posted yet will stand where the next handle says. */
export function placeOf({ about: [first, second] }: Ask, look: Pick<Look, "get">): Key | "own-chat" | undefined {
  const at = itemOf(first);
  if (at?.startsWith("turn:")) return "own-chat";
  return second && at?.startsWith("comment:") && !look.get(comments, at as Key<"comment">) ? itemOf(second) : at;
}
