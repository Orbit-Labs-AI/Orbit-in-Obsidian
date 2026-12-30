import { cannot } from "../../contracts/agent.ts";
import { comments, threads, threadOf, type CommentKey } from "../../contracts/comment.ts";
import { choices, evidence, letter, longestLine, refusals, states, type Aside, type Letter, type Route } from "../../contracts/delivery.ts";
import type { IdentityReads, Signed } from "../../contracts/identity.ts";
import { aboutOf, asked, canonical, isWhole, type Ask, type Handle, type RequestKey } from "../../contracts/mention.ts";
import { messages, type MessageKey } from "../../contracts/message-records.ts";
import { digest, type Key, type Look, type Rec, type Tx } from "../../kernel/index.ts";

type Reader = Pick<Look, "get" | "all">;
type RestoreReader = Pick<Look, "get" | "all" | "fate">;
export const same = (a: Route, b: Route) => canonical(a) === canonical(b);
export const idOf = ({ route, state }: Pick<Letter, "route" | "state">) => digest(canonical([route, state]));
export const slot = ({ key, line, signature }: Signed) => digest(JSON.stringify([key, line, signature]));
const longest = <T extends string>(names: readonly T[]): T => names.reduce((a, b) => (a.length >= b.length ? a : b));
const longestState = longest(states), longestWhy = longest(Object.keys(refusals) as NonNullable<Letter["why"]>[]);
/** A record keeps the signed line of a letter; the longest state and reason of a receipt are counted, so a request that fits leaves room for every receipt of its route. */
export const fits = (message: Letter): boolean => JSON.stringify({ ...message, state: longestState, why: longestWhy }).length <= longestLine;
export const choiceOf = ({ from, to }: Pick<Route, "from" | "to">, once = "") => digest(JSON.stringify([from.key, to.key, to.agent, once]));
export const targetKey = (route: Pick<Route, "comment" | "message">): CommentKey | MessageKey | null => route.comment ?? route.message ?? null;

export function decided(look: Reader, route: Route): boolean | undefined {
  const once = look.get(choices, choiceOf(route, idOf({ route, state: "sent" })));
  const rule = look.get(choices, choiceOf(route));
  return (once && (!rule || rule.$.last.n < once.$.last.n) ? once : rule)?.allow ?? undefined;
}

export function keep(tx: Tx, message: Letter) {
  const id = idOf(message);
  if (!tx.get(evidence, id)) tx.create(evidence, { letter: message }, { key: id });
}

const badWishText = (value: string | null): boolean => value !== null && (/^-/.test(value) || /[\r\n\0]/.test(value));

export function source(ask: Ask): { readonly comment: CommentKey } | { readonly message: MessageKey } {
  const { on } = ask.about[0];
  if (ask.answer !== "reply" || on.to !== "item"
      || ask.about.some(handle => handle.words !== null || handle.seen !== null)
      || badWishText(ask.wish.model) || badWishText(ask.wish.thinking)) throw cannot("rule");
  if (on.item.startsWith("comment:")) return { comment: on.item as CommentKey };
  if (on.item.startsWith("message:")) return { message: on.item as MessageKey };
  throw cannot("rule");
}

const handle = (item: Key): Handle => ({
  on: item.startsWith("file:") ? { to: "file", file: item as Key<"file"> } : { to: "item", item }, seen: null, words: null, why: "here",
});

export function restore(look: RestoreReader, { comment, message, request, from, to, digest, picked, model, thinking }: Route): Ask | "changed" | null {
  if (badWishText(model ?? null) || badWishText(thinking ?? null)) return "changed";
  if (Boolean(comment) === Boolean(message)) return "changed";
  if (message) {
    const row = look.get(messages, message);
    if (!row) return look.fate(messages, message) === "deleted" ? "changed" : null;
    if (row.$.open.some(issue => issue.is === "incomplete")) return null;
    const { made } = row.$;
    if (
      row.$.private
      || row.$.open.length
      || row.automatic
      || made.old
      || row.asWritten
      || made.by?.agent
      || made.by?.person !== from.person
      || made.device !== from.device
      || !row.to.some(one => one.to === "agent" && one.person === to.person && one.agent === to.agent)
    ) return "changed";
    const here: [Handle, ...Handle[]] = [handle(message), ...row.about.map(handle)];
    const checked = asked.check({
      request, digest, asker: from.person, to: { to: "agent", person: to.person, agent: to.agent },
      words: row.said.text, names: row.said.names, about: here,
      wish: { model: model ?? null, thinking: thinking ?? null, ...picked && { at: { device: to.device, key: to.key } } },
      answer: "reply",
    });
    if (!checked.ok) return "changed";
    const ask = { ...checked.value, about: aboutOf(here, checked.value.names) };
    return isWhole(ask) ? ask : "changed";
  }
  const row = look.get(comments, comment!);
  if (!row) return null;
  if (row.$.open.some(issue => issue.is === "incomplete")) return null;
  const { made } = row.$;
  if (!row.thread || row.$.private || row.$.open.length || made.by?.agent || made.by?.person !== from.person || made.device !== from.device) return "changed";
  const thread = look.get(threads, row.thread);
  if (!thread || thread.$.open.some(issue => issue.is === "incomplete")) return null;
  if (thread.$.private || thread.$.open.length || thread.resolved) return "changed";
  const here: [Handle, ...Handle[]] = [handle(comment!)];
  if (row.thread !== threadOf(comment!)) here.push(handle(row.thread));
  here.push(handle(thread.on));
  const checked = asked.check({
    request, digest, asker: from.person, to: { to: "agent", person: to.person, agent: to.agent },
    words: row.said.text, names: row.said.names, about: here, wish: { model: model ?? null, thinking: thinking ?? null, ...picked && { at: { device: to.device, key: to.key } } }, answer: "reply",
  });
  if (!checked.ok) return "changed";
  const ask = { ...checked.value, about: aboutOf(here, checked.value.names) };
  return isWhole(ask) ? ask : "changed";
}

export function read(line: string): Letter | null {
  try {
    const check = letter.check(JSON.parse(line));
    if (!check.ok) return null;
    const { value } = check;
    if ((value.state === "refused") !== (value.why !== null)) return null;
    if (Boolean(value.route.comment) === Boolean(value.route.message)) return null;
    return value;
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

type Check = { readonly letter: Letter | null; readonly aside?: Aside };
export async function verify(identity: IdentityReads, signed: Signed): Promise<Check> {
  const message = read(signed.line);
  const broken = { letter: null, aside: { why: "broken" } } as const;
  if (!message || signed.key !== message.key) return broken;
  const { state, route: { to, from, request, comment, message: msg } } = message;
  if (!identity.isHere(to) && !identity.isHere(from) && !identity.owner(from.key)?.mine) return { letter: null };
  const issuer = state === "sent" || state === "stop-requested" ? from : to;
  if (state !== "stop-requested" && (issuer.device !== message.device || issuer.key !== message.key || state === "sent" && issuer.person !== message.by.person)) return broken;
  const checked = await identity.verify("delivery", signed);
  if (!checked.ok) {
    if (checked.why === "broken") return broken;
    if (state !== "sent" || !identity.isHere(to)) return { letter: null };
    return {
      letter: null,
      aside: {
        why: checked.why === "waiting" ? "waiting" : "untrusted",
        request,
        ...comment && { comment },
        ...msg && { message: msg },
        source: signed.key,
      },
    };
  }
  if (checked.agent !== null || checked.person !== identity.owner(issuer.key)?.person) return { letter: null };
  return { letter: message };
}

const order = ["sent", "arrived", "stop-requested", "started", "refused", "answered"];
export function history(look: Reader, request: RequestKey, device: string): Letter[] {
  return eventsOf(look.all(evidence), request, device);
}
export function eventsOf(records: Iterable<Rec<typeof evidence>>, request: RequestKey, device: string): Letter[] {
  const all = Array.from(records, row => row.letter).filter(item => item.route.request === request);
  const sent = all.filter(item => item.state === "sent");
  const origin = sent.find(item => item.device === device) ?? sent.find(item => item.route.to.device === device) ?? sent[0];
  if (!origin) return [];
  const seen = new Map<Letter["state"], Letter>();
  for (const item of all) if (same(origin.route, item.route)) seen.set(item.state, item);
  return [...seen.values()].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
}
