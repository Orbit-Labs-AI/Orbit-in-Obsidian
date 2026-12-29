export type WorkerModelApi =
  | "google-generative-ai"
  | "anthropic-messages"
  | "openai-responses"
  | "openai-completions";

export type WorkerModelMethod = "api-key" | "plan" | "none";

export interface SupportedWorkerRoute {
  readonly provider: string;
  readonly api: WorkerModelApi;
  readonly methods: readonly WorkerModelMethod[];
}

export const SUPPORTED_WORKER_ROUTES: readonly SupportedWorkerRoute[] = Object.freeze([
  Object.freeze({
    provider: "google",
    api: "google-generative-ai" as const,
    methods: Object.freeze(["api-key"] as const),
  }),
]);

export const STREAM_WINDOW_BYTES = 65_536;

export const DEFAULT_MAX_REQUEST_BYTES = 20_971_520;

export type ModelRoute = {
  readonly handle: string;
  readonly model: string;
  readonly level: string | null;
  readonly longest: number;
  readonly method: WorkerModelMethod;
};

export const HOST_REFUSAL_REASONS = [
  "no-choice",
  "gone",
  "which-account",
  "no-account",
  "level",
  "pictures",
  "not-allowed",
  "not-registered",
  "not-checked",
  "not-on-phone",
  "only-mine",
  "no-keychain",
  "no-key",
  "key-refused",
  "changed",
  "consent",
  "net-off",
  "offline",
  "longest",
  "answer-full",
  "month-limit",
  "file",
  "too-large",
  "used-up",
  "unreachable",
  "refused",
  "broken",
  "stopped",
] as const;

export type HostRefusalReason = (typeof HOST_REFUSAL_REASONS)[number];

const hostRefusalSet: ReadonlySet<string> = new Set(HOST_REFUSAL_REASONS);

export function isHostRefusalReason(value: unknown): value is HostRefusalReason {
  return typeof value === "string" && hostRefusalSet.has(value);
}

export type WorkerRefusalReason =
  | "owned"
  | "unavailable"
  | "busy"
  | "conflict"
  | "stale"
  | "invalid"
  | "unsupported-provider"
  | "unsupported-model"
  | "unsupported-method"
  | "unsupported-level"
  | "oversized";

export type RouteFailureReason = HostRefusalReason | "oversized" | "unsupported-provider";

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

export function sameModelRoute(left: ModelRoute | undefined, right: ModelRoute | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.handle === right.handle &&
    left.model === right.model &&
    left.level === right.level &&
    left.longest === right.longest &&
    left.method === right.method
  );
}
