import type { HostRefusalReason, ModelRoute, WorkerModelApi, WorkerModelMethod } from "../../contracts/door.ts";

export type {
  ExchangeEvidence, ExchangeUsage, HostRefusalReason, KnownExchangeUsage, ModelRoute, UnknownExchangeUsage, UnknownUsageReason,
  WorkerModelApi, WorkerModelMethod, WorkerModelSend, WorkerModelUsed, WorkerStreamRead, WorkerStreamReply,
} from "../../contracts/door.ts";

export interface SupportedWorkerRoute {
  readonly provider: string;
  readonly api: WorkerModelApi;
  readonly methods: readonly WorkerModelMethod[];
}

/** The route of every server of a person's own, whatever its key is. */
export const OWN_ROUTE = "own";

export const SUPPORTED_WORKER_ROUTES: readonly SupportedWorkerRoute[] = Object.freeze([
  Object.freeze({
    provider: OWN_ROUTE,
    api: "openai-completions" as const,
    methods: Object.freeze(["api-key", "none"] as const),
  }),
  Object.freeze({
    provider: "google",
    api: "google-generative-ai" as const,
    methods: Object.freeze(["api-key"] as const),
  }),
  Object.freeze({
    provider: "anthropic",
    api: "anthropic-messages" as const,
    methods: Object.freeze(["api-key"] as const),
  }),
  Object.freeze({
    provider: "openai",
    api: "openai-responses" as const,
    methods: Object.freeze(["api-key"] as const),
  }),
]);

export const STREAM_WINDOW_BYTES = 65_536;

export const DEFAULT_MAX_REQUEST_BYTES = 20_971_520;

const hostRefusals: Readonly<Record<HostRefusalReason, true>> = {
  "no-choice": true,
  gone: true,
  "which-account": true,
  "no-account": true,
  level: true,
  pictures: true,
  "not-allowed": true,
  "not-registered": true,
  "not-checked": true,
  "not-on-phone": true,
  "only-mine": true,
  "no-keychain": true,
  "no-key": true,
  "key-refused": true,
  changed: true,
  consent: true,
  "net-off": true,
  offline: true,
  longest: true,
  "answer-full": true,
  "month-limit": true,
  file: true,
  "too-large": true,
  "used-up": true,
  payment: true,
  "rate-limit": true,
  denied: true,
  service: true,
  "stream-cut": true,
  unreachable: true,
  refused: true,
  broken: true,
  stopped: true,
};

export function isHostRefusalReason(value: unknown): value is HostRefusalReason {
  return typeof value === "string" && Object.hasOwn(hostRefusals, value);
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

export function sameModelRoute(left: ModelRoute | undefined, right: ModelRoute | undefined): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.handle === right.handle &&
    left.model === right.model &&
    left.level === right.level &&
    left.longest === right.longest &&
    left.method === right.method &&
    left.own?.window === right.own?.window
  );
}
