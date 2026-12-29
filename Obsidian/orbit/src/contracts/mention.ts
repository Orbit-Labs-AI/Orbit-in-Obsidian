import {
  collection, contract, either, give, key, list, maybe, moment, operation, orNull, point, shape, text, way, writes, type Key, type Words,
  type Gesture,
} from "../kernel/index.ts";
import { chats, turns } from "./alphaino.ts";
import {
  addressKey, asked, canonical, deviceAddress, linkTo, sameAddress, stops, toAgent, toPerson, type AgentRef, type Ask, type Chosen, type Handle, type Instruction,
  type Name, type Picked, type Recipient, type RequestKey, type Span, type Stopped, type Target, type TermsShown, type Wish,
} from "./ask.ts";
import { readLink } from "./links.ts";
import { comments, threads } from "./comment.ts";
import { notePanels, triggers, type ComposerOptions, type FieldLife } from "./editor.ts";

export * from "./ask.ts";

export const TRIGGER = "mention.at";
export type Taken = Target | { readonly to: "file"; readonly path: string };
export interface Choice { readonly target: Taken; readonly wish: Wish; readonly ask: boolean }
export const noWish: Wish = { model: null, thinking: null };
const isWish = ({ model, thinking, at }: Wish): boolean => !!at || model !== null || thinking !== null;

export interface Part extends Span { readonly kind: string; readonly embed?: boolean; readonly address?: string }
export interface Syntax<Block extends { readonly kind: string }> {
  readonly text: string;
  blockAt(offset: number): Block | null;
  locate(block: Block): { readonly parent: Block | null };
  inline(block: Block): readonly Part[];
  literals(block: Block): readonly Span[];
}

const PROTECTED: ReadonlySet<string> = new Set(["properties", "code", "formula", "comment", "html", "quote", "linkDefinition"]);
export const CJK = String.raw`[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]`;
export const BEFORE_NAME = String.raw`^|[^\p{L}\p{N}_@/\\.+-]|${CJK}`;
export const MORE_OF_NAME = String.raw`[\p{L}\p{N}_/-]|\.[\p{L}\p{N}]`;
const AT_START = new RegExp(`(?:${BEFORE_NAME})$`, "u");
const GOES_ON = new RegExp(String.raw`^(?!${CJK})(?:${MORE_OF_NAME}|\p{M})`, "u");
const overlap = (a: Span, b: Span): boolean => a.from < b.to && b.from < a.to;
const within = (inner: Span, outer: Span): boolean => outer.from <= inner.from && inner.to <= outer.to;

export function choiceOf(value: string): Choice | null {
  try {
    const { target, wish, ask } = JSON.parse(value) as Partial<Choice>;
    if (!target || typeof target.to !== "string") return null;
    if (target.to === "agent" && !(target.person && typeof target.person === "string" && target.agent && typeof target.agent === "string")) return null;
    const at = wish?.at === undefined ? null : deviceAddress.check(wish.at);
    if (at && !at.ok) return null;
    return { target, wish: { model: wish?.model ?? null, thinking: wish?.thinking ?? null, ...at && { at: at.value } }, ask: ask !== false };
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) return null;
    throw error;
  }
}

function stands<Block extends { readonly kind: string }>(pick: Picked, agent: AgentRef, syntax: Syntax<Block>): boolean {
  const written = pick.text.trimEnd(), name: Span = { from: pick.from, to: pick.from + written.length };
  if (!written || syntax.text.slice(name.from, name.to) !== written) return false;
  const block = syntax.blockAt(name.from);
  if (!block || syntax.blockAt(name.to - 1) !== block) return false;
  for (let one: Block | null = block; one; one = syntax.locate(one).parent) if (PROTECTED.has(one.kind)) return false;
  const parts = syntax.inline(block).filter(part => overlap(part, name)), literals = syntax.literals(block).filter(span => overlap(span, name));
  if (written.startsWith("[")) {
    const link = parts.find(part => part.kind === "link" && !part.embed && part.from === name.from && part.to === name.to);
    if (!link?.address) return false;
    const wanted = { to: "agent" as const, ...agent }, target = readLink(mentionLink, link.address)?.target;
    return (target ? sameAddress(target, wanted) : link.address === linkTo(wanted)) && literals.every(span => within(span, name))
      && parts.every(part => part === link || part.kind === "emphasis" || part.kind === "highlight" || part.kind === "footnote");
  }
  const before = syntax.text.slice(Math.max(0, name.from - 2), name.from), after = syntax.text.slice(name.to, name.to + 3);
  return written.startsWith("@") && AT_START.test(before) && (written.endsWith("}") || !GOES_ON.test(after))
    && !literals.length && parts.every(part => part.kind === "emphasis" || part.kind === "highlight" || part.kind === "footnote");
}

export function recipients<Block extends { readonly kind: string }>(picks: readonly Picked[], syntax: Syntax<Block>, otherwise: Recipient | null, lapsed: readonly Picked[]): Chosen {
  const to = new Map<string, Recipient>(), lost: { readonly pick: Picked; readonly who: string | null }[] = [];
  for (const pick of [...picks, ...lapsed]) {
    if (pick.trigger !== TRIGGER) continue;
    const choice = choiceOf(pick.value);
    if (choice && (choice.target.to !== "agent" || !choice.ask)) continue;
    if (choice?.target.to !== "agent") { lost.push({ pick, who: null }); continue; }
    const { person, agent } = choice.target, who = addressKey(choice.target);
    const previous = to.get(who);
    if (previous && canonical(previous.wish?.at ?? null) !== canonical(choice.wish.at ?? null)) lost.push({ pick, who: null });
    else if (!lapsed.includes(pick) && stands(pick, { person, agent }, syntax)) to.set(who, { agent: { person, agent }, wish: isWish(choice.wish) ? choice.wish : to.get(who)?.wish ?? choice.wish });
    else lost.push({ pick, who });
  }
  const dropped = lost.filter(({ who }) => who === null || !to.has(who)).map(({ pick }) => pick);
  return { to: to.size || dropped.length || !otherwise ? [...to.values()] : [otherwise], dropped };
}

export async function namesOf(picks: readonly Picked[], fileOf: (path: string) => Promise<Key<"file">>): Promise<readonly Name[]> {
  const found: Name[] = [];
  for (const { from, to, value } of picks) {
    const target = choiceOf(value)?.target;
    if (target) found.push({ from, to, target: "path" in target ? { to: "file", file: await fileOf(target.path) } : target });
  }
  return found;
}

const isThing = (target: Target): target is Handle["on"] => target.to === "file" || target.to === "place" || target.to === "item" || target.to === "tool";
export function aboutOf(here: readonly [Handle, ...Handle[]], names: readonly Name[]): readonly [Handle, ...Handle[]] {
  const known = new Set(here.map(({ on }) => JSON.stringify(on)));
  const chosen = names.flatMap(({ target }): Handle[] => {
    const key = JSON.stringify(target);
    if (!isThing(target) || known.has(key)) return [];
    known.add(key);
    return [{ on: target, seen: null, words: null, why: "chosen" }];
  });
  return [...here, ...chosen];
}

export interface Sending {
  readonly key: string;
  readonly asks: readonly [Ask, ...Ask[]];
  readonly source: Key | null;
  readonly at: string;
  readonly until: string;
}

export interface Send extends Instruction {
  readonly dropped: Chosen["dropped"];
  readonly source: Key | null;
  readonly at: string;
  readonly signal?: AbortSignal;
  readonly press?: Gesture | undefined;
  /** `terms()` of the asker, called in the event of the press, before anything is awaited. */
  readonly terms: TermsShown;
  leave(): Promise<unknown>;
}

export interface Unasked { readonly ask: Ask; readonly why: string; readonly says?: Words | undefined; readonly cause?: unknown }
export interface Outcome { readonly asked: readonly RequestKey[]; readonly open: readonly Unasked[] }
/** `why`: what kept the last attempt back, as long as Orbit runs. */
export interface Unfinished { readonly sending: Sending; readonly open: readonly Ask[]; readonly why: Unasked | Stopped | null }

export interface Asker {
  readonly box: AskingBox;
  terms(): TermsShown;
  /** Draws what these requests would run on, as above Send. Whoever offers to ask later stands it beside that offer. */
  line(asks: readonly Ask[], place: HTMLElement): () => void;
  send(from: Send): Promise<Outcome | Stopped>;
  again(key: string, terms: TermsShown, signal?: AbortSignal, press?: Gesture): Promise<Outcome | Stopped>;
  discard(key: string): Promise<Stopped | null>;
  unfinished(): Promise<readonly Unfinished[]>;
}

/** A field with Send in which an agent can be asked: of a comment, a chat or a message. */
export interface AskingField {
  /** The key that the written words will have, made from the key of the sending. */
  source(sending: string): Key;
  /** While the composer flushes a send, later clicks must not replace that send's press or terms. */
  busy?(): boolean;
  /** What the words are about, behind the words themselves. */
  about(): readonly Handle[];
  /** Who is asked where nobody was picked: the agent of a chat, with what was chosen for it; nobody in a comment. */
  otherwise(): Recipient | null;
  /** Writes the words under the key of the sending. A second call with the same key writes nothing new. */
  write(said: { readonly words: string; readonly names: readonly Name[]; readonly about: readonly Handle[]; readonly source: Key }, sending: string): Promise<unknown>;
}
/** The one way from a field to an agent. The asker gets it as `box`, so that no module carries a sending of its own. */
export interface AskingBox {
  /** The `send` of the composer in `element`. The press and the terms that stood in the line go along; without them nothing leaves and the draft stays. */
  send(element: HTMLElement, life: FieldLife, field: AskingField): ComposerOptions["send"];
  /** Asks again about words that stand there already, on the terms that are shown; `with` names what goes along besides. Answers with the reason if nobody was asked. */
  again(source: Key, to: Recipient, event: Event, along?: readonly Handle[]): Promise<Words | null>;
  /** Draws below written words that nobody was asked for them, why, and Ask now and Discard; nothing once they were asked. */
  under(source: Key, place: HTMLElement): () => void;
  /** Draws the line of a field where nobody was picked: agent, model, account, thinking level and destination. With `change` its model and level can be chosen; null means as this device is set. */
  line(to: Recipient, place: HTMLElement, change?: (wish: Wish) => void): () => void;
}

export const asking = point<Record<never, never>, Asker>({
  id: "mention.asking", feature: "mention.ask", name: { zh: "请求 Agent 的唯一入口", en: "The one way to ask an agent" },
});


const allAsked = list(asked, 1_000);

const sendingKey = text(200, { zh: "这次发送的键", en: "Key of the sending" });

export const sendings = collection({
  id: "mention.sendings",
  feature: "mention.unasked",
  name: { zh: "没有发出的请求", en: "Requests that weren’t sent" },
  place: "device",
  key: { key: sendingKey },
  fields: { asks: allAsked, source: maybe(text<Key>(400)), at: text(40), until: text(40) },
});

export const putAway = collection({
  id: "mention.put-away",
  feature: "mention.ask-here",
  name: { zh: "在笔记里收起的请求", en: "Requests put away in a note" },
  place: "device",
  key: { request: key("request") },
  fields: { at: text(40) },
});

export const refusals = {
  stored: { zh: "这次发送已经存下，内容不能再改", en: "This sending is already stored and can’t be changed" },
  invalid: { zh: "请求与它的摘要不符", en: "A request doesn’t match its digest" },
  open: { zh: "还有请求没有结果，不能清除", en: "A request is still open, so the sending stays" },
  sent: stops.sent,
  unsure: stops.unsure,
  "other-person": stops["other-person"],
};

export const storeSending = operation({
  id: "mention.store-sending",
  feature: "mention.unasked",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "存下将要发出的请求", en: "Store the requests that are about to leave" },
  what: { zh: "在文字发出之前，把原样请求存到这台设备；已经存下的不能改写，文字或请求已经发出后也不再存。", en: "Keep the exact requests on this device before the words leave; what is stored is never rewritten, and nothing is stored once the words or a request have left." },
  input: shape({
    key: sendingKey,
    asks: allAsked,
    source: orNull(text<Key>(400)),
    at: moment({ zh: "写下的时间", en: "Written at" }),
    until: moment({ zh: "最晚开始时间", en: "Nobody begins after this" }),
  }),
  writes: [writes(sendings, { create: true })],
  refuses: { stored: refusals.stored, invalid: refusals.invalid, sent: refusals.sent, unsure: refusals.unsure, "other-person": refusals["other-person"] },
});

export const settleSending = operation({
  id: "mention.settle-sending",
  feature: "mention.unasked",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "清除已有结果的发送", en: "Clear a sending that is settled" },
  what: { zh: "只清除每个请求都已有结果，或文字确定没有发出的记录。", en: "Clear a record only when every request is known, or its words certainly never left." },
  input: shape({ key: sendingKey }),
  writes: [writes(sendings, { delete: true })],
  refuses: { open: refusals.open, "other-person": refusals["other-person"] },
});

export const putAwayRequest = operation({
  id: "mention.put-away-request",
  feature: "mention.ask-here",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "收起笔记里的请求", en: "Put a request away in its note" },
  what: { zh: "一个已经结束的请求不再显示在它的笔记里；保留的回答仍在这台设备上。", en: "A request that has ended is no longer shown in its note; an answer that was kept stays on this device." },
  input: shape({ request: key("request"), at: text(40) }),
  writes: [writes(putAway, { create: true })],
});

export const showRequest = operation({
  id: "mention.show-request",
  feature: "mention.ask-here",
  does: "write",
  silent: true,
  agent: "may",
  name: { zh: "重新显示收起的请求", en: "Show a hidden request again" },
  what: { zh: "让收起的请求回到原来的笔记里，不重新发送。", en: "Show a hidden request in its note without sending it again." },
  input: shape({ request: key("request") }),
  writes: [writes(putAway, { delete: true })],
});

export const openMention = operation({
  id: "mention.open-name", feature: "mention.name-button", does: "read", agent: "may",
  name: { zh: "打开提及的身份", en: "Open a mentioned identity" },
  what: { zh: "在身份与设备中查看自己或这台设备上的 Agent，不发出请求。", en: "Show me or a local agent in Identity and devices without asking the agent." },
  input: shape({ target: either(toPerson, toAgent) }),
  refuses: { missing: { zh: "这里找不到这个名字。", en: "This name is no longer available here." } },
});
export const mentionLink = way("link", openMention, { id: "mention.link" });

export const mentionModule = contract({
  id: "mention",
  name: { zh: "提及", en: "Mention" },
  what: { zh: "把 @ 变成人、Agent 或条目，并把请求交给 Agent。", en: "Turns an @ into a person, an agent or an item, and hands requests to agents." },
  collections: [putAway, sendings],
  reads: [comments, threads, chats, turns],
  operations: { openMention, putAwayRequest, settleSending, showRequest, storeSending },
  points: [asking],
  gives: [
    give(asking, { id: "mention.asker", feature: "mention.ask", data: {} }),
    give(triggers, { id: TRIGGER, feature: "mention.choose", data: { opens: "@", blanks: true, order: -10 } }),
    mentionLink,
    give(notePanels, { id: "mention.waiting", feature: "mention.ask-here", data: {} }),
  ],
});
