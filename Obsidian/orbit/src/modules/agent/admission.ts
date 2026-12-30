import { BUILT_IN, canDeliver, cannot, isActive, reasons, requests, standsAs, type Permit, type Terms } from "../../contracts/agent.ts";
import { isTeamTurn, limits } from "../../contracts/alphaino.ts";
import { comments } from "../../contracts/comment.ts";
import { isWhole, type Ask, type asked, type Handle, type NewRequest, type RequestKey } from "../../contracts/mention.ts";
import { messages, type MessageKey } from "../../contracts/message-records.ts";
import { Refusal, type Eye, type Key, type Look, type Of, type Tx } from "../../kernel/index.ts";
import { holdsSecret } from "../../shared/secret.ts";
import { remoteOnDay } from "../../shared/agent/day-limit.ts";
import { localDay } from "../../shared/day.ts";
import { read, type Place } from "../../shared/markdown/place.ts";

const SHOWN = 500;

export const isPast = (until: string, now: number): boolean => Date.parse(until) <= now;

export function checked({ ask, until }: { ask: Of<typeof asked>; until: string }): NewRequest {
  if (!isWhole(ask)) throw new Refusal("invalid", { zh: "请求与它的摘要不符", en: "The request doesn’t match its digest" });
  return { ask, until };
}

export function admit(request: NewRequest, me: string, session: string, now: number, look: Eye | Tx, permit?: Permit, knownAgent: (agent: string) => boolean = agent => agent === BUILT_IN, dailyLimit = 0): void {
  const { ask, until } = request, had = look.get(requests, ask.request);
  if (look.by.person !== me || ask.asker !== (permit?.from.person ?? me) || (!permit && (ask.to.person !== me || ask.wish.at))) throw cannot("not-trusted");
  if (permit && (look.by.agent || !permit.valid())) throw cannot("rule");
  const source = itemOf(ask.about[0]);
  if (source && isTeamTurn(source) && (permit || look.by.agent || ask.to.agent !== BUILT_IN || ask.answer !== "reply" ||
    ask.about.length !== 1 || ask.names.length || ask.about[0].words || holdsSecret(ask.words))) throw cannot("rule");
  if (source?.startsWith("message:")) {
    const id = source as MessageKey;
    const msg = look.get(messages, id);
    if (!msg && look.fate(messages, id) === "deleted") throw cannot("over");
    if (!msg && "shown" in look && !look.shown?.preview) throw cannot("unavailable");
    if (msg && (msg.$.made.by?.agent || msg.automatic || msg.$.made.old)) throw cannot("rule");
    for (const row of look.all(requests)) {
      if (row.on[0] === source && row.agent === ask.to.agent && row.request !== ask.request) throw cannot("reused");
    }
  }
  if (!knownAgent(ask.to.agent) || permit && !canDeliver(ask.to.agent, permit.from.person === me && ask.to.person === me)) throw cannot("no-home");
  if (had) throw cannot(standsAs(had, request) === "over" ? "over" : "reused");
  if (isPast(until, now)) throw cannot("over");
  const day = permit && permit.from.person !== me ? localDay(now) : null;
  let active = 0;
  for (const row of look.all(requests)) {
    if (row.session !== session || !isActive(row.state)) continue;
    if (permit) throw new Refusal("busy", reasons.busy);
    if (++active > limits.waiting) throw cannot("limit");
  }
  if (day && remoteOnDay(look.all(requests), me, day) >= dailyLimit && !permit?.beyondDayLimit) throw cannot("day-limit");
}

/** Which requests have lost their details by this. */
export function trim(tx: Tx): readonly RequestKey[] {
  const old = [...tx.all(requests)].toSorted((a, b) => (b.$?.made.n ?? Infinity) - (a.$?.made.n ?? Infinity)).slice(SHOWN)
    .filter(({ state, on, to, terms, answer }) => !isActive(state) && (on.length || to || terms || answer)).map(({ request }) => request);
  for (const request of old) tx.change(requests, request, { on: [], to: null, terms: null, answer: null });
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
export function placeOf({ about: [first, second] }: Ask, look: Pick<Look, "get">, permit?: Permit): Key | "own-chat" | undefined {
  if (permit) return undefined;
  const at = itemOf(first);
  if (at?.startsWith("turn:")) return isTeamTurn(at) ? undefined : "own-chat";
  return second && at?.startsWith("comment:") && !look.get(comments, at as Key<"comment">) ? itemOf(second) : at;
}
