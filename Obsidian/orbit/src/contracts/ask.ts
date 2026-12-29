import {
  either, flag, key, list, maybe, one, orNull, shape, text, whole, type Key, type Of, type Words,
} from "../kernel/index.ts";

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

export interface Picked extends Span { readonly trigger: string; readonly value: string; readonly text: string }

export interface Chosen {
  readonly to: readonly Recipient[];
  readonly dropped: readonly Picked[];
}

export interface Stopped {
  readonly stopped: "leaving" | "sent" | "unsure" | "not-sent" | "dropped" | "no" | "closed" | "changed" | "terms" | "other-person" | "not-shared" | "unusable" | CannotAsk;
  readonly to?: Ask["to"];
  readonly dropped?: Chosen["dropped"];
  readonly says?: Words | undefined;
}

export const stops = {
  leaving: { zh: "这段内容正在另一处发送，草稿已保留", en: "This is being sent from another place right now; your draft is kept" },
  sent: { zh: "这段内容已经发出，没有再次请求 Agent", en: "This was already sent; no agent was asked again" },
  unsure: { zh: "还在确认之前的发送结果，请稍后再试", en: "Orbit is still checking what was sent before; try again in a moment" },
  "not-sent": { zh: "文字还没有发出，没有请求 Agent", en: "The words haven’t been sent, so no agent was asked" },
  dropped: { zh: "没有发送：{names} 不会收到请求，因为名字在代码、引用或 HTML 里，或已被改动。请重新选择，或删去这个名字", en: "Not sent: {names} wouldn’t be asked, because the name stands in code, a quotation or HTML, or was changed. Pick it again or take it out" },
  changed: { zh: "原文或讨论已有变化，没有发给 Agent", en: "The passage or its discussion changed; nothing was sent to the agent" },
  "other-person": { zh: "这属于另一个人，没有发给 Agent", en: "This belongs to another person; nothing was sent to the agent" },
  "not-shared": { zh: "这个 Agent 不能读取这段内容，没有发给它", en: "This agent may not read the passage; nothing was sent to it" },
  unusable: { zh: "无法请求这个 Agent，没有发给它", en: "This agent can’t be asked; nothing was sent to it" },
  terms: { zh: "按下时还没有显示当前的模型、账号和去向，所以没有发送。请看过后再发送", en: "The present model, account and destination weren’t shown yet when you pressed, so nothing was sent. Look at them, then send again" },
} as const satisfies Record<Exclude<Stopped["stopped"], CannotAsk | "no" | "closed">, Words>;

const words = text(1_000_000), offset = whole(0, 10_000_000), id = text(200);
const toFile = shape({ to: one(["file"]), file: key("file") }), toPlace = shape({ to: one(["place"]), place: text(4_000) });
const toItem = shape({ to: one(["item"]), item: text<Key>(400) }), toTool = shape({ to: one(["tool"]), tool: text(400) });
export const toAgent = shape({ to: one(["agent"]), person: id, agent: id }), toPerson = shape({ to: one(["person"]), person: id });
const target = either(
  toFile, toPlace, toItem, toTool, toAgent, toPerson, shape({ to: one(["group"]), group: id }), shape({ to: one(["everyone"]) }),
);
export const askFields = { words, offset, id, target, toFile, toPlace, toItem, toTool };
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
