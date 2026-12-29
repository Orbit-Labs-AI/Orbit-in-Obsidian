import {
  collection, command, contract, dialog, either, flag, give, key, list, maybe, moment, one, operation, orNull, point, property, shape, text, way, whole, writes,
  type Gesture, type Key, type Of, type Rec, type Revision, type Words,
} from "../kernel/index.ts";
import { createAnchor } from "./anchor.ts";
import { comments, createComment, threads } from "./comment.ts";
import { ensureFile, registeredFiles } from "./document.ts";
import { noteMarks, notePanels, triggers, type ComposerOptions, type FieldLife } from "./editor.ts";
import { mentionFailure, updateEntries, waiting as inboxWaiting } from "./inbox.ts";
import { lintRules, type NoteRule } from "./lint.ts";
import { createTask, priorities, tasks, updateTask } from "./task.ts";
import { parts } from "./detail.ts";
import { projects } from "./project.ts";
import { readLink } from "./links.ts";

export interface AgentRef { readonly person: string; readonly agent: string }

export type Address =
  | { readonly to: "person"; readonly person: string }
  | { readonly to: "agent"; readonly person: string; readonly agent: string }
  | { readonly to: "group"; readonly group: string }
  | { readonly to: "everyone" };

export type Reference =
  | { readonly to: "file"; readonly file: Key<"file"> }
  | { readonly to: "place"; readonly place: string }
  | { readonly to: "item"; readonly item: Key }
  | { readonly to: "tool"; readonly tool: string };

export type Target = Address | Reference;

export interface Span { readonly from: number; readonly to: number }
export interface Name extends Span { readonly target: Target }

export interface Handle {
  readonly on: Reference;
  readonly seen: string | null;
  readonly words: string | null;
  readonly why: "here" | "chosen";
}

export const deviceAddress = shape({ device: text(64), key: text(60) });
export interface Wish { readonly model: string | null; readonly thinking: string | null; readonly at?: Of<typeof deviceAddress> }
export type AnswerPlace = "reply" | "below" | "instead";
export type RequestKey = Key<"request">;

export interface Ask {
  readonly request: RequestKey;
  readonly digest: string;
  readonly asker: string;
  readonly to: Extract<Address, { to: "agent" }>;
  readonly words: string;
  readonly names: readonly Name[];
  readonly about: readonly [Handle, ...Handle[]];
  readonly wish: Wish;
  readonly answer: AnswerPlace;
}

export interface Recipient { readonly agent: AgentRef; readonly wish: Wish | null }

export interface Instruction {
  readonly key: string;
  readonly asker: string;
  readonly words: string;
  readonly names: readonly Name[];
  readonly to: readonly Recipient[];
  readonly about: Ask["about"];
  readonly answer: AnswerPlace;
}

export interface NewRequest { readonly ask: Ask; readonly until: string }

export type CannotAsk = "off" | "no-home" | "left" | "not-trusted" | "rule" | "limit" | "loop" | "unavailable" | "reused" | "over" | "too-long" | "ask-first";

export interface Runs {
  readonly model: string;
  readonly thinking: string | null;
  readonly account: string;
  readonly destination: string;
}
export const remoteTerms = shape({ ...deviceAddress.fields, on: text(40), name: text(80), payer: text(80), mine: flag() });
export interface Remote { readonly remote: Of<typeof remoteTerms> }
export type Offer = (Runs | Remote) & {
  readonly device: string | null;
  readonly pays: string;
  readonly stays: "device" | "workspace";
  readonly starts: "at-once" | "after-his-yes" | { readonly at: string };
  readonly change: string;
}
export type Offered = { readonly offer: Offer; readonly seal: string } | { readonly cannot: CannotAsk; readonly says?: Words };

export interface Refused { readonly cannot: CannotAsk; readonly says: Words }
/** What stands in the lines above a box at one moment, by agent and wish. The press takes it along, so that nothing runs on what came later. */
export type TermsShown = ReadonlyMap<string, Runs | Remote | Extract<Offered, { readonly cannot: CannotAsk }> | null>;

export type Known = "here" | "never" | "unsure";

export interface Requests {
  offer(request: NewRequest): Promise<Offered>;
  create(request: NewRequest, seal: string): Promise<null | "plan-changed" | CannotAsk | Refused>;
  known(request: RequestKey): Known;
  stop(request: RequestKey): Promise<void>;
}

const sorted = (value: unknown): unknown => Array.isArray(value) ? value.map(sorted)
  : value && typeof value === "object" ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, one]) => [key, sorted(one)]))
  : value;
export const canonical = (value: unknown): string => JSON.stringify(sorted(value));

const primes: number[] = [];
for (let n = 2; primes.length < 64; n++) if (primes.every(prime => n % prime)) primes.push(n);
const fraction = (root: number): number => (root - Math.floor(root)) * 0x100000000 | 0;
const ROUNDS = primes.map(prime => fraction(Math.cbrt(prime)));
const START = primes.slice(0, 8).map(prime => fraction(Math.sqrt(prime)));
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export function sha256(text: string): string {
  const said = new TextEncoder().encode(text), size = (said.length + 72) >> 6 << 6, bytes = new Uint8Array(size), view = new DataView(bytes.buffer);
  bytes.set(said);
  bytes[said.length] = 0x80;
  view.setUint32(size - 8, Math.floor(said.length / 0x20000000));
  view.setUint32(size - 4, said.length << 3);
  const state = [...START], w = new Int32Array(64), turn = (x: number, by: number): number => x >>> by | x << 32 - by;
  for (let at = 0; at < size; at += 64) {
    for (let i = 0; i < 64; i++) {
      if (i < 16) { w[i] = view.getInt32(at + i * 4); continue; }
      const a = w[i - 15]!, b = w[i - 2]!;
      w[i] = w[i - 16]! + w[i - 7]! + (turn(a, 7) ^ turn(a, 18) ^ a >>> 3) + (turn(b, 17) ^ turn(b, 19) ^ b >>> 10);
    }
    let [a, b, c, d, e, f, g, h] = state as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i++) {
      const one = h + (turn(e, 6) ^ turn(e, 11) ^ turn(e, 25)) + (e & f ^ ~e & g) + ROUNDS[i]! + w[i]! | 0;
      const two = (turn(a, 2) ^ turn(a, 13) ^ turn(a, 22)) + (a & b ^ a & c ^ b & c) | 0;
      [h, g, f, e, d, c, b, a] = [g, f, e, d + one | 0, c, b, a, one + two | 0];
    }
    for (const [i, one] of [a, b, c, d, e, f, g, h].entries()) state[i] = state[i]! + one | 0;
  }
  const bits = state.flatMap(one => [one >>> 16, one & 0xffff]);
  let out = "", held = 0, kept = 0;
  for (const half of [...bits, 0]) for (held = held << 16 | half, kept += 16; kept >= 6 && out.length < 43; ) { kept -= 6; out += LETTERS[held >>> kept & 63]; held &= (1 << kept) - 1; }
  return out;
}

const hash = (value: unknown): string => sha256(canonical(value));

export const addressKey = (address: Address): string => JSON.stringify(
  address.to === "person" ? ["person", address.person]
    : address.to === "agent" ? ["agent", address.person, address.agent]
    : address.to === "group" ? ["group", address.group]
    : ["everyone"],
);
export const sameAddress = (a: Address, b: Address): boolean => addressKey(a) === addressKey(b);

export const orbitLink = (kind: string, id: string): string =>
  `obsidian://orbit?${kind}=${encodeURIComponent(id).replace(/[()]/g, sign => "%" + sign.charCodeAt(0).toString(16))}`;
export const linkTo = (address: Exclude<Address, { to: "everyone" }>): string =>
  address.to === "person" ? orbitLink("person", address.person) : address.to === "group" ? orbitLink("group", address.group)
    : orbitLink("agent", `${address.person}/${address.agent}`);

export function digestOf({ request: _request, digest: _digest, ...rest }: Ask): string { return hash(rest); }

export const requestKey = (sending: string, { person, agent }: AgentRef): RequestKey =>
  `request:${hash([sending, addressKey({ to: "agent", person, agent })]).slice(0, 26)}`;

export function asks({ key, asker, words, names, to, about, answer }: Instruction): Ask[] {
  const once = new Map(to.map(({ agent, wish }) => {
    const address = { to: "agent", person: agent.person, agent: agent.agent } as const;
    return [addressKey(address), { address, wish }];
  }));
  return [...once.values()].map(({ address, wish }) => {
    const ask = { request: requestKey(key, address), digest: "", asker, to: address, words, names, about, wish: wish ?? { model: null, thinking: null }, answer };
    return { ...ask, digest: digestOf(ask) };
  });
}

export const TRIGGER = "mention.at";
export interface Picked extends Span { readonly trigger: string; readonly value: string; readonly text: string }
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

export interface Chosen {
  readonly to: readonly Recipient[];
  readonly dropped: readonly Picked[];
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

export interface Stopped {
  readonly stopped: "leaving" | "sent" | "unsure" | "not-sent" | "dropped" | "no" | "closed" | "changed" | "terms" | "other-person" | "not-shared" | "unusable" | CannotAsk;
  readonly to?: Ask["to"];
  readonly dropped?: Chosen["dropped"];
  readonly says?: Words | undefined;
}
export interface Unasked { readonly ask: Ask; readonly why: string; readonly says?: Words | undefined; readonly cause?: unknown }
export interface Outcome { readonly asked: readonly RequestKey[]; readonly open: readonly Unasked[] }
/** `why`: what kept the last attempt back, as long as Orbit runs. */
export interface Unfinished { readonly sending: Sending; readonly open: readonly Ask[]; readonly why: Unasked | Stopped | null }

export interface Asker {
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

export const stops = {
  leaving: { zh: "这段内容正在另一处发送，草稿已保留", en: "This is being sent from another place right now; your draft is kept" },
  sent: { zh: "这段内容已经发出，没有再次请求 Agent", en: "This was already sent; no agent was asked again" },
  unsure: { zh: "还在确认之前的发送结果，请稍后再试", en: "Orbit is still checking what was sent before; try again in a moment" },
  "not-sent": { zh: "文字还没有发出，没有请求 Agent", en: "The words haven’t been sent, so no agent was asked" },
  dropped: { zh: "没有发送：{names} 不会收到请求，因为名字位于代码、引用或 HTML 中，或已被修改。请重新选择，或删去这个名字", en: "Not sent: {names} won’t be asked because the name is inside code, a quotation, or HTML, or was changed. Pick it again or remove the name" },
  changed: { zh: "原文或讨论已有变化，没有发给 Agent", en: "The passage or its thread changed; nothing was sent to the agent" },
  "other-person": { zh: "这属于另一个人，没有发给 Agent", en: "This belongs to another person; nothing was sent to the agent" },
  "not-shared": { zh: "这个 Agent 不能读取这段内容，没有发给它", en: "This agent may not read the passage; nothing was sent to it" },
  unusable: { zh: "无法请求这个 Agent，没有发给它", en: "This agent can’t be asked; nothing was sent to it" },
  terms: { zh: "按下时还没有显示当前的模型、账号和去向，所以没有发送。请看过后再发送", en: "The present model, account and destination weren’t shown yet when you pressed, so nothing was sent. Look at them, then send again" },
} as const satisfies Record<Exclude<Stopped["stopped"], CannotAsk | "no" | "closed">, Words>;

const words = text(1_000_000), offset = whole(0, 10_000_000), id = text(200);
const toFile = shape({ to: one(["file"]), file: key("file") }), toPlace = shape({ to: one(["place"]), place: text(4_000) });
const toItem = shape({ to: one(["item"]), item: text<Key>(400) }), toTool = shape({ to: one(["tool"]), tool: text(400) });
const toAgent = shape({ to: one(["agent"]), person: id, agent: id }), toPerson = shape({ to: one(["person"]), person: id });
const target = either(
  toFile, toPlace, toItem, toTool, toAgent, toPerson, shape({ to: one(["group"]), group: id }), shape({ to: one(["everyone"]) }),
);
export const asked = shape({
  request: key("request"),
  digest: text(80),
  asker: id,
  to: toAgent,
  words,
  names: list(shape({ from: offset, to: offset, target }), 10_000),
  about: list(shape({ on: either(toFile, toPlace, toItem, toTool), seen: orNull(text(4_000)), words: orNull(words), why: one(["here", "chosen"]) }), 1_000),
  wish: shape({ model: orNull(text(400)), thinking: orNull(text(80)), at: maybe(deviceAddress) }),
  answer: one(["reply", "below", "instead"]),
});
export const isWhole = (ask: Of<typeof asked>): ask is Ask => ask.about.length > 0 && digestOf(ask as Ask) === ask.digest;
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

export type UnclearWhy = "several" | "unknown" | "gone" | "coming" | "broken";
export interface Unclear extends Span { readonly words: string; readonly why: UnclearWhy; readonly could: readonly Address[] }
export interface Named extends Name { readonly quoted: boolean }
export type Meant = Readonly<Record<string, Address>>;
export type MentionKind = "agent" | "person" | "group" | "everyone" | "file" | "place" | "item" | "tool";

/** Key for append-only name maps such as task.names: binds a written spelling to one target without offsets. */
export const meantKey = (words: string, target: Address): string =>
  `${words} ${sha256(JSON.stringify([
    target.to,
    "person" in target ? target.person : null,
    "agent" in target ? target.agent : null,
    "group" in target ? target.group : null,
  ])).slice(0, 8)}`;

/** Deterministic key per mention source and recipient so concurrent conversions stay separate per person and idempotent per holder. */
export const mentionLinkKey = (source: string, person: string): string =>
  `ml:${sha256(canonical([source, person])).slice(0, 24)}`;

/** Synchronous/in-memory reading and writing of mentions, shared by notes, comments, tasks, decisions, inbox and lint. */
export interface MentionReads {
  names(text: string): { readonly names: readonly Named[]; readonly unclear: readonly Unclear[] };
  written(target: Address, everyone?: string): string;
  writeInto(target: Address, meant: Meant, everyone?: string): { readonly text: string; readonly add: Meant };
  readWith(text: string, meant: Meant): { readonly names: readonly Named[]; readonly unclear: readonly Unclear[] };
  called(before: string, after: string, by: string | null, opts?: { readonly again?: boolean }): readonly Address[];
  open(target: Address, event?: Event): void;
}
export const mentionReads = point<Record<never, never>, MentionReads>({
  id: "mention.reads",
  feature: "mention.names",
  eager: true,
  name: { zh: "读取与写出提及", en: "Read and write mentions" },
});

export interface MentionEntry {
  readonly target: Taken;
  readonly kind: MentionKind;
  readonly name: string;
  readonly where: string | null;
  readonly also: readonly string[];
  readonly cannot: CannotAsk | null;
  readonly into: boolean;
  /** Where an external tool sends data when an agent uses it; null if it stays inside Orbit. */
  readonly outside: string | null;
  readonly icon?: string;
  readonly label?: string;
  readonly data?: unknown;
}
export interface MentionLooking {
  readonly query: string;
  readonly inside: readonly MentionEntry[];
  readonly at: string | null;
  readonly sends: boolean;
  readonly signal: AbortSignal;
}
export interface MentionSource {
  find(looking: MentionLooking): readonly MentionEntry[] | Promise<readonly MentionEntry[]>;
}
export const mentionSources = point<{ readonly kinds: readonly MentionKind[]; readonly order?: number }, MentionSource>({
  id: "mention.source",
  feature: "mention.choose",
  name: { zh: "@ 列表候选来源", en: "Sources for the @ list" },
});

export const mentionLinks = collection({
  id: "mention.links",
  feature: "mention.convert",
  name: { zh: "提及与任务的对应", en: "Mentions taken care of by a task" },
  key: { link: text(64) },
  fields: {
    source: text(400),
    file: maybe(key("file")),
    person: text(80),
    task: maybe(key("task")),
    anchor: maybe(key("anchor")),
    words: text(2_000),
  },
});
export type MentionLink = Rec<typeof mentionLinks>;

export const notifyRewrites = property({
  id: "orbit_notify_rewrites",
  feature: "mention.called",
  name: { zh: "改写后不再通知", en: "Tell nobody again after a rewrite" },
  type: flag({ zh: "设为 false 时，修改已提及某人的段落不再重复通知", en: "When false, rewriting a block that already named someone does not tell them again" }),
  replaces: ["team/orbit-identity/property/orbit_notify_rewrites"],
});
export const notifyRound = property({
  id: "orbit_notify_round",
  feature: "mention.resend",
  name: { zh: "旧版再次通知次数（仅读取）", en: "Earlier rounds of telling again (read only)" },
  type: whole(0, 1_000_000, { zh: "旧版 Orbit 的重发轮次，新版本只读不写", en: "Legacy resend round counter, read only" }),
  replaces: ["team/orbit-identity/property/orbit_notify_round"],
});
export const notifySenders = property({
  id: "orbit_notify_senders",
  feature: "mention.resend",
  name: { zh: "允许再次通知的成员", en: "Who else may tell again" },
  type: list(text(80), 100, { zh: "除作者、贡献者和维护者外，可再次通知本页提及的成员", en: "Additional people who may resend mentions on this note" }),
  replaces: ["team/orbit-identity/property/orbit_notify_senders"],
});

const addressShape = either(
  shape({ to: one(["person"]), person: id }),
  toAgent,
  shape({ to: one(["group"]), group: id }),
  shape({ to: one(["everyone"]) }),
);
const kindShape = one(["agent", "person", "group", "everyone", "file", "place", "item", "tool"]);
const namedPlace = shape({
  id: text(200),
  file: orNull(key("file")),
  path: text(1_100),
  at: text(4_000),
  words: text(4_000),
  direct: flag(),
  names: list(shape({ from: offset, to: offset, target }), 1_000),
  by: orNull(id),
  since: orNull(moment()),
  task: orNull(key("task")),
});
export type NamedPlace = Of<typeof namedPlace>;

export const askAgents = operation({
  id: "mention.ask",
  feature: "mention.ask",
  does: "reach",
  agent: "never",
  name: { zh: "向 Agent 发起请求", en: "Ask an agent" },
  what: { zh: "仅本人可在窗口中查看请求或重试的内容、接收方和当前运行条件，确认后才发送。", en: "Only the person in the window can review a request or retry. Nothing is sent until they confirm the words, recipients and current terms." },
  input: either(
    shape({
      sending: sendingKey,
    }),
    shape({
      key: sendingKey,
      to: list(shape({ agent: shape({ person: id, agent: id }), wish: maybe(shape({ model: orNull(text(400)), thinking: orNull(text(80)) })) }), 20),
      words,
      about: list(shape({ on: either(toFile, toPlace, toItem, toTool), seen: orNull(text(4_000)), words: orNull(words), why: one(["here", "chosen"]) }), 100),
      answer: one(["reply", "below", "instead"]),
      source: maybe(orNull(text<Key>(400))),
    }),
  ),
  output: shape({
    asked: list(key("request"), 20),
    open: list(shape({ request: key("request"), to: toAgent, why: text(80) }), 20),
  }),
  refuses: {
    ...refusals, terms: stops.terms, changed: stops.changed,
    "person-only": { zh: "只有本人可以确认请求", en: "Only the person in the window can confirm a request." },
    no: { zh: "已取消请求", en: "The request was cancelled." },
    unavailable: { zh: "无法请求该 Agent", en: "This agent can’t be asked" },
  },
  says: (_, language) => language === "zh" ? "打开请求预览，核对接收方、内容和运行条件后再发送" : "Open the request preview to check recipients, words and terms before sending",
});

export const openAskBox = operation({
  id: "mention.open",
  feature: "mention.ask-here",
  does: "read",
  agent: "may",
  name: { zh: "就此处向 Agent 提问", en: "Ask an agent here" },
  what: { zh: "不修改笔记，打开小输入框就当前段落或所选文字向 Agent 提问，回答可写在下方、替换原文或作为评论。", en: "Opens the small ask box for the current paragraph or selection without editing the note; the answer goes below, in place, or as a comment." },
  input: shape({
    path: maybe(text(1_100)),
    at: maybe(text(4_000)),
    agent: maybe(shape({ person: id, agent: id })),
    answer: maybe(one(["below", "instead", "reply"])),
  }),
  refuses: {
    missing: { zh: "请先打开一篇笔记", en: "Open a note first" },
    off: { zh: "当前没有可用的界面", en: "The interface is not open" },
  },
});

export const listTargets = operation({
  id: "mention.list-targets",
  feature: "mention.choose",
  does: "read",
  agent: "may",
  name: { zh: "列出可 @ 的对象", en: "List what @ can name" },
  what: { zh: "按搜索词列出此刻 @ 菜单中的人、Agent、笔记、段落、句子、条目和工具。", en: "Lists the people, agents, notes, passages, sentences, items and tools that @ would show." },
  input: shape({
    query: maybe(text(200)),
    kinds: maybe(list(kindShape, 10)),
    inside: maybe(either(toFile, toPlace)),
    limit: maybe(whole(1, 100)),
  }),
  output: shape({
    entries: list(shape({
      target,
      kind: kindShape,
      name: text(300),
      where: orNull(text(400)),
      cannot: orNull(text(40)),
      into: flag(),
      outside: orNull(text(200)),
    }), 100),
  }),
});

export const listPlaces = operation({
  id: "mention.list",
  feature: "mention.places",
  does: "read",
  agent: "may",
  name: { zh: "列出提到某人的位置", en: "List where someone is named" },
  what: { zh: "按需查找仓库笔记里提到指定成员、Agent 或所有人的段落、列表项和表格单元格，并附带已关联的任务。", en: "Finds paragraphs, list items and table cells in notes where a person, agent or everyone is named, with any linked task." },
  input: shape({
    who: maybe(addressShape),
    file: maybe(key("file")),
    unconverted: maybe(flag()),
    limit: maybe(whole(1, 500)),
  }),
  output: shape({ places: list(namedPlace, 500), scanned: whole(0, 100_000) }),
});

export const listSendings = operation({
  id: "mention.list-sendings",
  feature: "mention.unasked",
  does: "read",
  agent: "may",
  name: { zh: "列出尚未发出的请求", en: "List requests not asked yet" },
  what: { zh: "列出这台设备上由当前人发出、但 Agent 尚未收到的请求。", en: "Lists unfinished sendings made by the current person on this device." },
  input: shape({ source: maybe(text<Key>(400)) }),
  output: shape({
    sendings: list(shape({
      key: sendingKey,
      source: orNull(text<Key>(400)),
      at: moment(),
      until: moment(),
      open: allAsked,
    }), 200),
  }),
});

export const deleteSending = operation({
  id: "mention.delete-sending",
  feature: "mention.unasked",
  does: "write",
  agent: "never",
  name: { zh: "放弃尚未发出的请求", en: "Discard a request that wasn’t sent" },
  what: { zh: "停止仍未开始的请求并清除这台设备的记录；不会修改已发出的文字。", en: "Stops any pending requests so none start later and removes this device’s record without changing sent words." },
  input: shape({ key: sendingKey }),
  writes: [writes(sendings, { delete: true })],
  refuses: { open: refusals.open, unsure: refusals.unsure, "other-person": refusals["other-person"] },
  says: (_, language) => language === "zh" ? "放弃未发出的请求" : "Discard unasked request",
});

const source = {
  source: text(400), file: maybe(key("file")), words: text(2_000),
  reminder: maybe(shape({ entry: text(400), round: text(400) })),
};
export const openConvert = operation({
  id: "mention.open-convert", feature: "mention.convert", does: "read", agent: "may",
  when: { workspace: "team" },
  name: { zh: "预览提及和任务", en: "Preview a mention and task" },
  what: { zh: "查看原文和任务标题，或选一个已有任务。", en: "Review the passage and task title, or choose an existing task." },
  input: shape(source),
});

export const convertMention = operation({
  id: "mention.convert",
  feature: "mention.convert",
  does: "write",
  agent: "may",
  when: { workspace: "team" },
  name: { zh: "把提及变成任务", en: "Make a task of a mention" },
  what: { zh: "由一处提及创建或复用任务，或关联到已有任务并校验版本；保留原文位置，不改写笔记正文。", en: "Creates or reuses a task for a mention, or links an existing task by revision; keeps the passage without editing the note." },
  input: shape({
    ...source,
    person: maybe(id),
    mode: either(
      shape({
        kind: one(["create"]),
        title: text(300),
        description: maybe(text(200_000)),
        priority: maybe(one(priorities)),
        due: maybe(text(10)),
        project: maybe(key("project")),
        assignees: maybe(list(either(shape({ to: one(["person"]), person: id }), toAgent), 50)),
      }),
      shape({
        kind: one(["link"]),
        task: key("task"),
        expect: text<Revision>(1_600),
      }),
    ),
  }),
  output: shape({ link: text(64), task: key("task"), reused: flag(), pinned: flag() }),
  writes: [writes(mentionLinks, { create: true, fields: ["task", "anchor", "words"] })],
  with: [createTask, updateTask, createAnchor, updateEntries],
  refuses: {
    "not-found": { zh: "找不到该任务或已被删除", en: "That task can’t be found or was deleted" },
    changed: { zh: "任务内容已有变化，请核对后再关联", en: "The task changed meanwhile; check it before linking" },
    "other-person": { zh: "只能处理自己的提及。", en: "You can only act on your own mentions." },
    duplicate: { zh: "此处提及已关联其他任务", en: "This mention is already linked to another task" },
  },
  replaces: ["team/orbit-identity/operation/task.accept"],
  says: (_, language) => language === "zh" ? "把提及转为或关联到任务" : "Turn a mention into a task",
});

export const unlinkMention = operation({
  id: "mention.unlink",
  feature: "mention.convert",
  does: "write",
  agent: "may",
  when: { workspace: "team" },
  name: { zh: "取消提及与任务的关联", en: "Unlink a mention from its task" },
  what: { zh: "移除提及与任务的关联，使该提及回到待处理提醒中。", en: "Removes the link between a mention and a task, restoring the pending mention reminder." },
  input: shape({ link: text(64) }),
  writes: [writes(mentionLinks, { fields: ["task"] })],
  refuses: { "other-person": convertMention.refuses["other-person"] },
  says: (_, language) => language === "zh" ? "取消提及关联" : "Unlink mention",
});

const noteMention = shape({
  source: text(100), words: text(4_000), targets: list(either(toPerson, shape({ to: one(["group"]), group: id }), shape({ to: one(["everyone"]) })), 1_000),
  entry: text(100), round: text(80), since: orNull(moment()),
});
export const noteCalls = collection({
  id: "mention.note-calls", feature: "mention.called", place: "device",
  name: { zh: "这台设备上的提及提醒", en: "Mention reminders on this device" },
  key: { file: key("file") },
  fields: {
    person: id, parts: list(noteMention, 10_000), version: text(80),
  },
});

export const rememberCall = operation({
  id: "mention.remember", feature: "mention.called", does: "write", silent: true, agent: "may", when: { workspace: "team" },
  name: { zh: "更新本机提及提醒", en: "Update a local mention reminder" },
  what: { zh: "只在这台设备上记住共享笔记里提到自己的段落，避免重复提醒。", en: "Keep track of passages that name me in shared notes on this device, so a small edit does not notify me twice." },
  input: shape({ file: key("file"), version: text(80) }),
  writes: [writes(noteCalls, { create: true, fields: ["person", "parts", "version"] })],
});

export const resendRefusals = {
  "not-allowed": { zh: "你没有权限重新发送本页提及", en: "You don’t have permission to send mentions on this note again" },
  changed: { zh: "笔记刚刚有变化，请再看一次后发送", en: "The note changed meanwhile; review it and send again" },
  nobody: { zh: "这篇笔记里没有可通知的其他人", en: "Nobody else is named in this note" },
  "too-many": { zh: "一条评论里放不下这些名字，尚未发送。", en: "These names do not fit in one comment. Nothing was sent." },
  "other-person": stops["other-person"],
};

export const resendMentions = operation({
  id: "mention.resend",
  feature: "mention.resend",
  does: "reach",
  agent: "asks",
  when: { workspace: "team" },
  name: { zh: "重新发送本页提及", en: "Send mentions again" },
  what: { zh: "检查编辑与重发权限后，向本页提到的所有成员（不含本人）发一条整页评论，不修改笔记属性。", en: "After checking edit and resend rights, posts one whole-note comment naming the distinct people mentioned on the page (excluding self) without editing note properties." },
  input: shape({
    file: maybe(key("file")),
    path: maybe(text(1_000)),
    seenVersion: maybe(text(80)),
  }),
  output: shape({
    told: list(addressShape, 500),
    comment: orNull(key("comment")),
  }),
  with: [createComment, ensureFile],
  refuses: resendRefusals,
  replaces: ["team/orbit-notify/operation/notify.resend"],
  says: (_, language) => language === "zh" ? "重新发送本页提及" : "Send mentions again",
});

export const askBoxDialog = dialog({
  id: "mention.ask-box",
  feature: "mention.ask-here",
  name: { zh: "就这段内容提问", en: "Ask about this passage" },
  icon: "at-sign",
  size: "small",
  input: shape({
    path: maybe(text(1_100)),
    at: maybe(text(4_000)),
    agent: maybe(shape({ person: id, agent: id })),
    answer: maybe(one(["below", "instead", "reply"])),
  }),
});

export const convertDialog = dialog({
  id: "mention.convert-dialog",
  feature: "mention.convert",
  name: { zh: "把提及变成任务", en: "Make a task of a mention" },
  icon: "check-square",
  size: "medium",
  when: { workspace: "team" },
  input: openConvert.input,
});

export const openMention = operation({
  id: "mention.open-name", feature: "mention.name-button", does: "read", agent: "may",
  name: { zh: "打开提及的身份", en: "Open a mentioned identity" },
  what: { zh: "在身份与设备中查看自己或这台设备上的 Agent，不发出请求。", en: "Show me or a local agent in Identity and devices without asking the agent." },
  input: shape({ target: either(toPerson, toAgent) }),
  refuses: { missing: { zh: "这里找不到这个名字。", en: "This name is no longer available here." } },
});
export const mentionLink = way("link", openMention, { id: "mention.link" });

export const showPlace = operation({
  id: "mention.show-place", feature: "mention.reference", does: "read", agent: "may",
  name: { zh: "打开引用的段落或句子", en: "Open a referenced paragraph or sentence" },
  what: { zh: "按笔记中的原文定位，不会修改笔记。", en: "Find the quoted words without changing the note." },
  input: shape({ block: text(1024) }),
  refuses: { missing: { zh: "找不到这段原文。", en: "The original passage could not be found." } },
});
export const placeLink = way("link", showPlace, { id: "mention.place" });

const unclearRule: NoteRule = {
  id: "mention.unclear",
  level: "hint",
  name: { zh: "意思不明的提及与链接", en: "Unclear names and Orbit links" },
  why: {
    zh: "这些 @ 名字或 Orbit 链接对应不到唯一对象、已被删除、尚未同步或格式损坏。",
    en: "These @ names or Orbit links match nobody or several targets, point to something deleted or not yet synced, or are broken.",
  },
};

export const mentionModule = contract({
  id: "mention",
  name: { zh: "提及", en: "Mention" },
  what: { zh: "把 @ 变成人、Agent、笔记、条目或工具，并把请求交给 Agent。", en: "Turns an @ into a person, an agent, a note, an item or a tool, and hands requests to agents." },
  collections: [mentionLinks, noteCalls, putAway, sendings],
  reads: [comments, registeredFiles, projects, tasks, threads],
  operations: { askAgents, convertMention, deleteSending, listPlaces, listSendings, listTargets, openAskBox, openConvert, openMention, putAwayRequest, rememberCall, resendMentions, settleSending, showPlace, showRequest, storeSending, unlinkMention },
  properties: [notifyRewrites, notifyRound, notifySenders],
  points: [asking, mentionReads, mentionSources],
  signals: [mentionFailure],
  gives: [
    askBoxDialog,
    way("menu", openAskBox, { id: "mention.ask-here-menu", at: "editor", group: "open", icon: "at-sign" }),
    give(asking, { id: "mention.asker", feature: "mention.ask", data: {} }),
    give(triggers, { id: TRIGGER, feature: "mention.choose", data: { opens: "@", blanks: true, order: -10 } }),
    give(noteMarks, { id: "mention.buttons", feature: "mention.name-button", data: { order: 30, modes: ["live", "source"] } }),
    convertDialog,
    give(inboxWaiting, { id: "mention.inbox", feature: "mention.called", when: { workspace: "team" }, data: {} }),
    mentionLink,
    give(parts, { id: "mention.on-task", feature: "mention.convert", when: { workspace: "team" }, data: {
      name: { zh: "原文提及", en: "Mentions" }, place: "folded", order: 145, as: "rows", on: ["task"], for: "team",
    } }),
    command(openAskBox, { needs: "note", icon: "at-sign" }),
    placeLink,
    give(mentionReads, { id: "mention.reader", feature: "mention.names", data: {} }),
    command(resendMentions, { needs: "note", when: { workspace: "team" }, icon: "bell", replaces: ["team/orbit-notify/command/resend-mentions"] }),
    way("menu", resendMentions, { id: "mention.resend-menu", at: "file", only: ["note"], when: { workspace: "team" }, group: "change", icon: "bell" }),
    give(mentionSources, { id: "mention.skills", feature: "mention.tool", data: { kinds: ["tool"] } }),
    give(lintRules, { id: "mention.unclear", feature: "mention.unclear", data: { rules: [unclearRule] } }),
    give(notePanels, { id: "mention.waiting", feature: "mention.ask-here", data: {} }),
  ],
  labels: {
    ask: { zh: "提问", en: "Ask" },
    "ask-now": { zh: "现在请求", en: "Ask now" },
    "confirm-request": { zh: "确认请求", en: "Confirm request", feature: "mention.question" },
    discard: { zh: "放弃", en: "Discard" },
    "save-and-ask": { zh: "保存并请求", en: "Save and ask" },
    tells: { zh: "通知", en: "Tells", feature: "mention.called" },
    asks: { zh: "请求", en: "Asks" },
    "only-named": { zh: "只是被提到", en: "only named" },
    everyone: { zh: "所有人", en: "Everyone", feature: "mention.everyone" },
    "open-card": { zh: "查看详情", en: "Open details" },
    "ask-passage": { zh: "就这段内容提问", en: "Ask about this passage" },
    "answer-below": { zh: "写在下方", en: "Put below" },
    "answer-instead": { zh: "替换原文", en: "Replace passage" },
    "answer-reply": { zh: "作为评论", en: "As a comment" },
    "convert-create": { zh: "新建任务", en: "Create task", feature: "mention.convert" },
    "convert-link": { zh: "关联已有任务", en: "Attach to a task", feature: "mention.convert" },
    unlink: { zh: "取消关联", en: "Detach mention", feature: "mention.convert" },
    resend: { zh: "重新发送本页提及", en: "Send mentions again", feature: "mention.resend" },
    "unclear-several": { zh: "对应多个对象", en: "Matches several targets" },
    "unclear-unknown": { zh: "找不到对应的对象", en: "Unknown target" },
    "unclear-gone": { zh: "指向的内容已删除", en: "Points to something deleted" },
    "unclear-coming": { zh: "指向的内容尚未同步到这台设备", en: "Not on this device yet" },
    "unclear-broken": { zh: "无法识别的 Orbit 链接", en: "Broken Orbit link" },
  },
  skill: {
    zh: "写下 @ 名字只会提到对方，不会启动任何 Agent。用 mention.list-targets 查找可提及的对象，用 mention.list 查看在哪些笔记里提到了某人。在团队中，可用 mention.convert 把提及转成任务或关联到已有任务，用 mention.unlink 取消关联。两者都不修改笔记。",
    en: "Writing an @ name only names someone and never starts an agent. Use mention.list-targets to find what you can name and mention.list to find where someone is named in notes. In a team, use mention.convert to create or attach a task and mention.unlink to detach it. Neither operation changes the note.",
  },
});
