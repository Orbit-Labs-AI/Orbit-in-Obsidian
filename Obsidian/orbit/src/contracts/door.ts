import { flag, key, list, maybe, number, one, point, shape, text, whole, type Key, type Look, type Of } from "../kernel/index.ts";
import type { Blocked, Terms } from "./model.ts";

export const accountStates = ["ready", "missing", "unchecked", "refused"] as const;
export const accountFacts = shape({
  account: key("account", { zh: "哪个账号；移除之后，同一个编号和版本不会再给别的密钥", en: "Which account; once removed, its key and revision together never stand for another key" }),
  provider: text(80), label: text(60), method: one(["api-key", "none"]), state: one(accountStates),
  revision: whole(1, Number.MAX_SAFE_INTEGER, { zh: "背后的密钥一变就换成更大的、从未用过的数", en: "Whenever the key behind it changes, a higher number that was never used" }),
});
export type AccountFacts = Of<typeof accountFacts>;

export interface SupplyRole {
  readonly accounts?: true;
  readonly used?: true;
}
export interface Supply {
  readonly accountsBlocked?: Blocked | null;
  accounts?(look: Look): readonly AccountFacts[];
  used?(look: Look): number;
}
export const supplies = point<SupplyRole, Supply>({
  id: "model.supplies", feature: "model.why-not", name: { zh: "模型的账号和用量来源", en: "Where models get their accounts and usage from" },
});

const count = whole(0, Number.MAX_SAFE_INTEGER), dollars = number(0, Number.MAX_SAFE_INTEGER), called = text(200);
const rates = { input: dollars, output: dollars, cacheRead: dollars, cacheWrite: dollars };
const levels = ["off", "minimal", "low", "medium", "high", "xhigh", "max"] as const;
const chatModel = shape({
  id: called, name: called, provider: called, api: called, input: list(one(["text", "image"]), 2),
  reasoning: flag(), supportedThinkingLevels: list(one(levels), levels.length), contextWindow: count, maxTokens: count,
  cost: shape({ ...rates, imageOutput: maybe(dollars), tiers: maybe(list(shape({ ...rates, inputTokensAbove: count }), 20)) }),
  inputLimits: maybe(shape({ maxRequestBytes: maybe(count), images: maybe(shape({ maxPerMessage: maybe(count), maxPerRequest: maybe(count) })) })),
});
/** A model as the host knows it. Its address, and all that only Pi needs, stays in the worker. */
export type ChatModel = Of<typeof chatModel>;
export type ThinkingLevel = ChatModel["supportedThinkingLevels"][number];
/** What the worker says when it is asked for its models. */
export const listing = shape({
  kind: one(["catalogue"]),
  snapshot: shape({ revision: count, providers: list(shape({ id: called, name: called, models: list(chatModel, 2_000) }), 100) }),
  missing: list(called, 100),
});
export type Listing = Of<typeof listing>;
export type Catalogue = Listing["snapshot"];

export type WorkerModelApi =
  | "google-generative-ai"
  | "anthropic-messages"
  | "openai-responses"
  | "openai-completions"
  | "mistral-conversations";

/** What search asks a model: one question and one answer in JSON, without a worker in between. */
export type ServerSearchApi = "openai-embeddings" | "rerank" | "typesafe-system-one";
export type SearchModelApi = ServerSearchApi | "google-embeddings" | "google-decisions";
export type ModelApi = WorkerModelApi | SearchModelApi;

export type WorkerModelMethod = "api-key" | "plan" | "none";

export type ModelRoute = {
  readonly handle: string;
  readonly model: string;
  readonly level: string | null;
  readonly longest: number;
  readonly method: WorkerModelMethod;
  /** A model on a server of the person's own, which no catalogue describes: how many tokens it reads at once. */
  readonly own?: { readonly window: number };
};

export type HostRefusalReason =
  | "no-choice"
  | "gone"
  | "which-account"
  | "no-account"
  | "level"
  | "pictures"
  | "not-allowed"
  | "not-registered"
  | "not-checked"
  | "not-on-phone"
  | "only-mine"
  | "no-keychain"
  | "no-key"
  | "key-refused"
  | "changed"
  | "consent"
  | "net-off"
  | "offline"
  | "longest"
  | "answer-full"
  | "month-limit"
  | "file"
  | "too-large"
  | "used-up"
  | "payment"
  | "rate-limit"
  | "denied"
  | "service"
  | "stream-cut"
  | "unreachable"
  | "refused"
  | "broken"
  | "stopped";

export interface WorkerModelSend {
  readonly kind: "send";
  readonly callId: string;
  readonly exchangeId: string;
  readonly handle: string;
  readonly model: string;
  readonly api: WorkerModelApi;
  readonly body: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly bytes: number;
}

export interface WorkerStreamRead {
  readonly kind: "read";
  readonly callId: string;
  readonly exchangeId: string;
  readonly bytes: number;
}

export interface KnownExchangeUsage {
  readonly status: "known";
  readonly read: number;
  readonly reread: number;
  readonly cacheWrite: number;
  readonly written: number;
  readonly thinking: number;
  readonly costMicrodollars: number | null;
}

export type UnknownUsageReason =
  | "missing"
  | "partial-output"
  | "zero-after-output"
  | "ambiguous"
  | "interrupted"
  | "failed";

export interface UnknownExchangeUsage {
  readonly status: "unknown";
  readonly reason: UnknownUsageReason;
}

export type ExchangeUsage = KnownExchangeUsage | UnknownExchangeUsage;

export interface ExchangeEvidence {
  readonly streamComplete: boolean;
  readonly producedText: boolean;
  readonly producedThinking: boolean;
  readonly producedToolCall: boolean;
  readonly stopReason: "stop" | "length" | "toolUse" | "aborted" | "error";
}

export interface WorkerModelUsed {
  readonly kind: "used";
  readonly callId: string;
  readonly exchangeId: string;
  readonly usage: ExchangeUsage;
  readonly evidence: ExchangeEvidence;
}

export type WorkerStreamReply =
  | { readonly kind: "status"; readonly exchangeId: string; readonly status: number; readonly contentType?: string }
  | { readonly kind: "bytes"; readonly exchangeId: string; readonly bytes: Uint8Array }
  | { readonly kind: "end"; readonly exchangeId: string }
  | { readonly kind: "no"; readonly exchangeId: string; readonly reason: HostRefusalReason };

/**
 * The body as it leaves. The door asks for it when nothing else is left to wait for, and calls what it gets right before the network opens, with nothing
 * awaited in between: null means that something has changed just now, so it asks again. If it throws, nothing leaves and the reservation is given back.
 */
export type LastBody = () => Promise<() => string | null>;

export interface ModelAnswer {
  readonly route: ModelRoute;
  /** A `send` leaves only with `last`. Its `bytes` are the most that the body may have in the end; the cost is reserved for that many. */
  take(event: WorkerModelSend | WorkerStreamRead | WorkerModelUsed | { readonly kind: "abort"; readonly exchangeId: string }, last?: LastBody): void;
  close(): Promise<void>;
}
/** What a model is asked for: to answer, to find by meaning, or to put in order what was found. */
export type Work = "answers" | "vectors" | "ranking";
/** Without `work` it is an answer. */
export interface ModelWanted { readonly work?: Work | undefined; readonly model?: string | undefined; readonly level?: string | undefined }
export interface ModelDoor {
  /** What the person has chosen to answer, also where that model is not behind this door. */
  chosen(): { readonly model: string; readonly level: string | null } | null;
  terms(wanted: ModelWanted, signal: AbortSignal): Promise<Terms>;
  open(answer: ModelWanted & {
    readonly pictures?: number;
    readonly request: Key<"request">;
    readonly seal: string;
    readonly signal: AbortSignal;
    reply(message: WorkerStreamReply): void;
  }): Promise<ModelAnswer>;
}
export const modelDoor = point<Record<never, never>, ModelDoor>({
  id: "model.door", feature: "model.disclosure", name: { zh: "向模型发送请求", en: "Sending to a model" },
});
